// intent: institution email domains. A domain admits self sign-up (as STUDENT, never admin) only once
// `verified_at` is set: by a platform operator, or by approval of a request whose contact address is at
// that domain. Public webmail domains are always refused. Matching is by exact domain; subdomains must
// be added (and verified) explicitly.
// status: done | next: none | confidence: high
use crate::{
    AppState,
    config::Registration,
    error::{Error, Result},
    limits::Visitor,
    pagination::Page,
    saas,
};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::time::Duration;
use uuid::Uuid;

const MAX_DOMAINS: i64 = 20;
const DOMAIN_JSON: &str = "jsonb_build_object('domain',d.domain,'created_at',d.created_at,'verified',d.verified_at IS NOT NULL)";
// Operator-only item (OperatorEmailDomain): which institution claimed the domain, for verification review.
const OPERATOR_DOMAIN_JSON: &str = "jsonb_build_object('domain',d.domain,'created_at',d.created_at,'verified',d.verified_at IS NOT NULL,'institution_id',i.id,'institution_name',i.name)";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    domain: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Eligibility {
    email: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Join {
    user_id: String,
    email: String,
    email_verified: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OperatorQuery {
    cursor: Option<String>,
    limit: Option<i64>,
    verified: Option<bool>,
}

// A domain is claimable only if it could belong to an organization.
fn claimable(raw: &str) -> Result<String> {
    let d = saas::domain(raw)?;
    if saas::is_webmail(&d) {
        return Err(Error("invalid_request"));
    }
    Ok(d)
}

pub async fn list(
    State(s): State<AppState>,
    Path(i): Path<Uuid>,
    h: HeaderMap,
    Query(p): Query<Page>,
) -> Result<Json<Value>> {
    let u = saas::school_admin(&s, &h, i).await?;
    let scope = format!("email-domains:{i}:{}", u.user_id);
    let secret = saas::cursor_key(&s)?;
    let after = p.decode_key(&scope, secret)?;
    let n = p.limit()?;
    let rows: Vec<(Value, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {DOMAIN_JSON},d.domain FROM product.institution_email_domains d WHERE d.institution_id=$1 AND d.domain COLLATE \"C\">$2 ORDER BY d.domain COLLATE \"C\" LIMIT $3")))
        .bind(i).bind(&after).bind(n + 1).fetch_all(s.pool()?).await?;
    saas::key_page(rows, n, &scope, secret)
}

// Claims a domain for this institution, unverified. 409 when any other institution holds it.
pub async fn create(
    State(s): State<AppState>,
    Path(i): Path<Uuid>,
    h: HeaderMap,
    Json(b): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    let u = saas::school_admin(&s, &h, i).await?;
    let domain = claimable(&b.domain)?;
    let mut tx = s.pool()?.begin().await?;
    // The institution row serializes adds, so concurrent requests cannot pass the domain cap together.
    sqlx::query("SELECT 1 FROM product.institutions WHERE id=$1 FOR UPDATE")
        .bind(i)
        .execute(&mut *tx)
        .await?;
    let held: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM product.institution_email_domains WHERE institution_id=$1",
    )
    .bind(i)
    .fetch_one(&mut *tx)
    .await?;
    let created: Option<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("WITH d AS (INSERT INTO product.institution_email_domains(institution_id,domain,created_by) SELECT $1::uuid,$2::text,$3::text WHERE $4::bigint<{MAX_DOMAINS} ON CONFLICT(domain) DO NOTHING RETURNING *) SELECT {DOMAIN_JSON} FROM d")))
        .bind(i).bind(&domain).bind(&u.user_id).bind(held).fetch_optional(&mut *tx).await?;
    if let Some(value) = created {
        saas::audit(&mut tx, Some(i), &u.user_id, "domain_added", &domain).await?;
        tx.commit().await?;
        return Ok((StatusCode::CREATED, Json(value)));
    }
    // Not inserted: either this institution already holds it (idempotent) or another one does (409).
    let own: Option<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {DOMAIN_JSON} FROM product.institution_email_domains d WHERE d.domain=$1 AND d.institution_id=$2")))
        .bind(&domain).bind(i).fetch_optional(&mut *tx).await?;
    own.map(|v| (StatusCode::OK, Json(v)))
        .ok_or(Error("conflict"))
}

pub async fn remove(
    State(s): State<AppState>,
    Path((i, domain)): Path<(Uuid, String)>,
    h: HeaderMap,
) -> Result<StatusCode> {
    let u = saas::school_admin(&s, &h, i).await?;
    let domain = saas::domain(&domain)?;
    let mut tx = s.pool()?.begin().await?;
    let n = sqlx::query(
        "DELETE FROM product.institution_email_domains WHERE institution_id=$1 AND domain=$2",
    )
    .bind(i)
    .bind(&domain)
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if n != 1 {
        return Err(Error("not_found"));
    }
    saas::audit(&mut tx, Some(i), &u.user_id, "domain_removed", &domain).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// Platform operator: domains awaiting verification (or all, or only verified).
pub async fn operator_list(
    State(s): State<AppState>,
    h: HeaderMap,
    Query(q): Query<OperatorQuery>,
) -> Result<Json<Value>> {
    let u = saas::operator(&s, &h).await?;
    let scope = format!("operator-domains:{}:{:?}", u.user_id, q.verified);
    let secret = saas::cursor_key(&s)?;
    let p = Page {
        cursor: q.cursor,
        limit: q.limit,
    };
    let after = p.decode_key(&scope, secret)?;
    let n = p.limit()?;
    let rows: Vec<(Value, String)> = sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {OPERATOR_DOMAIN_JSON},d.domain FROM product.institution_email_domains d JOIN product.institutions i ON i.id=d.institution_id WHERE ($1::bool IS NULL OR ($1 = (d.verified_at IS NOT NULL))) AND d.domain COLLATE \"C\">$2 ORDER BY d.domain COLLATE \"C\" LIMIT $3")))
        .bind(q.verified).bind(&after).bind(n + 1).fetch_all(s.pool()?).await?;
    saas::key_page(rows, n, &scope, secret)
}

