// intent: a university asks for a space through a public form; a platform operator approves or rejects.
// Approval runs in ONE transaction (claim the pending row, create the institution, insert its VERIFIED
// email domain, issue an operator-authorized admin invitation) and mails the invitation only after
// commit. The contact must be at the claimed domain, so the emailed invitation proves mailbox control.
// status: done | next: none (approval reply carries emailed and link since 16 Dec 2026) | confidence: medium
use crate::{
    AppState,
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
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use std::time::Duration;
use uuid::Uuid;

const REQUEST_JSON: &str = "jsonb_build_object('id',r.id,'name',r.name,'website',r.website,'email_domain',r.email_domain,'contact_name',r.contact_name,'contact_email',r.contact_email,'role_title',r.role_title,'message',r.message,'status',r.status,'institution_id',r.institution_id,'created_at',r.created_at,'decided_at',r.decided_at,'decision_reason',r.decision_reason)";
// First admin invitation from an approval: a week, because the contact may be slow to read mail.
const ADMIN_INVITATION_HOURS: i32 = 168;
// A domain row `d` that belongs to its institution for good: verified by hand, or held by a school an operator
// approved from a request (stored unverified in institution_domains mode). Neither may be displaced or re-requested.
const OWNED: &str = "(d.verified_at IS NOT NULL OR EXISTS(SELECT 1 FROM product.institution_requests r WHERE r.institution_id=d.institution_id AND r.status='approved'))";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    name: String,
    website: String,
    email_domain: String,
    contact_name: String,
    contact_email: String,
    role_title: Option<String>,
    message: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ListQuery {
    cursor: Option<String>,
    limit: Option<i64>,
    status: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Decision {
    decision: String,
    slug: Option<String>,
    reason: Option<String>,
}

// Trimmed text within [min,max] characters without control characters (newlines allowed when asked).
fn text(raw: &str, min: usize, max: usize, multiline: bool) -> Result<String> {
    let t = raw.trim();
    let n = t.chars().count();
    if n < min
        || n > max
        || t.chars()
            .any(|c| c.is_control() && !(multiline && (c == '\n' || c == '\r' || c == '\t')))
    {
        return Err(Error("invalid_request"));
    }
    Ok(t.to_owned())
}
fn optional(raw: Option<&String>, max: usize, multiline: bool) -> Result<Option<String>> {
    match raw.map(|v| v.trim()).filter(|v| !v.is_empty()) {
        Some(v) => text(v, 1, max, multiline).map(Some),
        None => Ok(None),
    }
}
fn website(raw: &str) -> Result<String> {
    let t = raw.trim();
    let u = url::Url::parse(t).map_err(crate::error::invalid)?;
    if t.len() > 500
        || u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.host_str().is_none_or(|h| !h.contains('.'))
        || t.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(Error("invalid_request"));
    }
    Ok(t.to_owned())
}

// Public. Rate limited per visitor address (and globally); one open request per contact and per domain.
pub async fn create(
    State(s): State<AppState>,
    Extension(who): Extension<Visitor>,
    Json(b): Json<Create>,
) -> Result<(StatusCode, Json<Value>)> {
    s.limit("institution-request", &who, 5, Duration::from_secs(3600))?;
    s.limits
        .hit("institution-request", "*", 60, Duration::from_secs(3600))?;
    let name = text(&b.name, 2, 200, false)?;
    let contact_name = text(&b.contact_name, 1, 200, false)?;
    let website = website(&b.website)?;
    let domain = saas::domain(&b.email_domain)?;
    let contact = saas::email(&b.contact_email)?;
    let contact_domain = saas::domain_of(&contact);
    // The contact must be at exactly the claimed domain, and the domain must be claimable: a mailbox at a
    // subdomain does not prove control of the parent (a@students.x.edu cannot claim x.edu, a@hcmiu.edu.vn
    // cannot claim edu.vn; code review 16 Dec 2026).
    if saas::is_webmail(&domain) || contact_domain != domain {
        return Err(Error("invalid_request"));
    }
    let role_title = optional(b.role_title.as_ref(), 200, false)?;
    let message = optional(b.message.as_ref(), 2000, true)?;
    let id = Uuid::new_v4();
    // A verified domain, or one held by a school an operator approved from a request, already belongs to an
    // institution: nothing to request. In institution_domains mode approval stores the domain unverified, so
    // verified_at alone would let a second request displace an approved school (code review 16 Dec 2026, M3).
    let taken: bool = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT EXISTS(SELECT 1 FROM product.institution_email_domains d WHERE d.domain=$1 AND {OWNED})")))
        .bind(&domain).fetch_one(s.pool()?).await?;
    if taken {
        return Err(Error("conflict"));
    }
    // Unique pending indexes (per contact, per domain) turn a duplicate into 409 via the error mapping.
    sqlx::query("INSERT INTO product.institution_requests(id,name,website,email_domain,contact_name,contact_email,role_title,message) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(id).bind(name).bind(website).bind(&domain).bind(contact_name).bind(&contact).bind(role_title).bind(message)
        .execute(s.pool()?).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"id":id,"status":"pending"})),
    ))
}

