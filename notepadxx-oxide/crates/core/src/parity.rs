//! Gate 1 parity utilities for offline cache resolution, cached-asset integrity &
//! diagnostics, Workbox query normalization, responsive viewport sizing, SemVer
//! validation, safe preview/library URL policies, HTML sanitization, and parent-shell
//! CSP invariants.

use std::cmp::Ordering;
use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};

pub use crate::buffer::{detect_line_ending, fnv1a, fnv1a_rope, LineEnding};

/// Default browser root font size in CSS pixels (`1rem = 16px`).
pub const DEFAULT_ROOT_FONT_PX: f64 = 16.0;

/// Viewport width in `rem` below which the ribbon toolbar collapses into compact mode (`640px` at `16px` root).
pub const COMPACT_RIBBON_BREAKPOINT_REM: f64 = 40.0;

/// Viewport width in `rem` below which the mobile layout rules apply (`768px` at `16px` root).
pub const MOBILE_BREAKPOINT_REM: f64 = 48.0;

/// Maximum modal height (`min(42rem, 100% - 2rem)`).
pub const MODAL_MAX_HEIGHT_CAP_REM: f64 = 42.0;

/// Maximum modal width cap in `rem`.
pub const MODAL_MAX_WIDTH_CAP_REM: f64 = 48.0;

/// Vertical and horizontal viewport margin reserved around modals (`2rem`).
pub const MODAL_VIEWPORT_MARGIN_REM: f64 = 2.0;

/// HTML and SVG tags disallowed in sanitized Markdown previews (17 tags).
pub const FORBIDDEN_HTML_TAGS: [&str; 17] = [
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "base",
    "link",
    "meta",
    "form",
    "video",
    "audio",
    "source",
    "foreignObject",
    "animate",
    "animateMotion",
    "animateTransform",
    "set",
];

/// HTML attributes disallowed in sanitized Markdown previews (11 attributes).
pub const FORBIDDEN_HTML_ATTRS: [&str; 11] = [
    "onerror",
    "onload",
    "onclick",
    "onmouseover",
    "onfocus",
    "onblur",
    "onkeydown",
    "onkeyup",
    "style",
    "srcset",
    "ping",
];

/// Precaching asset manifest generated at build time.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct AssetManifest {
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub assets: Vec<String>,
    #[serde(default)]
    pub categories: Option<BTreeMap<String, Vec<String>>>,
}

/// Resolution result for an optional offline asset category.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedCategory {
    pub urls: Vec<String>,
    pub authoritative: bool,
}

/// Resolve precache URLs for an asset category without treating missing/empty
/// manifest entries as authoritative for cache deletion.
pub fn resolve_asset_category(
    category_id: &str,
    manifest: Option<&AssetManifest>,
    fallback_urls: &[String],
) -> ResolvedCategory {
    let Some(manifest) = manifest else {
        return ResolvedCategory {
            urls: fallback_urls.to_vec(),
            authoritative: false,
        };
    };

    if let Some(categories) = &manifest.categories {
        if let Some(urls) = categories.get(category_id).filter(|urls| !urls.is_empty()) {
            return ResolvedCategory {
                urls: urls.clone(),
                authoritative: true,
            };
        }
        return ResolvedCategory {
            urls: Vec::new(),
            authoritative: false,
        };
    }

    // Legacy v1 manifests only list uncategorized assets; keep them non-authoritative.
    let urls = if category_id == "typography-fonts" {
        manifest.assets.clone()
    } else {
        Vec::new()
    };
    ResolvedCategory {
        urls,
        authoritative: false,
    }
}

/// Normalize a URL or relative asset reference to a `/...` pathname without query or fragment.
fn to_asset_pathname(raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }

    let without_fragment = trimmed.split('#').next().unwrap_or(trimmed);
    let without_query = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    if without_query.is_empty() {
        return None;
    }

    let path = if let Some(rest) = strip_http_or_protocol_relative(without_query) {
        match rest.find('/') {
            Some(idx) => &rest[idx..],
            None => "/",
        }
    } else if let Some(stripped) = without_query.strip_prefix("./") {
        return Some(format!("/{}", stripped.trim_start_matches('/')));
    } else {
        without_query
    };

    if path.starts_with('/') {
        Some(path.to_string())
    } else {
        Some(format!("/{path}"))
    }
}

fn strip_http_or_protocol_relative(input: &str) -> Option<&str> {
    if let Some(rest) = input.strip_prefix("//") {
        return Some(rest);
    }
    let lower = input.get(..8).map(str::to_ascii_lowercase);
    if matches!(lower.as_deref(), Some(s) if s.starts_with("https://")) {
        return Some(&input[8..]);
    }
    let lower_http = input.get(..7).map(str::to_ascii_lowercase);
    if matches!(lower_http.as_deref(), Some(s) if s.starts_with("http://")) {
        return Some(&input[7..]);
    }
    None
}

/// Return cached URLs that should be deleted because they are stale `/assets/*` entries.
///
/// Only prunes when `resolved.authoritative` is `true`, leaving `/fonts/*`, `/locales/*`,
/// and non-authoritative caches intact.
pub fn prune_stale_cache_entries(
    cached_urls: &[String],
    resolved: &ResolvedCategory,
) -> Vec<String> {
    if !resolved.authoritative {
        return Vec::new();
    }

    let valid_paths: HashSet<String> = resolved
        .urls
        .iter()
        .filter_map(|url| to_asset_pathname(url))
        .collect();

    cached_urls
        .iter()
        .filter(|cached| {
            let Some(pathname) = to_asset_pathname(cached) else {
                return false;
            };
            pathname.starts_with("/assets/") && !valid_paths.contains(&pathname)
        })
        .cloned()
        .collect()
}

/// 6-state offline asset failure and readiness classification (plus `Unknown` fallback).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AssetDiagnosticState {
    Installed,
    NotInstalled,
    Corrupted,
    Incompatible,
    DownloadFailed,
    InitFailed,
    Unknown,
}

const WASM_MAGIC: [u8; 4] = [0x00, 0x61, 0x73, 0x6d];
const WOFF2_MAGIC: [u8; 4] = [0x77, 0x4f, 0x46, 0x32];

