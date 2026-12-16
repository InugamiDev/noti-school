use crate::error::{Error, Result};
use std::{collections::HashMap, path::PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EvidenceProvider {
    Openai,
    Jev,
}
impl EvidenceProvider {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Openai => "openai",
            Self::Jev => "jev",
        }
    }
}

// intent: the final per-claim check is a separate switch (council verdict, 16 Dec 2026). A model must
// never check its own answer: `block` always uses the independent Jev check and needs a Jev key; `off`
// runs no claim check. Unset keeps the earlier provider-based behaviour (the OpenAI self-check when
// EVIDENCE_PROVIDER=openai) only until its tests are rewritten; production sets CLAIM_CHECK explicitly.
// status: partially_done | next: delete the OpenAI self-check branch and the unset case with its tests
// confidence: medium (end-to-end measurement on 75 answers, one labeller)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClaimCheck {
    Off,
    Block,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Registration {
    InviteOnly,
    InstitutionDomains,
}

#[derive(Clone)]
pub struct Config {
    pub origin: String,
    // intent: service endpoints mirror packages/contracts/src/env.ts; fixed 3810/3811 unless NODE_ENV=test.
    pub test_mode: bool,
    pub bind: String,
    pub internal_host: String,
    pub auth_url: String,
    pub registration: Registration,
    // Some(secret) only for TRUSTED_PROXY=cloudflare: CF-Connecting-IP is believed solely with
    // X-Noti-Edge: <secret> from a loopback peer.
    pub edge_secret: Option<String>,
    pub secret: Option<String>,
    pub database_url: Option<String>,
    pub web_dist: PathBuf,
    pub uploads: PathBuf,
    pub mode: String,
    pub evidence_provider: EvidenceProvider,
    /// None = unset (legacy provider-based check); see `ClaimCheck`.
    pub claim_check: Option<ClaimCheck>,
    pub openai_key: Option<String>,
    pub jev_key: Option<String>,
    pub generation_model: Option<String>,
    pub jev_model: String,
    pub tinyfish_key: Option<String>,
    pub tinyfish_daily_search_limit: u32,
    pub tinyfish_daily_fetch_limit: u32,
    pub tinyfish_daily_search_limit_per_space: u32,
    pub tinyfish_daily_fetch_limit_per_space: u32,
    pub web_min_confidence: f64,
    pub graph_auto_approve: f64,
}
// Exact pinned Jev models (docs.typesafe.ai/models, consulted 2026-11-18); aliases are rejected.
pub const JEV_MODELS: [&str; 2] = ["jev-1.14.0", "jev-1.13.0"];
impl Config {
    pub fn load() -> Result<Self> {
        let mut vars: HashMap<String, String> = std::env::vars().collect();
        if let Some(path) = vars.get("NOTI_ENV_FILE") {
            use std::os::unix::fs::PermissionsExt;
            let meta = std::fs::symlink_metadata(path).map_err(|_| Error("core_unavailable"))?;
            if !meta.is_file() || meta.permissions().mode() & 0o077 != 0 {
                return Err(Error("core_unavailable"));
            }
            for item in dotenvy::from_path_iter(path).map_err(|_| Error("core_unavailable"))? {
                let (key, value) = item.map_err(|_| Error("core_unavailable"))?;
                vars.entry(key).or_insert(value);
            }
        }
        Self::parse(&vars)
    }
    pub fn parse(vars: &HashMap<String, String>) -> Result<Self> {
        let get = |key: &str, default: &str| {
            vars.get(key)
                .filter(|s| !s.is_empty())
                .cloned()
                .unwrap_or(default.into())
        };
        let optional = |key: &str| vars.get(key).filter(|s| !s.is_empty()).cloned();
        let env = get("NODE_ENV", "development");
        let origin = get("APP_ORIGIN", "http://localhost:3000");
        let url = url::Url::parse(&origin).map_err(crate::error::invalid)?;
        if !["development", "test", "production"].contains(&env.as_str())
            || url.origin().ascii_serialization() != origin
            || !url.username().is_empty()
            || url.password().is_some()
            || !["http", "https"].contains(&url.scheme())
            || (env == "production" && url.scheme() != "https")
        {
            return Err(Error("invalid_request"));
        }
        let (bind, internal_host, auth_url) = endpoints(&get, env == "test")?;
        if env == "test" && !["localhost", "127.0.0.1"].contains(&url.host_str().unwrap_or("")) {
            return Err(Error("invalid_request"));
        }
        let registration = match get("REGISTRATION_MODE", "invite_only").as_str() {
            "invite_only" => Registration::InviteOnly,
            "institution_domains" => Registration::InstitutionDomains,
            _ => return Err(Error("invalid_request")),
        };
        let edge_secret = match get("TRUSTED_PROXY", "none").as_str() {
            "none" => None,
            "cloudflare" => Some(
                optional("EDGE_SECRET")
                    .filter(|s| s.len() >= 32)
                    .ok_or(Error("invalid_request"))?,
            ),
            _ => return Err(Error("invalid_request")),
        };
        for (key, expected) in [
            ("AI_MONTHLY_BUDGET_USD", "50"),
            ("OPENAI_EMBEDDING_MODEL", "text-embedding-3-small"),
            ("EMBEDDING_DIMENSIONS", "1536"),
        ] {
            if get(key, expected) != expected {
                return Err(Error("invalid_request"));
            }
        }
        let jev_model = get("JEV_MODEL", JEV_MODELS[0]);
        if !JEV_MODELS.contains(&jev_model.as_str()) {
            return Err(Error("invalid_request"));
        }
        let limit = |key: &str, default: u32, max: u32| -> Result<u32> {
            let raw = get(key, &default.to_string());
            match raw.parse::<u32>() {
                Ok(n) if (1..=max).contains(&n) && raw.bytes().all(|b| b.is_ascii_digit()) => Ok(n),
                _ => Err(Error("invalid_request")),
            }
        };
        // Plain decimal only (digits, optionally '.' and digits), as packages/contracts/src/env.ts.
        let probability = |key: &str, default: &str| -> Result<f64> {
            let raw = get(key, default);
            let (whole, fraction) = raw.split_once('.').unwrap_or((&raw, "0"));
            let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
            match raw.parse::<f64>() {
                Ok(n) if digits(whole) && digits(fraction) && (0.0..=1.0).contains(&n) => Ok(n),
                _ => Err(Error("invalid_request")),
            }
        };
        let tinyfish_daily_search_limit = limit("TINYFISH_DAILY_SEARCH_LIMIT", 1000, 12000)?;
        let tinyfish_daily_fetch_limit = limit("TINYFISH_DAILY_FETCH_LIMIT", 300, 1000)?;
        let tinyfish_daily_search_limit_per_space =
            limit("TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE", 200, 12000)?;
        let tinyfish_daily_fetch_limit_per_space =
            limit("TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE", 60, 1000)?;
        let web_min_confidence = probability("WEB_EVIDENCE_MIN_CONFIDENCE", "0.6")?;
        let graph_auto_approve = probability("GRAPH_AUTO_APPROVE", "0.9")?;
        let mode = get("AI_MODE", "disabled");
        let evidence_provider = match get("EVIDENCE_PROVIDER", "openai").as_str() {
            "openai" => EvidenceProvider::Openai,
            "jev" => EvidenceProvider::Jev,
            _ => return Err(Error("invalid_request")),
        };
        let claim_check = match vars.get("CLAIM_CHECK").map(String::as_str) {
            None | Some("") => None,
            Some("off") => Some(ClaimCheck::Off),
            Some("block") => Some(ClaimCheck::Block),
            Some(_) => return Err(Error("invalid_request")),
        };
        let live = get("AI_LIVE_CALLS_ENABLED", "false");
        if !["disabled", "mock", "live"].contains(&mode.as_str())
            || !["true", "false"].contains(&live.as_str())
            || (live == "true") != (mode == "live")
            || (env == "production" && mode == "mock")
        {
            return Err(Error("invalid_request"));
        }
        if vars.keys().any(|k| {
            k.starts_with("VITE_")
                && ["KEY", "SECRET", "PASSWORD", "DATABASE", "TOKEN"]
                    .iter()
                    .any(|s| k.to_uppercase().contains(s))
        }) {
            return Err(Error("invalid_request"));
        }
        let secret = optional("INTERNAL_AUTH_SECRET");
        if secret.as_ref().is_some_and(|s| s.len() < 32) {
            return Err(Error("invalid_request"));
        }
        let database_url = optional("DATABASE_URL");
        if let Some(raw) = &database_url {
            validate_database(raw)?;
            // Test mode never touches the live database, even when its URL is otherwise valid.
            if env == "test"
                && !url::Url::parse(raw)
                    .map_err(crate::error::invalid)?
                    .path()
                    .starts_with("/noti_school_test_")
            {
                return Err(Error("invalid_request"));
            }
        }
        let openai_key = optional("OPENAI_API_KEY");
        let jev_key = optional("TYPESAFE_API_KEY");
        let generation_model = optional("OPENAI_CHAT_MODEL");
        let tinyfish_key = optional("TINYFISH_API_KEY");
        for value in [&openai_key, &jev_key, &generation_model, &tinyfish_key]
            .into_iter()
            .flatten()
        {
            if value.len() > 512
                || value
                    .bytes()
                    .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
            {
                return Err(Error("invalid_request"));
            }
        }
        // A blocking claim check is always the independent Jev check, so it needs the Jev key.
        if claim_check == Some(ClaimCheck::Block) && mode == "live" && jev_key.is_none() {
            return Err(Error("invalid_request"));
        }
        Ok(Self {
            origin,
            test_mode: env == "test",
            bind,
            internal_host,
            auth_url,
            registration,
            edge_secret,
            secret,
            database_url,
            mode,
            evidence_provider,
            claim_check,
            openai_key,
            jev_key,
            generation_model,
            jev_model,
            tinyfish_key,
            tinyfish_daily_search_limit,
            tinyfish_daily_fetch_limit,
            tinyfish_daily_search_limit_per_space,
            tinyfish_daily_fetch_limit_per_space,
            web_min_confidence,
            graph_auto_approve,
            web_dist: get("WEB_DIST_DIR", "./apps/web/dist").into(),
            uploads: get("UPLOAD_DIR", "./data/uploads").into(),
        })
    }
    pub fn ai_keys(&self) -> Result<(&str, &str, &str)> {
        if self.mode != "live" {
            return Err(Error("provider_unavailable"));
        }
        Ok((
            self.openai_key
                .as_deref()
                .ok_or(Error("provider_unavailable"))?,
            match self.evidence_provider {
                EvidenceProvider::Jev => self
                    .jev_key
                    .as_deref()
                    .ok_or(Error("provider_unavailable"))?,
                EvidenceProvider::Openai => "",
            },
            self.generation_model
                .as_deref()
                .ok_or(Error("provider_unavailable"))?,
        ))
    }
}
impl Config {
    // Jev also supplies calibrated confidence whenever its key is configured in live mode, not only
    // when it is the selected evidence provider. Selected Jev still never falls back to OpenAI.
    pub fn jev(&self) -> Option<&str> {
        (self.mode == "live")
            .then_some(self.jev_key.as_deref())
            .flatten()
    }
    /// The final claim checker, if any: `off` none, `block` Jev, unset the selected provider (legacy).
    pub fn claim_checker(&self) -> Option<EvidenceProvider> {
        match self.claim_check {
            Some(ClaimCheck::Off) => None,
            Some(ClaimCheck::Block) => Some(EvidenceProvider::Jev),
            None => Some(self.evidence_provider),
        }
    }
    // Provider whose failures gate admission: any configured Jev use joins the shared cooldown.
    pub fn jev_dependency(&self) -> EvidenceProvider {
        if self.evidence_provider == EvidenceProvider::Jev || self.jev().is_some() {
            EvidenceProvider::Jev
        } else {
            EvidenceProvider::Openai
        }
    }
    pub fn tinyfish(&self) -> Option<&str> {
        (self.mode == "live")
            .then_some(self.tinyfish_key.as_deref())
            .flatten()
    }
}
// Fixed loopback services (3810 API, 3811 identity); under NODE_ENV=test any other loopback port >= 1024,
// exactly as parseEnvironment does. Returns (bind address, internal Host header, identity base URL).
fn endpoints(get: &impl Fn(&str, &str) -> String, test: bool) -> Result<(String, String, String)> {
    let bind = get("API_BIND_ADDRESS", "127.0.0.1:3810");
    let auth_url = get("AUTH_INTERNAL_URL", "http://127.0.0.1:3811");
    let api_url = get("API_INTERNAL_URL", "http://127.0.0.1:3810");
    let port = |raw: &str| {
        (raw.len() >= 4
            && raw.len() <= 5
            && raw.bytes().all(|b| b.is_ascii_digit())
            && raw
                .parse::<u32>()
                .is_ok_and(|n| (1024..=65535).contains(&n)))
        .then_some(())
    };
    let valid = if test {
        bind.strip_prefix("127.0.0.1:").and_then(port).is_some()
            && auth_url
                .strip_prefix("http://127.0.0.1:")
                .and_then(port)
                .is_some()
            && api_url == format!("http://{bind}")
    } else {
        bind == "127.0.0.1:3810"
            && auth_url == "http://127.0.0.1:3811"
            && api_url == "http://127.0.0.1:3810"
    };
    if !valid {
        return Err(Error("invalid_request"));
    }
    Ok((bind.clone(), bind, auth_url))
}
pub fn validate_database(raw: &str) -> Result<()> {
    let u = url::Url::parse(raw).map_err(crate::error::invalid)?;
    let db = u.path().trim_start_matches('/');
    let test = db.strip_prefix("noti_school_test_").is_some_and(|v| {
        !v.is_empty()
            && v.len() <= 40
            && v.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    });
    if !["postgres", "postgresql"].contains(&u.scheme())
        || ![Some("localhost"), Some("127.0.0.1"), Some("[::1]")].contains(&u.host_str())
        || (db != "noti_school" && !test)
        || u.username() != "noti_school_api"
        || u.password().is_none_or(str::is_empty)
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err(Error("invalid_request"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn claim_check_switch_never_lets_the_writer_check_itself_when_set() {
        let parse = |pairs: &[(&str, &str)]| {
            Config::parse(
                &pairs
                    .iter()
                    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                    .collect(),
            )
        };
        // Unset keeps the selected provider (legacy, until its tests are rewritten).
        assert_eq!(
            parse(&[]).unwrap().claim_checker(),
            Some(EvidenceProvider::Openai)
        );
        assert_eq!(
            parse(&[("EVIDENCE_PROVIDER", "jev")])
                .unwrap()
                .claim_checker(),
            Some(EvidenceProvider::Jev)
        );
        // off runs no checker for either provider; block is always Jev, never the OpenAI writer.
        for provider in ["openai", "jev"] {
            let off = parse(&[("EVIDENCE_PROVIDER", provider), ("CLAIM_CHECK", "off")]).unwrap();
            assert_eq!(off.claim_checker(), None);
            let block =
                parse(&[("EVIDENCE_PROVIDER", provider), ("CLAIM_CHECK", "block")]).unwrap();
            assert_eq!(block.claim_checker(), Some(EvidenceProvider::Jev));
        }
        assert!(parse(&[("CLAIM_CHECK", "self")]).is_err());
        // Live block without a Jev key cannot start.
        let live = [
            ("AI_MODE", "live"),
            ("AI_LIVE_CALLS_ENABLED", "true"),
            ("CLAIM_CHECK", "block"),
        ];
        assert!(parse(&live).is_err());
    }
    #[test]
    fn web_evidence_settings_mirror_the_environment_contract() {
        let c = Config::parse(&HashMap::new()).unwrap();
        assert_eq!(c.jev_model, "jev-1.14.0");
        assert_eq!(
            (c.tinyfish_daily_search_limit, c.tinyfish_daily_fetch_limit),
            (1000, 300)
        );
        assert_eq!(
            (
                c.tinyfish_daily_search_limit_per_space,
                c.tinyfish_daily_fetch_limit_per_space
            ),
            (200, 60)
        );
        assert_eq!((c.web_min_confidence, c.graph_auto_approve), (0.6, 0.9));
        assert!(c.tinyfish().is_none() && c.jev().is_none());
        let with = |k: &str, v: &str| Config::parse(&HashMap::from([(k.to_owned(), v.to_owned())]));
        assert_eq!(
            with("JEV_MODEL", "jev-1.13.0").unwrap().jev_model,
            "jev-1.13.0"
        );
        for (k, v) in [
            ("JEV_MODEL", "jev-latest"),
            ("JEV_MODEL", "jev-1.14"),
            ("TINYFISH_DAILY_SEARCH_LIMIT", "0"),
            ("TINYFISH_DAILY_SEARCH_LIMIT", "12001"),
            ("TINYFISH_DAILY_FETCH_LIMIT", "+5"),
            ("TINYFISH_DAILY_FETCH_LIMIT", "1001"),
            ("WEB_EVIDENCE_MIN_CONFIDENCE", "1.01"),
            ("WEB_EVIDENCE_MIN_CONFIDENCE", "NaN"),
            ("GRAPH_AUTO_APPROVE", "9e-1"),
            ("TINYFISH_API_KEY", "has space"),
            ("TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE", "0"),
            ("TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE", "1001"),
        ] {
            assert!(with(k, v).is_err(), "{k}={v}");
        }
        // Same rejected forms as tests/foundation/environment.test.ts.
        for k in [
            "TINYFISH_DAILY_SEARCH_LIMIT",
            "TINYFISH_DAILY_FETCH_LIMIT",
            "TINYFISH_DAILY_SEARCH_LIMIT_PER_SPACE",
            "TINYFISH_DAILY_FETCH_LIMIT_PER_SPACE",
        ] {
            for v in [
                "1e3", "+5", "-5", "0x10", " 5", "5 ", "5\t", "5.0", "5_0", "Infinity", "NaN",
            ] {
                assert!(with(k, v).is_err(), "{k}={v:?}");
            }
            assert!(with(k, "5").is_ok(), "{k}");
        }
        for k in ["WEB_EVIDENCE_MIN_CONFIDENCE", "GRAPH_AUTO_APPROVE"] {
            for v in [
                "9e-1", "1E0", "+0.6", "-0", "0x1", " 0.6 ", "0.6\n", ".6", "6.", "0,6", "NaN",
                "Infinity", "1.01",
            ] {
                assert!(with(k, v).is_err(), "{k}={v:?}");
            }
            for (v, n) in [("0", 0.0), ("1", 1.0), ("0.75", 0.75), ("1.0", 1.0)] {
                let c = with(k, v).unwrap();
                let got = if k == "GRAPH_AUTO_APPROVE" {
                    c.graph_auto_approve
                } else {
                    c.web_min_confidence
                };
                assert_eq!(got, n, "{k}={v}");
            }
        }
        let live = Config::parse(&HashMap::from([
            ("AI_MODE".to_owned(), "live".to_owned()),
            ("AI_LIVE_CALLS_ENABLED".into(), "true".into()),
            ("TINYFISH_API_KEY".into(), "fixture".into()),
            ("TYPESAFE_API_KEY".into(), "fixture".into()),
        ]))
        .unwrap();
        assert!(live.tinyfish().is_some() && live.jev().is_some());
        assert_eq!(
            live.jev_dependency(),
            EvidenceProvider::Jev,
            "configured Jev joins admission"
        );
    }

    fn vars(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    }
    #[test]
    fn service_endpoints_are_fixed_outside_tests_and_loopback_inside() {
        let c = Config::parse(&HashMap::new()).unwrap();
        assert_eq!(
            (
                c.bind.as_str(),
                c.internal_host.as_str(),
                c.auth_url.as_str()
            ),
            ("127.0.0.1:3810", "127.0.0.1:3810", "http://127.0.0.1:3811")
        );
        assert!(!c.test_mode);
        // Production-like defaults refuse any other port or address.
        for (k, v) in [
            ("API_BIND_ADDRESS", "127.0.0.1:3930"),
            ("API_BIND_ADDRESS", "0.0.0.0:3810"),
            ("AUTH_INTERNAL_URL", "http://127.0.0.1:3931"),
            ("API_INTERNAL_URL", "http://127.0.0.1:3930"),
        ] {
            assert!(Config::parse(&vars(&[(k, v)])).is_err(), "{k}={v}");
        }
        let test = [
            ("NODE_ENV", "test"),
            ("API_BIND_ADDRESS", "127.0.0.1:3930"),
            ("API_INTERNAL_URL", "http://127.0.0.1:3930"),
            ("AUTH_INTERNAL_URL", "http://127.0.0.1:3931"),
        ];
        let c = Config::parse(&vars(&test)).unwrap();
        assert_eq!(
            (
                c.bind.as_str(),
                c.internal_host.as_str(),
                c.auth_url.as_str(),
                c.test_mode
            ),
            (
                "127.0.0.1:3930",
                "127.0.0.1:3930",
                "http://127.0.0.1:3931",
                true
            )
        );
        let with = |k: &str, v: &str| {
            let mut all = test.to_vec();
            all.retain(|(key, _)| *key != k);
            all.push((k, v));
            Config::parse(&vars(&all))
        };
        for (k, v) in [
            ("API_BIND_ADDRESS", "0.0.0.0:3930"),
            ("API_BIND_ADDRESS", "127.0.0.1:80"),
            ("API_BIND_ADDRESS", "127.0.0.1:99999"),
            ("API_INTERNAL_URL", "http://127.0.0.1:3810"),
            ("AUTH_INTERNAL_URL", "http://127.0.0.1:80"),
            ("AUTH_INTERNAL_URL", "http://example.com:3931"),
            ("APP_ORIGIN", "https://noti.school"),
            (
                "DATABASE_URL",
                "postgresql://noti_school_api:x@127.0.0.1:5432/noti_school",
            ),
        ] {
            assert!(with(k, v).is_err(), "{k}={v}");
        }
        assert!(
            with(
                "DATABASE_URL",
                "postgresql://noti_school_api:x@127.0.0.1:5432/noti_school_test_saas"
            )
            .is_ok()
        );
    }
    #[test]
    fn registration_and_trusted_proxy_follow_the_environment_contract() {
        let c = Config::parse(&HashMap::new()).unwrap();
        assert_eq!(c.registration, Registration::InviteOnly);
        assert!(c.edge_secret.is_none());
        let on = Config::parse(&vars(&[("REGISTRATION_MODE", "institution_domains")])).unwrap();
        assert_eq!(on.registration, Registration::InstitutionDomains);
        assert!(Config::parse(&vars(&[("REGISTRATION_MODE", "open")])).is_err());
        let secret = "e".repeat(32);
        let proxied = Config::parse(&vars(&[
            ("TRUSTED_PROXY", "cloudflare"),
            ("EDGE_SECRET", &secret),
        ]))
        .unwrap();
        assert_eq!(proxied.edge_secret.as_deref(), Some(secret.as_str()));
        for pairs in [
            vec![("TRUSTED_PROXY", "cloudflare")],
            vec![("TRUSTED_PROXY", "cloudflare"), ("EDGE_SECRET", "short")],
            vec![("TRUSTED_PROXY", "everyone")],
        ] {
            assert!(Config::parse(&vars(&pairs)).is_err(), "{pairs:?}");
        }
        // Without the cloudflare mode an EDGE_SECRET grants nothing.
        assert!(
            Config::parse(&vars(&[("EDGE_SECRET", &secret)]))
                .unwrap()
                .edge_secret
                .is_none()
        );
    }
}
