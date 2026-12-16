// intent: an official notice page often holds one line and a "click here" link; the rules, fees or dates
// are in the attached PDF. TinyFish page text drops link targets, so for hosts the institution allows
// for fetching (ssrf::allowed_hosts) the page HTML is read through the guarded fetch, its PDF links are
// followed, and their text is appended to the page under one heading per PDF page. The heading names
// the file and page, so a citation still points at the exact original (Danny, 16 Dec 2026).
// status: done | next: other attachment types (docx, xlsx) if the pilot needs them | confidence: medium
use crate::{AppState, ssrf};
use std::time::Duration;
use uuid::Uuid;

/// At most this many PDFs are followed per page.
pub const MAX_ATTACHMENTS: usize = 4;
/// Appended text is cut here so one notice cannot flood the chunk store.
pub const MAX_TEXT_CHARS: usize = 200_000;
/// Pages whose attachments are read during one answer; the rest are read on a later fetch.
pub const PAGES_PER_ASK: usize = 2;
/// The whole attachment phase of one page, including every download and parse.
pub const PHASE_TIMEOUT: Duration = Duration::from_secs(25);

/// PDF links in `html`, resolved against `base`, on an allowed host, de-duplicated, in page order.
pub fn pdf_links(html: &str, base: &url::Url, allow: &[String]) -> Vec<url::Url> {
    let mut links: Vec<url::Url> = Vec::new();
    let lower = html.to_ascii_lowercase();
    let mut from = 0;
    while let Some(at) = lower[from..].find("href=") {
        let start = from + at + 5;
        from = start;
        let Some(quote) = html[start..]
            .chars()
            .next()
            .filter(|c| *c == '"' || *c == '\'')
        else {
            continue;
        };
        let body = start + 1;
        let Some(end) = html[body..].find(quote) else {
            break;
        };
        let raw = decode_entities(html[body..body + end].trim());
        from = body + end;
        let Ok(url) = base.join(&raw) else { continue };
        if url.scheme() != "https" && url.scheme() != "http" {
            continue;
        }
        if !url.path().to_ascii_lowercase().ends_with(".pdf") {
            continue;
        }
        let Some(host) = url.host_str() else { continue };
        if !allow.iter().any(|a| a.eq_ignore_ascii_case(host)) {
            continue;
        }
        if !links.contains(&url) {
            links.push(url);
        }
        if links.len() == MAX_ATTACHMENTS {
            break;
        }
    }
    links
}

/// True when `host` is one of `domains` or a subdomain of one.
pub fn owned_host(host: &str, domains: &[String]) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    domains.iter().any(|d| {
        let d = d.trim_end_matches('.').to_ascii_lowercase();
        !d.is_empty() && (host == d || host.ends_with(&format!(".{d}")))
    })
}

fn decode_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&#38;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/// File name shown in the section heading: the last path segment, percent-decoded.
pub fn file_label(url: &url::Url) -> String {
    let last = url
        .path_segments()
        .and_then(|mut s| s.next_back())
        .unwrap_or("attachment.pdf");
    let decoded = percent_decode(last);
    decoded.replace(['#', '\n', '\r'], " ").trim().to_owned()
}

