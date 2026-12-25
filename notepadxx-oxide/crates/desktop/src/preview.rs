//! Opaque preview containment, CSP generation, HTML/Markdown/Mermaid sanitization, and Excalidraw validation.

use crate::DesktopError;
use notepadxx_core::parity::{
    is_forbidden_html_attr, is_forbidden_html_tag, matches_preview_workspace_file,
    validate_excalidraw_library_url,
};

/// Origin isolation boundary for contained preview documents.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreviewOrigin {
    Opaque,
}

/// Shared resource policy options for Markdown, diagrams, and HTML previews.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct PreviewPolicyOptions {
    pub allow_external_resources: bool,
    pub source_lines: bool,
}

/// Policy options for standalone HTML previews.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct HtmlPreviewPolicyOptions {
    pub policy: PreviewPolicyOptions,
    pub allow_scripts: bool,
}

/// Sanitized preview HTML wrapped with opaque origin and CSP containment metadata.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContainedPreviewDocument {
    pub origin: PreviewOrigin,
    pub csp: String,
    pub html: String,
    pub blocked_elements: usize,
    pub warnings: Vec<String>,
}

/// Summary extracted from a validated `.excalidraw` JSON payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExcalidrawPreviewSummary {
    pub version: u32,
    pub element_count: usize,
    pub non_deleted_count: usize,
    pub app_state_theme: Option<String>,
}

/// Immutable, data-free bridge script authorized in static preview mode.
pub const HTML_SCROLL_BRIDGE: &str = r#"(() => {
  const send = () => {
    const root = document.scrollingElement || document.documentElement;
    parent.postMessage({ type: 'notepadxx-preview-scroll', scrollTop: root.scrollTop,
      scrollHeight: root.scrollHeight, clientHeight: innerHeight }, '*');
  };
  addEventListener('scroll', send, { passive: true });
  addEventListener('load', send);
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'notepadxx-preview-set-scroll') return;
    const ratio = event.data.ratio;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) return;
    const root = document.scrollingElement || document.documentElement;
    scrollTo(0, ratio * Math.max(0, root.scrollHeight - innerHeight));
  });
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href) return;
    if (href.startsWith('#')) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
    } else {
      parent.postMessage({ type: 'notepadxx-preview-navigate', href }, '*');
    }
  }, true);
  if (typeof ResizeObserver === 'function') new ResizeObserver(send).observe(document.documentElement);
  send();
})();"#;

/// SHA-256 hash of `HTML_SCROLL_BRIDGE` for strict static CSP `script-src`.
pub const HTML_SCROLL_BRIDGE_HASH: &str = "sha256-9YQ43gvnlMSfjwrIeT5y4WWNCRZcxegQCDAjrMaALW4=";

pub const EXCALIDRAW_MARKETPLACE_HOST: &str = "libraries.excalidraw.com";
pub const EXCALIDRAW_TARGET_WINDOW: &str = "notepadxx_window";

/// Generates the strict CSP policy string for contained HTML and Markdown previews.
pub fn html_preview_csp(opts: &HtmlPreviewPolicyOptions) -> String {
    let external = if opts.policy.allow_external_resources {
        " https: http:"
    } else {
        ""
    };
    let script_src = if opts.allow_scripts {
        format!("script-src 'unsafe-inline'{external}")
    } else {
        format!("script-src '{HTML_SCROLL_BRIDGE_HASH}'")
    };
    let connect_src = if opts.policy.allow_external_resources {
        "connect-src https: http: wss: ws:".to_string()
    } else {
        "connect-src 'none'".to_string()
    };

    [
        "default-src 'none'".to_string(),
        script_src,
        format!("style-src 'unsafe-inline'{external}"),
        format!("img-src data:{external}"),
        format!("font-src data:{external}"),
        format!("media-src data:{external}"),
        connect_src,
        "frame-src 'none'".to_string(),
        "worker-src 'none'".to_string(),
        "object-src 'none'".to_string(),
        "base-uri 'none'".to_string(),
        "form-action 'none'".to_string(),
    ]
    .join("; ")
}

/// Returns `true` if `value` is a same-document `#fragment` without whitespace.
pub fn is_local_fragment(value: &str) -> bool {
    let trimmed = value.trim();
    trimmed.starts_with('#') && !trimmed.chars().any(char::is_whitespace)
}

/// Returns `true` if `value` is an allowed `http://`, `https://`, `mailto:`, or `tel:` URI.
pub fn is_external_document_url(value: &str) -> bool {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_whitespace) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    for prefix in ["https://", "http://", "mailto:", "tel:"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            return !rest.is_empty();
        }
    }
    false
}

/// Returns `true` if `value` is a base64-encoded raster `data:image/*` URI.
pub fn is_raster_image_data(value: &str) -> bool {
    let trimmed = value.trim();
    let lower = trimmed.to_ascii_lowercase();
    let Some(after_prefix) = lower.strip_prefix("data:image/") else {
        return false;
    };
    let Some((subtype, payload)) = after_prefix.split_once(";base64,") else {
        return false;
    };
    let valid_subtype = matches!(
        subtype,
        "png" | "jpeg" | "jpg" | "gif" | "webp" | "avif" | "bmp" | "x-icon"
    );
    if !valid_subtype || payload.is_empty() {
        return false;
    }
    payload.bytes().all(|b| {
        b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=') || b.is_ascii_whitespace()
    })
}

/// Validates inline CSS against external URLs, `@import`, comments, escapes, and image loaders.
pub fn is_safe_css(css: &str) -> bool {
    if css.contains('\\') || css.contains("/*") || css.contains('<') || css.contains('>') {
        return false;
    }
    let lower = css.to_ascii_lowercase();
    if lower.contains("@import") {
        return false;
    }
    const BLOCKED_CSS_FUNCTIONS: [&str; 6] = [
        "image-set",
        "image",
        "cross-fade",
        "element",
        "src",
        "expression",
    ];
    if BLOCKED_CSS_FUNCTIONS
        .iter()
        .any(|func| contains_css_call(&lower, func))
    {
        return false;
    }

    let bytes = lower.as_bytes();
    let mut pos = 0usize;
    while let Some(rel) = find_css_call(&lower[pos..], "url") {
        let call_start = pos + rel;
        let open_paren = match lower[call_start..].find('(') {
            Some(off) => call_start + off,
            None => return false,
        };
        let close_paren = match lower[open_paren + 1..].find(')') {
            Some(off) => open_paren + 1 + off,
            None => return false,
        };
        let inner = css[open_paren + 1..close_paren].trim();
        if !is_safe_fragment_css_url(inner) {
            return false;
        }
        pos = (close_paren + 1).min(bytes.len());
    }

    true
}

fn is_css_ident_char(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')
}

fn is_css_call_start(bytes: &[u8], abs: usize) -> bool {
    if abs == 0 || !is_css_ident_char(bytes[abs - 1]) {
        return true;
    }
    if bytes[abs - 1] != b'-' {
        return false;
    }
    // Recognize CSS vendor prefixes such as `-webkit-` or `-moz-` before a function name.
    let mut start = abs - 1;
    while start > 0 && is_css_ident_char(bytes[start - 1]) {
        start -= 1;
    }
    bytes[start] == b'-'
        && start + 1 < abs - 1
        && bytes[start + 1..abs - 1]
            .iter()
            .all(u8::is_ascii_alphanumeric)
}

fn find_css_call(lower: &str, func_name: &str) -> Option<usize> {
    let bytes = lower.as_bytes();
    let mut offset = 0usize;
    while let Some(idx) = lower[offset..].find(func_name) {
        let abs = offset + idx;
        if is_css_call_start(bytes, abs) {
            let after = &lower[abs + func_name.len()..];
            if after
                .trim_start_matches(char::is_whitespace)
                .starts_with('(')
            {
                return Some(abs);
            }
        }
        offset = abs + func_name.len();
    }
    None
}

fn contains_css_call(lower: &str, func_name: &str) -> bool {
    find_css_call(lower, func_name).is_some()
}

fn is_safe_fragment_css_url(inner: &str) -> bool {
    let unquoted = if let Some(s) = inner.strip_prefix('"').and_then(|v| v.strip_suffix('"')) {
        s.trim()
    } else if let Some(s) = inner.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')) {
        s.trim()
    } else {
        inner.trim()
    };
    let Some(id) = unquoted.strip_prefix('#') else {
        return false;
    };
    !id.is_empty()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'.' | b'-'))
}

/// Strips frontmatter and `%%{...}%%` directives from Mermaid source and blocks unsafe CSS/URL directives.
pub fn prepare_mermaid_source(source: &str) -> Result<String, DesktopError> {
    let trimmed = source.trim();
    let without_frontmatter = strip_leading_frontmatter(trimmed);
    let code = strip_mermaid_directives(&without_frontmatter);
    let lower = code.to_ascii_lowercase();

    if contains_css_call(&lower, "url")
        || contains_css_call(&lower, "image-set")
        || contains_css_call(&lower, "image")
        || contains_css_call(&lower, "src")
        || lower.contains("@import")
    {
        return Err(DesktopError::PreviewBlocked(
            "External or escaped CSS resources are not supported in diagrams.".to_string(),
        ));
    }

    for statement in code.split(['\n', ';']) {
        let s = statement.trim_start();
        let s_lower = s.to_ascii_lowercase();
        let is_style_stmt = s_lower
            .strip_prefix("style")
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace))
            || s_lower
                .strip_prefix("classdef")
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(char::is_whitespace));
        if is_style_stmt && (s.contains('\\') || s.contains("/*") || s.contains('@')) {
            return Err(DesktopError::PreviewBlocked(
                "External or escaped CSS resources are not supported in diagrams.".to_string(),
            ));
        }
    }

    Ok(code)
}

