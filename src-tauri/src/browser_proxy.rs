use std::io::Read;
use std::time::Duration;
use url::Url;

pub struct ProxiedResponse {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

pub fn fetch_proxied(target_url: &str, panel_id: &str, origin: &str) -> Result<ProxiedResponse, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout_read(Duration::from_secs(15))
        .build();
    let request = agent
        .get(target_url)
        .set(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        )
        .set("Accept", "*/*");

    let (status, content_type, final_url, bytes) = match request.call() {
        Ok(resp) => read_ureq_response(200, resp)?,
        Err(ureq::Error::Status(code, resp)) => read_ureq_response(code, resp)?,
        Err(err) => return Err(err.to_string()),
    };

    let page_url = Url::parse(&final_url).unwrap_or_else(|_| {
        Url::parse(target_url).unwrap_or_else(|_| Url::parse("https://localhost/").expect("fallback url"))
    });
    let lowered = content_type.to_ascii_lowercase();
    let looks_html = lowered.contains("text/html")
        || lowered.contains("application/xhtml")
        || (content_type.is_empty() && looks_like_html(&bytes));
    let looks_css = lowered.contains("text/css") || target_url.to_ascii_lowercase().contains(".css");

    if looks_html {
        let html = String::from_utf8_lossy(&bytes);
        let rewritten = rewrite_html(&html, &page_url, origin, panel_id);
        return Ok(ProxiedResponse {
            status,
            content_type: "text/html; charset=utf-8".to_string(),
            body: rewritten.into_bytes(),
        });
    }

    if looks_css {
        let css = String::from_utf8_lossy(&bytes);
        let rewritten = rewrite_css(&css, &page_url, origin, panel_id);
        return Ok(ProxiedResponse {
            status,
            content_type: if content_type.is_empty() {
                "text/css; charset=utf-8".to_string()
            } else {
                content_type
            },
            body: rewritten.into_bytes(),
        });
    }

    Ok(ProxiedResponse {
        status,
        content_type: if content_type.is_empty() {
            "application/octet-stream".to_string()
        } else {
            content_type
        },
        body: bytes,
    })
}

fn read_ureq_response(status: u16, resp: ureq::Response) -> Result<(u16, String, String, Vec<u8>), String> {
    let final_url = resp.get_url().to_string();
    let content_type = resp.content_type().to_string();
    let mut data = Vec::new();
    let limit = if status == 200 { 10 * 1024 * 1024 } else { 2 * 1024 * 1024 };
    std::io::Read::take(resp.into_reader(), limit)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    Ok((status, content_type, final_url, data))
}

fn looks_like_html(bytes: &[u8]) -> bool {
    let sample = String::from_utf8_lossy(&bytes[..bytes.len().min(256)]).to_ascii_lowercase();
    sample.contains("<html") || sample.contains("<!doctype html") || sample.contains("<head")
}

pub fn rewrite_html(html: &str, page_url: &Url, origin: &str, panel_id: &str) -> String {
    let without_csp = strip_csp_meta(html);
    let without_base = strip_base_tags(&without_csp);
    let rewritten = rewrite_html_urls(&without_base, page_url, origin, panel_id);
    inject_canvas_zoom_bridge(&inject_base_tag(&rewritten, page_url))
}

