// intent: harness for the self-serve SaaS PostgreSQL tests: an identity mock (session, capabilities,
// user lookup, invitation mail) on the dedicated port, a router driven in-process with an injected peer
// address, and synthetic seeding. Never contacts the live stack: NODE_ENV=test, ports 3930/3931 and a
// noti_school_test_* database only.
// status: done | next: none | confidence: high
#![allow(dead_code)]
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{ConnectInfo, State},
    http::{HeaderMap, Request, StatusCode},
    response::IntoResponse,
    routing::post,
};
use noti_school_api::{AppState, config::Config, router};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{
    collections::HashMap,
    net::SocketAddr,
    sync::{Arc, Mutex},
};
use tower::ServiceExt;
use uuid::Uuid;

pub const SECRET: &str = "01234567890123456789012345678901";
pub const API_PORT: u16 = 3930;
pub const AUTH_PORT: u16 = 3931;
pub const ORIGIN: &str = "http://localhost:3000";

// Serializes tests: they share the identity mock port.
pub static GATE: std::sync::LazyLock<tokio::sync::Mutex<()>> =
    std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

pub fn url(var: &str) -> String {
    let value = std::env::var(var).unwrap_or_else(|_| {
        panic!("{var} must point at the disposable noti_school_test_api_saas database")
    });
    assert!(
        value.contains("/noti_school_test_"),
        "{var} must name a noti_school_test_* database"
    );
    value
}

#[derive(Default)]
pub struct Mock {
    pub users: HashMap<String, (String, Option<String>)>,
    pub mail: Vec<Value>,
    pub mail_status: u16,
    pub lookup_fails: bool,
}
pub type Shared = Arc<Mutex<Mock>>;

fn authorized(h: &HeaderMap) -> bool {
    h.get("authorization")
        .is_some_and(|v| v == format!("Bearer {SECRET}").as_str())
}
pub async fn identity_mock() -> Shared {
    let mock: Shared = Arc::new(Mutex::new(Mock {
        mail_status: 202,
        ..Mock::default()
    }));
    let app = Router::new()
        .route("/internal/session", post(|State(_): State<Shared>, h: HeaderMap| async move {
            if !authorized(&h) {
                return (StatusCode::UNAUTHORIZED, Json(json!({}))).into_response();
            }
            let user = h.get("cookie").unwrap().to_str().unwrap().to_owned();
            // Extra fields are deliberate: identity may add response fields without breaking the API.
            (StatusCode::OK, Json(json!({"user_id":user,"session_id":"synthetic-session","email_verified":true,
                "expires_at":(chrono::Utc::now()+chrono::Duration::hours(1)).to_rfc3339(),"email":"ignored@example.edu"}))).into_response()
        }))
        .route("/internal/capabilities", post(|| async {
            Json(json!({"identity":{"state":"available","reason":"ready"},"google":{"state":"disabled","reason":"not_configured"},
                "email":{"state":"available","reason":"ready"},"password":{"state":"available","reason":"ready"},
                "passkey":{"state":"disabled","reason":"not_configured"},"registration":"institution_domains","future_field":1}))
        }))
        .route("/internal/users/lookup", post(|State(m): State<Shared>, h: HeaderMap, Json(b): Json<Value>| async move {
            let m = m.lock().unwrap();
            if !authorized(&h) || m.lookup_fails {
                return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({}))).into_response();
            }
            let ids: Vec<String> = serde_json::from_value(b["user_ids"].clone()).unwrap();
            let emails: Vec<String> = serde_json::from_value(b["emails"].clone()).unwrap();
            let users: Vec<Value> = m.users.iter()
                .filter(|(id, (email, _))| ids.contains(id) || emails.contains(email))
                .map(|(id, (email, name))| json!({"user_id":id,"email":email,"name":name})).collect();
            (StatusCode::OK, Json(json!({"users":users}))).into_response()
        }))
        .route("/internal/mail/invitation", post(|State(m): State<Shared>, h: HeaderMap, Json(b): Json<Value>| async move {
            let mut m = m.lock().unwrap();
            if !authorized(&h) {
                return (StatusCode::UNAUTHORIZED, Json(json!({}))).into_response();
            }
            m.mail.push(b);
            (StatusCode::from_u16(m.mail_status).unwrap(), Json(json!({}))).into_response()
        }))
        .with_state(mock.clone());
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", AUTH_PORT))
        .await
        .expect("identity mock port 3931 must be free");
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    mock
}
pub fn vars(extra: &[(&str, &str)]) -> HashMap<String, String> {
    let mut v: HashMap<String, String> = [
        ("NODE_ENV", "test".to_owned()),
        ("APP_ORIGIN", ORIGIN.to_owned()),
        ("API_BIND_ADDRESS", format!("127.0.0.1:{API_PORT}")),
        ("API_INTERNAL_URL", format!("http://127.0.0.1:{API_PORT}")),
        ("AUTH_INTERNAL_URL", format!("http://127.0.0.1:{AUTH_PORT}")),
        ("DATABASE_URL", url("NOTI_SAAS_DATABASE_URL")),
        ("INTERNAL_AUTH_SECRET", SECRET.to_owned()),
        ("REGISTRATION_MODE", "institution_domains".to_owned()),
    ]
    .into_iter()
    .map(|(k, v)| (k.to_owned(), v))
    .collect();
    v.extend(
        extra
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned())),
    );
    v
}
pub fn state(extra: &[(&str, &str)]) -> AppState {
    AppState::new(Config::parse(&vars(extra)).unwrap()).unwrap()
}

