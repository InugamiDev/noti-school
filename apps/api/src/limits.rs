// intent: bounded in-memory sliding-window limits for public endpoints, keyed by visitor address.
// With TRUSTED_PROXY=cloudflare the visitor is CF-Connecting-IP, believed ONLY when the TCP peer is
// loopback AND the request carries X-Noti-Edge: EDGE_SECRET (a loopback peer alone proves nothing: SSH
// tunnels and other local processes are loopback too). Otherwise the socket peer is the key.
// status: done | next: none | confidence: high
use crate::{
    config::Config,
    error::{Error, Result},
};
use axum::http::HeaderMap;
use std::{
    collections::{HashMap, VecDeque},
    net::{IpAddr, SocketAddr},
    sync::Mutex,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;

const MAX_KEYS: usize = 20_000;

#[derive(Default)]
pub struct RateLimits(Mutex<HashMap<String, VecDeque<Instant>>>);

impl RateLimits {
    // Records one hit for (bucket,key) and fails with rate_limited when more than `max` hits fall in
    // `window`. A full table first drops expired keys; if it is still full, new keys are refused
    // (fail closed) rather than letting memory grow without bound.
    pub fn hit(&self, bucket: &str, key: &str, max: usize, window: Duration) -> Result<()> {
        self.hit_at(Instant::now(), bucket, key, max, window)
    }
    fn hit_at(
        &self,
        now: Instant,
        bucket: &str,
        key: &str,
        max: usize,
        window: Duration,
    ) -> Result<()> {
        let mut map = self.0.lock().map_err(|_| Error("core_unavailable"))?;
        let id = format!("{bucket}\u{0}{key}");
        if map.len() >= MAX_KEYS && !map.contains_key(&id) {
            map.retain(|_, hits| {
                hits.back()
                    .is_some_and(|last| now.saturating_duration_since(*last) < window)
            });
            if map.len() >= MAX_KEYS {
                return Err(Error("rate_limited"));
            }
        }
        let hits = map.entry(id).or_default();
        while hits
            .front()
            .is_some_and(|first| now.saturating_duration_since(*first) >= window)
        {
            hits.pop_front();
        }
        if hits.len() >= max {
            return Err(Error("rate_limited"));
        }
        hits.push_back(now);
        Ok(())
    }
}

// Request extension set by the boundary middleware for every request.
#[derive(Clone, Debug)]
pub struct Visitor(pub String);

// The visitor's address for rate-limit keys; "unknown" when neither peer nor proof is available.
pub fn visitor(config: &Config, headers: &HeaderMap, peer: Option<SocketAddr>) -> String {
    let Some(peer) = peer else {
        return "unknown".into();
    };
    if let Some(secret) = &config.edge_secret
        && peer.ip().is_loopback()
        && headers.get_all("x-noti-edge").iter().count() == 1
        && headers
            .get("x-noti-edge")
            .is_some_and(|v| bool::from(v.as_bytes().ct_eq(secret.as_bytes())))
        && headers.get_all("cf-connecting-ip").iter().count() == 1
        && let Some(ip) = headers
            .get("cf-connecting-ip")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse::<IpAddr>().ok())
    {
        return ip.to_string();
    }
    peer.ip().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap as Vars;

    fn config(proxy: bool) -> Config {
        let mut vars = Vars::new();
        if proxy {
            vars.insert("TRUSTED_PROXY".to_owned(), "cloudflare".to_owned());
            vars.insert("EDGE_SECRET".to_owned(), "e".repeat(32));
        }
        Config::parse(&vars).unwrap()
    }
    fn headers(edge: Option<&str>, ip: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        if let Some(edge) = edge {
            h.insert("x-noti-edge", edge.parse().unwrap());
        }
        h.insert("cf-connecting-ip", ip.parse().unwrap());
        h
    }
    #[test]
    fn window_slides_and_buckets_are_independent() {
        let limits = RateLimits::default();
        let start = Instant::now();
        let window = Duration::from_secs(60);
        for _ in 0..3 {
            limits.hit_at(start, "a", "k", 3, window).unwrap();
        }
        assert_eq!(
            limits.hit_at(start, "a", "k", 3, window).unwrap_err().0,
            "rate_limited"
        );
        limits.hit_at(start, "b", "k", 3, window).unwrap();
        limits.hit_at(start, "a", "other", 3, window).unwrap();
        limits
            .hit_at(start + window, "a", "k", 3, window)
            .expect("window elapsed");
    }
    #[test]
    fn forwarded_address_needs_loopback_peer_and_edge_proof() {
        let loopback: SocketAddr = "127.0.0.1:50000".parse().unwrap();
        let remote: SocketAddr = "203.0.113.9:50000".parse().unwrap();
        let edge = "e".repeat(32);
        let proxied = config(true);
        assert_eq!(
            visitor(
                &proxied,
                &headers(Some(&edge), "198.51.100.7"),
                Some(loopback)
            ),
            "198.51.100.7"
        );
        // Wrong or missing proof, or a non-loopback peer: the header is ignored.
        assert_eq!(
            visitor(
                &proxied,
                &headers(Some("x"), "198.51.100.7"),
                Some(loopback)
            ),
            "127.0.0.1"
        );
        assert_eq!(
            visitor(&proxied, &headers(None, "198.51.100.7"), Some(loopback)),
            "127.0.0.1"
        );
        assert_eq!(
            visitor(
                &proxied,
                &headers(Some(&edge), "198.51.100.7"),
                Some(remote)
            ),
            "203.0.113.9"
        );
        assert_eq!(
            visitor(&proxied, &headers(Some(&edge), "not-an-ip"), Some(loopback)),
            "127.0.0.1"
        );
        // TRUSTED_PROXY=none never reads the header.
        assert_eq!(
            visitor(
                &config(false),
                &headers(Some(&edge), "198.51.100.7"),
                Some(loopback)
            ),
            "127.0.0.1"
        );
        assert_eq!(visitor(&proxied, &HeaderMap::new(), None), "unknown");
    }
}