/// Normalize a cache key URL or relative path to its `/...` pathname, stripping
/// `?query` (including Workbox `?__WB_REVISION__=...` tokens) and `#fragment`.
pub fn normalize_cache_key_pathname(url_or_path: &str) -> String {
    to_asset_pathname(url_or_path).unwrap_or_default()
}

fn is_non_html_asset_extension(lower_path: &str) -> bool {
    [".js", ".mjs", ".css", ".wasm", ".woff", ".woff2", ".json"]
        .iter()
        .any(|ext| lower_path.ends_with(ext))
}

fn strip_leading_ascii_whitespace(mut bytes: &[u8]) -> &[u8] {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        bytes = rest;
    }
    while let Some((&first, rest)) = bytes.split_first() {
        if first.is_ascii_whitespace() {
            bytes = rest;
        } else {
            break;
        }
    }
    bytes
}

fn starts_with_ignore_ascii_case(haystack: &[u8], needle: &[u8]) -> bool {
    haystack
        .get(..needle.len())
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(needle))
}

/// Validate a cached HTTP asset response against Gate 1 `v1.3.0` offline integrity rules:
/// HTTP 200 status, non-empty payload, HTML SPA fallback rejection for non-HTML assets,
/// `.wasm` (`\0asm`) and `.woff2` (`wOF2`) magic-byte checks, and JSON syntax plus
/// optional top-level `"version"` manifest matching.
pub fn validate_cached_asset(
    url: &str,
    status: u16,
    content_type: Option<&str>,
    body: &[u8],
    expected_version: Option<&str>,
) -> Result<(), AssetDiagnosticState> {
    if status != 200 || body.is_empty() {
        return Err(AssetDiagnosticState::Corrupted);
    }

    let lower_path = normalize_cache_key_pathname(url).to_ascii_lowercase();

    if is_non_html_asset_extension(&lower_path) {
        if content_type
            .is_some_and(|ct| starts_with_ignore_ascii_case(ct.trim().as_bytes(), b"text/html"))
        {
            return Err(AssetDiagnosticState::Corrupted);
        }

        let trimmed_body = strip_leading_ascii_whitespace(body);
        if starts_with_ignore_ascii_case(trimmed_body, b"<!doctype")
            || starts_with_ignore_ascii_case(trimmed_body, b"<html")
        {
            return Err(AssetDiagnosticState::Corrupted);
        }
    }

    if lower_path.ends_with(".wasm") && !body.starts_with(&WASM_MAGIC) {
        return Err(AssetDiagnosticState::Corrupted);
    }

    if lower_path.ends_with(".woff2") && !body.starts_with(&WOFF2_MAGIC) {
        return Err(AssetDiagnosticState::Corrupted);
    }

    if lower_path.ends_with(".json") {
        let parsed: serde_json::Value =
            serde_json::from_slice(body).map_err(|_| AssetDiagnosticState::Corrupted)?;

        if let Some(expected) = expected_version {
            let actual = parsed
                .as_object()
                .and_then(|obj| obj.get("version"))
                .and_then(|val| val.as_str());
            if actual != Some(expected) {
                return Err(AssetDiagnosticState::Incompatible);
            }
        }
    }

    Ok(())
}

/// Select only the auxiliary cached URLs whose normalized pathname belongs to `group_urls`,
/// ensuring per-group cache repair never deletes healthy sibling caches.
pub fn select_group_repair_urls(
    group_urls: &[String],
    auxiliary_cached_urls: &[String],
) -> Vec<String> {
    let target_paths: HashSet<String> = group_urls
        .iter()
        .map(|url| normalize_cache_key_pathname(url))
        .filter(|path| !path.is_empty())
        .collect();

    if target_paths.is_empty() {
        return Vec::new();
    }

    auxiliary_cached_urls
        .iter()
        .filter(|cached| {
            let pathname = normalize_cache_key_pathname(cached);
            !pathname.is_empty() && target_paths.contains(&pathname)
        })
        .cloned()
        .collect()
}

/// Responsive `rem`-based layout geometry for viewport and modal containment.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ViewportLayout {
    pub width_px: f64,
    pub height_px: f64,
    pub root_font_px: f64,
    pub width_rem: f64,
    pub height_rem: f64,
    pub compact_ribbon: bool,
    pub is_mobile: bool,
    pub modal_max_height_rem: f64,
    pub modal_max_height_px: f64,
    pub modal_max_width_rem: f64,
    pub horizontal_overflow: bool,
}

fn effective_root_font_px(root_font_px: f64) -> f64 {
    if root_font_px.is_finite() && root_font_px > 0.0 {
        root_font_px
    } else {
        DEFAULT_ROOT_FONT_PX
    }
}

/// Convert CSS pixels (`px`) to root-relative `rem` units.
pub fn px_to_rem(px: f64, root_font_px: f64) -> f64 {
    px / effective_root_font_px(root_font_px)
}

/// Convert `rem` units to CSS pixels (`px`).
pub fn rem_to_px(rem: f64, root_font_px: f64) -> f64 {
    rem * effective_root_font_px(root_font_px)
}

/// Compute `rem`-scaled breakpoints and modal containment bounds for a viewport.
pub fn compute_viewport_layout(width_px: f64, height_px: f64, root_font_px: f64) -> ViewportLayout {
    let root = effective_root_font_px(root_font_px);
    let safe_width_px = if width_px.is_finite() {
        width_px.max(0.0)
    } else {
        0.0
    };
    let safe_height_px = if height_px.is_finite() {
        height_px.max(0.0)
    } else {
        0.0
    };

    let width_rem = safe_width_px / root;
    let height_rem = safe_height_px / root;

    let modal_max_height_rem =
        (height_rem - MODAL_VIEWPORT_MARGIN_REM).clamp(0.0, MODAL_MAX_HEIGHT_CAP_REM);
    let modal_max_width_rem =
        (width_rem - MODAL_VIEWPORT_MARGIN_REM).clamp(0.0, MODAL_MAX_WIDTH_CAP_REM);

    ViewportLayout {
        width_px: safe_width_px,
        height_px: safe_height_px,
        root_font_px: root,
        width_rem,
        height_rem,
        compact_ribbon: width_rem < COMPACT_RIBBON_BREAKPOINT_REM,
        is_mobile: width_rem < MOBILE_BREAKPOINT_REM,
        modal_max_height_rem,
        modal_max_height_px: modal_max_height_rem * root,
        modal_max_width_rem,
        horizontal_overflow: modal_max_width_rem > width_rem,
    }
}