pub struct Api {
    pub state: AppState,
    pub app: Router,
}
impl Api {
    pub fn new(extra: &[(&str, &str)]) -> Self {
        let state = state(extra);
        Self {
            app: router(state.clone()),
            state,
        }
    }
    // Browser-style request from `peer`; `user` is the mock session cookie (the user id).
    pub async fn send(
        &self,
        method: &str,
        path: &str,
        user: Option<&str>,
        body: Option<Value>,
        headers: &[(&str, &str)],
        peer: &str,
    ) -> (StatusCode, Value) {
        let mut b = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "localhost:3000");
        if method != "GET" {
            b = b
                .header("origin", ORIGIN)
                .header("x-noti-csrf", "1")
                .header("content-type", "application/json");
        }
        if let Some(user) = user {
            b = b.header("cookie", user);
        }
        for (k, v) in headers {
            b = b.header(*k, *v);
        }
        let mut req = b
            .body(body.map_or_else(Body::empty, |v| Body::from(v.to_string())))
            .unwrap();
        req.extensions_mut().insert(ConnectInfo(
            format!("{peer}:50000").parse::<SocketAddr>().unwrap(),
        ));
        self.finish(req).await
    }
    pub async fn call(
        &self,
        method: &str,
        path: &str,
        user: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        self.send(method, path, user, body, &[], "198.51.100.1")
            .await
    }
    // Internal (auth → api) request: exact internal Host plus the bearer secret.
    pub async fn internal(&self, path: &str, body: Value) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method("POST")
            .uri(path)
            .header("host", format!("127.0.0.1:{API_PORT}"))
            .header("authorization", format!("Bearer {SECRET}"))
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        req.extensions_mut().insert(ConnectInfo(
            "127.0.0.1:50000".parse::<SocketAddr>().unwrap(),
        ));
        self.finish(req).await
    }
    async fn finish(&self, req: Request<Body>) -> (StatusCode, Value) {
        let r = self.app.clone().oneshot(req).await.unwrap();
        let status = r.status();
        let bytes = to_bytes(r.into_body(), 1 << 20).await.unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }
}

pub async fn pool(var: &str) -> PgPool {
    PgPoolOptions::new()
        .max_connections(4)
        .connect(&url(var))
        .await
        .unwrap()
}
pub fn tag() -> String {
    Uuid::new_v4().simple().to_string()[..12].to_owned()
}
pub async fn school(db: &PgPool, tag: &str) -> Uuid {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO product.institutions(id,slug,name) VALUES($1,$2,$3)")
        .bind(id)
        .bind(format!(
            "synthetic-saas-{tag}-{}",
            &id.simple().to_string()[..6]
        ))
        .bind(format!("Synthetic University {tag}"))
        .execute(db)
        .await
        .unwrap();
    id
}
pub async fn member(db: &PgPool, institution: Uuid, user: &str, role: &str) {
    sqlx::query("INSERT INTO product.memberships(institution_id,user_id,role,via) VALUES($1,$2,$3,'bootstrap')")
        .bind(institution).bind(user).bind(role).execute(db).await.unwrap();
}
pub async fn operator(migrator: &PgPool, user: &str) {
    sqlx::query("INSERT INTO product.platform_operators(user_id,granted_by) VALUES($1,'synthetic-test') ON CONFLICT DO NOTHING")
        .bind(user).execute(migrator).await.unwrap();
}
