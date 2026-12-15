// intent: the API's only outbound calls to the identity service for the SaaS surface: user lookup
// (member lists, invitation preview) and invitation mail. Both use the internal bearer secret, the
// configured loopback identity URL, no redirects, no proxies and no automatic retries.
// status: done | next: none | confidence: high
use crate::{
    AppState,
    error::{Error, Result},
};
use axum::http::StatusCode;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::json;
use std::{collections::HashMap, time::Duration};

#[derive(Deserialize)]
pub struct Found {
    pub user_id: String,
    pub email: String,
    pub name: Option<String>,
}
#[derive(Deserialize)]
struct Lookup {
    users: Vec<Found>,
}

// Identity lookup by user id and/or lowercase email (at most 100 of each). Failures surface as
// core_unavailable; callers decide whether to degrade.
pub async fn lookup(s: &AppState, user_ids: &[String], emails: &[String]) -> Result<Vec<Found>> {
    if user_ids.is_empty() && emails.is_empty() {
        return Ok(vec![]);
    }
    if user_ids.len() > 100 || emails.len() > 100 {
        return Err(Error("invalid_request"));
    }
    let secret = s
        .config
        .secret
        .as_deref()
        .ok_or(Error("core_unavailable"))?;
    let response = s
        .identity
        .post(format!("{}/internal/users/lookup", s.config.auth_url))
        .bearer_auth(secret)
        .json(&json!({"user_ids":user_ids,"emails":emails}))
        .send()
        .await
        .map_err(|_| Error("core_unavailable"))?;
    if response.status() != StatusCode::OK {
        return Err(Error("core_unavailable"));
    }
    let bytes = crate::http::limited_body(response, 64 * 1024).await?;
    let found: Lookup = serde_json::from_slice(&bytes).map_err(|_| Error("core_unavailable"))?;
    if found.users.len() > 100 {
        return Err(Error("core_unavailable"));
    }
    Ok(found.users)
}
pub async fn lookup_by_id(s: &AppState, user_ids: &[String]) -> Result<HashMap<String, Found>> {
    Ok(lookup(s, user_ids, &[])
        .await?
        .into_iter()
        .map(|u| (u.user_id.clone(), u))
        .collect())
}

pub struct Mail<'a> {
    pub email: &'a str,
    pub link: &'a str,
    pub institution_name: &'a str,
    pub role: &'a str,
    pub expires_at: DateTime<Utc>,
}
// True only when identity accepted the message (202). Callers report `emailed` honestly: SMTP
// delivery itself is never claimed. Identity bounds one send at 20 s (VinaHost needs ~9 s for TLS plus
// the DATA reply); this 25 s allowance sits above it and below the 30 s request limit. Only a failed
// connection is retried (identity restarting): a timeout may already have sent the mail, and a second
// attempt would mail it twice (council, 16 Dec 2026).
const INVITATION_MAIL_TIMEOUT: Duration = Duration::from_secs(25);
pub async fn send_invitation(s: &AppState, mail: &Mail<'_>) -> bool {
    let Some(secret) = s.config.secret.as_deref() else {
        return false;
    };
    for attempt in 0..2 {
        let sent = s
            .identity
            .post(format!("{}/internal/mail/invitation", s.config.auth_url))
            .bearer_auth(secret)
            .timeout(INVITATION_MAIL_TIMEOUT)
            .json(&json!({"email":mail.email,"link":mail.link,"institution_name":mail.institution_name,
                "role":mail.role,"expires_at":mail.expires_at.to_rfc3339(),"language":"en"}))
            .send()
            .await;
        match sent {
            Ok(r) if r.status() == StatusCode::ACCEPTED => return true,
            // 503 means mail is not configured or its circuit is open: retrying cannot help.
            Ok(_) => return false,
            Err(e) if attempt == 0 && e.is_connect() => {
                tokio::time::sleep(Duration::from_millis(300)).await
            }
            Err(_) => return false,
        }
    }
    false
}