struct SemverParts<'a> {
    core: (u64, u64, u64),
    prerelease: Option<Vec<&'a str>>,
}

// Preserves 100% behavioral parity with `src/lib/version.ts` (`parseSemver` / `isValidSemver`),
// including 1- or 2-segment core versions (`3.4`, `5`), numeric leading zeros, and `+build` stripping.
fn parse_semver_parts(version: &str) -> Option<SemverParts<'_>> {
    let trimmed = version.trim();
    let without_v = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);
    if without_v.is_empty() {
        return None;
    }

    // Discard optional `+build` metadata, matching `src/lib/version.ts`.
    let without_build = without_v.split('+').next()?;

    let (core, prerelease) = match without_build.split_once('-') {
        Some((core_part, pre_part)) => {
            if pre_part.is_empty() {
                return None;
            }
            let ids: Vec<&str> = pre_part.split('.').collect();
            if ids.iter().any(|id| id.is_empty()) {
                return None;
            }
            (core_part, Some(ids))
        }
        None => (without_build, None),
    };

    let parts: Vec<&str> = core.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }

    let mut nums = [0u64; 3];
    for (idx, part) in parts.iter().enumerate() {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        nums[idx] = part.parse::<u64>().ok()?;
    }

    Some(SemverParts {
        core: (nums[0], nums[1], nums[2]),
        prerelease,
    })
}

/// Parse a strict numeric SemVer string into `(major, minor, patch)`.
pub fn parse_semver(version: &str) -> Option<(u64, u64, u64)> {
    parse_semver_parts(version).map(|parsed| parsed.core)
}

/// Return `true` if `version` is a valid strict SemVer string.
pub fn is_valid_semver(version: &str) -> bool {
    parse_semver_parts(version).is_some()
}

fn compare_numeric_str(a: &str, b: &str) -> Ordering {
    let a_trimmed = a.trim_start_matches('0');
    let b_trimmed = b.trim_start_matches('0');
    a_trimmed
        .len()
        .cmp(&b_trimmed.len())
        .then_with(|| a_trimmed.cmp(b_trimmed))
}

fn compare_prerelease(a: &[&str], b: &[&str]) -> Ordering {
    for (left, right) in a.iter().zip(b.iter()) {
        let left_is_num = !left.is_empty() && left.bytes().all(|c| c.is_ascii_digit());
        let right_is_num = !right.is_empty() && right.bytes().all(|c| c.is_ascii_digit());

        let ord = match (left_is_num, right_is_num) {
            (true, true) => compare_numeric_str(left, right),
            (true, false) => Ordering::Less,
            (false, true) => Ordering::Greater,
            (false, false) => left.cmp(right),
        };
        if ord != Ordering::Equal {
            return ord;
        }
    }
    a.len().cmp(&b.len())
}

/// Compare two strict SemVer strings according to SemVer 2.0.0 precedence.
pub fn compare_semver(a: &str, b: &str) -> Option<Ordering> {
    let parsed_a = parse_semver_parts(a)?;
    let parsed_b = parse_semver_parts(b)?;

    let core_ord = parsed_a.core.cmp(&parsed_b.core);
    if core_ord != Ordering::Equal {
        return Some(core_ord);
    }

    Some(match (parsed_a.prerelease, parsed_b.prerelease) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(pa), Some(pb)) => compare_prerelease(&pa, &pb),
    })
}