pub fn rewrite_css(css: &str, page_url: &Url, origin: &str, panel_id: &str) -> String {
    let mut out = String::with_capacity(css.len() + 256);
    let lower = css.to_ascii_lowercase();
    let mut i = 0;
    while i < css.len() {
        if lower[i..].starts_with("@import") {
            out.push_str(&css[i..i + 7]);
            i += 7;
            i = skip_ws(css, i, &mut out);
            if i < css.len() && (css.as_bytes()[i] == b'"' || css.as_bytes()[i] == b'\'') {
                let quote = css.as_bytes()[i] as char;
                out.push(quote);
                i += 1;
                let start = i;
                while i < css.len() && css.as_bytes()[i] as char != quote {
                    i += 1;
                }
                out.push_str(&proxied_or_original(&css[start..i], page_url, origin, panel_id));
                if i < css.len() {
                    out.push(quote);
                    i += 1;
                }
                continue;
            }
        }

        if lower[i..].starts_with("url(") {
            out.push_str("url(");
            i += 4;
            i = skip_ws(css, i, &mut out);
            let quote = if i < css.len() && (css.as_bytes()[i] == b'"' || css.as_bytes()[i] == b'\'') {
                let q = css.as_bytes()[i] as char;
                out.push(q);
                i += 1;
                Some(q)
            } else {
                None
            };
            let start = i;
            while i < css.len() {
                let ch = css.as_bytes()[i] as char;
                if let Some(q) = quote {
                    if ch == q {
                        break;
                    }
                } else if ch == ')' || ch.is_whitespace() {
                    break;
                }
                i += 1;
            }
            out.push_str(&proxied_or_original(css[start..i].trim(), page_url, origin, panel_id));
            if let Some(q) = quote {
                if i < css.len() && css.as_bytes()[i] as char == q {
                    out.push(q);
                    i += 1;
                }
            }
            i = skip_ws(css, i, &mut out);
            if i < css.len() && css.as_bytes()[i] == b')' {
                out.push(')');
                i += 1;
            }
            continue;
        }

        let ch = css[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn strip_csp_meta(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while let Some(rel) = lower[i..].find("<meta") {
        let start = i + rel;
        out.push_str(&html[i..start]);
        let end = html[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .unwrap_or(html.len());
        let tag = lower[start..end].to_string();
        if tag.contains("content-security-policy") {
            i = end;
            continue;
        }
        out.push_str(&html[start..end]);
        i = end;
    }
    out.push_str(&html[i..]);
    out
}

fn strip_base_tags(html: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while let Some(rel) = lower[i..].find("<base") {
        let start = i + rel;
        out.push_str(&html[i..start]);
        let end = html[start..]
            .find('>')
            .map(|offset| start + offset + 1)
            .unwrap_or(html.len());
        i = end;
    }
    out.push_str(&html[i..]);
    out
}

const CANVAS_ZOOM_BRIDGE_SCRIPT: &str = r#"<script>(function(){if(window.__terminusCanvasZoom)return;window.__terminusCanvasZoom=true;window.addEventListener("wheel",function(event){if(!event.ctrlKey&&!event.metaKey)return;event.preventDefault();event.stopPropagation();parent.postMessage({__terminusType:"canvas-zoom",deltaY:event.deltaY,clientX:event.clientX,clientY:event.clientY},"*");},{passive:false,capture:true});})();</script>"#;

fn inject_canvas_zoom_bridge(html: &str) -> String {
    if html.contains("__terminusCanvasZoom") {
        return html.to_string();
    }
    let lower = html.to_ascii_lowercase();
    if let Some(body_at) = lower.rfind("</body>") {
        return format!("{}{}{}", &html[..body_at], CANVAS_ZOOM_BRIDGE_SCRIPT, &html[body_at..]);
    }
    format!("{}{}", html, CANVAS_ZOOM_BRIDGE_SCRIPT)
}

fn inject_base_tag(html: &str, page_url: &Url) -> String {
    let base_tag = format!("<base href=\"{}\">", html_escape(&page_url.to_string()));
    let lower = html.to_ascii_lowercase();
    if let Some(head_at) = lower.find("<head") {
        if let Some(rel_end) = html[head_at..].find('>') {
            let insert_at = head_at + rel_end + 1;
            return format!("{}{}{}", &html[..insert_at], base_tag, &html[insert_at..]);
        }
    }
    format!("{}{}", base_tag, html)
}

fn rewrite_html_urls(html: &str, page_url: &Url, origin: &str, panel_id: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let mut out = String::with_capacity(html.len() + 512);
    let mut i = 0;
    while i < html.len() {
        if let Some((attr, attr_len)) = match_url_attr(&lower[i..]) {
            let before = html[..i].chars().last();
            let boundary_ok = before.map(|ch| ch.is_whitespace() || ch == '<').unwrap_or(true);
            if boundary_ok {
                out.push_str(&html[i..i + attr_len]);
                i += attr_len;
                i = skip_ws(html, i, &mut out);
                if i < html.len() && html.as_bytes()[i] == b'=' {
                    out.push('=');
                    i += 1;
                    i = skip_ws(html, i, &mut out);
                    let (value, next, quote) = read_attr_value(html, i);
                    if let Some(q) = quote {
                        out.push(q);
                    }
                    if attr == "srcset" {
                        out.push_str(&rewrite_srcset(&value, page_url, origin, panel_id));
                    } else if attr == "style" {
                        out.push_str(&rewrite_css(&value, page_url, origin, panel_id));
                    } else {
                        out.push_str(&proxied_or_original(&value, page_url, origin, panel_id));
                    }
                    if let Some(q) = quote {
                        out.push(q);
                    }
                    i = next;
                    continue;
                }
                continue;
            }
        }

        let ch = html[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn match_url_attr(lower_slice: &str) -> Option<(&'static str, usize)> {
    const ATTRS: [&str; 6] = ["srcset", "poster", "action", "style", "href", "src"];
    for attr in ATTRS {
        if lower_slice.starts_with(attr) {
            let next = lower_slice[attr.len()..].chars().next();
            if next.map(|ch| ch.is_whitespace() || ch == '=').unwrap_or(true) {
                return Some((attr, attr.len()));
            }
        }
    }
    None
}

fn read_attr_value(html: &str, start: usize) -> (String, usize, Option<char>) {
    if start >= html.len() {
        return (String::new(), start, None);
    }
    let first = html.as_bytes()[start] as char;
    if first == '"' || first == '\'' {
        let mut i = start + 1;
        while i < html.len() && html.as_bytes()[i] as char != first {
            i += 1;
        }
        let value = html[start + 1..i].to_string();
        let next = if i < html.len() { i + 1 } else { i };
        return (value, next, Some(first));
    }
    let mut i = start;
    while i < html.len() {
        let ch = html.as_bytes()[i] as char;
        if ch.is_whitespace() || ch == '>' {
            break;
        }
        i += 1;
    }
    (html[start..i].to_string(), i, None)
}

fn rewrite_srcset(value: &str, page_url: &Url, origin: &str, panel_id: &str) -> String {
    value
        .split(',')
        .map(|part| {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                return String::new();
            }
            let mut bits = trimmed.split_whitespace();
            let url = bits.next().unwrap_or("");
            let rest: Vec<&str> = bits.collect();
            let rewritten = proxied_or_original(url, page_url, origin, panel_id);
            if rest.is_empty() {
                rewritten
            } else {
                format!("{} {}", rewritten, rest.join(" "))
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

fn proxied_or_original(raw: &str, page_url: &Url, origin: &str, panel_id: &str) -> String {
    let trimmed = html_unescape(raw.trim());
    if should_skip_url(&trimmed) {
        return raw.to_string();
    }
    let resolved = match page_url.join(&trimmed) {
        Ok(url) => url,
        Err(_) => return raw.to_string(),
    };
    if resolved.scheme() != "http" && resolved.scheme() != "https" {
        return raw.to_string();
    }
    if resolved.as_str().starts_with(origin) && resolved.path() == "/browser-proxy" {
        return resolved.to_string();
    }
    proxy_url(origin, panel_id, resolved.as_str())
}

fn proxy_url(origin: &str, panel_id: &str, target: &str) -> String {
    format!(
        "{}/browser-proxy?panelId={}&url={}",
        origin.trim_end_matches('/'),
        utf8_encode(panel_id),
        utf8_encode(target)
    )
}

fn utf8_encode(value: &str) -> String {
    url::form_urlencoded::byte_serialize(value.as_bytes()).collect()
}

fn should_skip_url(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    value.is_empty()
        || value.starts_with('#')
        || lower.starts_with("data:")
        || lower.starts_with("blob:")
        || lower.starts_with("javascript:")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
        || lower.starts_with("about:")
        || lower.starts_with("terminus:")
}

fn skip_ws(input: &str, mut i: usize, out: &mut String) -> usize {
    while i < input.len() {
        let ch = input[i..].chars().next().unwrap();
        if !ch.is_whitespace() {
            break;
        }
        out.push(ch);
        i += ch.len_utf8();
    }
    i
}

fn html_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
}

fn html_unescape(value: &str) -> String {
    value
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_stylesheet_and_keeps_head_attributes() {
        let html = r#"<!doctype html><html><head lang="en"><meta http-equiv="Content-Security-Policy" content="style-src 'self'"><link rel="stylesheet" href="/app.css"></head><body>Hi</body></html>"#;
        let page = Url::parse("https://example.com/docs/page").unwrap();
        let out = rewrite_html(html, &page, "http://127.0.0.1:9", "panel-1");
        let lower = out.to_ascii_lowercase();
        assert!(lower.contains("<head lang=\"en\">"));
        assert!(!lower.contains("content-security-policy"));
        assert!(out.contains("/browser-proxy?"));
        assert!(out.contains("https%3A%2F%2Fexample.com%2Fapp.css") || out.contains("https://example.com/app.css"));
        assert!(out.contains("<base href=\"https://example.com/docs/page\">"));
    }

    #[test]
    fn rewrites_css_urls() {
        let css = "body{background:url('/bg.png')} @import \"/theme.css\";";
        let page = Url::parse("https://example.com/").unwrap();
        let out = rewrite_css(css, &page, "http://127.0.0.1:9", "panel-1");
        assert!(out.contains("/browser-proxy?"));
        assert!(out.contains("bg.png") || out.contains("bg%2Epng"));
        assert!(out.contains("theme.css") || out.contains("theme%2Ecss"));
    }
}
