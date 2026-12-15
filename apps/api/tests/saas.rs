// intent: PostgreSQL integration tests (identity mocked over loopback HTTP) for the self-serve SaaS
// surface frozen 2026-11-24: schema constraints and runtime grants, invitation lifecycle, member
// administration and the last-admin guard, email domains, domain sign-up, institution requests and
// approval atomicity, per-visitor rate limits, operator flag and capabilities.
// status: done | next: none | confidence: high
// Run (separately enabled; disposable database only):
//   NODE_ENV=test NOTI_SAAS_DATABASE_URL=postgresql://noti_school_api:…@127.0.0.1:<port>/noti_school_test_api_saas
//   NOTI_SAAS_MIGRATION_URL=postgresql://noti_school_migrator:…  cargo test -p noti-school-api --test saas -- --ignored --test-threads=1
mod saas_support;
use axum::http::StatusCode;
use saas_support::*;
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;

const IGNORE: &str = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)";
fn code(e: sqlx::Error) -> String {
    e.as_database_error()
        .and_then(|d| d.code())
        .map(|c| c.to_string())
        .unwrap_or_default()
}
fn token(link: &Value) -> String {
    link.as_str()
        .unwrap()
        .split("invitation=")
        .nth(1)
        .unwrap()
        .to_owned()
}
fn mock_user(mock: &Shared, id: &str, email: &str, name: Option<&str>) {
    mock.lock()
        .unwrap()
        .users
        .insert(id.to_owned(), (email.to_owned(), name.map(str::to_owned)));
}
async fn count(db: &PgPool, sql: &str, bind: &str) -> i64 {
    sqlx::query_scalar(sqlx::AssertSqlSafe(sql.to_owned()))
        .bind(bind)
        .fetch_one(db)
        .await
        .unwrap()
}
async fn audit(db: &PgPool, action: &str, subject: &str) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM product.audit_events WHERE action=$1 AND subject=$2")
        .bind(action)
        .bind(subject)
        .fetch_one(db)
        .await
        .unwrap()
}
fn redeem_body(token: &str, email: &str, user: &str) -> Value {
    json!({"token":token,"email":email,"user_id":user,"email_verified":true})
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn schema_constraints_and_runtime_grants() {
    let _ = IGNORE;
    let _gate = GATE.lock().await;
    let (db, mig) = (
        pool("NOTI_SAAS_DATABASE_URL").await,
        pool("NOTI_SAAS_MIGRATION_URL").await,
    );
    let t = tag();
    let request = |id: Uuid, domain: String, contact: String| {
        let db = db.clone();
        async move {
            sqlx::query("INSERT INTO product.institution_requests(id,name,website,email_domain,contact_name,contact_email) VALUES($1,'Synthetic','https://example.edu',$2,'Contact',$3)")
                .bind(id).bind(domain).bind(contact).execute(&db).await
        }
    };
    // The contact must sit at the claimed domain (or below it).
    let wrong = request(
        Uuid::new_v4(),
        format!("{t}.example.edu"),
        format!("dean@{t}.example.org"),
    )
    .await
    .unwrap_err();
    assert_eq!(code(wrong), "23514", "contact not at domain");
    let gmail = request(
        Uuid::new_v4(),
        format!("{t}.example.edu"),
        "dean@gmail.com".into(),
    )
    .await
    .unwrap_err();
    assert_eq!(code(gmail), "23514");
    let first = Uuid::new_v4();
    request(
        first,
        format!("sub.{t}.example.edu"),
        format!("a@sub.{t}.example.edu"),
    )
    .await
    .unwrap();
    // One open request per domain and per contact.
    let same_domain = request(
        Uuid::new_v4(),
        format!("sub.{t}.example.edu"),
        format!("b@sub.{t}.example.edu"),
    )
    .await
    .unwrap_err();
    assert_eq!(code(same_domain), "23505", "pending-domain uniqueness");
    let same_contact = request(
        Uuid::new_v4(),
        format!("{t}.example.edu"),
        format!("a@sub.{t}.example.edu"),
    )
    .await
    .unwrap_err();
    assert_eq!(code(same_contact), "23505", "pending-contact uniqueness");
    sqlx::query("UPDATE product.institution_requests SET status='rejected',decided_by='synthetic',decided_at=now() WHERE id=$1").bind(first).execute(&db).await.unwrap();
    request(
        Uuid::new_v4(),
        format!("sub.{t}.example.edu"),
        format!("a@sub.{t}.example.edu"),
    )
    .await
    .expect("decided requests do not block");
    let half = sqlx::query("UPDATE product.institution_requests SET status='rejected' WHERE id=$1")
        .bind(first)
        .execute(&db)
        .await;
    assert!(half.is_ok(), "an already decided row may keep its decision");
    let bad_state =
        sqlx::query("UPDATE product.institution_requests SET status='approved' WHERE id=$1")
            .bind(first)
            .execute(&db)
            .await
            .unwrap_err();
    assert_eq!(code(bad_state), "23514", "approved requires an institution");

    let (inst, other) = (school(&db, &t).await, school(&db, &t).await);
    // Revoked and redeemed are mutually exclusive.
    let both = sqlx::query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,revoked_at,redeemed_at,redeemed_by) VALUES($1,$2,$3,$4,'student',now()+interval '1 day','synthetic',now(),now(),'u')")
        .bind(Uuid::new_v4()).bind(inst).bind(format!("{t}{}", "a".repeat(52))).bind("b".repeat(64)).execute(&db).await.unwrap_err();
    assert_eq!(code(both), "23514", "revoked+redeemed");
    let upper = sqlx::query("INSERT INTO product.invitations(id,institution_id,token_hash,email_hash,role,expires_at,created_by,email) VALUES($1,$2,$3,$4,'student',now()+interval '1 day','synthetic','Upper@Example.edu')")
        .bind(Uuid::new_v4()).bind(inst).bind(format!("{t}{}", "c".repeat(52))).bind("b".repeat(64)).execute(&db).await.unwrap_err();
    assert_eq!(code(upper), "23514", "stored address is lowercase");

    // A domain belongs to one institution; verification columns move together.
    let domain = format!("{t}.owned.example.edu");
    sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by) VALUES($1,$2,'synthetic')").bind(inst).bind(&domain).execute(&db).await.unwrap();
    let taken = sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by) VALUES($1,$2,'synthetic')").bind(other).bind(&domain).execute(&db).await.unwrap_err();
    assert_eq!(code(taken), "23505");
    let half_verified = sqlx::query(
        "UPDATE product.institution_email_domains SET verified_at=now() WHERE domain=$1",
    )
    .bind(&domain)
    .execute(&db)
    .await
    .unwrap_err();
    assert_eq!(code(half_verified), "23514");
    let shape = sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by) VALUES($1,'Not_A_Domain','synthetic')").bind(other).execute(&db).await.unwrap_err();
    assert_eq!(code(shape), "23514");

    // Runtime grants: reads operators, appends audit, cannot grant operators or rewrite history.
    sqlx::query("SELECT count(*) FROM product.platform_operators")
        .fetch_one(&db)
        .await
        .unwrap();
    let grant = sqlx::query("INSERT INTO product.platform_operators(user_id,granted_by) VALUES('synthetic-x','synthetic')").execute(&db).await.unwrap_err();
    assert_eq!(code(grant), "42501", "runtime cannot grant operators");
    let edit = sqlx::query("UPDATE product.platform_operators SET granted_by='x'")
        .execute(&db)
        .await
        .unwrap_err();
    assert_eq!(code(edit), "42501");
    sqlx::query("INSERT INTO product.audit_events(institution_id,actor,action,subject) VALUES($1,'synthetic','grant_test',$2)").bind(inst).bind(&t).execute(&db).await.unwrap();
    for sql in [
        "UPDATE product.audit_events SET actor='x'",
        "DELETE FROM product.audit_events",
    ] {
        assert_eq!(
            code(sqlx::query(sql).execute(&db).await.unwrap_err()),
            "42501",
            "{sql}"
        );
    }
    let bad_action = sqlx::query("INSERT INTO product.audit_events(actor,action,subject) VALUES('synthetic','Bad Action!','x')").execute(&db).await.unwrap_err();
    assert_eq!(code(bad_action), "23514");
    assert_eq!(
        code(
            sqlx::query("SELECT * FROM product.schema_migrations")
                .execute(&db)
                .await
                .unwrap_err()
        ),
        "42501"
    );
    // The migration role owns operator grants.
    operator(&mig, &format!("synthetic-grant-{t}")).await;
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn invitation_lifecycle_preview_rotation_revocation_and_redemption() {
    let _gate = GATE.lock().await;
    let (db, mig) = (
        pool("NOTI_SAAS_DATABASE_URL").await,
        pool("NOTI_SAAS_MIGRATION_URL").await,
    );
    let mock = identity_mock().await;
    let t = tag();
    let (inst, elsewhere) = (school(&db, &t).await, school(&db, &t).await);
    let (admin, student, outsider) = (format!("adm-{t}"), format!("stu-{t}"), format!("out-{t}"));
    member(&db, inst, &admin, "admin").await;
    member(&db, inst, &student, "student").await;
    member(&db, elsewhere, &outsider, "admin").await;
    let api = Api::new(&[]);
    let base = format!("/api/v1/institutions/{inst}/invitations");
    let body = json!({"email":"New.Student@Example.EDU","role":"student"});

    // Authorization: anonymous 401, student 403, another institution's admin 404.
    assert_eq!(
        api.call("POST", &base, None, Some(body.clone())).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        api.call("POST", &base, Some(&student), Some(body.clone()))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("POST", &base, Some(&outsider), Some(body.clone()))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call("GET", &base, Some(&student), None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("GET", &base, Some(&outsider), None).await.0,
        StatusCode::NOT_FOUND
    );

    // Create: lowercase address, hashed token, link once, mail through identity.
    let (status, created) = api
        .call("POST", &base, Some(&admin), Some(body.clone()))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let link = created["link"].as_str().unwrap().to_owned();
    assert!(
        link.starts_with("http://localhost:3000/#/auth?invitation="),
        "{link}"
    );
    assert_eq!(
        (
            created["emailed"].clone(),
            created["invitation"]["state"].clone(),
            created["invitation"]["email"].clone()
        ),
        (
            json!(true),
            json!("pending"),
            json!("new.student@example.edu")
        )
    );
    let first = token(&created["link"]);
    let id: Uuid = created["invitation"]["id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let stored = sqlx::query("SELECT email,email_hash,token_hash=encode(sha256($2::bytea),'hex') AS hashed,token_hash<>$3 AS not_plain,issued_by_operator,created_by FROM product.invitations WHERE id=$1")
        .bind(id).bind(first.as_bytes()).bind(&first).fetch_one(&db).await.unwrap();
    assert_eq!(stored.get::<String, _>("email"), "new.student@example.edu");
    assert!(
        stored.get::<bool, _>("hashed")
            && stored.get::<bool, _>("not_plain")
            && !stored.get::<bool, _>("issued_by_operator")
    );
    assert_eq!(stored.get::<String, _>("email_hash").len(), 64);
    assert_eq!(stored.get::<String, _>("created_by"), admin);
    {
        let sent = mock.lock().unwrap();
        assert_eq!(sent.mail.len(), 1);
        assert_eq!(
            (
                sent.mail[0]["email"].clone(),
                sent.mail[0]["link"].clone(),
                sent.mail[0]["role"].clone()
            ),
            (
                json!("new.student@example.edu"),
                json!(link),
                json!("student")
            )
        );
        assert_eq!(
            sent.mail[0]["institution_name"],
            format!("Synthetic University {t}")
        );
    }
    assert_eq!(audit(&db, "invitation_created", &id.to_string()).await, 1);
    // One open invitation per address.
    assert_eq!(
        api.call("POST", &base, Some(&admin), Some(body.clone()))
            .await
            .0,
        StatusCode::CONFLICT
    );
    for bad in [
        json!({"email":"not-an-email","role":"student"}),
        json!({"email":"a@example.edu","role":"owner"}),
        json!({"email":"a@example.edu","role":"student","expires_hours":0}),
        json!({"email":"a@example.edu","role":"student","expires_hours":169}),
        json!({"email":"a@example.edu","role":"student","extra":1}),
    ] {
        assert_eq!(
            api.call("POST", &base, Some(&admin), Some(bad)).await.0,
            StatusCode::BAD_REQUEST
        );
    }

    // Preview: public, shows the locked address; account_exists comes from identity.
    let preview = |tok: &str| {
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":tok})),
        )
    };
    let (status, p) = preview(&first).await;
    assert_eq!(status, StatusCode::OK, "{p}");
    assert_eq!(
        (
            p["email"].clone(),
            p["role"].clone(),
            p["account_exists"].clone()
        ),
        (
            json!("new.student@example.edu"),
            json!("student"),
            json!(false)
        )
    );
    assert_eq!(p["institution_name"], format!("Synthetic University {t}"));
    mock_user(
        &mock,
        &format!("existing-{t}"),
        "new.student@example.edu",
        Some("Existing"),
    );
    assert_eq!(preview(&first).await.1["account_exists"], json!(true));
    mock.lock().unwrap().lookup_fails = true;
    assert_eq!(
        preview(&first).await.0,
        StatusCode::SERVICE_UNAVAILABLE,
        "no guess when identity is down"
    );
    mock.lock().unwrap().lookup_fails = false;
    assert_eq!(preview("unknown-token").await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":"x","extra":1}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );

    // List shows state without tokens.
    let (status, list) = api.call("GET", &base, Some(&admin), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        (
            list["items"][0]["state"].clone(),
            list["items"].as_array().unwrap().len()
        ),
        (json!("pending"), 1)
    );
    assert!(!list.to_string().contains(&first));

    // Resend rotates the token and returns the new link; the old link stops working.
    let (status, resent) = api
        .call("POST", &format!("{base}/{id}/resend"), Some(&admin), None)
        .await;
    assert_eq!(
        (status, resent["emailed"].clone()),
        (StatusCode::OK, json!(true)),
        "{resent}"
    );
    let second = token(&resent["link"]);
    assert_ne!(first, second);
    assert_eq!(preview(&first).await.0, StatusCode::NOT_FOUND);
    assert_eq!(preview(&second).await.0, StatusCode::OK);
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":first,"email":"new.student@example.edu"})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":second,"email":"New.Student@example.edu"})
        )
        .await,
        (StatusCode::OK, json!({"valid":true}))
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":second,"email":"someone.else@example.edu"})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(mock.lock().unwrap().mail.len(), 2);
    assert_eq!(audit(&db, "invitation_resent", &id.to_string()).await, 1);
    assert_eq!(
        api.call(
            "POST",
            &format!("{base}/{id}/resend"),
            Some(&outsider),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call("POST", &format!("{base}/{id}/resend"), Some(&student), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );

    // Revocation: link dead everywhere, address erased, idempotent.
    let (status, revoked) = api
        .call("POST", &format!("{base}/{id}/revoke"), Some(&admin), None)
        .await;
    assert_eq!(
        (status, revoked["state"].clone(), revoked["email"].clone()),
        (StatusCode::OK, json!("revoked"), Value::Null),
        "{revoked}"
    );
    assert_eq!(preview(&second).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":second,"email":"new.student@example.edu"})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/redeem",
            redeem_body(&second, "new.student@example.edu", "invitee-1")
        )
        .await
        .0,
        StatusCode::FORBIDDEN,
        "revoked invitations are refused"
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.memberships WHERE user_id=$1",
            "invitee-1"
        )
        .await,
        0
    );
    assert!(
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT email FROM product.invitations WHERE id=$1"
        )
        .bind(id)
        .fetch_one(&db)
        .await
        .unwrap()
        .is_none()
    );
    assert_eq!(
        api.call("POST", &format!("{base}/{id}/revoke"), Some(&admin), None)
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        api.call("POST", &format!("{base}/{id}/resend"), Some(&admin), None)
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(audit(&db, "invitation_revoked", &id.to_string()).await, 1);

    // Redemption through the internal route creates a student via 'invitation' and erases the address.
    let (_, again) = api
        .call("POST", &base, Some(&admin), Some(body.clone()))
        .await;
    let tok = token(&again["link"]);
    let rid: Uuid = again["invitation"]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        api.internal(
            "/internal/invitations/redeem",
            redeem_body(&tok, "new.student@example.edu", "invitee-2")
        )
        .await,
        (
            StatusCode::OK,
            json!({"institution_id":inst,"role":"student"})
        )
    );
    let row = sqlx::query("SELECT m.via,m.created_at IS NOT NULL AS stamped,i.email,i.redeemed_by FROM product.memberships m,product.invitations i WHERE m.institution_id=$1 AND m.user_id='invitee-2' AND i.id=$2")
        .bind(inst).bind(rid).fetch_one(&db).await.unwrap();
    assert_eq!(
        (
            row.get::<String, _>("via"),
            row.get::<bool, _>("stamped"),
            row.get::<Option<String>, _>("email"),
            row.get::<String, _>("redeemed_by")
        ),
        ("invitation".to_owned(), true, None, "invitee-2".to_owned())
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/redeem",
            redeem_body(&tok, "new.student@example.edu", "invitee-3")
        )
        .await
        .0,
        StatusCode::FORBIDDEN,
        "single use"
    );
    assert_eq!(
        api.call("POST", &format!("{base}/{rid}/revoke"), Some(&admin), None)
            .await
            .0,
        StatusCode::CONFLICT,
        "redeemed cannot be revoked"
    );

    // Mail outage: still created, the admin gets the link and emailed=false.
    mock.lock().unwrap().mail_status = 503;
    let (status, down) = api
        .call(
            "POST",
            &base,
            Some(&admin),
            Some(json!({"email":"later@example.edu","role":"admin","expires_hours":24})),
        )
        .await;
    assert_eq!(
        (
            status,
            down["emailed"].clone(),
            down["invitation"]["role"].clone()
        ),
        (StatusCode::CREATED, json!(false), json!("admin"))
    );
    assert!(
        down["link"]
            .as_str()
            .unwrap()
            .contains("#/auth?invitation=")
    );
    mock.lock().unwrap().mail_status = 202;

    // Expired invitations are dead for preview and resend.
    let expired_id: Uuid = down["invitation"]["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("UPDATE product.invitations SET expires_at=now()-interval '1 minute' WHERE id=$1")
        .bind(expired_id)
        .execute(&mig)
        .await
        .unwrap();
    assert_eq!(
        preview(&token(&down["link"])).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call(
            "POST",
            &format!("{base}/{expired_id}/resend"),
            Some(&admin),
            None
        )
        .await
        .0,
        StatusCode::CONFLICT
    );

    // An invitation dies with its issuer's admin rights.
    let second_admin = format!("adm2-{t}");
    member(&db, inst, &second_admin, "admin").await;
    let (_, issued) = api
        .call(
            "POST",
            &base,
            Some(&second_admin),
            Some(json!({"email":"issued@example.edu","role":"student"})),
        )
        .await;
    let issued_token = token(&issued["link"]);
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":issued_token,"email":"issued@example.edu"})
        )
        .await
        .0,
        StatusCode::OK
    );
    sqlx::query(
        "UPDATE product.memberships SET revoked_at=now() WHERE institution_id=$1 AND user_id=$2",
    )
    .bind(inst)
    .bind(&second_admin)
    .execute(&db)
    .await
    .unwrap();
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":issued_token,"email":"issued@example.edu"})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(preview(&issued_token).await.0, StatusCode::NOT_FOUND);

    // Account deletion erases stored invitation addresses of the deleted issuer.
    let leaving = format!("leaving-{t}");
    member(&db, inst, &leaving, "admin").await;
    let (_, mine) = api
        .call(
            "POST",
            &base,
            Some(&leaving),
            Some(json!({"email":"kept@example.edu","role":"student"})),
        )
        .await;
    let mine_id: Uuid = mine["invitation"]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        api.internal("/internal/accounts/delete", json!({"user_id":leaving}))
            .await
            .0,
        StatusCode::OK
    );
    assert!(
        sqlx::query_scalar::<_, Option<String>>(
            "SELECT email FROM product.invitations WHERE id=$1"
        )
        .bind(mine_id)
        .fetch_one(&db)
        .await
        .unwrap()
        .is_none()
    );

    // Personal spaces never invite, list members or hold domains (404, not 403).
    let personal = Uuid::new_v4();
    let owner = format!("owner-{t}");
    sqlx::query("INSERT INTO product.institutions(id,slug,name,kind,owner_user_id) VALUES($1,$2,'Personal space','personal',$3)").bind(personal).bind(format!("personal-{personal}")).bind(&owner).execute(&db).await.unwrap();
    member(&db, personal, &owner, "admin").await;
    for (method, path, payload) in [
        (
            "GET",
            format!("/api/v1/institutions/{personal}/members"),
            None,
        ),
        (
            "GET",
            format!("/api/v1/institutions/{personal}/invitations"),
            None,
        ),
        (
            "POST",
            format!("/api/v1/institutions/{personal}/invitations"),
            Some(body.clone()),
        ),
        (
            "GET",
            format!("/api/v1/institutions/{personal}/email-domains"),
            None,
        ),
        (
            "POST",
            format!("/api/v1/institutions/{personal}/email-domains"),
            Some(json!({"domain":"mine.example.edu"})),
        ),
    ] {
        assert_eq!(
            api.call(method, &path, Some(&owner), payload).await.0,
            StatusCode::NOT_FOUND,
            "{method} {path}"
        );
    }
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn members_listing_updates_and_last_admin_guard() {
    let _gate = GATE.lock().await;
    let db = pool("NOTI_SAAS_DATABASE_URL").await;
    let mock = identity_mock().await;
    let t = tag();
    let (inst, elsewhere) = (school(&db, &t).await, school(&db, &t).await);
    let (a, b, s1, outsider) = (
        format!("m-a-{t}"),
        format!("m-b-{t}"),
        format!("m-s-{t}"),
        format!("m-o-{t}"),
    );
    for (user, role) in [(&a, "admin"), (&b, "admin"), (&s1, "student")] {
        member(&db, inst, user, role).await;
    }
    member(&db, elsewhere, &outsider, "admin").await;
    member(&db, inst, &format!("operator:{t}"), "admin").await;
    for (user, name) in [(&a, "Ada"), (&b, "Bea"), (&s1, "Stu")] {
        mock_user(&mock, user, &format!("{user}@example.edu"), Some(name));
    }
    let api = Api::new(&[]);
    let path = format!("/api/v1/institutions/{inst}/members");
    assert_eq!(
        api.call("GET", &path, Some(&s1), None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("GET", &path, Some(&outsider), None).await.0,
        StatusCode::NOT_FOUND
    );
    let (status, page) = api.call("GET", &path, Some(&a), None).await;
    assert_eq!(status, StatusCode::OK, "{page}");
    let items = page["items"].as_array().unwrap();
    assert_eq!(
        items.len(),
        3,
        "bootstrap principals are not people: {page}"
    );
    assert!(items.iter().any(|m| m["user_id"] == json!(a)
        && m["email"] == json!(format!("{a}@example.edu"))
        && m["name"] == json!("Ada")
        && m["role"] == json!("admin")
        && m["revoked"] == json!(false)));
    // Paging is signed and bound to the list.
    let (_, first) = api
        .call("GET", &format!("{path}?limit=2"), Some(&a), None)
        .await;
    let cursor = first["next_cursor"].as_str().unwrap().to_owned();
    let (_, rest) = api
        .call(
            "GET",
            &format!("{path}?limit=2&cursor={cursor}"),
            Some(&a),
            None,
        )
        .await;
    assert_eq!(
        (
            first["items"].as_array().unwrap().len(),
            rest["items"].as_array().unwrap().len(),
            rest["next_cursor"].clone()
        ),
        (2, 1, Value::Null)
    );
    assert_eq!(
        api.call(
            "GET",
            &format!("{path}?limit=2&cursor={cursor}x"),
            Some(&a),
            None
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        api.call("GET", &format!("{path}?limit=101"), Some(&a), None)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    mock.lock().unwrap().lookup_fails = true;
    let (status, degraded) = api.call("GET", &path, Some(&a), None).await;
    assert_eq!(
        (status, degraded["items"][0]["email"].clone()),
        (StatusCode::OK, Value::Null),
        "identity outage degrades to unnamed rows"
    );
    mock.lock().unwrap().lookup_fails = false;

    // Updates: never yourself, never garbage, role and revoke are audited.
    let one = |u: &str| format!("{path}/{u}");
    assert_eq!(
        api.call("PATCH", &one(&a), Some(&a), Some(json!({"role":"student"})))
            .await
            .0,
        StatusCode::FORBIDDEN,
        "cannot demote yourself"
    );
    assert_eq!(
        api.call("PATCH", &one(&a), Some(&a), Some(json!({"revoked":true})))
            .await
            .0,
        StatusCode::FORBIDDEN,
        "cannot revoke yourself"
    );
    for bad in [
        json!({}),
        json!({"revoked":false}),
        json!({"role":"owner"}),
        json!({"role":"admin","extra":1}),
    ] {
        assert_eq!(
            api.call("PATCH", &one(&s1), Some(&a), Some(bad)).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        api.call("PATCH", &one(&s1), Some(&s1), Some(json!({"role":"admin"})))
            .await
            .0,
        StatusCode::FORBIDDEN,
        "students cannot promote themselves"
    );
    assert_eq!(
        api.call(
            "PATCH",
            &one(&s1),
            Some(&outsider),
            Some(json!({"role":"admin"}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call(
            "PATCH",
            &one("nobody"),
            Some(&a),
            Some(json!({"role":"admin"}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call(
            "PATCH",
            &one(&format!("operator:{t}")),
            Some(&a),
            Some(json!({"revoked":true}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (status, promoted) = api
        .call("PATCH", &one(&s1), Some(&a), Some(json!({"role":"admin"})))
        .await;
    assert_eq!(
        (status, promoted["role"].clone(), promoted["email"].clone()),
        (
            StatusCode::OK,
            json!("admin"),
            json!(format!("{s1}@example.edu"))
        ),
        "{promoted}"
    );
    assert_eq!(audit(&db, "member_promoted", &s1).await, 1);
    assert_eq!(
        api.call(
            "PATCH",
            &one(&s1),
            Some(&a),
            Some(json!({"role":"student"}))
        )
        .await
        .1["role"],
        json!("student")
    );
    assert_eq!(audit(&db, "member_demoted", &s1).await, 1);
    let (status, removed) = api
        .call("PATCH", &one(&s1), Some(&a), Some(json!({"revoked":true})))
        .await;
    assert_eq!(
        (status, removed["revoked"].clone()),
        (StatusCode::OK, json!(true))
    );
    assert_eq!(audit(&db, "member_removed", &s1).await, 1);
    assert_eq!(
        api.call("PATCH", &one(&s1), Some(&a), Some(json!({"revoked":true})))
            .await
            .0,
        StatusCode::OK,
        "repeat is a no-op"
    );
    assert_eq!(audit(&db, "member_removed", &s1).await, 1);
    assert_eq!(
        api.call("PATCH", &one(&s1), Some(&a), Some(json!({"role":"admin"})))
            .await
            .0,
        StatusCode::CONFLICT,
        "revoked is never restored"
    );
    assert_eq!(
        api.call("GET", &path, Some(&s1), None).await.0,
        StatusCode::NOT_FOUND,
        "revoked member lost access"
    );

    // Last-admin guard under contention: two admins revoke each other at once; the institution row
    // lock lets exactly one win, and an active admin always remains.
    let (x, y) = (format!("race-x-{t}"), format!("race-y-{t}"));
    let race = school(&db, &t).await;
    member(&db, race, &x, "admin").await;
    member(&db, race, &y, "admin").await;
    let rpath = |u: &str| format!("/api/v1/institutions/{race}/members/{u}");
    let (px, py) = (rpath(&x), rpath(&y));
    let (r1, r2) = tokio::join!(
        api.call("PATCH", &py, Some(&x), Some(json!({"revoked":true}))),
        api.call("PATCH", &px, Some(&y), Some(json!({"revoked":true}))),
    );
    let mut statuses = [r1.0.as_u16(), r2.0.as_u16()];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 404], "{r1:?} {r2:?}");
    assert_eq!(count(&db, "SELECT count(*) FROM product.memberships WHERE institution_id=(SELECT institution_id FROM product.memberships WHERE user_id=$1) AND role='admin' AND revoked_at IS NULL", &x).await, 1);
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn email_domains_ownership_verification_and_webmail() {
    let _gate = GATE.lock().await;
    let (db, mig) = (
        pool("NOTI_SAAS_DATABASE_URL").await,
        pool("NOTI_SAAS_MIGRATION_URL").await,
    );
    let _mock = identity_mock().await;
    let t = tag();
    let (one, two) = (school(&db, &t).await, school(&db, &t).await);
    let (a, b, stu, op) = (
        format!("d-a-{t}"),
        format!("d-b-{t}"),
        format!("d-s-{t}"),
        format!("d-op-{t}"),
    );
    member(&db, one, &a, "admin").await;
    member(&db, two, &b, "admin").await;
    member(&db, one, &stu, "student").await;
    operator(&mig, &op).await;
    let api = Api::new(&[]);
    let (p1, p2) = (
        format!("/api/v1/institutions/{one}/email-domains"),
        format!("/api/v1/institutions/{two}/email-domains"),
    );
    let domain = format!("{t}.claim.example.edu");
    assert_eq!(
        api.call("POST", &p1, Some(&stu), Some(json!({"domain":domain})))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("POST", &p1, Some(&b), Some(json!({"domain":domain})))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let (status, created) = api
        .call(
            "POST",
            &p1,
            Some(&a),
            Some(json!({"domain":format!(" {} ", domain.to_uppercase())})),
        )
        .await;
    assert_eq!(
        (
            status,
            created["domain"].clone(),
            created["verified"].clone()
        ),
        (StatusCode::CREATED, json!(domain), json!(false)),
        "{created}"
    );
    assert_eq!(
        api.call("POST", &p1, Some(&a), Some(json!({"domain":domain})))
            .await
            .0,
        StatusCode::OK,
        "idempotent for the owner"
    );
    assert_eq!(
        api.call("POST", &p2, Some(&b), Some(json!({"domain":domain})))
            .await
            .0,
        StatusCode::CONFLICT,
        "owned elsewhere"
    );
    assert_eq!(audit(&db, "domain_added", &domain).await, 1);
    for bad in [
        "gmail.com",
        "Outlook.com",
        "yahoo.com",
        "hotmail.com",
        "icloud.com",
        "proton.me",
        "school.gmail.com",
        "localhost",
        "a_b.edu",
        "192.168.1.1",
    ] {
        assert_eq!(
            api.call("POST", &p2, Some(&b), Some(json!({"domain":bad})))
                .await
                .0,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    assert_eq!(
        api.call(
            "POST",
            &p2,
            Some(&b),
            Some(json!({"domain":"x.example.edu","extra":1}))
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (_, listed) = api.call("GET", &p1, Some(&a), None).await;
    assert_eq!(
        (
            listed["items"].as_array().unwrap().len(),
            listed["items"][0]["verified"].clone()
        ),
        (1, json!(false))
    );
    assert_eq!(
        api.call("GET", &p1, Some(&stu), None).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("GET", &p2, Some(&b), None).await.1["items"]
            .as_array()
            .unwrap()
            .len(),
        0
    );

    // Operator: only operators list/verify; verification flips `verified` and is audited.
    assert_eq!(
        api.call(
            "GET",
            "/api/v1/operator/email-domains?verified=false",
            Some(&a),
            None
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call(
            "POST",
            &format!("/api/v1/operator/email-domains/{domain}/verify"),
            Some(&a),
            None
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call(
            "GET",
            "/api/v1/operator/email-domains?verified=false",
            None,
            None
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    let (_, pending) = api
        .call(
            "GET",
            "/api/v1/operator/email-domains?verified=false&limit=100",
            Some(&op),
            None,
        )
        .await;
    assert!(
        pending["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["domain"] == json!(domain) && d["verified"] == json!(false)),
        "{pending}"
    );
    assert_eq!(
        api.call(
            "GET",
            "/api/v1/operator/email-domains?verified=maybe",
            Some(&op),
            None
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    let (status, verified) = api
        .call(
            "POST",
            &format!("/api/v1/operator/email-domains/{domain}/verify"),
            Some(&op),
            None,
        )
        .await;
    assert_eq!(
        (status, verified["verified"].clone()),
        (StatusCode::OK, json!(true)),
        "{verified}"
    );
    assert_eq!(
        api.call(
            "POST",
            &format!("/api/v1/operator/email-domains/{domain}/verify"),
            Some(&op),
            None
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(audit(&db, "domain_verified", &domain).await, 1);
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/operator/email-domains/unknown.example.edu/verify",
            Some(&op),
            None
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (_, pending) = api
        .call(
            "GET",
            "/api/v1/operator/email-domains?verified=false&limit=100",
            Some(&op),
            None,
        )
        .await;
    assert!(
        !pending["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["domain"] == json!(domain))
    );

    // Deleting frees the domain for another institution.
    assert_eq!(
        api.call("DELETE", &format!("{p1}/{domain}"), Some(&b), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        api.call("DELETE", &format!("{p1}/{domain}"), Some(&stu), None)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("DELETE", &format!("{p1}/{domain}"), Some(&a), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        api.call("DELETE", &format!("{p1}/{domain}"), Some(&a), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(audit(&db, "domain_removed", &domain).await, 1);
    assert_eq!(
        api.call("POST", &p2, Some(&b), Some(json!({"domain":domain})))
            .await
            .0,
        StatusCode::CREATED
    );

    // At most 20 domains per institution.
    let full = school(&db, &t).await;
    let boss = format!("d-full-{t}");
    member(&db, full, &boss, "admin").await;
    for n in 0..20 {
        assert_eq!(
            api.call(
                "POST",
                &format!("/api/v1/institutions/{full}/email-domains"),
                Some(&boss),
                Some(json!({"domain":format!("n{n}.{t}.cap.example.edu")}))
            )
            .await
            .0,
            StatusCode::CREATED
        );
    }
    assert_eq!(
        api.call(
            "POST",
            &format!("/api/v1/institutions/{full}/email-domains"),
            Some(&boss),
            Some(json!({"domain":format!("n20.{t}.cap.example.edu")}))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
}

async fn decide(api: &Api, op: &str, id: Uuid, v: Value) -> (StatusCode, Value) {
    api.call(
        "POST",
        &format!("/api/v1/operator/institution-requests/{id}/decision"),
        Some(op),
        Some(v),
    )
    .await
}
async fn eligible(a: &Api, email: String) -> (StatusCode, Value) {
    a.call(
        "POST",
        "/api/v1/registration/eligibility",
        None,
        Some(json!({"email": email})),
    )
    .await
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn domain_signup_is_student_only_verified_only_and_fenced() {
    let _gate = GATE.lock().await;
    let db = pool("NOTI_SAAS_DATABASE_URL").await;
    let _mock = identity_mock().await;
    let t = tag();
    let inst = school(&db, &t).await;
    let (verified, pending) = (
        format!("{t}.verified.example.edu"),
        format!("{t}.pending.example.edu"),
    );
    for (domain, ok) in [(&verified, true), (&pending, false)] {
        sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by,verified_by,verified_at) VALUES($1,$2,'synthetic',CASE WHEN $3 THEN 'synthetic' END,CASE WHEN $3 THEN now() END)")
            .bind(inst).bind(domain).bind(ok).execute(&db).await.unwrap();
    }
    let api = Api::new(&[]);
    let off = Api::new(&[("REGISTRATION_MODE", "invite_only")]);
    assert_eq!(
        eligible(&api, format!("Pat@{verified}")).await,
        (
            StatusCode::OK,
            json!({"eligible":true,"institution_name":format!("Synthetic University {t}")})
        )
    );
    for (email, label) in [
        (format!("pat@{pending}"), "unverified"),
        (format!("pat@sub.{verified}"), "subdomain"),
        ("pat@gmail.com".into(), "webmail"),
        (format!("pat@{t}.nowhere.example.edu"), "unknown"),
    ] {
        assert_eq!(
            eligible(&api, email).await,
            (
                StatusCode::OK,
                json!({"eligible":false,"institution_name":null})
            ),
            "{label}"
        );
    }
    assert_eq!(
        eligible(&api, "not-an-email".into()).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        eligible(&off, format!("pat@{verified}")).await.1["eligible"],
        json!(false),
        "invite_only offers nothing"
    );

    // Internal check: exact Host and bearer; only verified domains while the mode allows it.
    assert_eq!(
        api.internal(
            "/internal/domains/check",
            json!({"email":format!("pat@{verified}")})
        )
        .await,
        (
            StatusCode::OK,
            json!({"institution_id":inst,"institution_name":format!("Synthetic University {t}")})
        )
    );
    assert_eq!(
        api.internal(
            "/internal/domains/check",
            json!({"email":format!("pat@{pending}")})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        off.internal(
            "/internal/domains/check",
            json!({"email":format!("pat@{verified}")})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let (status, _) = api
        .send(
            "POST",
            "/internal/domains/check",
            None,
            Some(json!({"email":format!("pat@{verified}")})),
            &[
                ("host", "noti.school"),
                ("authorization", &format!("Bearer {SECRET}")),
            ],
            "127.0.0.1",
        )
        .await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "public Host never reaches internal routes"
    );
    let (status, _) = api
        .send(
            "POST",
            "/internal/memberships/domain-join",
            None,
            Some(json!({})),
            &[("authorization", "Bearer wrong")],
            "127.0.0.1",
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // The live port's Host is not this instance's internal Host.
    let mut req_headers = vec![("authorization", format!("Bearer {SECRET}"))];
    req_headers.push(("host", "127.0.0.1:3810".to_owned()));
    let refs: Vec<(&str, &str)> = req_headers.iter().map(|(k, v)| (*k, v.as_str())).collect();
    assert_eq!(
        api.send(
            "POST",
            "/internal/domains/check",
            None,
            Some(json!({"email":format!("pat@{verified}")})),
            &refs,
            "127.0.0.1"
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );

    // Join: student only, idempotent, never touches an existing role, never restores a revocation.
    let (pat, boss, gone, deleted) = (
        format!("j-pat-{t}"),
        format!("j-boss-{t}"),
        format!("j-gone-{t}"),
        format!("j-del-{t}"),
    );
    let join = |user: &str, email: String| {
        api.internal(
            "/internal/memberships/domain-join",
            json!({"user_id":user,"email":email,"email_verified":true}),
        )
    };
    assert_eq!(
        join(&pat, format!("pat@{verified}")).await,
        (
            StatusCode::OK,
            json!({"institution_id":inst,"role":"student"})
        )
    );
    assert_eq!(
        join(&pat, format!("pat@{verified}")).await.0,
        StatusCode::OK,
        "idempotent"
    );
    let row = sqlx::query("SELECT count(*) AS n,min(role) AS role,min(via) AS via,bool_and(created_at IS NOT NULL) AS stamped FROM product.memberships WHERE institution_id=$1 AND user_id=$2").bind(inst).bind(&pat).fetch_one(&db).await.unwrap();
    assert_eq!(
        (
            row.get::<i64, _>("n"),
            row.get::<String, _>("role"),
            row.get::<String, _>("via"),
            row.get::<bool, _>("stamped")
        ),
        (1, "student".into(), "domain".into(), true)
    );
    member(&db, inst, &boss, "admin").await;
    assert_eq!(
        join(&boss, format!("boss@{verified}")).await.1["role"],
        json!("admin"),
        "domain never demotes or promotes"
    );
    member(&db, inst, &gone, "student").await;
    sqlx::query(
        "UPDATE product.memberships SET revoked_at=now() WHERE institution_id=$1 AND user_id=$2",
    )
    .bind(inst)
    .bind(&gone)
    .execute(&db)
    .await
    .unwrap();
    assert_eq!(
        join(&gone, format!("gone@{verified}")).await.0,
        StatusCode::FORBIDDEN,
        "revoked membership is never restored"
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.memberships WHERE user_id=$1 AND revoked_at IS NULL",
            &gone
        )
        .await,
        0
    );
    assert_eq!(
        join(&format!("j-pending-{t}"), format!("x@{pending}"))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(off.internal("/internal/memberships/domain-join", json!({"user_id":format!("j-off-{t}"),"email":format!("x@{verified}"),"email_verified":true})).await.0, StatusCode::FORBIDDEN);
    assert_eq!(api.internal("/internal/memberships/domain-join", json!({"user_id":format!("j-unv-{t}"),"email":format!("x@{verified}"),"email_verified":false})).await.0, StatusCode::FORBIDDEN);
    assert_eq!(
        api.internal(
            "/internal/memberships/domain-join",
            json!({"user_id":"u","email":format!("x@{verified}")})
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    // Deleted identities never rejoin.
    assert_eq!(
        api.internal("/internal/accounts/delete", json!({"user_id":deleted}))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        join(&deleted, format!("del@{verified}")).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.memberships WHERE user_id=$1",
            &deleted
        )
        .await,
        0
    );
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn institution_requests_and_atomic_operator_approval() {
    let _gate = GATE.lock().await;
    let (db, mig) = (
        pool("NOTI_SAAS_DATABASE_URL").await,
        pool("NOTI_SAAS_MIGRATION_URL").await,
    );
    let mock = identity_mock().await;
    let t = tag();
    let (op, nobody) = (format!("r-op-{t}"), format!("r-user-{t}"));
    operator(&mig, &op).await;
    let api = Api::new(&[]);
    let form = |tag: &str| {
        json!({"name":format!("Synthetic Institute {tag}"),"website":format!("https://www.{tag}.example.edu/"),"email_domain":format!("{tag}.example.edu"),
        "contact_name":"Dean Synthetic","contact_email":format!("Dean@{tag}.example.edu"),"role_title":"Registrar","message":"Please open a space."})
    };
    // Each submission comes from its own visitor: the per-visitor limit is exercised separately.
    let visitors = std::sync::atomic::AtomicU32::new(1);
    let submit = |v: Value| {
        let n = visitors.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let peer = format!("198.51.{}.{}", n / 250, n % 250 + 1);
        let api = &api;
        async move {
            api.send(
                "POST",
                "/api/v1/institution-requests",
                None,
                Some(v),
                &[],
                &peer,
            )
            .await
        }
    };

    // Public form: validation, normalization, one pending per contact and per domain.
    let (status, received) = submit(form(&t)).await;
    assert_eq!(
        (status, received["status"].clone()),
        (StatusCode::CREATED, json!("pending")),
        "{received}"
    );
    let first: Uuid = received["id"].as_str().unwrap().parse().unwrap();
    let stored: String =
        sqlx::query_scalar("SELECT contact_email FROM product.institution_requests WHERE id=$1")
            .bind(first)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(stored, format!("dean@{t}.example.edu"));
    assert_eq!(
        submit(form(&t)).await.0,
        StatusCode::CONFLICT,
        "one pending request per contact and domain"
    );
    let mut same_domain = form(&t);
    same_domain["contact_email"] = json!(format!("other@{t}.example.edu"));
    assert_eq!(
        submit(same_domain).await.0,
        StatusCode::CONFLICT,
        "one pending request per domain"
    );
    let bad = |f: &dyn Fn(&mut Value)| {
        let mut v = form(&tag());
        f(&mut v);
        v
    };
    for (label, v) in [
        (
            "contact at another domain",
            bad(&|v| v["contact_email"] = json!("dean@other.example.org")),
        ),
        (
            "contact at a subdomain claiming the parent",
            bad(&|v| {
                let domain = v["email_domain"].as_str().unwrap().to_owned();
                v["contact_email"] = json!(format!("dean@students.{domain}"));
            }),
        ),
        (
            "gmail contact claiming a school",
            bad(&|v| {
                v["contact_email"] = json!("dean@gmail.com");
            }),
        ),
        (
            "webmail domain",
            bad(&|v| {
                v["email_domain"] = json!("gmail.com");
                v["contact_email"] = json!("dean@gmail.com");
            }),
        ),
        (
            "http website",
            bad(&|v| v["website"] = json!("http://www.example.edu/")),
        ),
        (
            "website with credentials",
            bad(&|v| v["website"] = json!("https://user:pw@www.example.edu/")),
        ),
        ("short name", bad(&|v| v["name"] = json!("A"))),
        (
            "control character",
            bad(&|v| v["contact_name"] = json!("Dean\u{0}")),
        ),
        ("unknown field", bad(&|v| v["admin"] = json!(true))),
        (
            "long message",
            bad(&|v| v["message"] = json!("x".repeat(2001))),
        ),
    ] {
        assert_eq!(submit(v).await.0, StatusCode::BAD_REQUEST, "{label}");
    }
    // A verified domain already belongs to an institution: nothing to request.
    let owner = school(&db, &t).await;
    let held = tag();
    sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by,verified_by,verified_at) VALUES($1,$2,'synthetic','synthetic',now())").bind(owner).bind(format!("{held}.example.edu")).execute(&db).await.unwrap();
    assert_eq!(submit(form(&held)).await.0, StatusCode::CONFLICT);

    // Operator list and decisions are for operators only.
    assert_eq!(
        api.call(
            "GET",
            "/api/v1/operator/institution-requests",
            Some(&nobody),
            None
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call("GET", "/api/v1/operator/institution-requests", None, None)
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        api.call(
            "POST",
            &format!("/api/v1/operator/institution-requests/{first}/decision"),
            Some(&nobody),
            Some(json!({"decision":"approve"}))
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    let (status, listed) = api
        .call(
            "GET",
            "/api/v1/operator/institution-requests?status=pending&limit=100",
            Some(&op),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let mine = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == json!(first))
        .expect("listed")
        .clone();
    assert_eq!(
        (
            mine["status"].clone(),
            mine["contact_email"].clone(),
            mine["institution_id"].clone(),
            mine["decided_at"].clone()
        ),
        (
            json!("pending"),
            json!(format!("dean@{t}.example.edu")),
            Value::Null,
            Value::Null
        )
    );
    assert_eq!(
        api.call(
            "GET",
            "/api/v1/operator/institution-requests?status=bogus",
            Some(&op),
            None
        )
        .await
        .0,
        StatusCode::BAD_REQUEST
    );
    // A second request, so a one-item page has a next page even on an empty database.
    assert_eq!(submit(form(&tag())).await.0, StatusCode::CREATED);
    let (_, one) = api
        .call(
            "GET",
            "/api/v1/operator/institution-requests?limit=1",
            Some(&op),
            None,
        )
        .await;
    assert_eq!(one["items"].as_array().unwrap().len(), 1);
    assert!(one["next_cursor"].is_string());

    // Reject records who and when, and is final.
    let decision = |id: Uuid, v: Value| decide(&api, &op, id, v);
    let (status, rejected) =
        decision(first, json!({"decision":"reject","reason":"Not verified."})).await;
    assert_eq!(
        (
            status,
            rejected["status"].clone(),
            rejected["decision_reason"].clone()
        ),
        (StatusCode::OK, json!("rejected"), json!("Not verified.")),
        "{rejected}"
    );
    let decided_by: String =
        sqlx::query_scalar("SELECT decided_by FROM product.institution_requests WHERE id=$1")
            .bind(first)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(decided_by, op);
    assert_eq!(
        decision(first, json!({"decision":"approve"})).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(audit(&db, "request_rejected", &first.to_string()).await, 1);
    assert_eq!(
        decision(Uuid::new_v4(), json!({"decision":"reject"}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    for bad in [
        json!({"decision":"maybe"}),
        json!({"decision":"reject","slug":"x"}),
        json!({"decision":"approve","slug":"Bad Slug"}),
        json!({"decision":"approve","slug":"personal-x"}),
        json!({}),
    ] {
        assert_eq!(decision(first, bad).await.0, StatusCode::BAD_REQUEST);
    }

    // Approve: institution + VERIFIED domain + operator-authorized admin invitation, mailed after commit.
    let approved_tag = tag();
    let (_, r) = submit(form(&approved_tag)).await;
    let rid: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let mails_before = mock.lock().unwrap().mail.len();
    let (status, approved) = decision(
        rid,
        json!({"decision":"approve","reason":"Verified by phone."}),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{approved}");
    assert_eq!(approved["status"], json!("approved"));
    let institution: Uuid = approved["institution_id"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap();
    let domain = format!("{approved_tag}.example.edu");
    let inst_row =
        sqlx::query("SELECT kind,coverage,name,slug FROM product.institutions WHERE id=$1")
            .bind(institution)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(
        (
            inst_row.get::<String, _>("kind"),
            inst_row.get::<String, _>("coverage"),
            inst_row.get::<String, _>("name")
        ),
        (
            "school".into(),
            "none".into(),
            format!("Synthetic Institute {approved_tag}")
        )
    );
    assert_eq!(
        inst_row.get::<String, _>("slug"),
        format!("synthetic-institute-{approved_tag}")
    );
    let dom = sqlx::query("SELECT verified_by,verified_at IS NOT NULL AS verified FROM product.institution_email_domains WHERE institution_id=$1 AND domain=$2").bind(institution).bind(&domain).fetch_one(&db).await.unwrap();
    // The harness runs with REGISTRATION_MODE=institution_domains: approval must not open self sign-up,
    // so the domain is stored unverified until an operator verifies it by hand.
    assert_eq!(
        (
            dom.get::<Option<String>, _>("verified_by"),
            dom.get::<bool, _>("verified")
        ),
        (None, false)
    );
    let inv = sqlx::query("SELECT id,role,issued_by_operator,created_by,email,expires_at>now()+interval '160 hours' AS long_lived FROM product.invitations WHERE institution_id=$1").bind(institution).fetch_one(&db).await.unwrap();
    assert_eq!(
        (
            inv.get::<String, _>("role"),
            inv.get::<bool, _>("issued_by_operator"),
            inv.get::<String, _>("created_by"),
            inv.get::<String, _>("email"),
            inv.get::<bool, _>("long_lived")
        ),
        (
            "admin".into(),
            true,
            op.clone(),
            format!("dean@{approved_tag}.example.edu"),
            true
        )
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.memberships WHERE institution_id::text=$1",
            &institution.to_string()
        )
        .await,
        0,
        "no phantom operator membership"
    );
    let after: Value = {
        let sent = mock.lock().unwrap();
        assert_eq!(sent.mail.len(), mails_before + 1);
        sent.mail.last().unwrap().clone()
    };
    // M2: the approval reply reports the invitation like invitation create does.
    assert_eq!(
        (approved["emailed"].clone(), approved["link"].clone()),
        (json!(true), after["link"].clone())
    );
    assert_eq!(
        (after["email"].clone(), after["role"].clone()),
        (
            json!(format!("dean@{approved_tag}.example.edu")),
            json!("admin")
        )
    );
    for action in ["request_approved"] {
        assert_eq!(audit(&db, action, &rid.to_string()).await, 1);
    }
    assert_eq!(audit(&db, "domain_added", &domain).await, 1);
    assert_eq!(audit(&db, "domain_verified", &domain).await, 0);
    // M3 (code review 16 Dec 2026): the approved school's domain is unverified in this mode, but it is owned:
    // a second request for it is refused, so no later approval can displace the school.
    assert_eq!(
        submit(form(&approved_tag)).await.0,
        StatusCode::CONFLICT,
        "a domain held by an approved school cannot be requested again"
    );
    // M2: the operator reissues a lost admin invitation. Operators only; the old link dies, the new one works.
    let reissue_path = format!("/api/v1/operator/institution-requests/{rid}/invitation");
    assert_eq!(
        api.call("POST", &reissue_path, Some(&nobody), Some(json!({})))
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    let old_tok = token(&after["link"]);
    let (status, reissued) = api
        .call("POST", &reissue_path, Some(&op), Some(json!({})))
        .await;
    assert_eq!(
        (status, reissued["emailed"].clone()),
        (StatusCode::OK, json!(true)),
        "{reissued}"
    );
    let after: Value = mock.lock().unwrap().mail.last().unwrap().clone();
    assert_eq!(after["link"], reissued["link"]);
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":old_tok})),
        )
        .await
        .0,
        StatusCode::NOT_FOUND,
        "the reissue revokes the earlier invitation"
    );
    // The mailed link works: preview, check and redeem authorize through platform_operators.
    let tok = token(&after["link"]);
    let contact = format!("dean@{approved_tag}.example.edu");
    let (status, preview) = api
        .call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":tok})),
        )
        .await;
    assert_eq!(
        (status, preview["role"].clone(), preview["email"].clone()),
        (StatusCode::OK, json!("admin"), json!(contact))
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":tok,"email":contact})
        )
        .await
        .0,
        StatusCode::OK
    );
    let dean = format!("r-dean-{t}");
    assert_eq!(
        api.internal(
            "/internal/invitations/redeem",
            redeem_body(&tok, &contact, &dean)
        )
        .await,
        (
            StatusCode::OK,
            json!({"institution_id":institution,"role":"admin"})
        )
    );
    assert_eq!(
        api.call(
            "GET",
            &format!("/api/v1/institutions/{institution}/members"),
            Some(&dean),
            None
        )
        .await
        .0,
        StatusCode::OK,
        "the new admin runs the institution"
    );
    let via: String = sqlx::query_scalar("SELECT via FROM product.memberships WHERE user_id=$1")
        .bind(&dean)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(via, "invitation");
    // Once the school has a real admin, that admin invites from the console; the operator reissue is refused.
    assert_eq!(
        api.call("POST", &reissue_path, Some(&op), Some(json!({})))
            .await
            .0,
        StatusCode::CONFLICT
    );

    // Operator-issued invitations die when the operator's rights do.
    let (_, r) = submit(form(&tag())).await;
    let rid2: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        decision(rid2, json!({"decision":"approve"})).await.0,
        StatusCode::OK
    );
    let last = mock.lock().unwrap().mail.last().unwrap().clone();
    let (tok2, who) = (
        token(&last["link"]),
        last["email"].as_str().unwrap().to_owned(),
    );
    sqlx::query("DELETE FROM product.platform_operators WHERE user_id=$1")
        .bind(&op)
        .execute(&mig)
        .await
        .unwrap();
    assert_eq!(
        api.internal(
            "/internal/invitations/check",
            json!({"token":tok2,"email":who})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.internal(
            "/internal/invitations/redeem",
            redeem_body(&tok2, &who, &format!("r-late-{t}"))
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":tok2}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    operator(&mig, &op).await;
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":tok2}))
        )
        .await
        .0,
        StatusCode::OK,
        "authority returns with the operator grant"
    );

    // Atomicity: a domain verified elsewhere makes approval fail with nothing left behind.
    let blocked = tag();
    let (_, r) = submit(form(&blocked)).await;
    let rid3: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by,verified_by,verified_at) VALUES($1,$2,'synthetic','synthetic',now())").bind(owner).bind(format!("{blocked}.example.edu")).execute(&db).await.unwrap();
    let mails = mock.lock().unwrap().mail.len();
    assert_eq!(
        decision(rid3, json!({"decision":"approve"})).await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.institutions WHERE name=$1",
            &format!("Synthetic Institute {blocked}")
        )
        .await,
        0,
        "institution rolled back"
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.invitations WHERE email=$1",
            &format!("dean@{blocked}.example.edu")
        )
        .await,
        0,
        "invitation rolled back"
    );
    let state: String =
        sqlx::query_scalar("SELECT status FROM product.institution_requests WHERE id=$1")
            .bind(rid3)
            .fetch_one(&db)
            .await
            .unwrap();
    assert_eq!(state, "pending");
    assert_eq!(
        mock.lock().unwrap().mail.len(),
        mails,
        "nothing mailed for a failed approval"
    );
    // An explicit slug that is taken also leaves nothing behind; a free explicit slug is honoured.
    let slugged = tag();
    let (_, r) = submit(form(&slugged)).await;
    let rid4: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let taken: String = sqlx::query_scalar("SELECT slug FROM product.institutions WHERE id=$1")
        .bind(owner)
        .fetch_one(&db)
        .await
        .unwrap();
    assert_eq!(
        decision(rid4, json!({"decision":"approve","slug":taken}))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.institution_email_domains WHERE domain=$1",
            &format!("{slugged}.example.edu")
        )
        .await,
        0
    );
    let free = format!("free-{slugged}");
    let (status, ok) = decision(rid4, json!({"decision":"approve","slug":free})).await;
    assert_eq!(status, StatusCode::OK, "{ok}");
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.institutions WHERE slug=$1",
            &free
        )
        .await,
        1
    );
    // A derived slug that collides gets a suffix instead of failing.
    let clash = tag();
    sqlx::query("INSERT INTO product.institutions(id,slug,name) VALUES($1,$2,'Squatter')")
        .bind(Uuid::new_v4())
        .bind(format!("synthetic-institute-{clash}"))
        .execute(&db)
        .await
        .unwrap();
    let (_, r) = submit(form(&clash)).await;
    let rid5: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let (status, ok) = decision(rid5, json!({"decision":"approve"})).await;
    assert_eq!(status, StatusCode::OK, "{ok}");
    let derived: String =
        sqlx::query_scalar("SELECT slug FROM product.institutions WHERE id::text=$1")
            .bind(ok["institution_id"].as_str().unwrap())
            .fetch_one(&db)
            .await
            .unwrap();
    assert!(
        derived.starts_with(&format!("synthetic-institute-{clash}-")),
        "{derived}"
    );
    // An unverified claim by someone else is displaced by the approved, verified owner.
    let squat = tag();
    sqlx::query("INSERT INTO product.institution_email_domains(institution_id,domain,created_by) VALUES($1,$2,'synthetic')").bind(owner).bind(format!("{squat}.example.edu")).execute(&db).await.unwrap();
    let (_, r) = submit(form(&squat)).await;
    let rid6: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let (status, ok) = decision(rid6, json!({"decision":"approve"})).await;
    assert_eq!(status, StatusCode::OK, "{ok}");
    let holder: Uuid = sqlx::query_scalar(
        "SELECT institution_id FROM product.institution_email_domains WHERE domain=$1",
    )
    .bind(format!("{squat}.example.edu"))
    .fetch_one(&db)
    .await
    .unwrap();
    assert_eq!(holder.to_string(), ok["institution_id"].as_str().unwrap());
    // Two operators racing: exactly one approval wins, one institution exists.
    let race = tag();
    let (_, r) = submit(form(&race)).await;
    let rid7: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    let (x, y) = tokio::join!(
        decision(rid7, json!({"decision":"approve"})),
        decision(rid7, json!({"decision":"approve"}))
    );
    let mut statuses = [x.0.as_u16(), y.0.as_u16()];
    statuses.sort_unstable();
    assert_eq!(statuses, [200, 409], "{x:?} {y:?}");
    assert_eq!(
        count(
            &db,
            "SELECT count(*) FROM product.institutions WHERE name=$1",
            &format!("Synthetic Institute {race}")
        )
        .await,
        1
    );
    // A mail outage never undoes an approval.
    mock.lock().unwrap().mail_status = 503;
    let outage = tag();
    let (_, r) = submit(form(&outage)).await;
    let rid8: Uuid = r["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(
        decision(rid8, json!({"decision":"approve"})).await.1["status"],
        json!("approved")
    );
    mock.lock().unwrap().mail_status = 202;
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn public_endpoints_are_rate_limited_per_visitor() {
    let _gate = GATE.lock().await;
    let _db = pool("NOTI_SAAS_DATABASE_URL").await;
    let _mock = identity_mock().await;
    let t = tag();
    // Invitation preview: 30 per minute per visitor.
    let api = Api::new(&[]);
    for n in 0..30 {
        assert_eq!(
            api.call(
                "POST",
                "/api/v1/invitations/preview",
                None,
                Some(json!({"token":format!("unknown-{n}")}))
            )
            .await
            .0,
            StatusCode::NOT_FOUND
        );
    }
    assert_eq!(
        api.call(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":"one-more"}))
        )
        .await
        .0,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Without a trusted proxy another peer has its own budget.
    assert_eq!(
        api.send(
            "POST",
            "/api/v1/invitations/preview",
            None,
            Some(json!({"token":"x"})),
            &[],
            "198.51.100.77"
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );

    // Institution requests: 5 per hour per visitor, however the other fields vary.
    let requests = Api::new(&[]);
    let form = |tag: &str| json!({"name":format!("Rate Institute {tag}"),"website":format!("https://www.{tag}.example.edu/"),"email_domain":format!("{tag}.example.edu"),"contact_name":"Dean","contact_email":format!("dean@{tag}.example.edu")});
    for n in 0..5 {
        assert_eq!(
            requests
                .call(
                    "POST",
                    "/api/v1/institution-requests",
                    None,
                    Some(form(&format!("{t}{n}")))
                )
                .await
                .0,
            StatusCode::CREATED
        );
    }
    assert_eq!(
        requests
            .call(
                "POST",
                "/api/v1/institution-requests",
                None,
                Some(form(&format!("{t}x")))
            )
            .await
            .0,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        requests
            .send(
                "POST",
                "/api/v1/institution-requests",
                None,
                Some(form(&format!("{t}y"))),
                &[],
                "198.51.100.78"
            )
            .await
            .0,
        StatusCode::CREATED
    );

    // Behind the Cloudflare tunnel every peer is loopback: the visitor is CF-Connecting-IP, believed
    // only with the edge proof. A forged header cannot buy a fresh budget.
    let edge = "e".repeat(32);
    let proxied = Api::new(&[
        ("TRUSTED_PROXY", "cloudflare"),
        ("EDGE_SECRET", edge.as_str()),
    ]);
    let ask = |ip: &str, proof: Option<&str>, peer: &str| {
        let mut headers = vec![("cf-connecting-ip", ip.to_owned())];
        if let Some(p) = proof {
            headers.push(("x-noti-edge", p.to_owned()));
        }
        let owned: Vec<(String, String)> = headers
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect();
        let proxied = &proxied;
        let peer = peer.to_owned();
        async move {
            let refs: Vec<(&str, &str)> = owned
                .iter()
                .map(|(k, v)| (k.as_str(), v.as_str()))
                .collect();
            proxied
                .send(
                    "POST",
                    "/api/v1/registration/eligibility",
                    None,
                    Some(json!({"email":"pat@nowhere.example.edu"})),
                    &refs,
                    &peer,
                )
                .await
                .0
        }
    };
    for _ in 0..20 {
        assert_eq!(
            ask("203.0.113.5", Some(&edge), "127.0.0.1").await,
            StatusCode::OK
        );
    }
    assert_eq!(
        ask("203.0.113.5", Some(&edge), "127.0.0.1").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        ask("203.0.113.6", Some(&edge), "127.0.0.1").await,
        StatusCode::OK,
        "a different visitor has its own budget"
    );
    // No proof: all such requests share the loopback peer, whatever CF-Connecting-IP claims.
    for n in 0..20 {
        assert_eq!(
            ask(&format!("192.0.2.{n}"), None, "127.0.0.1").await,
            StatusCode::OK
        );
    }
    assert_eq!(
        ask("192.0.2.200", None, "127.0.0.1").await,
        StatusCode::TOO_MANY_REQUESTS,
        "spoofed addresses do not evade the limit"
    );
    assert_eq!(
        ask("192.0.2.201", Some("wrong"), "127.0.0.1").await,
        StatusCode::TOO_MANY_REQUESTS,
        "wrong proof is treated as none"
    );
    // A non-loopback peer never gets to name itself, proof or not.
    for _ in 0..20 {
        assert_eq!(
            ask("192.0.2.9", Some(&edge), "203.0.113.50").await,
            StatusCode::OK
        );
    }
    assert_eq!(
        ask("192.0.2.10", Some(&edge), "203.0.113.50").await,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn me_operator_capabilities_and_additive_identity_fields() {
    let _gate = GATE.lock().await;
    let mig = pool("NOTI_SAAS_MIGRATION_URL").await;
    let _mock = identity_mock().await;
    let t = tag();
    let api = Api::new(&[]);
    let invite = Api::new(&[("REGISTRATION_MODE", "invite_only")]);
    // The identity mock adds fields (registration, future_field, session email): none may fail closed.
    let (status, caps) = api.call("GET", "/api/v1/capabilities", None, None).await;
    assert_eq!(
        (
            status,
            caps["registration"].clone(),
            caps["identity"]["state"].clone()
        ),
        (
            StatusCode::OK,
            json!("institution_domains"),
            json!("available")
        ),
        "{caps}"
    );
    assert_eq!(
        invite
            .call("GET", "/api/v1/capabilities", None, None)
            .await
            .1["registration"],
        json!("invite_only")
    );
    let user = format!("me-{t}");
    let (status, me) = api.call("GET", "/api/v1/me", Some(&user), None).await;
    assert_eq!(
        (
            status,
            me["operator"].clone(),
            me["identity"]["user_id"].clone()
        ),
        (StatusCode::OK, json!(false), json!(user)),
        "{me}"
    );
    operator(&mig, &user).await;
    assert_eq!(
        api.call("GET", "/api/v1/me", Some(&user), None).await.1["operator"],
        json!(true)
    );
    assert_eq!(
        api.call("GET", "/api/v1/me", None, None).await.0,
        StatusCode::UNAUTHORIZED
    );
}

#[tokio::test]
#[ignore = "requires the disposable noti_school_test_api_saas database (NOTI_SAAS_DATABASE_URL, NOTI_SAAS_MIGRATION_URL)"]
async fn real_socket_peer_keys_limits_and_public_posts_need_csrf() {
    let _gate = GATE.lock().await;
    let _db = pool("NOTI_SAAS_DATABASE_URL").await;
    let _mock = identity_mock().await;
    // The API on its dedicated test port, served exactly as main.rs does (connect info from the socket).
    let api = Api::new(&[
        ("TRUSTED_PROXY", "cloudflare"),
        ("EDGE_SECRET", "e".repeat(32).as_str()),
    ]);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", API_PORT))
        .await
        .expect("API test port 3930 must be free");
    tokio::spawn({
        let app = api
            .app
            .clone()
            .into_make_service_with_connect_info::<std::net::SocketAddr>();
        async move { axum::serve(listener, app).await.unwrap() }
    });
    let client = reqwest::Client::builder().no_proxy().build().unwrap();
    let post = |edge: Option<(&str, &str)>, csrf: bool| {
        let mut r = client
            .post(format!(
                "http://127.0.0.1:{API_PORT}/api/v1/registration/eligibility"
            ))
            .header("origin", ORIGIN)
            .json(&json!({"email":"pat@nowhere.example.edu"}));
        if csrf {
            r = r.header("x-noti-csrf", "1");
        }
        if let Some((proof, ip)) = edge {
            r = r
                .header("x-noti-edge", proof)
                .header("cf-connecting-ip", ip);
        }
        async move { r.send().await.unwrap().status().as_u16() }
    };
    assert_eq!(
        post(None, false).await,
        403,
        "public POSTs need the CSRF header like every mutation"
    );
    // Loopback peer with the edge proof: the visitor is the forwarded address, one budget each.
    let edge = "e".repeat(32);
    for _ in 0..20 {
        assert_eq!(post(Some((&edge, "203.0.113.20")), true).await, 200);
    }
    assert_eq!(post(Some((&edge, "203.0.113.20")), true).await, 429);
    assert_eq!(post(Some((&edge, "203.0.113.21")), true).await, 200);
    // Without the proof the peer itself (loopback) is the key, whatever the header says.
    for _ in 0..20 {
        assert_eq!(post(Some(("forged", "203.0.113.99")), true).await, 200);
    }
    assert_eq!(post(Some(("forged", "203.0.113.98")), true).await, 429);
}