fn strip_leading_frontmatter(input: &str) -> String {
    let Some(after_open) = input.strip_prefix("---") else {
        return input.to_string();
    };
    let rest = after_open.trim_start_matches([' ', '\t']);
    let Some(after_nl) = rest
        .strip_prefix('\n')
        .or_else(|| rest.strip_prefix("\r\n"))
    else {
        return input.to_string();
    };

    let mut offset = 0usize;
    for line in after_nl.split_inclusive('\n') {
        let stripped = line.trim_end_matches(['\r', '\n']).trim();
        offset += line.len();
        if stripped == "---" {
            return after_nl[offset..].to_string();
        }
    }
    input.to_string()
}

fn strip_mermaid_directives(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("%%{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 3..];
        if let Some(end) = after.find("}%%") {
            rest = &after[end + 3..];
        } else {
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

/// Validates diagram image URLs prior to rendering.
pub fn assert_mermaid_image_policy(
    image_urls: &[&str],
    opts: &PreviewPolicyOptions,
) -> Result<(), DesktopError> {
    for &url in image_urls {
        if url.trim().is_empty() {
            continue;
        }
        let allowed = is_raster_image_data(url)
            || (opts.allow_external_resources && is_external_document_url(url));
        if !allowed {
            return Err(DesktopError::PreviewBlocked(
                "Diagram image resource blocked; use embedded raster images or explicitly allow external document resources."
                    .to_string(),
            ));
        }
    }
    Ok(())
}

/// Sanitizes SVG markup generated by Mermaid according to preview resource policies.
pub fn sanitize_mermaid_svg(svg: &str, opts: &PreviewPolicyOptions) -> String {
    let (body, _, _) = sanitize_html_fragment(svg, false, true, opts.allow_external_resources);
    body
}

/// Builds a contained HTML preview document with opaque origin, CSP meta, no-referrer, and scroll bridge.
pub fn build_html_preview_document(
    content: &str,
    opts: &HtmlPreviewPolicyOptions,
) -> ContainedPreviewDocument {
    let csp = html_preview_csp(opts);
    let (sanitized_head, sanitized_body, blocked_elements, warnings) =
        sanitize_full_html_sections(content, opts);

    let meta_csp = format!(
        r#"<meta http-equiv="Content-Security-Policy" content="{}">"#,
        escape_html(&csp)
    );
    let meta_referrer = r#"<meta name="referrer" content="no-referrer">"#;
    let bridge = format!("<script>{HTML_SCROLL_BRIDGE}</script>");

    let html = format!(
        "<!doctype html>\n<html><head>{meta_csp}{meta_referrer}{sanitized_head}</head><body>{sanitized_body}{bridge}</body></html>"
    );

    ContainedPreviewDocument {
        origin: PreviewOrigin::Opaque,
        csp,
        html,
        blocked_elements,
        warnings,
    }
}

/// Renders Markdown into a contained HTML preview document with workspace-aware link checks and Mermaid sanitization.
pub fn render_markdown_preview(
    markdown: &str,
    workspace_files: &[String],
    opts: &PreviewPolicyOptions,
) -> ContainedPreviewDocument {
    let mut body = String::new();
    let mut blocked_elements = 0usize;
    let mut warnings = Vec::new();

    render_markdown_blocks(
        markdown,
        workspace_files,
        opts,
        &mut body,
        &mut blocked_elements,
        &mut warnings,
    );

    let html_opts = HtmlPreviewPolicyOptions {
        policy: *opts,
        allow_scripts: false,
    };
    let mut doc = build_html_preview_document(&body, &html_opts);
    doc.blocked_elements += blocked_elements;
    warnings.extend(doc.warnings);
    doc.warnings = warnings;
    doc
}

/// Validates an Excalidraw JSON payload and returns element and theme summary metrics.
pub fn validate_and_summarize_excalidraw(
    json_str: &str,
) -> Result<ExcalidrawPreviewSummary, DesktopError> {
    let parsed: serde_json::Value = serde_json::from_str(json_str)?;
    let Some(obj) = parsed.as_object() else {
        return Err(DesktopError::PreviewBlocked(
            "Excalidraw payload must be a JSON object".to_string(),
        ));
    };

    if let Some(doc_type) = obj.get("type").and_then(|v| v.as_str()) {
        if doc_type != "excalidraw" {
            return Err(DesktopError::PreviewBlocked(format!(
                "Invalid Excalidraw document type: {doc_type}"
            )));
        }
    }

    let version = match obj.get("version") {
        Some(v) => {
            let Some(num) = v.as_u64().and_then(|n| u32::try_from(n).ok()) else {
                return Err(DesktopError::PreviewBlocked(
                    "Invalid Excalidraw version field".to_string(),
                ));
            };
            if num == 0 {
                return Err(DesktopError::PreviewBlocked(
                    "Excalidraw version must be positive".to_string(),
                ));
            }
            num
        }
        None => 2,
    };

    let Some(elements) = obj.get("elements").and_then(|v| v.as_array()) else {
        return Err(DesktopError::PreviewBlocked(
            "Excalidraw payload missing elements array".to_string(),
        ));
    };

    let mut non_deleted_count = 0usize;
    for elem in elements {
        let Some(elem_obj) = elem.as_object() else {
            return Err(DesktopError::PreviewBlocked(
                "Excalidraw element entry must be a JSON object".to_string(),
            ));
        };
        if elem_obj.get("isDeleted").and_then(|v| v.as_bool()) != Some(true) {
            non_deleted_count += 1;
        }
    }

    let app_state_theme = obj
        .get("appState")
        .and_then(|s| s.as_object())
        .and_then(|s| s.get("theme"))
        .and_then(|t| t.as_str())
        .map(ToString::to_string);

    Ok(ExcalidrawPreviewSummary {
        version,
        element_count: elements.len(),
        non_deleted_count,
        app_state_theme,
    })
}

/// One-time browse token guard and URL builder for the Excalidraw public library marketplace.
#[derive(Debug, Default)]
pub struct MarketplaceTokenGuard {
    expected_token: Option<String>,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let max_len = a.len().max(b.len());
    let mut diff = a.len() ^ b.len();
    for i in 0..max_len {
        let lhs = a.get(i).copied().unwrap_or(0);
        let rhs = b.get(i).copied().unwrap_or(0);
        diff |= usize::from(lhs ^ rhs);
    }
    std::hint::black_box(diff) == 0
}

impl MarketplaceTokenGuard {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers the one-time browse token expected on marketplace return.
    pub fn issue_token(&mut self, token: impl Into<String>) {
        let tok = token.into();
        if tok.trim().is_empty() {
            self.expected_token = None;
        } else {
            self.expected_token = Some(tok);
        }
    }

    /// Verifies and consumes the expected browse token (one-shot).
    pub fn consume_token(&mut self, returned: Option<&str>) -> bool {
        let expected = self.expected_token.take();
        matches!(
            (expected, returned),
            (Some(exp), Some(ret)) if !exp.is_empty() && constant_time_eq(exp.as_bytes(), ret.as_bytes())
        )
    }

    /// Validates an imported Excalidraw community library download URL.
    pub fn validate_library_url(&self, url: &str) -> Result<(), DesktopError> {
        if validate_excalidraw_library_url(url) {
            Ok(())
        } else {
            Err(DesktopError::PreviewBlocked(format!(
                "Disallowed Excalidraw library URL: {url}"
            )))
        }
    }

    /// Builds a validated marketplace browse URL or validates a direct library import URL.
    pub fn build_marketplace_url(
        &self,
        return_url: &str,
        token: &str,
        theme: &str,
    ) -> Result<String, DesktopError> {
        let clean_return = return_url.trim();
        let lower_return = clean_return.to_ascii_lowercase();
        if clean_return.is_empty()
            || clean_return
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
            || !(lower_return.starts_with("https://") || lower_return.starts_with("http://"))
        {
            return Err(DesktopError::PreviewBlocked(
                "Marketplace return URL must be a valid http:// or https:// URL".to_string(),
            ));
        }

        let clean_token = token.trim();
        if clean_token.is_empty()
            || clean_token
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        {
            return Err(DesktopError::PreviewBlocked(
                "Marketplace browse token must be non-empty".to_string(),
            ));
        }

        let clean_theme = match theme.trim() {
            "light" => "light",
            "dark" => "dark",
            other => {
                return Err(DesktopError::PreviewBlocked(format!(
                    "Unsupported marketplace theme: {other}"
                )));
            }
        };

        // Ensure canonical library origin policy remains valid on the core validator.
        let probe =
            format!("https://{EXCALIDRAW_MARKETPLACE_HOST}/libraries/starter.excalidrawlib");
        self.validate_library_url(&probe)?;

        Ok(format!(
            "https://{EXCALIDRAW_MARKETPLACE_HOST}?target={EXCALIDRAW_TARGET_WINDOW}&referrer={}&useHash=true&token={}&theme={clean_theme}",
            percent_encode_component(clean_return),
            percent_encode_component(clean_token),
        ))
    }
}

fn percent_encode_component(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn sanitize_full_html_sections(
    content: &str,
    opts: &HtmlPreviewPolicyOptions,
) -> (String, String, usize, Vec<String>) {
    let (head_raw, body_raw) = split_html_head_and_body(content);
    let (head_clean, b1, mut w1) = sanitize_html_fragment(
        &head_raw,
        opts.allow_scripts,
        false,
        opts.policy.allow_external_resources,
    );
    let (body_clean, b2, w2) = sanitize_html_fragment(
        &body_raw,
        opts.allow_scripts,
        false,
        opts.policy.allow_external_resources,
    );
    w1.extend(w2);
    (head_clean, body_clean, b1 + b2, w1)
}

fn find_html_tag_ci(lower: &str, needle: &str, find_last: bool) -> Option<(usize, usize)> {
    let bytes = lower.as_bytes();
    let mut offset = 0usize;
    let mut found = None;
    while let Some(rel) = lower[offset..].find(needle) {
        let abs = offset + rel;
        let after = abs + needle.len();
        let boundary_ok = bytes
            .get(after)
            .is_some_and(|&b| b == b'>' || b == b'/' || b.is_ascii_whitespace());
        if boundary_ok {
            if let Some(gt_rel) = find_tag_end(&lower[abs..]) {
                let candidate = (abs, abs + gt_rel + 1);
                if !find_last {
                    return Some(candidate);
                }
                found = Some(candidate);
            }
        }
        offset = after;
    }
    found
}

fn split_html_head_and_body(content: &str) -> (String, String) {
    let lower = content.to_ascii_lowercase();
    let head_open = find_html_tag_ci(&lower, "<head", false);
    let head_close = find_html_tag_ci(&lower, "</head", false);
    let body_open = find_html_tag_ci(&lower, "<body", false);
    let body_close = find_html_tag_ci(&lower, "</body", true);

    if head_open.is_none() && body_open.is_none() {
        return (String::new(), content.to_string());
    }

    let valid_head = match (head_open, head_close) {
        (Some((hs, hs_end)), Some((he, he_end))) if he >= hs_end => Some((hs, hs_end, he, he_end)),
        _ => None,
    };

    let head = valid_head
        .map(|(_, hs_end, he, _)| content[hs_end..he].to_string())
        .unwrap_or_default();

    let body = match body_open {
        Some((_, bs_end)) => {
            let end = body_close
                .map(|(be, _)| be)
                .filter(|&be| be >= bs_end)
                .unwrap_or(content.len());
            content[bs_end..end].to_string()
        }
        None => match valid_head {
            Some((hs, _, _, he_end)) => {
                format!("{}{}", &content[..hs], &content[he_end..])
            }
            None => content.to_string(),
        },
    };

    (head, body)
}

#[derive(Debug, Clone)]
struct ParsedAttr {
    name: String,
    value: String,
    has_value: bool,
}

fn sanitize_html_fragment(
    input: &str,
    allow_scripts: bool,
    svg_mode: bool,
    allow_external_resources: bool,
) -> (String, usize, Vec<String>) {
    let mut out = String::with_capacity(input.len());
    let mut blocked = 0usize;
    let mut warnings = Vec::new();
    let mut idx = 0usize;
    let bytes = input.as_bytes();
    let mut skip_until_close: Option<String> = None;
    let mut svg_depth = 0usize;

    while idx < bytes.len() {
        if let Some(ref close_tag) = skip_until_close {
            if let Some(rel_lt) = input[idx..].find('<') {
                let lt = idx + rel_lt;
                let rest = &input[lt..];
                if let Some(gt) = rest.find('>') {
                    let tag_inner = rest[1..gt].trim();
                    if let Some(name) = tag_inner.strip_prefix('/') {
                        let clean_name = name
                            .split(|c: char| c.is_whitespace() || c == '/')
                            .next()
                            .unwrap_or("");
                        if clean_name.eq_ignore_ascii_case(close_tag) {
                            skip_until_close = None;
                        }
                    }
                    idx = lt + gt + 1;
                    continue;
                }
                break;
            } else {
                break;
            }
        }

        let Some(rel_lt) = input[idx..].find('<') else {
            out.push_str(&input[idx..]);
            break;
        };
        let lt = idx + rel_lt;
        out.push_str(&input[idx..lt]);

        if input[lt..].starts_with("<!--") {
            if let Some(end) = input[lt + 4..].find("-->") {
                if svg_mode {
                    out.push_str(&input[lt..lt + 4 + end + 3]);
                }
                idx = lt + 4 + end + 3;
            } else {
                idx = bytes.len();
            }
            continue;
        }

        if input[lt..].starts_with("<!") || input[lt..].starts_with("<?") {
            let end = input[lt..].find('>').map_or(bytes.len(), |gt| lt + gt + 1);
            idx = end;
            continue;
        }

        let Some(gt_rel) = find_tag_end(&input[lt..]) else {
            out.push_str(&escape_html(&input[lt..]));
            break;
        };
        let gt = lt + gt_rel;
        let raw_inner = &input[lt + 1..gt];
        idx = gt + 1;

        let trimmed = raw_inner.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(closing_raw) = trimmed.strip_prefix('/') {
            let tag_name = closing_raw
                .split(|c: char| c.is_whitespace() || c == '/')
                .next()
                .unwrap_or("");
            if !is_valid_tag_name(tag_name) {
                blocked += 1;
                warnings.push("Blocked invalid closing tag".to_string());
                continue;
            }
            let lower = tag_name.to_ascii_lowercase();
            let in_svg = svg_mode || svg_depth > 0;
            if lower == "svg" {
                svg_depth = svg_depth.saturating_sub(1);
            }
            if should_drop_closing_tag(&lower, allow_scripts, in_svg) {
                continue;
            }
            out.push_str("</");
            out.push_str(tag_name);
            out.push('>');
            continue;
        }

        let self_closing = trimmed.ends_with('/');
        let tag_body = if self_closing {
            trimmed[..trimmed.len() - 1].trim_end()
        } else {
            trimmed
        };

        let (tag_name, attr_slice) = split_tag_name_and_attrs(tag_body);
        if !is_valid_tag_name(tag_name) {
            blocked += 1;
            warnings.push("Blocked invalid tag name".to_string());
            continue;
        }
        let lower_tag = tag_name.to_ascii_lowercase();
        let attrs = parse_html_attrs(attr_slice);

        if matches!(lower_tag.as_str(), "html" | "head" | "body") {
            continue;
        }

        if lower_tag == "base" {
            blocked += 1;
            warnings.push("Blocked <base> element".to_string());
            continue;
        }

        if lower_tag == "meta"
            && attrs
                .iter()
                .any(|a| a.name.eq_ignore_ascii_case("http-equiv"))
        {
            blocked += 1;
            warnings.push("Blocked <meta http-equiv> element".to_string());
            continue;
        }

        let in_svg = svg_mode || svg_depth > 0 || lower_tag == "svg";

        let is_stylesheet_link = lower_tag == "link"
            && attrs.iter().any(|a| {
                a.name.eq_ignore_ascii_case("rel")
                    && a.value.trim().eq_ignore_ascii_case("stylesheet")
            });

        if lower_tag == "link" && !in_svg {
            if !is_stylesheet_link {
                blocked += 1;
                warnings.push("Blocked non-stylesheet <link> element".to_string());
                continue;
            }
            let has_blocked_href = attrs.iter().any(|a| {
                a.name.eq_ignore_ascii_case("href")
                    && ((!allow_scripts && is_dangerous_uri(&a.value))
                        || (!allow_external_resources && is_external_resource_url(&a.value)))
            });
            if has_blocked_href {
                blocked += 1;
                warnings.push("Blocked external or unsafe stylesheet <link> element".to_string());
                continue;
            }
        }

        if in_svg && !allow_scripts && (is_forbidden_html_tag(&lower_tag) || lower_tag == "a") {
            // SVG mode forbids script/foreignObject/a/animate* tags; `<style>` is allowed only if safe CSS.
            if lower_tag == "style" {
                // Handled below by inspecting body up to </style>.
            } else {
                blocked += 1;
                warnings.push(format!("Blocked SVG tag <{lower_tag}>"));
                if !self_closing && has_raw_text_body(&lower_tag) {
                    skip_until_close = Some(lower_tag);
                }
                continue;
            }
        }

        if in_svg && lower_tag == "style" && !self_closing {
            if let Some(close_pos) = find_closing_tag_ci(&input[idx..], "style") {
                let css_text = &input[idx..idx + close_pos.0];
                idx += close_pos.1;
                if is_safe_css(css_text) {
                    out.push_str("<style>");
                    out.push_str(css_text);
                    out.push_str("</style>");
                } else {
                    blocked += 1;
                    warnings.push("Blocked unsafe SVG <style> block".to_string());
                }
            } else {
                idx = bytes.len();
                blocked += 1;
                warnings.push("Blocked unclosed SVG <style> block".to_string());
            }
            continue;
        }

        if !in_svg
            && !allow_scripts
            && (lower_tag == "script" || (is_forbidden_html_tag(&lower_tag) && !is_stylesheet_link))
        {
            blocked += 1;
            warnings.push(format!("Blocked forbidden tag <{lower_tag}>"));
            if !self_closing && has_raw_text_body(&lower_tag) {
                skip_until_close = Some(lower_tag);
            }
            continue;
        }

        if !in_svg
            && allow_scripts
            && !allow_external_resources
            && lower_tag == "style"
            && !self_closing
        {
            if let Some(close_pos) = find_closing_tag_ci(&input[idx..], "style") {
                let css_text = &input[idx..idx + close_pos.0];
                idx += close_pos.1;
                if is_safe_css(css_text) {
                    out.push_str("<style>");
                    out.push_str(css_text);
                    out.push_str("</style>");
                } else {
                    blocked += 1;
                    warnings.push("Blocked external or unsafe <style> block".to_string());
                }
            } else {
                idx = bytes.len();
                blocked += 1;
                warnings.push("Blocked unclosed <style> block".to_string());
            }
            continue;
        }

        let mut kept_attrs = Vec::new();
        for attr in attrs {
            if !is_valid_attr_name(&attr.name) {
                blocked += 1;
                warnings.push(format!("Blocked invalid attribute on <{lower_tag}>"));
                continue;
            }
            let attr_lower = attr.name.to_ascii_lowercase();
            if attr_lower == "nonce" {
                continue;
            }

            if in_svg {
                if !filter_svg_attr(
                    &lower_tag,
                    &attr,
                    allow_scripts,
                    allow_external_resources,
                    &mut blocked,
                    &mut warnings,
                ) {
                    continue;
                }
                kept_attrs.push(attr);
                continue;
            }

            if !allow_scripts
                && (attr_lower.starts_with("on") || is_forbidden_html_attr(&attr_lower))
            {
                blocked += 1;
                warnings.push(format!(
                    "Blocked attribute `{}` on <{lower_tag}>",
                    attr.name
                ));
                continue;
            }

            if is_url_bearing_attr(&attr_lower) {
                let blocked_url = if attr_lower == "srcset" {
                    is_blocked_srcset(&attr.value, !allow_scripts, !allow_external_resources)
                } else if attr_lower == "ping" {
                    is_blocked_ping(&attr.value, !allow_scripts, !allow_external_resources)
                } else {
                    (!allow_scripts && is_dangerous_uri(&attr.value))
                        || (!allow_external_resources && is_external_resource_url(&attr.value))
                };
                if blocked_url {
                    blocked += 1;
                    warnings.push(format!(
                        "Blocked disallowed URI in `{}` on <{lower_tag}>",
                        attr.name
                    ));
                    continue;
                }
            }

            if (!allow_scripts || !allow_external_resources) && attr_lower == "style" {
                let decoded_style = decode_html_entities(&attr.value);
                if !is_safe_css(&decoded_style) {
                    blocked += 1;
                    warnings.push(format!("Blocked unsafe CSS style on <{lower_tag}>"));
                    continue;
                }
            }

            kept_attrs.push(attr);
        }

        out.push('<');
        out.push_str(tag_name);
        for attr in kept_attrs {
            out.push(' ');
            out.push_str(&attr.name);
            if attr.has_value {
                out.push_str("=\"");
                out.push_str(&escape_html(&attr.value));
                out.push('"');
            }
        }
        if self_closing {
            out.push_str(" />");
        } else {
            out.push('>');
            if lower_tag == "svg" {
                svg_depth += 1;
            }
        }
    }

    (out, blocked, warnings)
}

fn filter_svg_attr(
    tag: &str,
    attr: &ParsedAttr,
    allow_scripts: bool,
    allow_external_resources: bool,
    blocked: &mut usize,
    warnings: &mut Vec<String>,
) -> bool {
    let name = attr.name.to_ascii_lowercase();
    let decoded = decode_html_entities(attr.value.trim());
    let val = decoded.trim();

    if !allow_scripts
        && (name.starts_with("on")
            || matches!(
                name.as_str(),
                "srcset" | "ping" | "poster" | "background" | "action" | "formaction"
            ))
    {
        *blocked += 1;
        warnings.push(format!("Blocked SVG attribute `{}`", attr.name));
        return false;
    }

    if name == "srcset" && is_blocked_srcset(val, !allow_scripts, !allow_external_resources) {
        *blocked += 1;
        warnings.push(format!("Blocked SVG attribute `{}`", attr.name));
        return false;
    }
    if name == "ping" && is_blocked_ping(&attr.value, !allow_scripts, !allow_external_resources) {
        *blocked += 1;
        warnings.push(format!("Blocked SVG attribute `{}`", attr.name));
        return false;
    }

    if matches!(name.as_str(), "src" | "href" | "xlink:href") {
        if !allow_scripts && is_dangerous_uri(val) {
            *blocked += 1;
            warnings.push(format!("Blocked SVG URI `{}` on <{tag}>", attr.name));
            return false;
        }
        let is_image = (tag == "img" && name == "src")
            || (tag == "image" && matches!(name.as_str(), "href" | "xlink:href"));
        let allowed = if is_image {
            is_raster_image_data(val) || (allow_external_resources && is_external_document_url(val))
        } else {
            is_local_fragment(val) || (allow_external_resources && is_external_document_url(val))
        };
        if !allowed {
            *blocked += 1;
            warnings.push(format!("Blocked SVG URI `{}` on <{tag}>", attr.name));
            return false;
        }
        return true;
    }

    if matches!(
        name.as_str(),
        "data" | "poster" | "background" | "action" | "formaction"
    ) && ((!allow_scripts && is_dangerous_uri(val))
        || (!allow_external_resources && is_external_resource_url(val)))
    {
        *blocked += 1;
        warnings.push(format!("Blocked SVG URI `{}` on <{tag}>", attr.name));
        return false;
    }

    if (!allow_scripts || !allow_external_resources) && name == "style" && !is_safe_css(val) {
        *blocked += 1;
        warnings.push("Blocked unsafe SVG style attribute".to_string());
        return false;
    }

    if matches!(
        name.as_str(),
        "fill"
            | "stroke"
            | "filter"
            | "mask"
            | "clip-path"
            | "marker-start"
            | "marker-mid"
            | "marker-end"
            | "cursor"
    ) && val.contains('\\')
    {
        *blocked += 1;
        warnings.push(format!("Blocked escaped SVG presentation attr `{name}`"));
        return false;
    }

    let Some(comment_free) = strip_css_comments(val) else {
        *blocked += 1;
        warnings.push(format!("Blocked unclosed CSS comment in SVG attr `{name}`"));
        return false;
    };
    let lower_clean = comment_free.to_ascii_lowercase();
    if contains_css_call(&lower_clean, "url") {
        let mut pos = 0usize;
        while let Some(rel) = find_css_call(&lower_clean[pos..], "url") {
            let call_start = pos + rel;
            let Some(open_off) = lower_clean[call_start..].find('(') else {
                *blocked += 1;
                warnings.push(format!("Blocked malformed url() in SVG attr `{name}`"));
                return false;
            };
            let open_paren = call_start + open_off;
            let Some(close_off) = lower_clean[open_paren + 1..].find(')') else {
                *blocked += 1;
                warnings.push(format!("Blocked unclosed url() in SVG attr `{name}`"));
                return false;
            };
            let close_paren = open_paren + 1 + close_off;
            let inner = comment_free[open_paren + 1..close_paren].trim();
            if !is_safe_fragment_css_url(inner) {
                *blocked += 1;
                warnings.push(format!("Blocked external url() in SVG attr `{name}`"));
                return false;
            }
            pos = close_paren + 1;
        }
    }

    true
}

fn strip_css_comments(input: &str) -> Option<String> {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let end = after.find("*/")?;
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    Some(out)
}

fn is_valid_tag_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    first.is_ascii_alphabetic()
        && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b':')
}

fn is_valid_attr_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let Some(first) = bytes.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == b'_' || first == b':')
        && bytes.all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'.' | b'_' | b'-'))
}

