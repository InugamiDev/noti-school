// intent: shared pieces of the self-serve SaaS surface (frozen 2026-11-24): school-only admin guard,
// platform-operator guard, address/domain validation, invitation secrets and the append-only audit trail.
// status: done | next: none | confidence: high
use crate::{
    AppState, auth,
    error::{Error, Result},
};
use axum::http::HeaderMap;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use uuid::Uuid;

// Public mailbox providers can never own an institution email domain (exact or subdomain).
const WEBMAIL: [&str; 24] = [
    "gmail.com",
    "googlemail.com",
    "outlook.com",
    "hotmail.com",
    "live.com",
    "msn.com",
    "yahoo.com",
    "ymail.com",
    "icloud.com",
    "me.com",
    "mac.com",
    "proton.me",
    "protonmail.com",
    "pm.me",
    "aol.com",
    "gmx.com",
    "mail.com",
    "zoho.com",
    "yandex.com",
    "qq.com",
    "163.com",
    "126.com",
    "tutanota.com",
    "fastmail.com",
];
pub fn is_webmail(domain: &str) -> bool {
    WEBMAIL
        .iter()
        .any(|w| domain == *w || domain.ends_with(&format!(".{w}")))
}

// Lowercase DNS name with at least two labels, each 1..63 of [a-z0-9-] not starting/ending with '-'
// (the same shape as migrations/0008_saas.sql and the contract's emailDomain).
pub fn domain(raw: &str) -> Result<String> {
    let d = raw.trim().to_lowercase();
    let label = |l: &str| {
        (1..=63).contains(&l.len())
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    // A numeric last label would make this an IPv4 literal, never an organization's domain.
    let numeric_tld = d
        .rsplit('.')
        .next()
        .is_some_and(|t| t.bytes().all(|b| b.is_ascii_digit()));
    if d.len() > 253 || d.split('.').count() < 2 || numeric_tld || !d.split('.').all(label) {
        return Err(Error("invalid_request"));
    }
    Ok(d)
}
// Trimmed, lowercased address that is syntactically plausible for mail delivery. Not a deliverability
// check: control characters, whitespace and header-injection characters are what matter here.
pub fn email(raw: &str) -> Result<String> {
    let e = raw.trim().to_lowercase();
    let (local, host) = e.split_once('@').ok_or(Error("invalid_request"))?;
    let local_ok = !local.is_empty()
        && local.len() <= 64
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !local.contains("..")
        && local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._'+-".contains(&b));
    let tld_ok = host
        .rsplit('.')
        .next()
        .is_some_and(|t| t.len() >= 2 && t.bytes().any(|b| b.is_ascii_alphabetic()));
    if e.len() > 254 || !local_ok || !tld_ok || domain(host)? != host {
        return Err(Error("invalid_request"));
    }
    Ok(e)
}
pub fn domain_of(email: &str) -> &str {
    email.rsplit_once('@').map_or("", |(_, d)| d)
}

// 244 random bits from two v4 UUIDs, hex: URL-safe, no extra dependency.
pub fn new_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}
pub fn token_hash(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}
pub fn email_hash(email: &str, secret: &str) -> Result<String> {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).map_err(crate::error::invalid)?;
    mac.update(email.trim().to_lowercase().as_bytes());
    Ok(format!("{:x}", mac.finalize().into_bytes()))
}
pub fn link(origin: &str, token: &str) -> String {
    format!("{origin}/#/auth?invitation={token}")
}

// Admin of a SCHOOL institution. Non-members and personal spaces are 404, students 403. The kind gate
// is SQL, so a personal space can never invite, hold domains or list members.
pub async fn school_admin(s: &AppState, h: &HeaderMap, institution: Uuid) -> Result<auth::Session> {
    let user = auth::member(s, h, institution, true).await?;
    let school: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM product.institutions WHERE id=$1 AND kind='school')",
    )
    .bind(institution)
    .fetch_one(s.pool()?)
    .await?;
    if !school {
        return Err(Error("not_found"));
    }
    Ok(user)
}
pub async fn is_operator(s: &AppState, user: &str) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM product.platform_operators WHERE user_id=$1)",
    )
    .bind(user)
    .fetch_one(s.pool()?)
    .await?)
}
// Platform operator (people who run noti.school). Everyone else signed in gets 403.
pub async fn operator(s: &AppState, h: &HeaderMap) -> Result<auth::Session> {
    let user = auth::session(s, h).await?;
    if !is_operator(s, &user.user_id).await? {
        return Err(Error("forbidden"));
    }
    Ok(user)
}

