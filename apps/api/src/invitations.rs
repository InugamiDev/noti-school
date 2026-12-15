use crate::{
    AppState,
    error::{Error, Result},
    limits::Visitor,
    pagination::Page,
    saas::{self, INVITATION_JSON},
};
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::time::Duration;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Check {
    token: String,
    email: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Redeem {
    token: String,
    email: String,
    user_id: String,
    email_verified: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    token: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    email: String,
    role: String,
    expires_hours: Option<i32>,
}
fn hashes(token: &str, email: &str, secret: &str) -> Result<(String, String)> {
    if token.is_empty()
        || token.len() > 256
        || email.len() > 254
        || !email.contains('@')
        || email.contains(['\r', '\n'])
    {
        return Err(Error("invalid_request"));
    }
    Ok((saas::token_hash(token), saas::email_hash(email, secret)?))
}
// intent: an invitation is usable only while unexpired, unredeemed, unrevoked AND its issuer is still
// authorized: an active admin of the institution, or (operator-issued approval invitations) a current
// platform operator. Shared by preview, check and redeem so they can never disagree.
const USABLE: &str = "i.expires_at>now() AND i.redeemed_at IS NULL AND i.revoked_at IS NULL AND (EXISTS(SELECT 1 FROM product.memberships m WHERE m.institution_id=i.institution_id AND m.user_id=i.created_by AND m.role='admin' AND m.revoked_at IS NULL) OR (i.issued_by_operator AND EXISTS(SELECT 1 FROM product.platform_operators o WHERE o.user_id=i.created_by)))";

// intent: public token-holder preview so the invitee sees the locked address and chooses only a password.
// Unknown, expired, revoked, redeemed or unauthorized-issuer tokens are indistinguishable (404).
// status: done | next: none | confidence: high
pub async fn preview(
    State(s): State<AppState>,
    Extension(who): Extension<Visitor>,
    Json(b): Json<Preview>,
) -> Result<Json<Value>> {
    s.limit("invitation-preview", &who, 30, Duration::from_secs(60))?;
    if b.token.is_empty() || b.token.len() > 256 {
        return Err(Error("not_found"));
    }
    let row = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT i.email,n.name,i.role,i.expires_at FROM product.invitations i JOIN product.institutions n ON n.id=i.institution_id WHERE i.token_hash=$1 AND {USABLE}")))
        .bind(saas::token_hash(&b.token)).fetch_optional(s.pool()?).await?.ok_or(Error("not_found"))?;
    let email: Option<String> = row.try_get("email")?;
    // Lets the screen choose "set a password" or "sign in to accept". A failed lookup is an error, not
    // a guess: a wrong answer would send an existing user to a sign-up form that must fail.
    let account_exists = match &email {
        Some(e) => !crate::directory::lookup(&s, &[], std::slice::from_ref(e))
            .await?
            .is_empty(),
        None => false,
    };
    Ok(Json(
        json!({"email":email,"institution_name":row.try_get::<String,_>("name")?,
        "role":row.try_get::<String,_>("role")?,"expires_at":row.try_get::<DateTime<Utc>,_>("expires_at")?,
        "account_exists":account_exists}),
    ))
}

pub async fn check(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Check>,
) -> Result<Json<Value>> {
    s.internal(&headers)?;
    let (token, email) = hashes(
        &body.token,
        &body.email,
        s.config.secret.as_deref().unwrap_or_default(),
    )?;
    let valid: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT EXISTS(SELECT 1 FROM product.invitations i WHERE i.token_hash=$1 AND i.email_hash=$2 AND {USABLE})")))
        .bind(token).bind(email).fetch_one(s.pool()?).await?;
    if !valid {
        return Err(Error("forbidden"));
    }
    Ok(Json(json!({"valid":true})))
}
pub async fn redeem(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<Redeem>,
) -> Result<Json<Value>> {
    s.internal(&headers)?;
    if !body.email_verified || body.user_id.is_empty() || body.user_id.len() > 512 {
        return Err(Error("forbidden"));
    }
    let (token, email) = hashes(
        &body.token,
        &body.email,
        s.config.secret.as_deref().unwrap_or_default(),
    )?;
    let mut tx = s.pool()?.begin().await?;
    // Serializes with account deletion of the same identity; a deleted identity never regains access.
    if crate::accounts::lock_identity(&mut tx, &body.user_id).await? {
        return Err(Error("forbidden"));
    }
    let row = sqlx::query(sqlx::AssertSqlSafe(format!("SELECT i.id,i.institution_id,i.role,i.created_by,i.issued_by_operator FROM product.invitations i WHERE i.token_hash=$1 AND i.email_hash=$2 AND {USABLE} FOR UPDATE OF i")))
        .bind(token).bind(email).fetch_optional(&mut *tx).await?.ok_or(Error("forbidden"))?;
    let id: Uuid = row.try_get("id")?;
    let institution: Uuid = row.try_get("institution_id")?;
    let role: String = row.try_get("role")?;
    let issuer: String = row.try_get("created_by")?;
    // Re-verify the issuer under a lock so a concurrent revocation of the issuing admin wins. The
    // operator branch is a plain read: runtime has no UPDATE on platform_operators for FOR SHARE.
    let admin: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM product.memberships WHERE institution_id=$1 AND user_id=$2 AND role='admin' AND revoked_at IS NULL FOR SHARE)")
        .bind(institution).bind(&issuer).fetch_one(&mut *tx).await?;
    let by_operator = !admin
        && row.try_get::<bool, _>("issued_by_operator")?
        && saas::is_operator(&s, &issuer).await?;
    if !admin && !by_operator {
        return Err(Error("forbidden"));
    }
    // intent: role originates only from the locked invitation; replay cannot grant membership twice.
    // A revoked membership is never restored and an existing admin is never demoted by an invitation.
    let role: String = sqlx::query_scalar("INSERT INTO product.memberships(institution_id,user_id,role,via) VALUES($1,$2,$3,'invitation') ON CONFLICT(institution_id,user_id) DO UPDATE SET role=CASE WHEN memberships.role='admin' THEN 'admin' ELSE EXCLUDED.role END WHERE memberships.revoked_at IS NULL RETURNING role")
        .bind(institution).bind(&body.user_id).bind(&role).fetch_optional(&mut *tx).await?.ok_or(Error("forbidden"))?;
    // The stored address is erased once the invitation has served its purpose.
    sqlx::query("UPDATE product.invitations SET redeemed_at=now(),redeemed_by=$1,email=NULL WHERE id=$2 AND institution_id=$3 AND redeemed_at IS NULL AND revoked_at IS NULL")
        .bind(&body.user_id).bind(id).bind(institution).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(json!({"institution_id":institution,"role":role})))
}