fn decode_html_entities(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let bytes = input.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'&' {
            if let Some((ch, consumed)) = parse_html_entity(&input[i..]) {
                out.push(ch);
                i += consumed;
                continue;
            }
        }
        let ch = input[i..].chars().next().expect("valid utf-8 boundary");
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn parse_html_entity(slice: &str) -> Option<(char, usize)> {
    let bytes = slice.as_bytes();
    if bytes.first().copied() != Some(b'&') {
        return None;
    }

    if let Some(after_prefix) = slice
        .strip_prefix("&#x")
        .or_else(|| slice.strip_prefix("&#X"))
    {
        let mut digit_count = 0usize;
        let mut val: u32 = 0;
        for b in after_prefix.bytes() {
            let Some(digit) = (match b {
                b'0'..=b'9' => Some((b - b'0') as u32),
                b'a'..=b'f' => Some((b - b'a' + 10) as u32),
                b'A'..=b'F' => Some((b - b'A' + 10) as u32),
                _ => None,
            }) else {
                break;
            };
            digit_count += 1;
            val = val.saturating_mul(16).saturating_add(digit).min(0x11_0000);
        }
        if digit_count == 0 {
            return None;
        }
        let has_semi = after_prefix.as_bytes().get(digit_count).copied() == Some(b';');
        let consumed = 3 + digit_count + usize::from(has_semi);
        let ch = char::from_u32(val).unwrap_or('\u{FFFD}');
        return Some((ch, consumed));
    }

    if let Some(after_prefix) = slice.strip_prefix("&#") {
        let mut digit_count = 0usize;
        let mut val: u32 = 0;
        for b in after_prefix.bytes() {
            if !b.is_ascii_digit() {
                break;
            }
            digit_count += 1;
            val = val
                .saturating_mul(10)
                .saturating_add((b - b'0') as u32)
                .min(0x11_0000);
        }
        if digit_count == 0 {
            return None;
        }
        let has_semi = after_prefix.as_bytes().get(digit_count).copied() == Some(b';');
        let consumed = 2 + digit_count + usize::from(has_semi);
        let ch = char::from_u32(val).unwrap_or('\u{FFFD}');
        return Some((ch, consumed));
    }

    let max_len = bytes.len().min(16);
    let semi_pos = bytes[1..max_len].iter().position(|&b| b == b';')?;
    let name = &slice[1..1 + semi_pos];
    let ch = match name.to_ascii_lowercase().as_str() {
        "colon" => ':',
        "tab" => '\t',
        "newline" => '\n',
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{00A0}',
        "lpar" => '(',
        "rpar" => ')',
        "sol" => '/',
        "bsol" => '\\',
        "num" => '#',
        "semi" => ';',
        "equals" => '=',
        "comma" => ',',
        "period" => '.',
        "excl" => '!',
        "quest" => '?',
        "ast" => '*',
        _ => return None,
    };
    Some((ch, 1 + semi_pos + 1))
}

fn should_drop_closing_tag(lower_tag: &str, allow_scripts: bool, svg_mode: bool) -> bool {
    if matches!(lower_tag, "html" | "head" | "body" | "base") {
        return true;
    }
    if svg_mode {
        return lower_tag == "a" || (is_forbidden_html_tag(lower_tag) && lower_tag != "style");
    }
    !allow_scripts && (lower_tag == "script" || is_forbidden_html_tag(lower_tag))
}

fn has_raw_text_body(lower_tag: &str) -> bool {
    matches!(
        lower_tag,
        "script" | "style" | "iframe" | "object" | "foreignobject"
    )
}

fn is_url_bearing_attr(lower_attr: &str) -> bool {
    matches!(
        lower_attr,
        "href"
            | "src"
            | "srcset"
            | "ping"
            | "poster"
            | "data"
            | "action"
            | "formaction"
            | "xlink:href"
            | "background"
    )
}

fn is_external_resource_url(raw: &str) -> bool {
    let decoded = decode_html_entities(raw);
    let compact: String = decoded
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect();
    let lower = compact.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("//")
}

fn is_blocked_srcset(raw: &str, check_dangerous: bool, check_external: bool) -> bool {
    for candidate in raw.split(',') {
        let token = candidate.split_whitespace().next().unwrap_or("");
        if token.is_empty() {
            continue;
        }
        if (check_dangerous && is_dangerous_uri(token))
            || (check_external && is_external_resource_url(token))
        {
            return true;
        }
    }
    false
}

fn is_blocked_ping(raw: &str, check_dangerous: bool, check_external: bool) -> bool {
    let decoded = decode_html_entities(raw);
    for token in decoded.split_whitespace() {
        if (check_dangerous && is_dangerous_uri(token))
            || (check_external && is_external_resource_url(token))
        {
            return true;
        }
    }
    false
}

fn is_dangerous_uri(raw: &str) -> bool {
    let decoded = decode_html_entities(raw);
    let compact: String = decoded
        .chars()
        .filter(|c| !c.is_control() && !c.is_whitespace())
        .collect();
    let lower = compact.to_ascii_lowercase();
    if lower.starts_with("javascript:")
        || lower.starts_with("vbscript:")
        || lower.starts_with("file:")
    {
        return true;
    }
    if lower.starts_with("data:") {
        return !is_raster_image_data(&compact);
    }
    false
}

fn find_tag_end(slice: &str) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (idx, &b) in slice.as_bytes().iter().enumerate().skip(1) {
        match quote {
            Some(q) if b == q => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return Some(idx),
            _ => {}
        }
    }
    None
}