fn hex_nibble(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn decode_uri_component_once(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if bytes[idx] == b'%' {
            let hi = hex_nibble(*bytes.get(idx + 1)?)?;
            let lo = hex_nibble(*bytes.get(idx + 2)?)?;
            out.push((hi << 4) | lo);
            idx += 3;
        } else {
            out.push(bytes[idx]);
            idx += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn decode_uri_component_once_lenient(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut idx = 0;
    while idx < bytes.len() {
        if bytes[idx] == b'%' {
            if let (Some(&hi_byte), Some(&lo_byte)) = (bytes.get(idx + 1), bytes.get(idx + 2)) {
                if let (Some(hi), Some(lo)) = (hex_nibble(hi_byte), hex_nibble(lo_byte)) {
                    out.push((hi << 4) | lo);
                    idx += 3;
                    continue;
                }
            }
        }
        out.push(bytes[idx]);
        idx += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn unroll_percent_encoding(input: &str, max_passes: usize) -> Option<String> {
    let mut current = input.to_string();
    for _ in 0..max_passes {
        let next = decode_uri_component_once(&current)?;
        if next == current {
            return Some(current);
        }
        current = next;
    }
    Some(current)
}

fn has_encoded_traversal(input: &str) -> bool {
    let mut current = input.to_string();
    for pass in 0..=5 {
        let lower = current.to_ascii_lowercase();
        if lower.contains("%2e%2e")
            || lower.contains("%2e.")
            || lower.contains(".%2e")
            || current.split(['/', '\\']).any(|seg| seg == "..")
        {
            return true;
        }
        if pass == 5 {
            break;
        }
        let next = decode_uri_component_once_lenient(&current);
        if next == current {
            break;
        }
        current = next;
    }
    false
}

fn normalized_relative_segments(raw_path: &str) -> Option<Vec<&str>> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("//")
        || trimmed.contains('\\')
        || has_encoded_traversal(trimmed)
    {
        return None;
    }

    let without_fragment = trimmed.split('#').next().unwrap_or(trimmed);
    let path_only = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    if path_only.is_empty() {
        return None;
    }

    // Reject URI schemes such as `http:`, `https:`, `mailto:`, `javascript:`, `data:`,
    // including obfuscations prefixed with `./` or `/`.
    let mut cleaned = path_only;
    loop {
        if let Some(rest) = cleaned.strip_prefix("./") {
            cleaned = rest;
        } else if let Some(rest) = cleaned.strip_prefix('/') {
            cleaned = rest;
        } else {
            break;
        }
        if cleaned.starts_with("//") {
            return None;
        }
    }
    let before_first_slash = cleaned.split('/').next().unwrap_or(cleaned);
    if before_first_slash.is_empty() || before_first_slash.contains(':') {
        return None;
    }

    let mut segments = Vec::new();
    for seg in cleaned.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return None;
        }
        segments.push(seg);
    }

    if segments.is_empty() {
        None
    } else {
        Some(segments)
    }
}

/// Match a workspace file path (`candidate_name`) against a preview link (`target_path`),
/// rejecting external schemes, `//`, backslashes, and `..` traversal.
pub fn matches_preview_workspace_file(candidate_name: &str, target_path: &str) -> bool {
    let Some(candidate_segments) = normalized_relative_segments(candidate_name) else {
        return false;
    };
    let Some(target_segments) = normalized_relative_segments(target_path) else {
        return false;
    };

    candidate_segments.ends_with(&target_segments)
}

/// Validate that a remote Excalidraw library URL uses `https:`, passes multi-level
/// percent-decoding traversal checks, and targets an allowlisted official Excalidraw library path.
pub fn validate_excalidraw_library_url(raw_url: &str) -> bool {
    let trimmed = raw_url.trim();
    if trimmed.is_empty()
        || trimmed
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        || trimmed.contains('\\')
    {
        return false;
    }

    let Some(unrolled) = unroll_percent_encoding(trimmed, 5) else {
        return false;
    };
    if unrolled.contains("..")
        || unrolled.contains('\\')
        || unrolled.bytes().any(|b| b.is_ascii_control())
        || unrolled.split('/').any(|seg| seg == "." || seg == "..")
        || has_encoded_traversal(&unrolled)
    {
        return false;
    }

    let Some(scheme) = trimmed.get(..8) else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("https://") {
        return false;
    }

    let rest = &trimmed[8..];
    let Some(slash_idx) = rest.find('/') else {
        return false;
    };

    let authority = &rest[..slash_idx];
    if authority.is_empty()
        || authority.contains('@')
        || authority.contains('?')
        || authority.contains('#')
    {
        return false;
    }

    let host = match authority.split_once(':') {
        Some((h, port)) => {
            if port != "443" {
                return false;
            }
            h
        }
        None => authority,
    };

    let after_authority = &rest[slash_idx..];
    let path_without_fragment = after_authority.split('#').next().unwrap_or(after_authority);
    let path_only = path_without_fragment
        .split('?')
        .next()
        .unwrap_or(path_without_fragment);

    let Some(unrolled_path) = unroll_percent_encoding(path_only, 5) else {
        return false;
    };
    if unrolled_path.contains("..")
        || unrolled_path.contains('\\')
        || unrolled_path.bytes().any(|b| b.is_ascii_control())
        || has_encoded_traversal(&unrolled_path)
    {
        return false;
    }

    let prefix = if host.eq_ignore_ascii_case("libraries.excalidraw.com") {
        "/libraries/"
    } else if host.eq_ignore_ascii_case("raw.githubusercontent.com") {
        "/excalidraw/excalidraw-libraries/"
    } else {
        return false;
    };

    let (Some(rel_path), Some(unrolled_rel)) = (
        path_only.strip_prefix(prefix),
        unrolled_path.strip_prefix(prefix),
    ) else {
        return false;
    };

    let has_valid_segments = |rel: &str| {
        !rel.is_empty()
            && !rel.ends_with('/')
            && rel
                .split('/')
                .all(|seg| !seg.is_empty() && seg != "." && seg != "..")
    };

    has_valid_segments(rel_path) && has_valid_segments(unrolled_rel)
}

/// Return `true` if `tag` is one of the 17 forbidden HTML/SVG tags.
pub fn is_forbidden_html_tag(tag: &str) -> bool {
    let trimmed = tag.trim();
    FORBIDDEN_HTML_TAGS
        .iter()
        .any(|forbidden| trimmed.eq_ignore_ascii_case(forbidden))
}

/// Return `true` if `attr` is one of the 11 forbidden HTML attributes.
pub fn is_forbidden_html_attr(attr: &str) -> bool {
    let trimmed = attr.trim();
    FORBIDDEN_HTML_ATTRS
        .iter()
        .any(|forbidden| trimmed.eq_ignore_ascii_case(forbidden))
}

fn parse_csp_directives(policy: &str) -> BTreeMap<String, Vec<String>> {
    let mut directives = BTreeMap::new();
    for raw_directive in policy.split(';') {
        let mut tokens = raw_directive.split_ascii_whitespace();
        let Some(name) = tokens.next() else {
            continue;
        };
        let normalized_name = name.to_ascii_lowercase();
        let values: Vec<String> = tokens.map(str::to_ascii_lowercase).collect();
        // CSP3: first occurrence of a directive wins; ignore subsequent duplicates.
        directives.entry(normalized_name).or_insert(values);
    }
    directives
}

fn check_csp_directive_tokens(
    directives: &BTreeMap<String, Vec<String>>,
    scope: &str,
    name: &str,
    expected_tokens: &[&str],
    violations: &mut Vec<String>,
) {
    let expected_display = expected_tokens.join(" ");
    let Some(actual) = directives.get(name) else {
        violations.push(format!(
            "{scope} CSP missing required directive `{name} {expected_display}`"
        ));
        return;
    };

    let actual_set: HashSet<&str> = actual.iter().map(String::as_str).collect();
    let expected_set: HashSet<&str> = expected_tokens.iter().copied().collect();
    if actual_set != expected_set {
        let actual_display = actual.join(" ");
        violations.push(format!(
            "{scope} CSP directive `{name}` must be `{expected_display}`, got `{actual_display}`"
        ));
    }
}

/// Validate Gate 1 `v1.3.0` parent-shell `<meta>` CSP and Cloudflare edge `_headers` CSP invariants.
///
/// Verifies required hardening directives on both policies while ensuring neither sets
/// `script-src` (preserving CSP3 `about:srcdoc` Interactive Mode inheritance and
/// Cloudflare `/*` worker scripts).
pub fn validate_parent_csp_policy(meta_csp: &str, edge_csp: &str) -> Result<(), Vec<String>> {
    let mut violations = Vec::new();

    let meta = parse_csp_directives(meta_csp);
    check_csp_directive_tokens(&meta, "meta", "frame-src", &["'none'"], &mut violations);
    check_csp_directive_tokens(
        &meta,
        "meta",
        "font-src",
        &["'self'", "data:"],
        &mut violations,
    );
    check_csp_directive_tokens(&meta, "meta", "object-src", &["'none'"], &mut violations);
    check_csp_directive_tokens(&meta, "meta", "base-uri", &["'self'"], &mut violations);
    check_csp_directive_tokens(
        &meta,
        "meta",
        "worker-src",
        &["'self'", "blob:"],
        &mut violations,
    );
    if meta.contains_key("script-src") {
        violations.push(
            "meta CSP must not set `script-src` (breaks CSP3 `about:srcdoc` Interactive Mode inheritance)"
                .to_string(),
        );
    }

    let edge = parse_csp_directives(edge_csp);
    check_csp_directive_tokens(
        &edge,
        "edge",
        "frame-ancestors",
        &["'none'"],
        &mut violations,
    );
    check_csp_directive_tokens(&edge, "edge", "object-src", &["'none'"], &mut violations);
    check_csp_directive_tokens(&edge, "edge", "base-uri", &["'self'"], &mut violations);
    if edge.contains_key("script-src") {
        violations.push(
            "edge CSP must not set blanket `script-src` (breaks Cloudflare `/*` worker scripts)"
                .to_string(),
        );
    }

    if violations.is_empty() {
        Ok(())
    } else {
        Err(violations)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(val: &str) -> String {
        val.to_string()
    }

    #[test]
    fn test_authoritative_manifest_cache_guard() {
        let fallback = vec![s("/assets/fallback.js")];

        // 1. Missing manifest is non-authoritative -> never prunes.
        let res_none = resolve_asset_category("code-langs", None, &fallback);
        assert!(!res_none.authoritative);
        assert_eq!(res_none.urls, fallback);
        let cached = vec![
            s("/assets/old.js"),
            s("/fonts/inter.woff2"),
            s("/locales/en.json"),
        ];
        assert!(prune_stale_cache_entries(&cached, &res_none).is_empty());

        // 2. Legacy v1 manifest without `categories` is non-authoritative.
        let legacy = AssetManifest {
            version: s("1.0.0"),
            assets: vec![s("/fonts/legacy.woff2")],
            categories: None,
        };
        let res_legacy_fonts = resolve_asset_category("typography-fonts", Some(&legacy), &[]);
        assert!(!res_legacy_fonts.authoritative);
        assert_eq!(res_legacy_fonts.urls, vec![s("/fonts/legacy.woff2")]);
        assert!(prune_stale_cache_entries(&cached, &res_legacy_fonts).is_empty());

        let res_legacy_other = resolve_asset_category("code-langs", Some(&legacy), &[]);
        assert!(!res_legacy_other.authoritative);
        assert!(res_legacy_other.urls.is_empty());

        // 3. Manifest with empty or missing category list is non-authoritative and returns empty `urls` (no fallback).
        let mut cats_empty = BTreeMap::new();
        cats_empty.insert(s("code-langs"), vec![]);
        let manifest_empty = AssetManifest {
            version: s("2.0.0"),
            assets: vec![s("/fonts/ignored.woff2")],
            categories: Some(cats_empty),
        };
        let res_empty = resolve_asset_category("code-langs", Some(&manifest_empty), &fallback);
        assert!(!res_empty.authoritative);
        assert!(res_empty.urls.is_empty());
        assert!(prune_stale_cache_entries(&cached, &res_empty).is_empty());

        let res_missing_cat =
            resolve_asset_category("diagram-engines", Some(&manifest_empty), &fallback);
        assert!(!res_missing_cat.authoritative);
        assert!(res_missing_cat.urls.is_empty());
        assert!(prune_stale_cache_entries(&cached, &res_missing_cat).is_empty());

        // Legacy manifest with empty `assets` also returns empty `urls` (no fallback).
        let legacy_empty = AssetManifest {
            version: s("1.0.0"),
            assets: vec![],
            categories: None,
        };
        let res_legacy_empty =
            resolve_asset_category("typography-fonts", Some(&legacy_empty), &fallback);
        assert!(!res_legacy_empty.authoritative);
        assert!(res_legacy_empty.urls.is_empty());

        // 4. Non-empty category list IS authoritative -> prunes only stale `/assets/*`.
        let mut cats_auth = BTreeMap::new();
        cats_auth.insert(
            s("code-langs"),
            vec![s("https://app.local/assets/keep.js?hash=1")],
        );
        let manifest_auth = AssetManifest {
            version: s("2.1.0"),
            assets: vec![],
            categories: Some(cats_auth),
        };
        let res_auth = resolve_asset_category("code-langs", Some(&manifest_auth), &fallback);
        assert!(res_auth.authoritative);

        let cached_mixed = vec![
            s("https://app.local/assets/keep.js"),
            s("/assets/stale.js?v=9"),
            s("/fonts/keep.woff2"),
            s("/locales/fr.json"),
        ];
        assert_eq!(
            prune_stale_cache_entries(&cached_mixed, &res_auth),
            vec![s("/assets/stale.js?v=9")]
        );
    }

    #[test]
    fn test_viewport_layout_and_rem_scaling() {
        assert!((px_to_rem(32.0, 16.0) - 2.0).abs() < 1e-9);
        assert!((rem_to_px(2.5, 20.0) - 50.0).abs() < 1e-9);
        // Zero/invalid root falls back cleanly to 16px.
        assert!((px_to_rem(32.0, 0.0) - 2.0).abs() < 1e-9);

        let desktop = compute_viewport_layout(1440.0, 900.0, 16.0);
        assert!(!desktop.compact_ribbon);
        assert!(!desktop.is_mobile);
        assert!(!desktop.horizontal_overflow);
        assert!((desktop.width_rem - 90.0).abs() < 1e-9);
        assert!((desktop.modal_max_height_rem - 42.0).abs() < 1e-9);

        let short_desktop = compute_viewport_layout(1280.0, 640.0, 16.0);
        assert!(!short_desktop.compact_ribbon);
        assert!(!short_desktop.is_mobile);
        assert!(!short_desktop.horizontal_overflow);
        assert!((short_desktop.height_rem - 40.0).abs() < 1e-9);
        assert!((short_desktop.modal_max_height_rem - 38.0).abs() < 1e-9);

        let tablet = compute_viewport_layout(768.0, 1024.0, 16.0);
        assert!(!tablet.compact_ribbon);
        assert!(!tablet.is_mobile);
        assert!(!tablet.horizontal_overflow);
        assert!((tablet.width_rem - 48.0).abs() < 1e-9);
        assert!((tablet.modal_max_height_rem - 42.0).abs() < 1e-9);

        let phone = compute_viewport_layout(375.0, 667.0, 16.0);
        assert!(phone.compact_ribbon);
        assert!(phone.is_mobile);
        assert!(!phone.horizontal_overflow);
        assert!(phone.modal_max_width_rem <= phone.width_rem);
        assert!((phone.modal_max_height_rem - (667.0 / 16.0 - 2.0)).abs() < 1e-9);

        let scaled_root = compute_viewport_layout(1280.0, 720.0, 20.0);
        assert!(!scaled_root.compact_ribbon); // 64rem >= 40rem
        assert!(!scaled_root.is_mobile); // 64rem >= 48rem
        assert!(!scaled_root.horizontal_overflow);
        assert!((scaled_root.width_rem - 64.0).abs() < 1e-9);
        assert!((scaled_root.height_rem - 36.0).abs() < 1e-9);
        assert!((scaled_root.modal_max_height_rem - 34.0).abs() < 1e-9);
        assert!((scaled_root.modal_max_height_px - 680.0).abs() < 1e-9);
    }

    #[test]
    fn test_semver_validation_and_comparison() {
        assert_eq!(parse_semver("v1.2.3"), Some((1, 2, 3)));
        assert_eq!(parse_semver("  V2.0.1-alpha.1+build.9  "), Some((2, 0, 1)));
        assert_eq!(parse_semver("3.4"), Some((3, 4, 0)));
        assert_eq!(parse_semver("5"), Some((5, 0, 0)));

        assert!(!is_valid_semver(""));
        assert!(!is_valid_semver("1.2.3.4"));
        assert!(!is_valid_semver("1.2a.3"));
        assert!(!is_valid_semver("1..2"));
        assert!(!is_valid_semver("1.2.3-"));
        assert!(!is_valid_semver("1.2.3-a..b"));
        assert!(!is_valid_semver("-1.2.3"));
        assert!(!is_valid_semver("1.2.-3"));

        assert_eq!(compare_semver("1.2.3", "v1.2.3"), Some(Ordering::Equal));
        assert_eq!(compare_semver("1.2.3", "1.2.4"), Some(Ordering::Less));
        assert_eq!(
            compare_semver("1.2.3-alpha.1", "1.2.3"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_semver("1.2.3-alpha.2", "1.2.3-alpha.10"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_semver("1.2.3-1", "1.2.3-alpha"),
            Some(Ordering::Less)
        );
        assert_eq!(compare_semver("invalid", "1.2.3"), None);
    }

    #[test]
    fn test_preview_workspace_file_matching() {
        assert!(matches_preview_workspace_file("readme.md", "readme.md"));
        assert!(matches_preview_workspace_file("readme.md", "./readme.md"));
        assert!(matches_preview_workspace_file(
            "docs/guide.md",
            "docs/guide.md#install"
        ));
        assert!(matches_preview_workspace_file(
            "docs/guide.md",
            "/guide.md?raw=1"
        ));

        assert!(!matches_preview_workspace_file("docs/guide.md", "d"));
        assert!(!matches_preview_workspace_file("readme.md", "me.md"));
        assert!(!matches_preview_workspace_file("docs/guide.md", "notes"));
        assert!(!matches_preview_workspace_file("docs/guide.md", "/"));
        assert!(!matches_preview_workspace_file("docs/guide.md", "#section"));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "../docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "docs/%2e%2e/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "docs/%252e%252e/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "https://evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "./https://evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "/https://evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "https:/evil.example/docs/guide.md",
            "./https://evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "./javascript:alert(1)"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "http://evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "//evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            ".///evil.example/docs/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "mailto:user@example.com"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "javascript:alert(1)"
        ));
        assert!(has_encoded_traversal("a%ZZ/%252e%252e/secret"));
        assert!(has_encoded_traversal("docs/%FF/%252e%252e/secret"));
        assert!(!matches_preview_workspace_file(
            "a%ZZ/secret",
            "a%ZZ/%252e%252e/secret"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/secret",
            "docs/%FF/%252e%252e/secret"
        ));
    }

    #[test]
    fn test_excalidraw_library_url_validation() {
        // Allowed official library URLs matching `normalizeCommunityLibraryUrl` in TS.
        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/test.excalidrawlib"
        ));
        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/pack.excalidrawlib?v=2#top"
        ));
        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/default/shapes.excalidrawlib?v=2#top"
        ));
        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/pack%20name.json"
        ));
        assert!(validate_excalidraw_library_url(
            "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/user/lib.excalidrawlib"
        ));

        // Disallowed hosts, non-allowlisted paths, and empty relative paths.
        assert!(!validate_excalidraw_library_url(
            "https://cdn.example.org/pack.excalidrawlib?v=2#top"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://evil.excalidraw.com/libraries/test.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://raw.githubusercontent.com/user/repo/main/test.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://gist.githubusercontent.com/user/123/raw/test.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/shapes.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/other/lib.json"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/?v=1"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/dir/"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/"
        ));

        // Non-HTTPS, userinfo, malformed authority/port, whitespace, control chars.
        assert!(!validate_excalidraw_library_url(
            "http://libraries.excalidraw.com/libraries/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "http://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/user/lib.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://user:pass@libraries.excalidraw.com/libraries/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com@evil.com/libraries/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://bad host/libraries/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/a\0b.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/a%00b.excalidrawlib"
        ));

        // Direct, dot-segment, backslash, and multi-level percent-encoded traversal vectors.
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/../secret.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/./a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%2e/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%2e%2e/a.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%252e%252e/exploit.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%2525252e%2525252e/deep.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/foo%2F..%2Fbar.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/foo%2F.%2Fbar.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/foo%5cbar.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%ZZ.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%2e?v=1"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/dir/%2e?v=1"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/dir/%2e#top"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%2e#top"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%252e?v=1"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/%2e?v=1"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/foo%2F%2Fbar.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/foo%2F"
        ));

        // Explicit ports: only :443 (or omitted port) is permitted on allowlisted HTTPS hosts.
        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com:443/libraries/a.excalidrawlib"
        ));
        assert!(validate_excalidraw_library_url(
            "https://raw.githubusercontent.com:443/excalidraw/excalidraw-libraries/main/a.excalidrawlib"
        ));
        for bad_port_url in [
            "https://libraries.excalidraw.com:8443/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:80/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:0/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:0443/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:abc/libraries/a.excalidrawlib",
            "https://libraries.excalidraw.com:443:443/libraries/a.excalidrawlib",
        ] {
            assert!(
                !validate_excalidraw_library_url(bad_port_url),
                "expected port rejection for {bad_port_url}"
            );
        }
    }

    #[test]
    fn test_forbidden_html_policy() {
        assert_eq!(FORBIDDEN_HTML_TAGS.len(), 17);
        assert_eq!(FORBIDDEN_HTML_ATTRS.len(), 11);

        for tag in FORBIDDEN_HTML_TAGS {
            assert!(is_forbidden_html_tag(tag));
            assert!(is_forbidden_html_tag(&tag.to_ascii_uppercase()));
        }
        assert!(!is_forbidden_html_tag("div"));
        assert!(!is_forbidden_html_tag("svg"));
        assert!(!is_forbidden_html_tag("path"));

        for attr in FORBIDDEN_HTML_ATTRS {
            assert!(is_forbidden_html_attr(attr));
            assert!(is_forbidden_html_attr(&attr.to_ascii_uppercase()));
        }
        assert!(!is_forbidden_html_attr("href"));
        assert!(!is_forbidden_html_attr("class"));
        assert!(!is_forbidden_html_attr("aria-label"));
    }

    #[test]
    fn test_asset_diagnostic_state_serde_kebab_case() {
        let cases = [
            (AssetDiagnosticState::Installed, "\"installed\""),
            (AssetDiagnosticState::NotInstalled, "\"not-installed\""),
            (AssetDiagnosticState::Corrupted, "\"corrupted\""),
            (AssetDiagnosticState::Incompatible, "\"incompatible\""),
            (AssetDiagnosticState::DownloadFailed, "\"download-failed\""),
            (AssetDiagnosticState::InitFailed, "\"init-failed\""),
            (AssetDiagnosticState::Unknown, "\"unknown\""),
        ];

        for (state, expected_json) in cases {
            let encoded = serde_json::to_string(&state).expect("serialize AssetDiagnosticState");
            assert_eq!(encoded, expected_json);
            let decoded: AssetDiagnosticState =
                serde_json::from_str(&encoded).expect("deserialize AssetDiagnosticState");
            assert_eq!(decoded, state);
        }
    }

    #[test]
    fn test_normalize_cache_key_pathname() {
        assert_eq!(
            normalize_cache_key_pathname("/assets/app.js?__WB_REVISION__=abc"),
            "/assets/app.js"
        );
        assert_eq!(
            normalize_cache_key_pathname("https://ohnotepadxx.alrashedi.cc/assets/x.wasm?v=1#top"),
            "/assets/x.wasm"
        );
        assert_eq!(
            normalize_cache_key_pathname(
                "https://ohnotepadxx.alrashedi.cc/index.html?__WB_REVISION__=deadbeef"
            ),
            "/index.html"
        );
        assert_eq!(
            normalize_cache_key_pathname(
                "http://localhost:5173/fonts/xiaolai.woff2?__WB_REVISION__=9#frag"
            ),
            "/fonts/xiaolai.woff2"
        );
        assert_eq!(
            normalize_cache_key_pathname("//cdn.local/assets/style.css?v=2"),
            "/assets/style.css"
        );
        assert_eq!(
            normalize_cache_key_pathname("./optional-assets.json?__WB_REVISION__=1"),
            "/optional-assets.json"
        );
        assert_eq!(
            normalize_cache_key_pathname("https://ohnotepadxx.alrashedi.cc?v=1"),
            "/"
        );
        assert_eq!(normalize_cache_key_pathname("   "), "");
    }

    #[test]
    fn test_validate_cached_asset_status_and_html_fallback() {
        // Non-200 status and empty payloads are rejected as Corrupted.
        assert_eq!(
            validate_cached_asset(
                "/assets/app.js",
                404,
                Some("application/javascript"),
                b"ok",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/app.js",
                500,
                Some("application/javascript"),
                b"ok",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/app.js",
                200,
                Some("application/javascript"),
                b"",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );

        // Valid JS, MJS, CSS, and HTML document pass.
        assert_eq!(
            validate_cached_asset(
                "/assets/app.js?__WB_REVISION__=abc",
                200,
                Some("application/javascript; charset=utf-8"),
                b"export const x = 1;",
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/worker.mjs?v=2",
                200,
                Some("text/javascript"),
                b"self.onmessage = () => {};",
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/theme.css",
                200,
                Some("text/css"),
                b"body { margin: 0; }",
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/index.html?__WB_REVISION__=abc",
                200,
                Some("text/html; charset=utf-8"),
                b"<!doctype html><html><body>ok</body></html>",
                None
            ),
            Ok(())
        );

        // HTML SPA fallback rejected by content-type across non-HTML asset extensions.
        for path in [
            "/assets/chunk.js",
            "/assets/chunk.mjs",
            "/assets/app.css",
            "/assets/core.wasm",
            "/fonts/xiaolai.woff2",
            "/optional-assets.json",
        ] {
            assert_eq!(
                validate_cached_asset(
                    path,
                    200,
                    Some("text/html; charset=utf-8"),
                    b"non-html-looking-bytes",
                    None
                ),
                Err(AssetDiagnosticState::Corrupted),
                "expected text/html rejection for {path}"
            );
        }

        // HTML SPA fallback rejected by body sniffing even with missing or misleading content-type.
        assert_eq!(
            validate_cached_asset(
                "/assets/chunk.js?__WB_REVISION__=abc",
                200,
                Some("application/javascript"),
                b"  \r\n<!DOCTYPE html><html><body>SPA</body></html>",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/theme.css",
                200,
                None,
                b"\t<html lang=\"en\"><body>fallback</body></html>",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/chunk.mjs",
                200,
                None,
                b"\xEF\xBB\xBF <!doctype html><html></html>",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
    }

    #[test]
    fn test_validate_cached_asset_magic_bytes_and_manifest_version() {
        // WASM magic bytes (`\0asm`).
        assert_eq!(
            validate_cached_asset(
                "https://ohnotepadxx.alrashedi.cc/assets/x.wasm?v=1#top",
                200,
                Some("application/wasm"),
                b"\0asm\x01\x00\x00\x00",
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/x.wasm?__WB_REVISION__=abc",
                200,
                Some("application/wasm"),
                b"not-a-wasm-binary",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
        assert_eq!(
            validate_cached_asset(
                "/assets/x.wasm",
                200,
                Some("application/wasm"),
                b"\0as",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );

        // WOFF2 magic bytes (`wOF2`).
        assert_eq!(
            validate_cached_asset(
                "/fonts/xiaolai-01.woff2?__WB_REVISION__=42",
                200,
                Some("font/woff2"),
                b"wOF2\x00\x01\x00\x00",
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/fonts/xiaolai-01.woff2",
                200,
                Some("font/woff2"),
                b"wOFF\x00\x01\x00\x00",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );

        // Manifest JSON validation: valid version, mismatched version, missing version, malformed JSON.
        let valid_manifest = br#"{"version":"1.3.0","assets":["/fonts/a.woff2"]}"#;
        assert_eq!(
            validate_cached_asset(
                "/optional-assets.json?__WB_REVISION__=abc",
                200,
                Some("application/json"),
                valid_manifest,
                Some("1.3.0")
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/optional-assets.json",
                200,
                Some("application/json"),
                valid_manifest,
                Some("1.4.0")
            ),
            Err(AssetDiagnosticState::Incompatible)
        );
        assert_eq!(
            validate_cached_asset(
                "/optional-assets.json",
                200,
                Some("application/json"),
                br#"{"assets":[]}"#,
                Some("1.3.0")
            ),
            Err(AssetDiagnosticState::Incompatible)
        );
        assert_eq!(
            validate_cached_asset(
                "/optional-assets.json",
                200,
                Some("application/json"),
                b"{malformed json",
                Some("1.3.0")
            ),
            Err(AssetDiagnosticState::Corrupted)
        );

        // Unversioned locale JSON without `expected_version`.
        assert_eq!(
            validate_cached_asset(
                "/locales/fr-FR.json",
                200,
                Some("application/json"),
                br#"{"title":"Editeur"}"#,
                None
            ),
            Ok(())
        );
        assert_eq!(
            validate_cached_asset(
                "/locales/fr-FR.json",
                200,
                Some("application/json"),
                b"truncated{",
                None
            ),
            Err(AssetDiagnosticState::Corrupted)
        );
    }

    #[test]
    fn test_select_group_repair_urls_isolates_target_group() {
        let target_group = vec![
            s("/assets/diagram-mermaid.js"),
            s("https://ohnotepadxx.alrashedi.cc/assets/diagram-excalidraw.js?v=2"),
        ];
        let auxiliary_cached = vec![
            s("https://ohnotepadxx.alrashedi.cc/assets/diagram-mermaid.js?__WB_REVISION__=aaa"),
            s("/assets/diagram-excalidraw.js#hash"),
            s("/assets/syntax-rust.js?__WB_REVISION__=bbb"),
            s("/fonts/xiaolai-01.woff2"),
            s("/locales/ja-JP.json?v=1"),
        ];

        assert_eq!(
            select_group_repair_urls(&target_group, &auxiliary_cached),
            vec![
                s("https://ohnotepadxx.alrashedi.cc/assets/diagram-mermaid.js?__WB_REVISION__=aaa"),
                s("/assets/diagram-excalidraw.js#hash"),
            ]
        );

        // Empty target group never wipes sibling caches.
        assert!(select_group_repair_urls(&[], &auxiliary_cached).is_empty());
    }

    #[test]
    fn test_validate_parent_csp_policy() {
        let valid_meta =
            "frame-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'; worker-src 'self' blob:;";
        let valid_edge = "frame-ancestors 'none'; object-src 'none'; base-uri 'self';";

        assert_eq!(validate_parent_csp_policy(valid_meta, valid_edge), Ok(()));

        // Token order, extra whitespace, and directive case are normalized.
        let reordered_meta =
            "BASE-URI 'self'; Worker-Src blob: 'self'; Font-Src data: 'self'; object-src 'none'; frame-src 'none'";
        let reordered_edge = "base-uri 'self'; OBJECT-SRC 'none'; frame-ancestors 'none'";
        assert_eq!(
            validate_parent_csp_policy(reordered_meta, reordered_edge),
            Ok(())
        );

        // Missing directives in meta and edge CSP are all reported.
        let missing_err = validate_parent_csp_policy(
            "frame-src 'none'; font-src 'self';",
            "frame-ancestors 'none';",
        )
        .expect_err("missing directives must fail");
        assert!(missing_err.iter().any(|e| e.contains("font-src")));
        assert!(missing_err.iter().any(|e| e.contains("object-src")));
        assert!(missing_err.iter().any(|e| e.contains("base-uri")));
        assert!(missing_err.iter().any(|e| e.contains("worker-src")));
        assert!(missing_err
            .iter()
            .any(|e| e.contains("edge CSP") && e.contains("object-src")));
        assert!(missing_err
            .iter()
            .any(|e| e.contains("edge CSP") && e.contains("base-uri")));

        // Accidental script-src on either meta or edge CSP is rejected.
        let meta_script_err =
            validate_parent_csp_policy(&format!("{valid_meta} script-src 'self';"), valid_edge)
                .expect_err("meta script-src must fail");
        assert_eq!(meta_script_err.len(), 1);
        assert!(
            meta_script_err[0].contains("meta CSP") && meta_script_err[0].contains("script-src")
        );

        let edge_script_err =
            validate_parent_csp_policy(valid_meta, &format!("{valid_edge} script-src 'self';"))
                .expect_err("edge script-src must fail");
        assert_eq!(edge_script_err.len(), 1);
        assert!(
            edge_script_err[0].contains("edge CSP") && edge_script_err[0].contains("script-src")
        );

        // Duplicate directive with weakened first occurrence is rejected (CSP3 first-wins).
        let dup_err = validate_parent_csp_policy(
            "frame-src 'self'; frame-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'; worker-src 'self' blob:;",
            valid_edge,
        )
        .expect_err("weakened first frame-src must fail");
        assert!(dup_err.iter().any(|e| e.contains("frame-src")));
    }
}