pub async fn verify(
    State(s): State<AppState>,
    Path(domain): Path<String>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let u = saas::operator(&s, &h).await?;
    let domain = claimable(&domain)?;
    let mut tx = s.pool()?.begin().await?;
    let row = sqlx::query("SELECT institution_id,verified_at IS NOT NULL AS verified FROM product.institution_email_domains WHERE domain=$1 FOR UPDATE")
        .bind(&domain).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    if !row.try_get::<bool, _>("verified")? {
        sqlx::query("UPDATE product.institution_email_domains SET verified_by=$2,verified_at=now() WHERE domain=$1")
            .bind(&domain).bind(&u.user_id).execute(&mut *tx).await?;
        let institution: Uuid = row.try_get("institution_id")?;
        saas::audit(
            &mut tx,
            Some(institution),
            &u.user_id,
            "domain_verified",
            &domain,
        )
        .await?;
    }
    let value: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {OPERATOR_DOMAIN_JSON} FROM product.institution_email_domains d JOIN product.institutions i ON i.id=d.institution_id WHERE d.domain=$1"
    )))
    .bind(&domain)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(value))
}

// The institution (a school) that owns the verified domain of `email`, if sign-up by domain is on.
async fn matching(
    s: &AppState,
    db: &mut sqlx::PgConnection,
    email: &str,
) -> Result<Option<(Uuid, String)>> {
    if s.config.registration != Registration::InstitutionDomains {
        return Ok(None);
    }
    let row = sqlx::query("SELECT n.id,n.name FROM product.institution_email_domains d JOIN product.institutions n ON n.id=d.institution_id WHERE d.domain=$1 AND d.verified_at IS NOT NULL AND n.kind='school'")
        .bind(saas::domain_of(email)).fetch_optional(&mut *db).await?;
    row.map(|r| Ok((r.try_get("id")?, r.try_get("name")?)))
        .transpose()
}

// Public and rate limited. Answers only for verified school domains; it says nothing about mailboxes.
pub async fn eligibility(
    State(s): State<AppState>,
    Extension(who): Extension<Visitor>,
    Json(b): Json<Eligibility>,
) -> Result<Json<Value>> {
    s.limit("eligibility", &who, 20, Duration::from_secs(600))?;
    let email = saas::email(&b.email)?;
    let mut conn = s.pool()?.acquire().await?;
    let found = matching(&s, &mut conn, &email).await?;
    Ok(Json(
        json!({"eligible":found.is_some(),"institution_name":found.map(|f| f.1)}),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Check {
    email: String,
}
pub async fn check(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(b): Json<Check>,
) -> Result<Json<Value>> {
    s.internal(&h)?;
    let email = saas::email(&b.email)?;
    let mut conn = s.pool()?.acquire().await?;
    let (id, name) = matching(&s, &mut conn, &email)
        .await?
        .ok_or(Error("forbidden"))?;
    Ok(Json(json!({"institution_id":id,"institution_name":name})))
}

// intent: verified-address sign-up joins the domain's institution as STUDENT only. lock_identity
// serializes with account deletion so a deleted identity never rejoins; a revoked membership is never
// restored; repeating the call is idempotent and never changes an existing role.
// status: done | next: none | confidence: high
pub async fn join(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(b): Json<Join>,
) -> Result<Json<Value>> {
    s.internal(&h)?;
    if !b.email_verified || b.user_id.is_empty() || b.user_id.len() > 512 {
        return Err(Error("forbidden"));
    }
    let email = saas::email(&b.email)?;
    let mut tx = s.pool()?.begin().await?;
    if crate::accounts::lock_identity(&mut tx, &b.user_id).await? {
        return Err(Error("forbidden"));
    }
    let (institution, _) = matching(&s, &mut tx, &email)
        .await?
        .ok_or(Error("forbidden"))?;
    let existing = sqlx::query("SELECT role,revoked_at IS NOT NULL AS revoked FROM product.memberships WHERE institution_id=$1 AND user_id=$2 FOR UPDATE")
        .bind(institution).bind(&b.user_id).fetch_optional(&mut *tx).await?;
    let role = match existing {
        Some(row) if row.try_get::<bool, _>("revoked")? => return Err(Error("forbidden")),
        Some(row) => row.try_get::<String, _>("role")?,
        None => {
            sqlx::query("INSERT INTO product.memberships(institution_id,user_id,role,via) VALUES($1,$2,'student','domain')")
                .bind(institution).bind(&b.user_id).execute(&mut *tx).await?;
            "student".to_owned()
        }
    };
    tx.commit().await?;
    Ok(Json(json!({"institution_id":institution,"role":role})))
}