fn find_closing_tag_ci(slice: &str, tag_name: &str) -> Option<(usize, usize)> {
    let lower = slice.to_ascii_lowercase();
    let needle = format!("</{}", tag_name.to_ascii_lowercase());
    let bytes = slice.as_bytes();
    let mut offset = 0usize;
    while let Some(rel) = lower[offset..].find(&needle) {
        let abs = offset + rel;
        let after = abs + needle.len();
        let boundary_ok = bytes
            .get(after)
            .is_some_and(|&b| b == b'>' || b == b'/' || b.is_ascii_whitespace());
        if boundary_ok {
            if let Some(gt_rel) = find_tag_end(&slice[abs..]) {
                return Some((abs, abs + gt_rel + 1));
            }
        }
        offset = after;
    }
    None
}

fn split_tag_name_and_attrs(tag_body: &str) -> (&str, &str) {
    match tag_body.find(|c: char| c.is_whitespace() || c == '/') {
        Some(idx) => (
            &tag_body[..idx],
            tag_body[idx..].trim_start_matches(|c: char| c.is_whitespace() || c == '/'),
        ),
        None => (tag_body, ""),
    }
}

fn parse_html_attrs(input: &str) -> Vec<ParsedAttr> {
    let mut attrs = Vec::new();
    let bytes = input.as_bytes();
    let mut i = 0usize;

    while i < bytes.len() {
        while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'/'
        {
            i += 1;
        }
        if i == name_start {
            // Skip stray '=' so we never emit an empty attribute name or spin.
            i += 1;
            continue;
        }
        let name = input[name_start..i].to_string();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let val_start = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let value = input[val_start..i].to_string();
                if i < bytes.len() {
                    i += 1;
                }
                attrs.push(ParsedAttr {
                    name,
                    value,
                    has_value: true,
                });
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                attrs.push(ParsedAttr {
                    name,
                    value: input[val_start..i].to_string(),
                    has_value: true,
                });
            }
        } else {
            attrs.push(ParsedAttr {
                name,
                value: String::new(),
                has_value: false,
            });
        }
    }

    attrs
}