fn percent_decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let Ok(v) = u8::from_str_radix(&raw[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Markdown appended to the page text: one `#` heading per PDF page. Empty when nothing was readable.
pub fn render(parts: &[(String, Vec<String>)]) -> String {
    let mut out = String::new();
    for (label, pages) in parts {
        for (n, text) in pages.iter().enumerate() {
            let text = text.trim();
            if text.is_empty() {
                continue;
            }
            let block = format!("\n\n# Attachment: {label}, page {}\n\n{text}", n + 1);
            if out.chars().count() + block.chars().count() > MAX_TEXT_CHARS {
                return out;
            }
            out.push_str(&block);
        }
    }
    out
}

/// Reads `page_url` (HTML) and its attached PDFs. Any failure skips that item; nothing here fails the
/// answer, because the page text alone is still stored.
pub async fn collect(s: &AppState, institution: Uuid, page_url: &str, limit: Duration) -> String {
    let Ok(mut allow) = ssrf::allowed_hosts(s, institution).await else {
        return String::new();
    };
    let Ok(base) = url::Url::parse(page_url) else {
        return String::new();
    };
    // The page's own host also counts when it is the institution's registered domain or under it
    // (ouaa.hcmiu.edu.vn under hcmiu.edu.vn); its PDFs are then followed on that same host only.
    let domains: Vec<String> = match s.pool() {
        Ok(pool) => sqlx::query_scalar("SELECT domains FROM product.institutions WHERE id=$1")
            .bind(institution)
            .fetch_optional(pool)
            .await
            .ok()
            .flatten()
            .unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    if let Some(host) = base.host_str()
        && owned_host(host, &domains)
        && !allow.iter().any(|a| a.eq_ignore_ascii_case(host))
    {
        allow.push(host.to_ascii_lowercase());
    }
    if !base
        .host_str()
        .is_some_and(|h| allow.iter().any(|a| a.eq_ignore_ascii_case(h)))
    {
        return String::new();
    }
    let work = async {
        let Ok((mime, html)) = ssrf::fetch(page_url, &allow).await else {
            return Vec::new();
        };
        if mime != "text/html" {
            return Vec::new();
        }
        let html = String::from_utf8_lossy(&html);
        let mut parts = Vec::new();
        for link in pdf_links(&html, &base, &allow) {
            let Ok((mime, bytes)) = ssrf::fetch(link.as_str(), &allow).await else {
                continue;
            };
            if mime != "application/pdf" || !bytes.starts_with(b"%PDF-") {
                continue;
            }
            let path = s
                .config
                .uploads
                .join(format!("attachment-{}.pdf", Uuid::new_v4()));
            if tokio::fs::write(&path, &bytes).await.is_err() {
                continue;
            }
            let pages = crate::pdf::extract(&path).await;
            let _ = tokio::fs::remove_file(&path).await;
            if let Ok(pages) = pages {
                parts.push((file_label(&link), pages));
            }
        }
        parts
    };
    match tokio::time::timeout(limit.min(PHASE_TIMEOUT), work).await {
        Ok(parts) => render(&parts),
        Err(_) => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn allow() -> Vec<String> {
        vec!["portal.example.edu".into()]
    }
    #[test]
    fn finds_relative_and_absolute_pdf_links_on_allowed_hosts_only() {
        let base =
            url::Url::parse("https://portal.example.edu/default.aspx?page=notice&id=7").unwrap();
        let html = r#"<a href="Upload/Fees%202026.pdf">here</a>
            <a href='https://portal.example.edu/Upload/Rules.PDF'>rules</a>
            <a href="Upload/Fees%202026.pdf">duplicate</a>
            <a href="https://other.example.com/x.pdf">other host</a>
            <a href="Upload/form.docx">form</a>
            <a href="javascript:void(0)">js</a>
            <a href="default.aspx?page=a&amp;id=8">page</a>"#;
        let links = pdf_links(html, &base, &allow());
        assert_eq!(
            links.iter().map(url::Url::as_str).collect::<Vec<_>>(),
            [
                "https://portal.example.edu/Upload/Fees%202026.pdf",
                "https://portal.example.edu/Upload/Rules.PDF"
            ]
        );
        assert_eq!(file_label(&links[0]), "Fees 2026.pdf");
    }
    #[test]
    fn owned_hosts_are_the_domain_and_its_subdomains_only() {
        let d = vec!["hcmiu.edu.vn".to_string()];
        assert!(owned_host("ouaa.hcmiu.edu.vn", &d) && owned_host("HCMIU.edu.vn.", &d));
        assert!(!owned_host("evilhcmiu.edu.vn", &d) && !owned_host("hcmiu.edu.vn.example.com", &d));
        assert!(!owned_host("x.example.edu", &[String::new()]));
    }
    #[test]
    fn link_count_is_capped() {
        let base = url::Url::parse("https://portal.example.edu/").unwrap();
        let html: String = (0..10)
            .map(|n| format!("<a href=\"f{n}.pdf\">x</a>"))
            .collect();
        assert_eq!(pdf_links(&html, &base, &allow()).len(), MAX_ATTACHMENTS);
    }
    #[test]
    fn render_names_file_and_page_and_skips_blank_pages() {
        let text = render(&[(
            "Fees.pdf".into(),
            vec!["Rate A".into(), "  ".into(), "Rate B".into()],
        )]);
        assert!(text.contains("# Attachment: Fees.pdf, page 1\n\nRate A"));
        assert!(text.contains("# Attachment: Fees.pdf, page 3\n\nRate B"));
        assert!(!text.contains("page 2"));
        let long = render(&[("Big.pdf".into(), vec!["x".repeat(MAX_TEXT_CHARS + 10)])]);
        assert!(long.is_empty());
    }
}
