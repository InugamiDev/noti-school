// intent: institution admins list members and change a role or revoke access. Emails and names come
// from identity (UserLookup); the API stores neither. A member can never change themselves, and the
// last active admin can never be demoted or revoked (institution row locked before counting).
// status: done | next: none | confidence: high
use crate::{
    AppState,
    error::{Error, Result},
    pagination::Page,
    saas,
};
use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::Row;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    role: Option<String>,
    revoked: Option<bool>,
}

fn member(row: &sqlx::postgres::PgRow, found: Option<&crate::directory::Found>) -> Result<Value> {
    Ok(json!({"user_id":row.try_get::<String,_>("user_id")?,
        "email":found.map(|f| f.email.as_str()),"name":found.and_then(|f| f.name.as_deref()),
        "role":row.try_get::<String,_>("role")?,"revoked":row.try_get::<bool,_>("revoked")?}))
}

pub async fn list(
    State(s): State<AppState>,
    Path(i): Path<Uuid>,
    h: HeaderMap,
    Query(p): Query<Page>,
) -> Result<Json<Value>> {
    let u = saas::school_admin(&s, &h, i).await?;
    let scope = format!("members:{i}:{}", u.user_id);
    let secret = saas::cursor_key(&s)?;
    let after = p.decode_key(&scope, secret)?;
    let n = p.limit()?;
    // Operator-issued bootstrap principals are not people and never listed.
    let rows = sqlx::query("SELECT m.user_id,m.role,m.revoked_at IS NOT NULL AS revoked FROM product.memberships m WHERE m.institution_id=$1 AND m.user_id NOT LIKE 'operator:%' AND m.user_id COLLATE \"C\">$2 ORDER BY m.user_id COLLATE \"C\" LIMIT $3")
        .bind(i).bind(&after).bind(n + 1).fetch_all(s.pool()?).await?;
    let ids: Vec<String> = rows
        .iter()
        .take(n as usize)
        .map(|r| r.try_get("user_id"))
        .collect::<std::result::Result<_, _>>()?;
    // Identity being down degrades to unnamed rows rather than hiding the member list.
    let found = crate::directory::lookup_by_id(&s, &ids)
        .await
        .unwrap_or_default();
    let items = rows
        .iter()
        .map(|r| {
            let id: String = r.try_get("user_id")?;
            Ok((member(r, found.get(&id))?, id))
        })
        .collect::<Result<Vec<_>>>()?;
    saas::key_page(items, n, &scope, secret)
}

pub async fn update(
    State(s): State<AppState>,
    Path((i, target)): Path<(Uuid, String)>,
    h: HeaderMap,
    Json(b): Json<Update>,
) -> Result<Json<Value>> {
    let actor = saas::school_admin(&s, &h, i).await?;
    if b.role.is_none() && b.revoked.is_none()
        || b.revoked == Some(false)
        || b.role
            .as_deref()
            .is_some_and(|r| !["student", "admin"].contains(&r))
        || target.is_empty()
        || target.len() > 512
    {
        return Err(Error("invalid_request"));
    }
    if target == actor.user_id {
        return Err(Error("forbidden"));
    }
    let mut tx = s.pool()?.begin().await?;
    // Serializes every admin change in this institution, so the admin count below cannot race.
    sqlx::query_scalar::<_, Uuid>(
        "SELECT id FROM product.institutions WHERE id=$1 AND kind='school' FOR UPDATE",
    )
    .bind(i)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error("not_found"))?;
    let actor_active: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM product.memberships WHERE institution_id=$1 AND user_id=$2 AND role='admin' AND revoked_at IS NULL)")
        .bind(i).bind(&actor.user_id).fetch_one(&mut *tx).await?;
    if !actor_active {
        return Err(Error("not_found"));
    }
    let row = sqlx::query("SELECT role,revoked_at IS NOT NULL AS revoked FROM product.memberships WHERE institution_id=$1 AND user_id=$2 AND user_id NOT LIKE 'operator:%' FOR UPDATE")
        .bind(i).bind(&target).fetch_optional(&mut *tx).await?.ok_or(Error("not_found"))?;
    let (role, revoked): (String, bool) = (row.try_get("role")?, row.try_get("revoked")?);
    let wanted = b.role.clone().unwrap_or_else(|| role.clone());
    // A revoked membership is never restored or edited; repeating a revoke is a no-op.
    if revoked && (b.revoked != Some(true) || wanted != role) {
        return Err(Error("conflict"));
    }
    if !revoked {
        let leaves_admin = role == "admin" && (wanted == "student" || b.revoked == Some(true));
        if leaves_admin {
            let others: i64 = sqlx::query_scalar("SELECT count(*) FROM product.memberships WHERE institution_id=$1 AND role='admin' AND revoked_at IS NULL AND user_id<>$2 AND user_id NOT LIKE 'operator:%'")
                .bind(i).bind(&target).fetch_one(&mut *tx).await?;
            if others < 1 {
                return Err(Error("conflict"));
            }
        }
        sqlx::query("UPDATE product.memberships SET role=$3,revoked_at=CASE WHEN $4 THEN now() ELSE revoked_at END WHERE institution_id=$1 AND user_id=$2")
            .bind(i).bind(&target).bind(&wanted).bind(b.revoked == Some(true)).execute(&mut *tx).await?;
        if wanted != role {
            let action = if wanted == "admin" {
                "member_promoted"
            } else {
                "member_demoted"
            };
            saas::audit(&mut tx, Some(i), &actor.user_id, action, &target).await?;
        }
        if b.revoked == Some(true) {
            saas::audit(&mut tx, Some(i), &actor.user_id, "member_removed", &target).await?;
        }
    }
    let row = sqlx::query("SELECT user_id,role,revoked_at IS NOT NULL AS revoked FROM product.memberships WHERE institution_id=$1 AND user_id=$2")
        .bind(i).bind(&target).fetch_one(&mut *tx).await?;
    tx.commit().await?;
    let found = crate::directory::lookup_by_id(&s, std::slice::from_ref(&target))
        .await
        .unwrap_or_default();
    Ok(Json(member(&row, found.get(&target))?))
}
