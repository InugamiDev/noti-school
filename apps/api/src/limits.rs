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

// Keys kept per bucket. Each bucket (one public endpoint, or one per-institution mail ration) has its own
// table, so flooding one endpoint cannot crowd out another (code review 16 Dec 2026, M4).
const MAX_KEYS: usize = 20_000;

type Bucket = HashMap<String, VecDeque<Instant>>;
#[derive(Default)]
pub struct RateLimits(Mutex<HashMap<String, Bucket>>);

impl RateLimits {
    // Records one hit for (bucket,key) and fails with rate_limited when more than `max` hits fall in
    // `window`. A full bucket first drops expired keys; if it is still full, the eighth of keys with the
    // oldest last hit is evicted. Earlier this refused every new key, so ~20,000 rotated addresses locked
    // every new visitor out. Eviction keeps memory bounded; an evicted key only restarts its own window.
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
        let mut buckets = self.0.lock().map_err(|_| Error("core_unavailable"))?;
        let map = buckets.entry(bucket.to_owned()).or_default();
        if map.len() >= MAX_KEYS && !map.contains_key(key) {
            map.retain(|_, hits| {
                hits.back()
                    .is_some_and(|last| now.saturating_duration_since(*last) < window)
            });
            if map.len() >= MAX_KEYS {
                evict_oldest(map, MAX_KEYS / 8);
            }
        }
        let hits = map.entry(key.to_owned()).or_default();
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

// Removes the `n` keys whose last hit is oldest (one partial sort, so a flood pays it once per n inserts).
fn evict_oldest(map: &mut Bucket, n: usize) {
    let mut last: Vec<(Instant, String)> = map
        .iter()
        .filter_map(|(key, hits)| hits.back().map(|at| (*at, key.clone())))
        .collect();
    if last.len() > n {
        last.select_nth_unstable_by_key(n, |(at, _)| *at);
        last.truncate(n);
    }
    for (_, key) in last {
        map.remove(&key);
    }
}

// The rate-limit key for an address: IPv4 as is, IPv6 by its /64 (one subscriber's prefix), so rotating
// addresses inside one prefix counts as one visitor.
fn address_key(ip: IpAddr) -> String {
    match ip {
        IpAddr::V4(_) => ip.to_string(),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => v4.to_string(),
            None => {
                let s = v6.segments();
                format!("{:x}:{:x}:{:x}:{:x}::/64", s[0], s[1], s[2], s[3])
            }
        },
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
        return address_key(ip);
    }
    address_key(peer.ip())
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
        // IPv6 is keyed by its /64; a v4-mapped address is its IPv4.
        for (ip, key) in [
            ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
            ("2001:db8:1:2:bbbb::9", "2001:db8:1:2::/64"),
            ("::ffff:198.51.100.7", "198.51.100.7"),
        ] {
            assert_eq!(
                visitor(&proxied, &headers(Some(&edge), ip), Some(loopback)),
                key
            );
        }
    }
    #[test]
    fn a_full_bucket_evicts_old_keys_instead_of_refusing_everyone() {
        let limits = RateLimits::default();
        let start = Instant::now();
        let window = Duration::from_secs(3600);
        // An established visitor in another bucket is untouched by a flood in this one.
        limits.hit_at(start, "mail", "school", 1, window).unwrap();
        for n in 0..MAX_KEYS {
            limits
                .hit_at(start, "form", &format!("flood-{n}"), 5, window)
                .unwrap();
        }
        limits
            .hit_at(
                start + Duration::from_secs(1),
                "form",
                "new-visitor",
                5,
                window,
            )
            .expect("a full bucket evicts, it does not refuse");
        assert_eq!(
            limits
                .hit_at(start, "mail", "school", 1, window)
                .unwrap_err()
                .0,
            "rate_limited",
            "the other bucket kept its count"
        );
        let size = limits.0.lock().unwrap()["form"].len();
        assert!(size <= MAX_KEYS - MAX_KEYS / 8 + 1, "{size}");
    }
}