fn render_markdown_blocks(
    markdown: &str,
    workspace_files: &[String],
    opts: &PreviewPolicyOptions,
    out: &mut String,
    blocked: &mut usize,
    warnings: &mut Vec<String>,
) {
    let lines: Vec<&str> = markdown.lines().collect();
    let mut i = 0usize;

    while i < lines.len() {
        let line_no = i + 1;
        let line = lines[i];
        let trimmed = line.trim();

        if trimmed.is_empty() {
            i += 1;
            continue;
        }

        // Fenced code blocks (` ``` ` or ` ~~~ `).
        if let Some((fence_char, fence_len, lang)) = parse_fence_open(trimmed) {
            i += 1;
            let mut code_lines = Vec::new();
            while i < lines.len() {
                let candidate = lines[i].trim();
                if is_fence_close(candidate, fence_char, fence_len) {
                    i += 1;
                    break;
                }
                code_lines.push(lines[i]);
                i += 1;
            }
            let code = code_lines.join("\n");
            let line_attr = source_line_attr(opts.source_lines, line_no);

            if lang.eq_ignore_ascii_case("mermaid") {
                match prepare_mermaid_source(&code) {
                    Ok(clean) => {
                        out.push_str(&format!(
                            "<pre{line_attr}><code class=\"language-mermaid\" data-lang=\"mermaid\">{}</code></pre>\n",
                            escape_html(&clean)
                        ));
                    }
                    Err(err) => {
                        *blocked += 1;
                        warnings.push(err.to_string());
                        out.push_str(&format!(
                            "<div class=\"mermaid-diagnostic-alert\" role=\"alert\"{line_attr}>{}</div>\n",
                            escape_html(&err.to_string())
                        ));
                    }
                }
            } else {
                let clean_lang: String = lang
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                    .collect();
                let lang_attrs = if clean_lang.is_empty() {
                    String::new()
                } else {
                    format!(" class=\"language-{clean_lang}\" data-lang=\"{clean_lang}\"")
                };
                out.push_str(&format!(
                    "<pre{line_attr}><code{lang_attrs}>{}</code></pre>\n",
                    escape_html(&code)
                ));
            }
            continue;
        }

        // Headings (`#` .. `######`).
        if let Some((depth, title)) = parse_atx_heading(trimmed) {
            let line_attr = source_line_attr(opts.source_lines, line_no);
            let inner = render_inline_markdown(title, workspace_files, opts, blocked, warnings);
            out.push_str(&format!("<h{depth}{line_attr}>{inner}</h{depth}>\n"));
            i += 1;
            continue;
        }

        // Blockquotes (`> ...`).
        if trimmed.starts_with('>') {
            let line_attr = source_line_attr(opts.source_lines, line_no);
            let mut quote_lines = Vec::new();
            while i < lines.len() {
                let t = lines[i].trim_start();
                if let Some(rest) = t.strip_prefix('>') {
                    quote_lines.push(rest.trim_start());
                    i += 1;
                } else {
                    break;
                }
            }
            let inner = render_inline_markdown(
                &quote_lines.join(" "),
                workspace_files,
                opts,
                blocked,
                warnings,
            );
            out.push_str(&format!(
                "<blockquote{line_attr}><p>{inner}</p></blockquote>\n"
            ));
            continue;
        }

        // Unordered list (`- `, `* `, `+ `).
        if is_unordered_list_item(trimmed) {
            let list_attr = source_line_attr(opts.source_lines, line_no);
            out.push_str(&format!("<ul{list_attr}>\n"));
            while i < lines.len() {
                let item_trimmed = lines[i].trim();
                let Some(item_body) = strip_unordered_list_marker(item_trimmed) else {
                    break;
                };
                let item_attr = source_line_attr(opts.source_lines, i + 1);
                let rendered =
                    render_list_item_body(item_body, workspace_files, opts, blocked, warnings);
                out.push_str(&format!("<li{item_attr}>{rendered}</li>\n"));
                i += 1;
            }
            out.push_str("</ul>\n");
            continue;
        }

        // Ordered list (`1. `).
        if strip_ordered_list_marker(trimmed).is_some() {
            let list_attr = source_line_attr(opts.source_lines, line_no);
            out.push_str(&format!("<ol{list_attr}>\n"));
            while i < lines.len() {
                let item_trimmed = lines[i].trim();
                let Some(item_body) = strip_ordered_list_marker(item_trimmed) else {
                    break;
                };
                let item_attr = source_line_attr(opts.source_lines, i + 1);
                let rendered =
                    render_list_item_body(item_body, workspace_files, opts, blocked, warnings);
                out.push_str(&format!("<li{item_attr}>{rendered}</li>\n"));
                i += 1;
            }
            out.push_str("</ol>\n");
            continue;
        }

        // Paragraph lines until blank line or block boundary.
        let para_attr = source_line_attr(opts.source_lines, line_no);
        let mut para_lines = Vec::new();
        while i < lines.len() {
            let t = lines[i].trim();
            if t.is_empty()
                || parse_fence_open(t).is_some()
                || parse_atx_heading(t).is_some()
                || t.starts_with('>')
                || is_unordered_list_item(t)
                || strip_ordered_list_marker(t).is_some()
            {
                break;
            }
            para_lines.push(t);
            i += 1;
        }
        let joined = para_lines.join(" ");
        let inner = render_inline_markdown(&joined, workspace_files, opts, blocked, warnings);
        out.push_str(&format!("<p{para_attr}>{inner}</p>\n"));
    }
}

fn source_line_attr(enabled: bool, line: usize) -> String {
    if enabled {
        format!(" data-source-line=\"{line}\"")
    } else {
        String::new()
    }
}

fn parse_fence_open(trimmed: &str) -> Option<(char, usize, &str)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count < 3 {
        return None;
    }
    let lang = trimmed[count..].trim();
    Some((first, count, lang))
}