pub async fn list(
    State(s): State<AppState>,
    Path(i): Path<Uuid>,
    h: HeaderMap,
    Query(p): Query<Page>,
) -> Result<Json<Value>> {
    let u = saas::school_admin(&s, &h, i).await?;
    let scope = format!("invitations:{i}:{}", u.user_id);
    let secret = saas::cursor_key(&s)?;
    let (at, id) = p.decode(&scope, secret)?;
    let n = p.limit()?;
    // Rows older than 0008 have no created_at; their expiry stands in so ordering stays total.
    let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {INVITATION_JSON} FROM product.invitations i WHERE i.institution_id=$1 AND (coalesce(i.created_at,i.expires_at),i.id)>($2,$3) ORDER BY coalesce(i.created_at,i.expires_at),i.id LIMIT $4")))
        .bind(i).bind(at).bind(id).bind(n + 1).fetch_all(s.pool()?).await?;
    crate::sources::finish_page(rows, n, &scope, secret)
}

// Invitation mail is rationed per institution so admin accounts cannot be used as a mail relay. The daily
// ration (100) stays well under the identity service's service-wide invitation allowance (500 a day), so
// one school cannot spend the allowance every other school needs (code review 16 Dec 2026).
fn ration(s: &AppState, institution: Uuid) -> Result<()> {
    let key = institution.to_string();
    s.limits
        .hit("invitation-mail", &key, 50, Duration::from_secs(3600))?;
    s.limits.hit(
        "invitation-mail-day",
        &key,
        100,
        Duration::from_secs(86_400),
    )
}

