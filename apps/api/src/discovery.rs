// intent: ask-time web discovery inside a 60 s sub-budget of the 140 s work timeout. Search (domain
// restricted, then open), dedupe, skip blocked, fetch <= 6 URLs in one batch, chunk, embed <= 40
// chunks, rank by vector distance and hand <= 8 passages to Jev scoring. Quota, rate limits and
// timeouts end discovery quietly so the answer abstains honestly; paid-provider errors still fail.
// status: done | next: live TinyFish latency and allowance verification | confidence: medium
use crate::{
    AppState,
    error::Result,
    pipeline::{Run, WEB_CURRENT, WebHit, vector_literal},
    tinyfish::WebError,
    web,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::time::{Duration, Instant};
use uuid::Uuid;

pub const VERSION: &str = "discovery-v1";
const SEARCH_TIMEOUT: Duration = Duration::from_secs(10);
// A stale cached page is refreshed before retrieval, so the answer waits for it; a slow refresh is cut
// short and the answer goes on without that page (measured: an 11.6 s refresh on 16 Dec 2026).
const REFRESH_TIMEOUT: Duration = Duration::from_secs(8);
const FETCH_TIMEOUT: Duration = Duration::from_secs(30);

enum Search {
    Done(Vec<String>),
    Call {
        hash: String,
        query: String,
        domains: Vec<String>,
        limit: Duration,
    },
}
pub const SUB_BUDGET: Duration = Duration::from_secs(60);
pub const MAX_FETCH: usize = 6;
pub const MAX_EMBED: usize = 40;
pub const MAX_SCORE: usize = 8;
const EMBED_BATCH_BYTES: usize = 48_000;

// Discovery needs live mode, TinyFish and Jev keys; prices/budget are checked by admission.
pub fn configured(s: &AppState) -> bool {
    s.config.ai_keys().is_ok() && s.config.tinyfish().is_some() && s.config.jev().is_some()
}

pub struct Session {
    key: String,
    // (global, per-institution) daily limits.
    fetch_limit: (u32, u32),
    search_limit: (u32, u32),
    started: Option<Instant>,
    fetched: usize,
    embedded: usize,
    embed_stage: usize,
    searches: usize,
    cached_searches: usize,
    pages: usize,
    attachment_pages: usize,
    notes: BTreeSet<&'static str>,
}
impl Session {
    pub fn new(s: &AppState) -> Option<Self> {
        configured(s).then(|| Self {
            key: s.config.tinyfish().unwrap_or_default().to_owned(),
            fetch_limit: (
                s.config.tinyfish_daily_fetch_limit,
                s.config.tinyfish_daily_fetch_limit_per_space,
            ),
            search_limit: (
                s.config.tinyfish_daily_search_limit,
                s.config.tinyfish_daily_search_limit_per_space,
            ),
            started: None,
            fetched: 0,
            embedded: 0,
            embed_stage: 0,
            searches: 0,
            cached_searches: 0,
            pages: 0,
            attachment_pages: 0,
            notes: BTreeSet::new(),
        })
    }
    // The sub-budget starts at the first web action of this ask.
    fn remaining(&mut self) -> Option<Duration> {
        let started = *self.started.get_or_insert_with(Instant::now);
        let left = SUB_BUDGET.checked_sub(started.elapsed())?;
        if left < Duration::from_millis(500) {
            self.notes.insert("timeout");
            return None;
        }
        Some(left)
    }
    fn web_failure(&mut self, e: WebError) {
        self.notes.insert(e.code());
    }
    // True when quota, rate limits, provider failure or time cut discovery short.
    pub fn limited(&self) -> bool {
        !self.notes.is_empty()
    }
    pub fn trace(&self, at: Instant, survivors: usize) -> Value {
        json!({"stage":"discovery","provider":"tinyfish","version":VERSION,"duration_ms":at.elapsed().as_millis() as u64,
            "searches":self.searches,"cached_searches":self.cached_searches,"fetched_urls":self.fetched,"stored_pages":self.pages,
            "embedded_chunks":self.embedded,"output_count":survivors,"limits":self.notes.iter().collect::<Vec<_>>()})
    }

    // intent: a search is planned (cache, quota, time left) under &mut self, then the provider calls of
    // one ask run concurrently, then results are recorded. TinyFish search takes 3-7 s (measured
    // 16 Dec 2026), so two sequential searches doubled the wait. status: done | confidence: high
    async fn plan_search(
        &mut self,
        s: &AppState,
        institution: Uuid,
        query: &str,
        domains: &[String],
        language: &str,
    ) -> Result<Search> {
        let pool = s.pool()?;
        let hash = web::search_hash(query, domains, language);
        if let Some(urls) = web::cached_search(pool, institution, &hash).await? {
            self.cached_searches += 1;
            return Ok(Search::Done(urls));
        }
        if s.web.health() == Some(WebError::Quota) {
            self.notes.insert("quota_exhausted");
            return Ok(Search::Done(vec![]));
        }
        let Some(left) = self.remaining() else {
            return Ok(Search::Done(vec![]));
        };
        if !web::take_usage(pool, institution, "search", 1, self.search_limit).await? {
            self.notes.insert("quota_exhausted");
            return Ok(Search::Done(vec![]));
        }
        self.searches += 1;
        Ok(Search::Call {
            hash,
            query: query.to_owned(),
            domains: domains.to_vec(),
            limit: left.min(SEARCH_TIMEOUT),
        })
    }
    async fn call_search(
        s: &AppState,
        key: &str,
        language: &str,
        plan: Search,
    ) -> (
        Search,
        Option<std::result::Result<Vec<crate::tinyfish::SearchHit>, WebError>>,
    ) {
        let Search::Call {
            query,
            domains,
            limit,
            ..
        } = &plan
        else {
            return (plan, None);
        };
        let call = s.web.search(key, query, domains, language);
        // None after a Call means the time limit ended the search.
        let result = tokio::time::timeout(*limit, call).await.ok();
        (plan, result)
    }
    async fn finish_search(
        &mut self,
        s: &AppState,
        institution: Uuid,
        language: &str,
        (plan, result): (
            Search,
            Option<std::result::Result<Vec<crate::tinyfish::SearchHit>, WebError>>,
        ),
    ) -> Result<Vec<String>> {
        match (plan, result) {
            (Search::Done(urls), _) => Ok(urls),
            (
                Search::Call {
                    hash,
                    query,
                    domains,
                    ..
                },
                Some(Ok(hits)),
            ) => {
                let params = json!({"include_domains":domains,"language":language,"page":1,"query_chars":query.chars().count()});
                web::store_search(s.pool()?, institution, &hash, params, &hits).await?;
                Ok(hits.into_iter().map(|h| h.url).collect())
            }
            (Search::Call { .. }, None) => {
                self.notes.insert("timeout");
                Ok(vec![])
            }
            (Search::Call { .. }, Some(Err(e))) => {
                self.web_failure(e);
                Ok(vec![])
            }
        }
    }

    // One TinyFish batch for the given URLs (each with its cached document, if any). Returns the
    // versions whose content is current after the fetch.
    async fn fetch(
        &mut self,
        run: &Run<'_>,
        targets: Vec<(String, Option<web::Doc>)>,
        cap: Duration,
    ) -> Result<Vec<web::Stored>> {
        let s = run.state;
        let pool = s.pool()?;
        let n = targets.len().min(MAX_FETCH.saturating_sub(self.fetched));
        let targets = &targets[..n];
        if targets.is_empty() {
            return Ok(vec![]);
        }
        if s.web.health() == Some(WebError::Quota) {
            self.notes.insert("quota_exhausted");
            return Ok(vec![]);
        }
        let Some(left) = self.remaining() else {
            return Ok(vec![]);
        };
        if !web::take_usage(pool, run.institution, "fetch", n as i32, self.fetch_limit).await? {
            self.notes.insert("quota_exhausted");
            return Ok(vec![]);
        }
        self.fetched += n;
        let urls: Vec<String> = targets.iter().map(|(u, _)| u.clone()).collect();
        let etag = match targets {
            [(_, Some(doc))] => doc.etag.clone(),
            _ => None,
        };
        let call = s.web.fetch(&self.key, &urls, etag.as_deref());
        let fetched = match tokio::time::timeout(left.min(cap), call).await {
            Ok(Ok(f)) => f,
            Ok(Err(e)) => {
                self.web_failure(e);
                return Ok(vec![]);
            }
            Err(_) => {
                self.notes.insert("timeout");
                return Ok(vec![]);
            }
        };
        let mut stored = Vec::new();
        for (requested, doc) in targets {
            let page = fetched.pages.iter().find(|p| &p.url == requested);
            let usable = match page {
                Some(page) => self.accept(run, requested, doc.as_ref(), page).await?,
                None => None,
            };
            match usable {
                Some(result) => stored.push(result),
                None => {
                    if let Some(doc) = doc {
                        web::mark_failed(pool, run.institution, doc.id).await?;
                    }
                }
            }
        }
        Ok(stored)
    }
    // https final URL on a public host only, never a variant or redirect target of a blocked page;
    // not_modified refreshes just the fetch time.
    async fn accept(
        &mut self,
        run: &Run<'_>,
        requested: &str,
        doc: Option<&web::Doc>,
        page: &crate::tinyfish::Page,
    ) -> Result<Option<web::Stored>> {
        let pool = run.state.pool()?;
        let Ok(final_url) = crate::ssrf::web_url(&page.final_url) else {
            return Ok(None);
        };
        let Some(host) = web::host_of(final_url.as_str()) else {
            return Ok(None);
        };
        if crate::ssrf::public_host(&host).await.is_err()
            || web::blocked(pool, run.institution, &[requested, final_url.as_str()]).await?
        {
            return Ok(None);
        }
        if page.not_modified {
            let Some(doc) = doc.filter(|d| d.source_id.is_some()) else {
                return Ok(None);
            };
            web::touch(pool, run.institution, doc.id).await?;
            let version: Option<Uuid> = sqlx::query_scalar(
                "SELECT current_version_id FROM product.sources WHERE institution_id=$1 AND id=$2",
            )
            .bind(run.institution)
            .bind(doc.source_id)
            .fetch_one(pool)
            .await?;
            return Ok(version
                .zip(doc.source_id)
                .map(|(version, source)| web::Stored {
                    doc: doc.id,
                    source,
                    version,
                    changed: false,
                    unembedded: vec![],
                }));
        }
        // Attached PDFs on an allowed host are read and stored with the notice that links them.
        let mut attached = String::new();
        if self.attachment_pages < crate::attachments::PAGES_PER_ASK
            && let Some(left) = self.remaining()
        {
            self.attachment_pages += 1;
            attached =
                crate::attachments::collect(run.state, run.institution, final_url.as_str(), left)
                    .await;
        }
        let with_attachments;
        let page = if attached.is_empty() {
            page
        } else {
            let mut copy = page.clone();
            copy.text = Some(format!(
                "{}{attached}",
                page.text.as_deref().unwrap_or_default()
            ));
            with_attachments = copy;
            &with_attachments
        };
        let stored =
            web::store_page(pool, run.institution, requested, page, &final_url, &host).await?;
        if let Some(stored) = &stored {
            self.pages += 1;
            if stored.changed {
                crate::ontology::enqueue(run.state, run.institution, stored.version, run.user)
                    .await?;
            }
        }
        Ok(stored)
    }

    // Embeds at most MAX_EMBED new chunks per ask, most question-overlapping first, in request
    // bodies kept below the 64 KiB transport cap.
    async fn embed(&mut self, run: &Run<'_>, question: &str, stored: &[web::Stored]) -> Result<()> {
        let terms: BTreeSet<String> = question
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| t.chars().count() > 1)
            .map(str::to_lowercase)
            .collect();
        let mut chunks: Vec<(usize, usize, Uuid, String)> = stored
            .iter()
            .flat_map(|s| s.unembedded.iter())
            .enumerate()
            .map(|(n, (id, text))| {
                let lower = text.to_lowercase();
                let overlap = terms.iter().filter(|t| lower.contains(t.as_str())).count();
                (overlap, n, *id, text.clone())
            })
            .collect();
        chunks.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
        chunks.truncate(MAX_EMBED.saturating_sub(self.embedded));
        let mut batch: Vec<(Uuid, String)> = Vec::new();
        let mut bytes = 0;
        let mut batches = Vec::new();
        for (_, _, id, text) in chunks {
            // Serialized (escaped) size, so quotes and newlines cannot push a body past the cap.
            let size = serde_json::to_string(&text).map_or(text.len() * 6, |t| t.len()) + 1;
            if !batch.is_empty() && bytes + size > EMBED_BATCH_BYTES {
                batches.push(std::mem::take(&mut batch));
                bytes = 0;
            }
            bytes += size;
            batch.push((id, text));
        }
        if !batch.is_empty() {
            batches.push(batch);
        }
        for batch in batches {
            if self.remaining().is_none() {
                break;
            }
            let stage = format!("web_embedding_{}", self.embed_stage);
            self.embed_stage += 1;
            let inputs: Vec<String> = batch.iter().map(|(_, t)| t.clone()).collect();
            let vectors = run.embed_batch(&stage, &inputs).await?;
            for ((id, _), vector) in batch.iter().zip(vectors) {
                sqlx::query("UPDATE product.chunks SET embedding=$3::public.vector,embedding_model='text-embedding-3-small' WHERE institution_id=$1 AND id=$2 AND embedding IS NULL")
                    .bind(run.institution).bind(id).bind(vector_literal(&vector)).execute(run.state.pool()?).await?;
            }
            self.embedded += batch.len();
        }
        Ok(())
    }

    // Re-fetch stale cached pages that retrieval wants to use (shares the fetch/embed budget).
    pub async fn refresh(&mut self, run: &Run<'_>, question: &str, stale: &[WebHit]) -> Result<()> {
        let mut targets: Vec<(String, Option<web::Doc>)> = Vec::new();
        for hit in stale {
            if targets.iter().any(|(u, _)| *u == hit.url) {
                continue;
            }
            if let Some(doc) = web::doc_by_url(run.state.pool()?, run.institution, &hit.url).await?
                && !doc.blocked
            {
                targets.push((hit.url.clone(), Some(doc)));
            }
        }
        let stored = self.fetch(run, targets, REFRESH_TIMEOUT).await?;
        self.embed(run, question, &stored).await
    }

    // Returns at most MAX_SCORE unscored web passages ranked against the question.
    pub async fn discover(
        &mut self,
        run: &Run<'_>,
        b: &crate::retrieval::Ask,
        space: &web::Space,
        vector: &[f32],
        exclude: &BTreeSet<Uuid>,
    ) -> Result<Vec<Value>> {
        let s = run.state;
        let pool = s.pool()?;
        let mut urls = Vec::new();
        // Domain-restricted results come first, then the open search; both calls run at once.
        let domain = if space.domains.is_empty() {
            Search::Done(vec![])
        } else {
            self.plan_search(s, run.institution, &b.question, &space.domains, &b.language)
                .await?
        };
        let open = if space.personal {
            b.question.clone()
        } else {
            format!("{} {}", b.question, space.name)
        };
        let open = self
            .plan_search(s, run.institution, &open, &[], &b.language)
            .await?;
        let (domain, open) = tokio::join!(
            Self::call_search(s, &self.key, &b.language, domain),
            Self::call_search(s, &self.key, &b.language, open),
        );
        urls.extend(
            self.finish_search(s, run.institution, &b.language, domain)
                .await?,
        );
        urls.extend(
            self.finish_search(s, run.institution, &b.language, open)
                .await?,
        );
        let mut seen = BTreeSet::new();
        let mut sources: Vec<Uuid> = Vec::new();
        let mut targets: Vec<(String, Option<web::Doc>)> = Vec::new();
        for raw in urls {
            let Ok(url) = crate::ssrf::web_url(&raw) else {
                continue;
            };
            let url = url.to_string();
            // URL variants (tracking parameters, trailing slash, case) count once.
            let Some(key) = web::url_key(&url) else {
                continue;
            };
            if !seen.insert(key) || seen.len() > 3 * MAX_FETCH {
                continue;
            }
            match web::doc_by_url(pool, run.institution, &url).await? {
                Some(doc) if doc.blocked => {}
                Some(doc) if doc.fresh => sources.extend(doc.source_id),
                doc => {
                    if targets.len() < MAX_FETCH.saturating_sub(self.fetched) {
                        // A known page is re-fetched under its stored URL, not the variant.
                        let url = doc.as_ref().map_or(url, |d| d.url.clone());
                        if !targets.iter().any(|(u, _)| *u == url) {
                            targets.push((url, doc));
                        }
                    }
                }
            }
        }
        let stored = self.fetch(run, targets, FETCH_TIMEOUT).await?;
        sources.extend(stored.iter().map(|s| s.source));
        self.embed(run, &b.question, &stored).await?;
        if sources.is_empty() {
            return Ok(vec![]);
        }
        let exclude: Vec<Uuid> = exclude.iter().copied().collect();
        let ranked: Vec<Uuid> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT c.id {WEB_CURRENT} AND s.id=ANY($3) AND c.id<>ALL($4) AND c.embedding IS NOT NULL ORDER BY c.embedding <=> $5::public.vector,c.id LIMIT {MAX_SCORE}")))
            .bind(run.institution).bind(run.user).bind(&sources).bind(&exclude).bind(vector_literal(vector)).fetch_all(pool).await?;
        Ok(
            crate::pipeline::web_passages(s, run.institution, run.user, &ranked)
                .await?
                .into_iter()
                .map(|(e, _)| e)
                .collect(),
        )
    }
}