// Append-only access trail. Subjects are ids or domains, never addresses or free text.
pub async fn audit(
    tx: &mut sqlx::PgConnection,
    institution: Option<Uuid>,
    actor: &str,
    action: &str,
    subject: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO product.audit_events(institution_id,actor,action,subject) VALUES($1,$2,$3,$4)",
    )
    .bind(institution)
    .bind(actor)
    .bind(action)
    .bind(subject)
    .execute(&mut *tx)
    .await?;
    Ok(())
}

// InvitationSummary for alias `i`; state is computed, never stored.
pub const INVITATION_JSON: &str = "jsonb_build_object('id',i.id,'email',i.email,'role',i.role,'created_at',coalesce(i.created_at,i.expires_at),'expires_at',i.expires_at,'redeemed_at',i.redeemed_at,'revoked_at',i.revoked_at,'state',CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked' WHEN i.redeemed_at IS NOT NULL THEN 'redeemed' WHEN i.expires_at<=now() THEN 'expired' ELSE 'pending' END)";

// Page of (json, text sort key) rows ordered ascending by that key; the cursor carries the last key.
pub fn key_page(
    mut rows: Vec<(serde_json::Value, String)>,
    limit: i64,
    scope: &str,
    secret: &str,
) -> Result<axum::Json<serde_json::Value>> {
    let more = rows.len() > limit as usize;
    rows.truncate(limit as usize);
    let cursor = match (more, rows.last()) {
        (true, Some((_, last))) => Some(crate::pagination::encode_key(scope, last, secret)),
        _ => None,
    };
    let items: Vec<_> = rows.into_iter().map(|(v, _)| v).collect();
    Ok(axum::Json(
        serde_json::json!({"items":items,"next_cursor":cursor}),
    ))
}
// Signing key for list cursors; lists need the internal secret like every other cursor.
pub fn cursor_key(s: &AppState) -> Result<&str> {
    s.config.secret.as_deref().ok_or(Error("core_unavailable"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webmail_is_refused_with_subdomains_but_universities_pass() {
        for d in [
            "gmail.com",
            "outlook.com",
            "yahoo.com",
            "hotmail.com",
            "icloud.com",
            "proton.me",
            "mail.gmail.com",
        ] {
            assert!(is_webmail(d), "{d}");
        }
        for d in [
            "hcmiu.edu.vn",
            "example.edu",
            "notgmail.com",
            "gmail.com.example.edu",
        ] {
            assert!(!is_webmail(d), "{d}");
        }
    }
    #[test]
    fn addresses_and_domains_are_normalized_or_refused() {
        assert_eq!(
            email("  Student@Example.EDU ").unwrap(),
            "student@example.edu"
        );
        assert_eq!(domain(" Example.EDU.vn ").unwrap(), "example.edu.vn");
        for bad in [
            "",
            "a@b",
            "@example.edu",
            "a b@example.edu",
            "a@exa mple.edu",
            "a\r\nbcc:x@example.edu",
            "a@@example.edu",
            "a@-x.edu",
            "a..b@example.edu",
            "a@example.123",
            &format!("{}@example.edu", "a".repeat(65)),
        ] {
            assert!(email(bad).is_err(), "{bad:?}");
        }
        for bad in [
            "localhost",
            "a_b.edu",
            "-a.edu",
            "a .edu",
            "",
            "192.168.1.1.",
            "192.168.1.1",
        ] {
            assert!(domain(bad).is_err(), "{bad:?}");
        }
        assert_eq!(domain_of("a@b.edu"), "b.edu");
    }
    #[test]
    fn tokens_are_long_unique_and_hash_stably() {
        let (a, b) = (new_token(), new_token());
        assert_eq!((a.len(), a == b), (64, false));
        assert_eq!(token_hash("x").len(), 64);
        let secret = "s".repeat(32);
        assert_eq!(
            email_hash("A@B.EDU", &secret).unwrap(),
            email_hash(" a@b.edu", &secret).unwrap()
        );
        assert_eq!(
            link("https://noti.school", "t"),
            "https://noti.school/#/auth?invitation=t"
        );
    }
}