pub async fn create(
    State(s): State<AppState>,
    Path(i): Path<Uuid>,
    h: HeaderMap,
    Json(b): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    let u = saas::school_admin(&s, &h, i).await?;
    let email = saas::email(&b.email)?;
    let hours = b.expires_hours.unwrap_or(72);
    if !["student", "admin"].contains(&b.role.as_str()) || !(1..=168).contains(&hours) {
        return Err(Error("invalid_request"));
    }
    ration(&s, i)?;
    let secret = s
        .config
        .secret
        .as_deref()
        .ok_or(Error("core_unavailable"))?;
    let (token, hash) = (saas::new_token(), saas::email_hash(&email, secret)?);
    let id = Uuid::new_v4();
    let mut tx = s.pool()?.begin().await?;
    // The institution row serializes creates, so two concurrent ones cannot both pass the check below.
    sqlx::query("SELECT 1 FROM product.institutions WHERE id=$1 FOR UPDATE")
        .bind(i)
        .execute(&mut *tx)
        .await?;
    // One open invitation per address: resend instead of stacking mail.
    let open: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM product.invitations i WHERE i.institution_id=$1 AND i.email_hash=$2 AND i.expires_at>now() AND i.redeemed_at IS NULL AND i.revoked_at IS NULL)")
        .bind(i).bind(&hash).fetch_one(&mut *tx).await?;
    if open {
        return Err(Error("conflict"));
    }
    sqlx::query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,email,issued_by_operator) VALUES($1,$2,$3,$4,$5,now()+make_interval(hours=>$6),$7,$8,false)")
        .bind(id).bind(i).bind(saas::token_hash(&token)).bind(&hash).bind(&b.role).bind(hours).bind(&u.user_id).bind(&email)
        .execute(&mut *tx).await?;
    saas::audit(
        &mut tx,
        Some(i),
        &u.user_id,
        "invitation_created",
        &id.to_string(),
    )
    .await?;
    let (summary, expires_at, name): (Value, DateTime<Utc>, String) = sqlx::query_as(sqlx::AssertSqlSafe(format!("SELECT {INVITATION_JSON},i.expires_at,n.name FROM product.invitations i JOIN product.institutions n ON n.id=i.institution_id WHERE i.id=$1")))
        .bind(id).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    let link = saas::link(&s.config.origin, &token);
    let emailed = crate::directory::send_invitation(
        &s,
        &crate::directory::Mail {
            email: &email,
            link: &link,
            institution_name: &name,
            role: &b.role,
            expires_at,
        },
    )
    .await;
    Ok((
        StatusCode::CREATED,
        Json(json!({"invitation":summary,"link":link,"emailed":emailed})),
    ))
}

pub async fn revoke(
    State(s): State<AppState>,
    Path((i, id)): Path<(Uuid, Uuid)>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let u = saas::school_admin(&s, &h, i).await?;
    let mut tx = s.pool()?.begin().await?;
    let row = sqlx::query("SELECT redeemed_at IS NOT NULL AS redeemed,revoked_at IS NOT NULL AS revoked FROM product.invitations WHERE id=$1 AND institution_id=$2 FOR UPDATE")
        .bind(id).bind(i).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    if row.try_get::<bool, _>("redeemed")? {
        return Err(Error("conflict"));
    }
    if !row.try_get::<bool, _>("revoked")? {
        // Revocation also erases the address; redeemed and revoked are mutually exclusive in SQL.
        sqlx::query("UPDATE product.invitations SET revoked_at=now(),email=NULL WHERE id=$1 AND institution_id=$2")
            .bind(id).bind(i).execute(&mut *tx).await?;
        saas::audit(
            &mut tx,
            Some(i),
            &u.user_id,
            "invitation_revoked",
            &id.to_string(),
        )
        .await?;
    }
    let summary: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {INVITATION_JSON} FROM product.invitations i WHERE i.id=$1"
    )))
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(summary))
}

pub async fn resend(
    State(s): State<AppState>,
    Path((i, id)): Path<(Uuid, Uuid)>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let u = saas::school_admin(&s, &h, i).await?;
    ration(&s, i)?;
    let mut tx = s.pool()?.begin().await?;
    let row = sqlx::query("SELECT i.email,i.role,i.expires_at,n.name,i.redeemed_at IS NOT NULL OR i.revoked_at IS NOT NULL OR i.expires_at<=now() AS closed FROM product.invitations i JOIN product.institutions n ON n.id=i.institution_id WHERE i.id=$1 AND i.institution_id=$2 FOR UPDATE OF i")
        .bind(id).bind(i).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    let email: Option<String> = row.try_get("email")?;
    // Only an open invitation with a stored address can be resent (older ones have no address).
    let (true, Some(email)) = (!row.try_get::<bool, _>("closed")?, email) else {
        return Err(Error("conflict"));
    };
    // Rotation: the previous link stops working the moment this commits.
    let token = saas::new_token();
    sqlx::query("UPDATE product.invitations SET token_hash=$3 WHERE id=$1 AND institution_id=$2")
        .bind(id)
        .bind(i)
        .bind(saas::token_hash(&token))
        .execute(&mut *tx)
        .await?;
    saas::audit(
        &mut tx,
        Some(i),
        &u.user_id,
        "invitation_resent",
        &id.to_string(),
    )
    .await?;
    tx.commit().await?;
    let link = saas::link(&s.config.origin, &token);
    let role: String = row.try_get("role")?;
    let name: String = row.try_get("name")?;
    let emailed = crate::directory::send_invitation(
        &s,
        &crate::directory::Mail {
            email: &email,
            link: &link,
            institution_name: &name,
            role: &role,
            expires_at: row.try_get("expires_at")?,
        },
    )
    .await;
    Ok(Json(json!({"emailed":emailed,"link":link})))
}