fn is_fence_close(trimmed: &str, fence_char: char, min_len: usize) -> bool {
    let count = trimmed.chars().take_while(|&c| c == fence_char).count();
    count >= min_len && trimmed[count..].trim().is_empty()
}

fn parse_atx_heading(trimmed: &str) -> Option<(usize, &str)> {
    let hashes = trimmed.chars().take_while(|&c| c == '#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = &trimmed[hashes..];
    if !rest.starts_with(char::is_whitespace) {
        return None;
    }
    Some((hashes, rest.trim()))
}

fn is_unordered_list_item(trimmed: &str) -> bool {
    strip_unordered_list_marker(trimmed).is_some()
}

fn strip_unordered_list_marker(trimmed: &str) -> Option<&str> {
    for prefix in ["- ", "* ", "+ "] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return Some(rest.trim_start());
        }
    }
    None
}

fn strip_ordered_list_marker(trimmed: &str) -> Option<&str> {
    let digits = trimmed.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digits == 0 {
        return None;
    }
    let rest = &trimmed[digits..];
    rest.strip_prefix(". ").map(str::trim_start)
}

fn render_list_item_body(
    body: &str,
    workspace_files: &[String],
    opts: &PreviewPolicyOptions,
    blocked: &mut usize,
    warnings: &mut Vec<String>,
) -> String {
    if let Some(rest) = body.strip_prefix("[ ] ") {
        let inner = render_inline_markdown(rest, workspace_files, opts, blocked, warnings);
        return format!("<input type=\"checkbox\" class=\"task-list-item-checkbox\"> {inner}");
    }
    if let Some(rest) = body
        .strip_prefix("[x] ")
        .or_else(|| body.strip_prefix("[X] "))
    {
        let inner = render_inline_markdown(rest, workspace_files, opts, blocked, warnings);
        return format!(
            "<input type=\"checkbox\" checked=\"\" class=\"task-list-item-checkbox\"> {inner}"
        );
    }
    render_inline_markdown(body, workspace_files, opts, blocked, warnings)
}

fn render_inline_markdown(
    input: &str,
    workspace_files: &[String],
    opts: &PreviewPolicyOptions,
    blocked: &mut usize,
    warnings: &mut Vec<String>,
) -> String {
    let mut out = String::with_capacity(input.len());
    let mut idx = 0usize;

    while idx < input.len() {
        let rest = &input[idx..];

        // Inline code span `` `...` ``
        if let Some(after_tick) = rest.strip_prefix('`') {
            if let Some(end) = after_tick.find('`') {
                out.push_str("<code>");
                out.push_str(&escape_html(&after_tick[..end]));
                out.push_str("</code>");
                idx += 1 + end + 1;
                continue;
            }
        }

        // Inline image `![alt](src)`
        if rest.starts_with("![") {
            if let Some((alt, src, consumed)) = parse_markdown_link(&rest[1..]) {
                let clean_src = src.trim();
                let allowed = is_raster_image_data(clean_src)
                    || (opts.allow_external_resources && is_external_document_url(clean_src));
                if allowed {
                    out.push_str(&format!(
                        "<img src=\"{}\" alt=\"{}\">",
                        escape_html(clean_src),
                        escape_html(alt)
                    ));
                } else {
                    *blocked += 1;
                    warnings.push(format!("Blocked image resource: {clean_src}"));
                }
                idx += 1 + consumed;
                continue;
            }
        }

        // Inline link `[label](href)`
        if rest.starts_with('[') {
            if let Some((label, href, consumed)) = parse_markdown_link(rest) {
                let label_html =
                    render_inline_markdown(label, workspace_files, opts, blocked, warnings);
                let link_html = render_markdown_link(
                    &label_html,
                    href,
                    workspace_files,
                    opts.allow_external_resources,
                    blocked,
                    warnings,
                );
                out.push_str(&link_html);
                idx += consumed;
                continue;
            }
        }

        // Raw HTML pass-through (subsequently sanitized by `build_html_preview_document`).
        if rest.starts_with('<') {
            if let Some(gt) = find_tag_end(rest) {
                out.push_str(&rest[..=gt]);
                idx += gt + 1;
                continue;
            }
        }

        let ch = rest.chars().next().expect("non-empty rest");
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            _ => out.push(ch),
        }
        idx += ch.len_utf8();
    }

    out
}

fn parse_markdown_link(rest: &str) -> Option<(&str, &str, usize)> {
    if !rest.starts_with('[') {
        return None;
    }
    let close_bracket = rest[1..].find(']')? + 1;
    let after_bracket = &rest[close_bracket + 1..];
    if !after_bracket.starts_with('(') {
        return None;
    }
    let close_paren = after_bracket[1..].find(')')? + 1;
    let label = &rest[1..close_bracket];
    let href = &after_bracket[1..close_paren];
    let consumed = close_bracket + 1 + close_paren + 1;
    Some((label, href, consumed))
}

fn render_markdown_link(
    label_html: &str,
    href: &str,
    workspace_files: &[String],
    allow_external_resources: bool,
    blocked: &mut usize,
    warnings: &mut Vec<String>,
) -> String {
    let clean_href = href.trim();
    if is_dangerous_uri(clean_href) {
        *blocked += 1;
        warnings.push(format!("Blocked unsafe link URI: {clean_href}"));
        return format!("<span>{label_html}</span>");
    }

    if is_local_fragment(clean_href) {
        return format!(
            "<a href=\"{}\" target=\"_self\" rel=\"noopener noreferrer\">{label_html}</a>",
            escape_html(clean_href)
        );
    }

    if workspace_files
        .iter()
        .any(|candidate| matches_preview_workspace_file(candidate, clean_href))
    {
        return format!(
            "<a href=\"{}\" data-workspace-file=\"true\" rel=\"noopener noreferrer\">{label_html}</a>",
            escape_html(clean_href)
        );
    }

    if !allow_external_resources && is_external_resource_url(clean_href) {
        *blocked += 1;
        warnings.push(format!("Blocked external link URI: {clean_href}"));
        return format!("<span>{label_html}</span>");
    }

    if is_external_document_url(clean_href) {
        return format!(
            "<a href=\"{}\" target=\"_blank\" rel=\"noopener noreferrer\">{label_html}</a>",
            escape_html(clean_href)
        );
    }

    *blocked += 1;
    warnings.push(format!(
        "Blocked unresolved or traversal link: {clean_href}"
    ));
    format!("<span>{label_html}</span>")
}

#[cfg(test)]
mod tests {
    use super::*;
    use notepadxx_core::parity::{FORBIDDEN_HTML_ATTRS, FORBIDDEN_HTML_TAGS};

    #[test]
    fn test_csp_and_uri_helpers() {
        let strict = html_preview_csp(&HtmlPreviewPolicyOptions::default());
        assert!(strict.contains("default-src 'none'"));
        assert!(strict.contains(&format!("script-src '{HTML_SCROLL_BRIDGE_HASH}'")));
        assert!(strict.contains("connect-src 'none'"));
        assert!(strict.contains("frame-src 'none'"));
        assert!(strict.contains("base-uri 'none'"));

        let permissive = html_preview_csp(&HtmlPreviewPolicyOptions {
            policy: PreviewPolicyOptions {
                allow_external_resources: true,
                source_lines: false,
            },
            allow_scripts: true,
        });
        assert!(permissive.contains("script-src 'unsafe-inline' https: http:"));
        assert!(permissive.contains("connect-src https: http: wss: ws:"));

        assert!(is_local_fragment("#section-1"));
        assert!(!is_local_fragment("#bad space"));
        assert!(is_external_document_url("https://example.com/doc"));
        assert!(is_external_document_url("mailto:user@example.com"));
        assert!(!is_external_document_url("javascript:alert(1)"));
        assert!(is_raster_image_data("data:image/png;base64,iVBORw0KGgo="));
        assert!(!is_raster_image_data("data:image/svg+xml;base64,PHN2Zz4="));
    }

    #[test]
    fn test_css_and_mermaid_guards() {
        assert!(is_safe_css("fill: url(#arrow-head); stroke: #112233;"));
        assert!(is_safe_css("filter: url('#glow');"));
        assert!(!is_safe_css("background: url(https://evil.com/x.png);"));
        assert!(!is_safe_css("@import 'evil.css';"));
        assert!(!is_safe_css("color: red /* comment */;"));
        assert!(!is_safe_css("background: image-set(url(#a));"));
        assert!(!is_safe_css("content: '\\61';"));
        assert!(!is_safe_css("<img src=x onerror=alert(1)>"));
        assert!(!is_safe_css("color: red; >"));

        let clean = prepare_mermaid_source(
            "---\ntitle: Test\n---\n%%{init: {'theme': 'dark'}}%%\ngraph TD\nA-->B",
        )
        .expect("clean mermaid");
        assert!(clean.contains("graph TD"));
        assert!(!clean.contains("init:"));

        assert!(matches!(
            prepare_mermaid_source("graph TD\nstyle A fill:url(https://evil.com)"),
            Err(DesktopError::PreviewBlocked(_))
        ));
        assert!(matches!(
            prepare_mermaid_source("graph TD\nclassDef x fill:\\61"),
            Err(DesktopError::PreviewBlocked(_))
        ));

        assert!(assert_mermaid_image_policy(
            &["data:image/png;base64,AAAA"],
            &PreviewPolicyOptions::default()
        )
        .is_ok());
        assert!(matches!(
            assert_mermaid_image_policy(
                &["https://example.com/img.png"],
                &PreviewPolicyOptions::default()
            ),
            Err(DesktopError::PreviewBlocked(_))
        ));
        assert!(assert_mermaid_image_policy(
            &["https://example.com/img.png"],
            &PreviewPolicyOptions {
                allow_external_resources: true,
                source_lines: false,
            }
        )
        .is_ok());
    }