pub async fn list(
    State(s): State<AppState>,
    h: HeaderMap,
    Query(q): Query<ListQuery>,
) -> Result<Json<Value>> {
    let u = saas::operator(&s, &h).await?;
    if q.status
        .as_deref()
        .is_some_and(|v| !["pending", "approved", "rejected"].contains(&v))
    {
        return Err(Error("invalid_request"));
    }
    let scope = format!(
        "operator-requests:{}:{}",
        u.user_id,
        q.status.as_deref().unwrap_or("*")
    );
    let secret = saas::cursor_key(&s)?;
    let p = Page {
        cursor: q.cursor,
        limit: q.limit,
    };
    let (at, id) = p.decode(&scope, secret)?;
    let n = p.limit()?;
    let rows: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {REQUEST_JSON} FROM product.institution_requests r WHERE ($1::text IS NULL OR r.status=$1) AND (r.created_at,r.id)>($2,$3) ORDER BY r.created_at,r.id LIMIT $4")))
        .bind(q.status).bind(at).bind(id).bind(n + 1).fetch_all(s.pool()?).await?;
    crate::sources::finish_page(rows, n, &scope, secret)
}

// Plain ASCII slug: Vietnamese diacritics are folded, other characters become '-'.
pub fn slugify(name: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        let folded = match c {
            'à' | 'á' | 'ả' | 'ã' | 'ạ' | 'ă' | 'ằ' | 'ắ' | 'ẳ' | 'ẵ' | 'ặ' | 'â' | 'ầ' | 'ấ'
            | 'ẩ' | 'ẫ' | 'ậ' => 'a',
            'è' | 'é' | 'ẻ' | 'ẽ' | 'ẹ' | 'ê' | 'ề' | 'ế' | 'ể' | 'ễ' | 'ệ' => {
                'e'
            }
            'ì' | 'í' | 'ỉ' | 'ĩ' | 'ị' => 'i',
            'ò' | 'ó' | 'ỏ' | 'õ' | 'ọ' | 'ô' | 'ồ' | 'ố' | 'ổ' | 'ỗ' | 'ộ' | 'ơ' | 'ờ' | 'ớ'
            | 'ở' | 'ỡ' | 'ợ' => 'o',
            'ù' | 'ú' | 'ủ' | 'ũ' | 'ụ' | 'ư' | 'ừ' | 'ứ' | 'ử' | 'ữ' | 'ự' => {
                'u'
            }
            'ỳ' | 'ý' | 'ỷ' | 'ỹ' | 'ỵ' => 'y',
            'đ' => 'd',
            c if c.is_ascii_alphanumeric() => c,
            _ => '-',
        };
        if folded != '-' || !out.ends_with('-') {
            out.push(folded);
        }
    }
    let trimmed = out.trim_matches('-');
    trimmed
        .chars()
        .take(40)
        .collect::<String>()
        .trim_end_matches('-')
        .to_owned()
}
// The contract's slug shape; "personal-" is reserved for personal spaces.
pub fn valid_slug(slug: &str) -> bool {
    (1..=40).contains(&slug.len())
        && !slug.starts_with(['-'])
        && !slug.ends_with('-')
        && !slug.starts_with("personal-")
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub async fn decide(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
    Json(b): Json<Decision>,
) -> Result<Json<Value>> {
    let operator = saas::operator(&s, &h).await?;
    let reason = optional(b.reason.as_ref(), 1000, true)?;
    let approve = match b.decision.as_str() {
        "approve" => true,
        "reject" => false,
        _ => return Err(Error("invalid_request")),
    };
    if !approve && b.slug.is_some() || b.slug.as_deref().is_some_and(|v| !valid_slug(v)) {
        return Err(Error("invalid_request"));
    }
    let secret = s
        .config
        .secret
        .as_deref()
        .ok_or(Error("core_unavailable"))?;
    let mut tx = s.pool()?.begin().await?;
    // Claim: the pending row is locked first, so a concurrent decision waits and then sees it decided.
    let req = sqlx::query("SELECT name,email_domain,contact_email,status FROM product.institution_requests WHERE id=$1 FOR UPDATE")
        .bind(id).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    if req.try_get::<String, _>("status")? != "pending" {
        return Err(Error("conflict"));
    }
    if !approve {
        sqlx::query("UPDATE product.institution_requests SET status='rejected',decided_by=$2,decided_at=now(),decision_reason=$3 WHERE id=$1")
            .bind(id).bind(&operator.user_id).bind(&reason).execute(&mut *tx).await?;
        saas::audit(
            &mut tx,
            None,
            &operator.user_id,
            "request_rejected",
            &id.to_string(),
        )
        .await?;
        let value = fetch(&mut tx, id).await?;
        tx.commit().await?;
        return Ok(Json(value));
    }
    let (name, domain, contact): (String, String, String) = (
        req.try_get("name")?,
        req.try_get("email_domain")?,
        req.try_get("contact_email")?,
    );
    let institution = Uuid::new_v4();
    // An explicit slug that is taken is a conflict; a derived one gets a short unique suffix instead.
    let derived = slugify(&name);
    let candidates: Vec<String> = match &b.slug {
        Some(slug) => vec![slug.clone()],
        None if valid_slug(&derived) => {
            let suffix = &institution.simple().to_string()[..6];
            let room = derived.chars().take(33).collect::<String>();
            vec![
                derived.clone(),
                format!("{}-{suffix}", room.trim_end_matches('-')),
            ]
        }
        None => return Err(Error("invalid_request")),
    };
    let mut created = false;
    for slug in &candidates {
        let n = sqlx::query("INSERT INTO product.institutions(id,slug,name,coverage,kind) VALUES($1,$2,$3,'none','school') ON CONFLICT(slug) DO NOTHING")
            .bind(institution).bind(slug).bind(&name).execute(&mut *tx).await?.rows_affected();
        if n == 1 {
            created = true;
            break;
        }
    }
    if !created {
        return Err(Error("conflict"));
    }
    // An unverified claim by another institution is displaced (the contact proves control via the
    // invitation below); an owned domain (verified, or held by an approved school) stays, so the insert
    // below conflicts and the request is unapprovable.
    let displaced = sqlx::query(sqlx::AssertSqlSafe(format!("DELETE FROM product.institution_email_domains d WHERE d.domain=$1 AND NOT {OWNED} RETURNING d.institution_id")))
        .bind(&domain).fetch_all(&mut *tx).await?;
    for row in displaced {
        saas::audit(
            &mut tx,
            Some(row.try_get("institution_id")?),
            &operator.user_id,
            "domain_removed",
            &domain,
        )
        .await?;
    }
    // While anyone with a verified domain may sign up (institution_domains), approving a request must not
    // open self sign-up for that domain: the domain is stored unverified and an operator verifies it by hand
    // (council, 15 Dec 2026). Invite-only keeps the immediate verification.
    let open_signup = s.config.registration == crate::config::Registration::InstitutionDomains;
    let inserted = sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by,verified_by,verified_at) SELECT $1,$2,$3,CASE WHEN $4 THEN NULL ELSE $3 END,CASE WHEN $4 THEN NULL ELSE now() END ON CONFLICT(domain) DO NOTHING")
        .bind(institution).bind(&domain).bind(&operator.user_id).bind(open_signup).execute(&mut *tx).await?.rows_affected();
    if inserted != 1 {
        return Err(Error("conflict"));
    }
    let token = saas::new_token();
    let invitation = Uuid::new_v4();
    sqlx::query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,email,issued_by_operator) VALUES($1,$2,$3,$4,'admin',now()+make_interval(hours=>$5),$6,$7,true)")
        .bind(invitation).bind(institution).bind(saas::token_hash(&token)).bind(saas::email_hash(&contact, secret)?)
        .bind(ADMIN_INVITATION_HOURS).bind(&operator.user_id).bind(&contact).execute(&mut *tx).await?;
    sqlx::query("UPDATE product.institution_requests SET status='approved',institution_id=$2,decided_by=$3,decided_at=now(),decision_reason=$4 WHERE id=$1")
        .bind(id).bind(institution).bind(&operator.user_id).bind(&reason).execute(&mut *tx).await?;
    saas::audit(
        &mut tx,
        Some(institution),
        &operator.user_id,
        "request_approved",
        &id.to_string(),
    )
    .await?;
    saas::audit(
        &mut tx,
        Some(institution),
        &operator.user_id,
        if open_signup {
            "domain_added"
        } else {
            "domain_verified"
        },
        &domain,
    )
    .await?;
    saas::audit(
        &mut tx,
        Some(institution),
        &operator.user_id,
        "invitation_created",
        &invitation.to_string(),
    )
    .await?;
    let value = fetch(&mut tx, id).await?;
    let expires_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT expires_at FROM product.invitations WHERE id=$1")
            .bind(invitation)
            .fetch_one(&mut *tx)
            .await?;
    tx.commit().await?;
    // After commit: a mail failure must not undo the approval. The reply carries `emailed` and the link
    // (InstitutionRequestDecided), so the operator can hand the link over or reissue it (M2); the log line
    // names only the request.
    let link = saas::link(&s.config.origin, &token);
    let emailed = crate::directory::send_invitation(
        &s,
        &crate::directory::Mail {
            email: &contact,
            link: &link,
            institution_name: &name,
            role: "admin",
            expires_at,
        },
    )
    .await;
    if !emailed {
        eprintln!(
            "noti-school-api: approval invitation for request {id} was not accepted for delivery"
        );
    }
    let mut value = value;
    value["emailed"] = json!(emailed);
    value["link"] = json!(link);
    Ok(Json(value))
}
// intent: an approval mails the first admin invitation once, after commit. If that mail never arrives or the
// invitation expires, the new school has no admin, and only an admin can resend (code review 16 Dec 2026, M2).
// The operator reissues it here: any open invitation for the contact is revoked, a fresh one is issued
// in one transaction, mailed after commit, and the link comes back so the operator can hand it over directly.
// Refused once the school has a real admin: that admin invites from the console instead.
// status: done | confidence: medium (tests in apps/api/tests/saas.rs)
pub async fn reissue(
    State(s): State<AppState>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<Json<Value>> {
    let operator = saas::operator(&s, &h).await?;
    let secret = s
        .config
        .secret
        .as_deref()
        .ok_or(Error("core_unavailable"))?;
    let mut tx = s.pool()?.begin().await?;
    let req = sqlx::query("SELECT name,contact_email,status,institution_id FROM product.institution_requests WHERE id=$1 FOR UPDATE")
        .bind(id).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    let institution: Option<Uuid> = req.try_get("institution_id")?;
    let (Some(institution), "approved") =
        (institution, req.try_get::<String, _>("status")?.as_str())
    else {
        return Err(Error("conflict"));
    };
    let (name, contact): (String, String) = (req.try_get("name")?, req.try_get("contact_email")?);
    // Lock the institution so a redemption racing this reissue is seen before the admin check.
    sqlx::query("SELECT 1 FROM product.institutions WHERE id=$1 FOR UPDATE")
        .bind(institution)
        .execute(&mut *tx)
        .await?;
    let has_admin: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM product.memberships WHERE institution_id=$1 AND role='admin' AND revoked_at IS NULL AND user_id NOT LIKE 'operator:%')")
        .bind(institution).fetch_one(&mut *tx).await?;
    if has_admin {
        return Err(Error("conflict"));
    }
    let email_hash = saas::email_hash(&contact, secret)?;
    let revoked = sqlx::query("UPDATE product.invitations SET revoked_at=now() WHERE institution_id=$1 AND email_hash=$2 AND redeemed_at IS NULL AND revoked_at IS NULL RETURNING id")
        .bind(institution).bind(&email_hash).fetch_all(&mut *tx).await?;
    for row in revoked {
        let old: Uuid = row.try_get("id")?;
        saas::audit(
            &mut tx,
            Some(institution),
            &operator.user_id,
            "invitation_revoked",
            &old.to_string(),
        )
        .await?;
    }
    let token = saas::new_token();
    let invitation = Uuid::new_v4();
    let expires_at: DateTime<Utc> = sqlx::query_scalar("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,email,issued_by_operator) VALUES($1,$2,$3,$4,'admin',now()+make_interval(hours=>$5),$6,$7,true) RETURNING expires_at")
        .bind(invitation).bind(institution).bind(saas::token_hash(&token)).bind(&email_hash)
        .bind(ADMIN_INVITATION_HOURS).bind(&operator.user_id).bind(&contact).fetch_one(&mut *tx).await?;
    saas::audit(
        &mut tx,
        Some(institution),
        &operator.user_id,
        "invitation_created",
        &invitation.to_string(),
    )
    .await?;
    tx.commit().await?;
    let link = saas::link(&s.config.origin, &token);
    let emailed = crate::directory::send_invitation(
        &s,
        &crate::directory::Mail {
            email: &contact,
            link: &link,
            institution_name: &name,
            role: "admin",
            expires_at,
        },
    )
    .await;
    Ok(Json(json!({ "emailed": emailed, "link": link })))
}
async fn fetch(tx: &mut sqlx::PgConnection, id: Uuid) -> Result<Value> {
    Ok(sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {REQUEST_JSON} FROM product.institution_requests r WHERE r.id=$1"
    )))
    .bind(id)
    .fetch_one(&mut *tx)
    .await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn slugs_fold_vietnamese_and_respect_the_contract_shape() {
        assert_eq!(
            slugify("Trường Đại học Quốc tế (HCMIU)"),
            "truong-dai-hoc-quoc-te-hcmiu"
        );
        assert_eq!(
            slugify("  --Example   University--  "),
            "example-university"
        );
        assert_eq!(slugify(&"a".repeat(80)).len(), 40);
        assert_eq!(slugify("!!!"), "");
        for ok in ["hcmiu", "a", "ex-ample-1"] {
            assert!(valid_slug(ok), "{ok}");
        }
        for bad in ["", "-a", "a-", "A", "a_b", "personal-x", &"a".repeat(41)] {
            assert!(!valid_slug(bad), "{bad}");
        }
    }
}