    #[test]
    fn test_html_preview_containment_and_forbidden_elements() {
        let mut raw = String::from(
            r#"<base href="https://evil.example"><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="preload" href="x.js"><link rel="stylesheet" href="theme.css"><div nonce="secret" onclick="evil()" onmouseover="x()" style="background:url(https://evil.example)">Hi</div><a href="javascript:alert(1)">click</a>"#,
        );
        for tag in FORBIDDEN_HTML_TAGS {
            raw.push_str(&format!("<{tag} data-test=\"1\">x</{tag}>"));
        }
        for attr in FORBIDDEN_HTML_ATTRS {
            raw.push_str(&format!("<span {attr}=\"bad\">a</span>"));
        }

        let doc = build_html_preview_document(&raw, &HtmlPreviewPolicyOptions::default());
        assert_eq!(doc.origin, PreviewOrigin::Opaque);
        assert!(doc.blocked_elements > 10);
        assert!(!doc.html.contains("<base"));
        assert!(!doc.html.contains("http-equiv=\"refresh\""));
        assert!(!doc.html.contains("rel=\"preload\""));
        assert!(doc.html.contains("rel=\"stylesheet\""));
        assert!(!doc.html.contains("nonce="));
        assert!(!doc.html.contains("onclick="));
        assert!(!doc.html.contains("javascript:alert(1)"));
        assert!(!doc.html.contains("<iframe"));
        assert!(!doc.html.contains("<foreignObject"));
        assert!(doc.html.contains("Content-Security-Policy"));
        assert!(doc
            .html
            .contains(r#"<meta name="referrer" content="no-referrer">"#));
        assert!(doc.html.contains("notepadxx-preview-scroll"));

        let svg = sanitize_mermaid_svg(
            r##"<svg><foreignObject><script>evil()</script></foreignObject><path fill="url(#grad)" d="M0 0"/><a href="https://evil.com">x</a></svg>"##,
            &PreviewPolicyOptions::default(),
        );
        assert!(!svg.contains("foreignObject"));
        assert!(!svg.contains("<script"));
        assert!(!svg.contains("<a "));
        assert!(svg.contains(r##"fill="url(#grad)""##));
    }

    #[test]
    fn test_markdown_preview_links_mermaid_and_source_lines() {
        let md = "# Heading\n\n- [x] [Guide](docs/guide.md)\n- [Local](#top)\n- [Ext](https://example.com)\n- [Bad](../secret.txt)\n\n```mermaid\nstyle A fill:url(https://evil.com)\n```\n";
        let workspace = vec!["docs/guide.md".to_string()];
        let doc = render_markdown_preview(
            md,
            &workspace,
            &PreviewPolicyOptions {
                allow_external_resources: false,
                source_lines: true,
            },
        );

        assert_eq!(doc.origin, PreviewOrigin::Opaque);
        assert!(doc.html.contains("<h1 data-source-line=\"1\">Heading</h1>"));
        assert!(doc.html.contains("data-workspace-file=\"true\""));
        assert!(doc.html.contains("href=\"#top\""));
        assert!(doc.html.contains("rel=\"noopener noreferrer\""));
        assert!(!doc.html.contains("../secret.txt"));
        assert!(doc.html.contains("mermaid-diagnostic-alert"));
        assert!(doc.blocked_elements >= 2);
    }

    #[test]
    fn test_excalidraw_summary_and_marketplace_guard() {
        let valid = r#"{"type":"excalidraw","version":2,"elements":[{"id":"1","isDeleted":false},{"id":"2","isDeleted":true}],"appState":{"theme":"dark"}}"#;
        let summary = validate_and_summarize_excalidraw(valid).expect("valid excalidraw");
        assert_eq!(summary.version, 2);
        assert_eq!(summary.element_count, 2);
        assert_eq!(summary.non_deleted_count, 1);
        assert_eq!(summary.app_state_theme.as_deref(), Some("dark"));

        assert!(matches!(
            validate_and_summarize_excalidraw(r#"{"type":"other","elements":[]}"#),
            Err(DesktopError::PreviewBlocked(_))
        ));

        let mut guard = MarketplaceTokenGuard::new();
        guard.issue_token("tok-123");
        assert!(!guard.consume_token(Some("wrong")));
        // Consuming once clears the stored token even on mismatch.
        assert!(!guard.consume_token(Some("tok-123")));

        guard.issue_token("tok-abc");
        assert!(guard.consume_token(Some("tok-abc")));
        assert!(!guard.consume_token(Some("tok-abc")));

        let url = guard
            .build_marketplace_url("https://notepadxx.local/app", "tok-abc", "dark")
            .expect("marketplace url");
        assert!(url.starts_with("https://libraries.excalidraw.com?target=notepadxx_window"));
        assert!(url.contains("theme=dark"));

        assert!(guard
            .validate_library_url("https://libraries.excalidraw.com/libraries/pack.excalidrawlib")
            .is_ok());
        assert!(matches!(
            guard.validate_library_url("https://evil.example/libraries/pack.excalidrawlib"),
            Err(DesktopError::PreviewBlocked(_))
        ));
        assert!(matches!(
            guard.build_marketplace_url("javascript:alert(1)", "tok", "light"),
            Err(DesktopError::PreviewBlocked(_))
        ));
    }

    #[test]
    fn test_solidus_tag_and_attr_sanitizer_bypasses_blocked() {
        let raw = concat!(
            r#"<iframe/src=https://evil.example>x</iframe>"#,
            r#"<img/onerror=alert(1)>"#,
            r#"<a/href="javascript:alert(1)">bad-link</a>"#,
            r#"<a href="x"/onclick="alert(1)">click</a>"#,
            r#"<div/style="background:url(https://evil.com)">styled</div>"#,
            r#"<svg><foreignObject/x=1><script/x=1>evil()</script></foreignObject></svg>"#,
        );
        let doc = build_html_preview_document(raw, &HtmlPreviewPolicyOptions::default());
        assert!(!doc.html.contains("<iframe"));
        assert!(!doc.html.contains("evil.example"));
        assert!(!doc.html.contains("onerror"));
        assert!(!doc.html.contains("javascript:alert(1)"));
        assert!(!doc.html.contains("onclick"));
        assert!(!doc.html.contains("background:url"));
        assert!(!doc.html.contains("foreignObject"));
        assert!(!doc.html.contains("evil()"));
        assert!(doc.blocked_elements >= 6);

        let svg = sanitize_mermaid_svg(
            r#"<svg><foreignObject/x=1>bad</foreignObject><img/onerror=alert(1)></svg>"#,
            &PreviewPolicyOptions::default(),
        );
        assert!(!svg.contains("foreignObject"));
        assert!(!svg.contains("onerror"));
    }

    #[test]
    fn test_svg_style_foreign_content_injection_blocked() {
        let injected = sanitize_mermaid_svg(
            r#"<svg><style><img src=x onerror=alert(1)></style></svg>"#,
            &PreviewPolicyOptions::default(),
        );
        assert!(!injected.contains("<img"));
        assert!(!injected.contains("onerror"));
        assert!(!injected.contains("<style"));

        let injected_ws_close = sanitize_mermaid_svg(
            r#"<svg><style><img src=x onerror=alert(1)></style ></svg>"#,
            &PreviewPolicyOptions::default(),
        );
        assert!(!injected_ws_close.contains("<img"));
        assert!(!injected_ws_close.contains("onerror"));
        assert!(!injected_ws_close.contains("<style"));

        let safe = sanitize_mermaid_svg(
            r#"<svg><style>.node { fill: #fff; }</style ><rect width="10" height="10"/></svg>"#,
            &PreviewPolicyOptions::default(),
        );
        assert!(safe.contains("<style>.node { fill: #fff; }</style>"));
        assert!(safe.contains("<rect"));
    }

    #[test]
    fn test_split_html_head_and_body_boundaries_and_pre_head_content() {
        let header_doc = build_html_preview_document(
            "<header>Title</header><p>Body</p>",
            &HtmlPreviewPolicyOptions::default(),
        );
        let body_start = header_doc.html.find("<body>").expect("body open");
        let body_section = &header_doc.html[body_start..];
        assert!(body_section.contains("<header>Title</header>"));
        assert!(body_section.contains("<p>Body</p>"));
        assert!(!header_doc.html[..body_start].contains("<header>"));

        let (head, body) =
            split_html_head_and_body("<p>Before</p><head><title>T</title></head><p>After</p>");
        assert_eq!(head, "<title>T</title>");
        assert_eq!(body, "<p>Before</p><p>After</p>");

        let (head2, body2) = split_html_head_and_body("<body-tag>Keep</body-tag>");
        assert!(head2.is_empty());
        assert_eq!(body2, "<body-tag>Keep</body-tag>");
    }

    #[test]
    fn test_strict_tag_and_attr_name_validation() {
        let raw = concat!(
            r#"<1div>bad-num</1div>"#,
            r#"<div"onclick=alert(1)>bad-quote</div"onclick=alert(1)>"#,
            r#"<=bad>eq</=bad>"#,
            r#"<my-widget data-x="1" "badattr"="2" 1bad=3 foo<bar=4 title="ok">kept</my-widget>"#,
        );
        let doc = build_html_preview_document(raw, &HtmlPreviewPolicyOptions::default());
        assert!(!doc.html.contains("<1div"));
        assert!(!doc.html.contains("div\"onclick"));
        assert!(!doc.html.contains("<=bad"));
        assert!(!doc.html.contains("badattr"));
        assert!(!doc.html.contains("1bad"));
        assert!(!doc.html.contains("foo<bar"));
        assert!(doc
            .html
            .contains(r#"<my-widget data-x="1" title="ok">kept</my-widget>"#));
        assert!(doc.blocked_elements >= 6);
    }

    #[test]
    fn test_allow_external_resources_false_enforced_in_html_and_markdown() {
        let raw = concat!(
            r#"<link rel="stylesheet" href="https://evil.com/evil.css">"#,
            r#"<link rel="stylesheet" href="//evil.com/proto.css">"#,
            r#"<link rel="stylesheet" href="local.css">"#,
            r#"<img src="https://evil.com/img.png" srcset="local.png 1x, https://evil.com/2x.png 2x">"#,
            r#"<a href="https://evil.com/link">ext</a>"#,
            r#"<a href="//evil.com/proto">proto</a>"#,
            r#"<a href="&#x68;ttps://evil.com/ent">ent</a>"#,
            r#"<form action="https://evil.com/submit"><button formaction="https://evil.com/btn">go</button></form>"#,
            r#"<div background="https://evil.com/bg.png" style="background: url&#40;https://evil.com/s.png&#41;">x</div>"#,
        );
        let strict_opts = HtmlPreviewPolicyOptions::default();
        let doc = build_html_preview_document(raw, &strict_opts);
        assert!(!doc.html.contains("evil.com"));
        assert!(doc
            .html
            .contains(r#"<link rel="stylesheet" href="local.css">"#));
        assert!(doc.blocked_elements >= 8);

        // Even with allow_scripts=true, allow_external_resources=false blocks external URLs.
        let scripts_offline = HtmlPreviewPolicyOptions {
            policy: PreviewPolicyOptions {
                allow_external_resources: false,
                source_lines: false,
            },
            allow_scripts: true,
        };
        let doc_scripts = build_html_preview_document(raw, &scripts_offline);
        assert!(!doc_scripts.html.contains("evil.com"));
        assert!(doc_scripts.blocked_elements >= 8);

        // With allow_external_resources=true, external stylesheet link is permitted.
        let ext_opts = HtmlPreviewPolicyOptions {
            policy: PreviewPolicyOptions {
                allow_external_resources: true,
                source_lines: false,
            },
            allow_scripts: false,
        };
        let doc_ext = build_html_preview_document(
            r#"<link rel="stylesheet" href="https://cdn.example/theme.css">"#,
            &ext_opts,
        );
        assert!(doc_ext.html.contains("https://cdn.example/theme.css"));

        // Markdown mode with allow_external_resources=false blocks external links and raw HTML resources.
        let md = "[Ext](https://evil.com)\n\n<img src=\"https://evil.com/a.png\">\n\n<link rel=\"stylesheet\" href=\"https://evil.com/a.css\">\n";
        let md_doc = render_markdown_preview(md, &[], &PreviewPolicyOptions::default());
        assert!(!md_doc.html.contains("evil.com"));
        assert!(md_doc.blocked_elements >= 3);
    }

    #[test]
    fn test_inline_svg_sanitization_in_html_and_markdown() {
        let html_with_svg = concat!(
            r#"<svg onload="alert(1)">"#,
            r#"<svg></svg>"#,
            r#"<path fill="url(https://evil.com/x)" onclick="evil()" d="M0 0"/>"#,
            r#"<use href="https://evil.com/defs.svg#i"/>"#,
            r#"<a href="https://evil.com">bad</a>"#,
            r#"<animate attributeName="href" to="javascript:alert(1)"/>"#,
            r#"<rect fill="url(#safe)" width="10" height="10"/>"#,
            r#"</svg>"#,
        );
        let doc = build_html_preview_document(html_with_svg, &HtmlPreviewPolicyOptions::default());
        assert!(!doc.html.contains("onload"));
        assert!(!doc.html.contains("onclick"));
        assert!(!doc.html.contains("evil.com"));
        assert!(!doc.html.contains("<animate"));
        assert!(!doc.html.contains("<a "));
        assert!(doc.html.contains(r##"fill="url(#safe)""##));
        assert!(doc.blocked_elements >= 5);

        let md_with_svg = "<svg><image href=\"https://evil.com/p.png\"/><path filter=\"url(#safe) url(https://evil.com/leak)\"/></svg>";
        let md_doc = render_markdown_preview(md_with_svg, &[], &PreviewPolicyOptions::default());
        assert!(!md_doc.html.contains("evil.com"));
        assert!(md_doc.blocked_elements >= 2);
    }

    #[test]
    fn test_filter_svg_attr_multi_url_and_comment_bypasses_blocked() {
        let bypassed = sanitize_mermaid_svg(
            concat!(
                r##"<svg>"##,
                r##"<path id="p1" fill="url(#safe) url(https://evil.com/leak)"/>"##,
                r##"<path id="p2" filter="url('#a') URL(http://evil.com/b)"/>"##,
                r##"<path id="p3" fill="u/*c*/rl(https://evil.com)"/>"##,
                r##"<path id="p4" fill="url(/*c*/https://evil.com)"/>"##,
                r##"<path id="ok1" fill="url(#a) url('#b')"/>"##,
                r##"<path id="ok2" fill="url(/*comment*/ #grad)"/>"##,
                r##"</svg>"##,
            ),
            &PreviewPolicyOptions::default(),
        );
        assert!(!bypassed.contains("evil.com"));
        assert!(bypassed.contains(r##"id="ok1" fill="url(#a) url(&#39;#b&#39;)""##));
        assert!(bypassed.contains(r##"id="ok2" fill="url(/*comment*/ #grad)""##));
    }

    #[test]
    fn test_hardened_is_dangerous_uri_and_entity_bypasses() {
        let dangerous_cases = [
            "&#106;avascript:alert(1)",
            "&#x6a;avascript:alert(1)",
            "&#0000106avascript:alert(1)",
            "java&tab;script&colon;alert(1)",
            "java&newline;script:alert(1)",
            "vbscript:msgbox(1)",
            "file:///etc/passwd",
            "&#x66;&#x69;&#x6c;&#x65;:///etc/passwd",
            "data:text/html,<script>alert(1)</script>",
            "data:image/svg+xml;base64,PHN2Zz4=",
            "data:application/xhtml+xml,<html/>",
            "data:text/javascript,alert(1)",
            "data:application/javascript,alert(1)",
            "da&#x74;a:image/svg+xml,<svg/>",
        ];
        for uri in dangerous_cases {
            assert!(
                is_dangerous_uri(uri),
                "expected dangerous URI to be blocked: {uri}"
            );
            let html = format!(r#"<a href="{uri}">x</a>"#);
            let doc = build_html_preview_document(&html, &HtmlPreviewPolicyOptions::default());
            assert!(
                !doc.html.contains("href="),
                "expected href to be stripped for {uri}, got {}",
                doc.html
            );
        }

        assert!(!is_dangerous_uri("data:image/png;base64,iVBORw0KGgo="));
        assert!(!is_dangerous_uri("https://example.com/page"));
        assert!(!is_dangerous_uri("#local-section"));
    }

    #[test]
    fn test_vendor_prefixed_css_functions_and_ping_stripped() {
        assert!(is_safe_css(
            "color: red; background: linear-gradient(#fff, #000); -webkit-transform: scale(1);"
        ));
        assert!(is_safe_css(
            "background-image: -webkit-linear-gradient(#fff, #000);"
        ));

        let blocked_css_cases = [
            r#"background: -webkit-image-set("https://evil.com/leak.png" 1x);"#,
            r#"background: -webkit-image-set("data:image/svg+xml,<svg/>" 1x);"#,
            r#"background: -moz-image("https://evil.com/leak.png");"#,
            r#"background: -webkit-cross-fade(url(#a), url(#b), 50%);"#,
            r#"background: -moz-element(#target);"#,
        ];

        let scripts_offline = HtmlPreviewPolicyOptions {
            policy: PreviewPolicyOptions {
                allow_external_resources: false,
                source_lines: false,
            },
            allow_scripts: true,
        };

        for css in blocked_css_cases {
            assert!(!is_safe_css(css), "expected unsafe CSS: {css}");

            // HTML style="..."
            let html_attr = format!(r#"<div style='{css}'>x</div>"#);
            let doc_attr = build_html_preview_document(&html_attr, &scripts_offline);
            assert!(
                !doc_attr.html.contains("style="),
                "expected HTML style attr stripped for {css}"
            );
            assert!(doc_attr.blocked_elements >= 1);

            // HTML <style>...</style>
            let html_tag = format!("<style>.x {{ {css} }}</style>");
            let doc_tag = build_html_preview_document(&html_tag, &scripts_offline);
            assert!(
                !doc_tag.html.contains("evil.com") && !doc_tag.html.contains("image/svg+xml"),
                "expected HTML <style> blocked for {css}"
            );
            assert!(doc_tag.blocked_elements >= 1);

            // SVG style="..."
            let svg_attr = format!(r#"<svg><rect style='{css}' width="10" height="10"/></svg>"#);
            let clean_svg_attr = sanitize_mermaid_svg(&svg_attr, &PreviewPolicyOptions::default());
            assert!(
                !clean_svg_attr.contains("style="),
                "expected SVG style attr stripped for {css}"
            );

            // <svg><style>...</style></svg>
            let svg_tag = format!("<svg><style>.x {{ {css} }}</style></svg>");
            let clean_svg_tag = sanitize_mermaid_svg(&svg_tag, &PreviewPolicyOptions::default());
            assert!(
                !clean_svg_tag.contains("<style"),
                "expected SVG <style> blocked for {css}"
            );
        }

        // `<a ping="...">` stripped when allow_scripts=true && allow_external_resources=false
        let ping_html = concat!(
            r##"<a id="a1" ping="https://evil.com" href="#ok">one</a>"##,
            r##"<a id="a2" ping="/local https://evil.com" href="#ok">two</a>"##,
        );
        let ping_doc = build_html_preview_document(ping_html, &scripts_offline);
        assert!(!ping_doc.html.contains("ping="));
        assert!(!ping_doc.html.contains("evil.com"));
        assert!(ping_doc.html.contains(r##"href="#ok""##));
        assert!(ping_doc.blocked_elements >= 2);
    }
}
