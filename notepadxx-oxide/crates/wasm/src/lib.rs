use std::cmp::Ordering;

use notepadxx_core::buffer::OxideBuffer;
use notepadxx_core::cursor::{Selection, SelectionSet};
use notepadxx_core::parity::{
    compare_semver as core_compare_semver, compute_viewport_layout, fnv1a,
    is_forbidden_html_attr as core_is_forbidden_html_attr,
    is_forbidden_html_tag as core_is_forbidden_html_tag, is_valid_semver as core_is_valid_semver,
    matches_preview_workspace_file as core_matches_preview_workspace_file,
    normalize_cache_key_pathname as core_normalize_cache_key_pathname, prune_stale_cache_entries,
    px_to_rem as core_px_to_rem, rem_to_px as core_rem_to_px, resolve_asset_category,
    select_group_repair_urls, validate_cached_asset,
    validate_excalidraw_library_url as core_validate_excalidraw_library_url,
    validate_parent_csp_policy, AssetDiagnosticState, AssetManifest, ResolvedCategory,
};
use notepadxx_core::search::{SearchEngine, SearchOptions};
use notepadxx_core::syntax::{extract_outline, outline_label, outline_mode};
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

#[derive(Deserialize)]
#[serde(untagged)]
enum SelectionsInput {
    Set { selections: Vec<Selection> },
    List(Vec<Selection>),
}

#[derive(Serialize)]
struct ValidateCachedAssetResponse {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<AssetDiagnosticState>,
}

#[derive(Serialize)]
struct ValidateParentCspResponse {
    ok: bool,
    errors: Vec<String>,
}

/// WebAssembly wrapper around `OxideBuffer` for use in web browser environments.
#[wasm_bindgen]
pub struct WasmOxideBuffer {
    inner: OxideBuffer,
}

#[wasm_bindgen]
impl WasmOxideBuffer {
    /// Create a new empty WebAssembly text buffer.
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: OxideBuffer::new(),
        }
    }

    /// Create an `OxideBuffer` initialized with text.
    #[allow(clippy::should_implement_trait)]
    pub fn from_str(initial_text: &str) -> Self {
        Self {
            inner: OxideBuffer::from_str(initial_text),
        }
    }

    /// Insert text at a 0-indexed character offset.
    pub fn insert(&mut self, char_idx: usize, text: &str) -> Result<(), JsValue> {
        self.inner
            .insert(char_idx, text)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Delete text in the range `[start_char, end_char)`.
    pub fn delete(&mut self, start_char: usize, end_char: usize) -> Result<(), JsValue> {
        self.inner
            .delete(start_char..end_char)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Retrieve the entire buffer contents as a UTF-8 string.
    pub fn get_text(&self) -> String {
        self.inner.to_string()
    }

    /// Slice a range of characters from the buffer.
    pub fn slice(&self, start_char: usize, end_char: usize) -> Result<String, JsValue> {
        self.inner
            .slice(start_char..end_char)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Total number of lines in the buffer.
    pub fn line_count(&self) -> usize {
        self.inner.len_lines()
    }

    /// Total number of Unicode characters in the buffer.
    pub fn char_count(&self) -> usize {
        self.inner.len_chars()
    }

    /// Total number of UTF-8 bytes in the buffer.
    pub fn byte_count(&self) -> usize {
        self.inner.len_bytes()
    }

    /// Converts a 0-indexed line index to character offset.
    pub fn line_to_char(&self, line_idx: usize) -> Result<usize, JsValue> {
        self.inner
            .line_to_char(line_idx)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Converts a 0-indexed character offset to line index.
    pub fn char_to_line(&self, char_idx: usize) -> Result<usize, JsValue> {
        self.inner
            .char_to_line(char_idx)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Returns the contents of a specific line.
    pub fn get_line(&self, line_idx: usize) -> Result<String, JsValue> {
        self.inner
            .line(line_idx)
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Undo the most recent edit transaction.
    pub fn undo(&mut self) -> Result<bool, JsValue> {
        self.inner
            .undo()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Redo the most recently undone edit transaction.
    pub fn redo(&mut self) -> Result<bool, JsValue> {
        self.inner
            .redo()
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Returns `true` if an undo action is available.
    pub fn can_undo(&self) -> bool {
        self.inner.can_undo()
    }

    /// Returns `true` if a redo action is available.
    pub fn can_redo(&self) -> bool {
        self.inner.can_redo()
    }

    /// Search the buffer. Returns JSON-serialized array of matches.
    pub fn search(
        &self,
        pattern: &str,
        is_regex: bool,
        case_sensitive: bool,
    ) -> Result<String, JsValue> {
        let matches = if is_regex {
            self.inner.search_regex(pattern, case_sensitive)
        } else {
            Ok(self.inner.search_plain(pattern, case_sensitive))
        }
        .map_err(to_js_err)?;

        serde_json::to_string(&matches).map_err(to_js_err)
    }

    /// Return the detected line ending (`"\n"` or `"\r\n"`).
    pub fn line_ending(&self) -> String {
        self.inner.line_ending().as_str().to_string()
    }

    /// Compute the 32-bit FNV-1a hex hash over UTF-16 code units, matching TS `fnv1a`.
    pub fn compute_hash(&self) -> String {
        self.inner.compute_hash()
    }

    /// Record the current buffer hash as the saved baseline and return it.
    pub fn mark_saved(&mut self) -> String {
        self.inner.mark_saved()
    }

    /// Override the saved baseline hash (or clear it with `None`).
    pub fn set_saved_hash(&mut self, hash: Option<String>) {
        self.inner.set_saved_hash(hash);
    }

    /// Return the stored saved baseline hash, if any.
    pub fn saved_hash(&self) -> Option<String> {
        self.inner.saved_hash().map(str::to_string)
    }

    /// Return `true` when dirty against `saved_hash` (if `Some`) or the stored baseline.
    pub fn is_dirty(&self, saved_hash: Option<String>) -> bool {
        match saved_hash {
            Some(hash) => self.inner.is_dirty_against(Some(hash.as_str())),
            None => self.inner.is_dirty(),
        }
    }

    /// Compare the buffer directly against an optional external saved hash.
    pub fn is_dirty_against(&self, saved_hash: Option<String>) -> bool {
        self.inner.is_dirty_against(saved_hash.as_deref())
    }

    /// Trim leading and/or trailing whitespace on every line while preserving line endings.
    pub fn trim_lines(&mut self, leading: bool, trailing: bool) -> Result<(), JsValue> {
        self.inner.trim_lines(leading, trailing).map_err(to_js_err)
    }

    /// Transform buffer text case (`uppercase = true` for upper, `false` for lower).
    pub fn transform_case(&mut self, uppercase: bool) -> Result<(), JsValue> {
        self.inner.transform_case(uppercase).map_err(to_js_err)
    }

    /// Sort lines lexicographically (ascending or descending) while preserving line endings.
    pub fn sort_lines(&mut self, descending: bool) -> Result<(), JsValue> {
        self.inner.sort_lines(descending).map_err(to_js_err)
    }

    /// Parse and format JSON buffer contents with `indent` spaces (`0` for compact, clamped to `0..=8`).
    pub fn format_json(&mut self, indent: usize) -> Result<bool, JsValue> {
        self.inner.format_json(indent).map_err(to_js_err)
    }

    /// Search the buffer with a timeout budget (ms). Returns JSON-serialized array of matches.
    pub fn search_with_timeout(
        &self,
        pattern: &str,
        is_regex: bool,
        case_sensitive: bool,
        timeout_ms: u32,
    ) -> Result<String, JsValue> {
        let options = SearchOptions::new(case_sensitive).with_timeout_ms(u64::from(timeout_ms));
        let matches = if is_regex {
            SearchEngine::search_regex_with_options(self.inner.rope(), pattern, &options)
        } else {
            SearchEngine::search_plain_with_options(self.inner.rope(), pattern, &options)
        }
        .map_err(to_js_err)?;

        serde_json::to_string(&matches).map_err(to_js_err)
    }

    /// Replace all selections in `selections_json` (either `SelectionSet` or `Selection[]` JSON)
    /// with `replacement` atomically and return the updated `SelectionSet` JSON.
    pub fn apply_multi_cursor_replace_json(
        &mut self,
        selections_json: &str,
        replacement: &str,
    ) -> Result<String, JsValue> {
        let parsed: SelectionsInput = serde_json::from_str(selections_json).map_err(to_js_err)?;
        let raw_selections = match parsed {
            SelectionsInput::Set { selections } => selections,
            SelectionsInput::List(selections) => selections,
        };
        let normalized = SelectionSet::new(raw_selections);
        let updated = self
            .inner
            .apply_multi_cursor_replace(&normalized, replacement)
            .map_err(to_js_err)?;
        serde_json::to_string(&updated).map_err(to_js_err)
    }
}

impl Default for WasmOxideBuffer {
    fn default() -> Self {
        Self::new()
    }
}

fn to_js_err<E: std::fmt::Display>(err: E) -> JsValue {
    JsValue::from_str(&err.to_string())
}

/// Compute the 32-bit FNV-1a hex hash over UTF-16 code units, matching TS `fnv1a`.
#[wasm_bindgen]
pub fn fnv1a_hash(text: &str) -> String {
    fnv1a(text)
}

/// Validate a strict numeric SemVer string.
#[wasm_bindgen]
pub fn is_valid_semver(version: &str) -> bool {
    core_is_valid_semver(version)
}

/// Compare two SemVer strings (`-1`, `0`, `1`, or `None` if either is invalid).
#[wasm_bindgen]
pub fn compare_semver(a: &str, b: &str) -> Option<i32> {
    core_compare_semver(a, b).map(|ord| match ord {
        Ordering::Less => -1,
        Ordering::Equal => 0,
        Ordering::Greater => 1,
    })
}

/// Match a workspace file path against a preview link target safely.
#[wasm_bindgen]
pub fn matches_preview_workspace_file(candidate_name: &str, target_path: &str) -> bool {
    core_matches_preview_workspace_file(candidate_name, target_path)
}

/// Validate that a remote Excalidraw library URL uses `https:`, passes multi-level
/// percent-decoding traversal checks, and targets an allowlisted official Excalidraw library path.
#[wasm_bindgen]
pub fn validate_excalidraw_library_url(raw_url: &str) -> bool {
    core_validate_excalidraw_library_url(raw_url)
}

/// Check if an HTML/SVG tag name is disallowed in Markdown previews.
#[wasm_bindgen]
pub fn is_forbidden_html_tag(tag: &str) -> bool {
    core_is_forbidden_html_tag(tag)
}

/// Check if an HTML attribute name is disallowed in Markdown previews.
#[wasm_bindgen]
pub fn is_forbidden_html_attr(attr: &str) -> bool {
    core_is_forbidden_html_attr(attr)
}

/// Convert CSS pixels to `rem` units.
#[wasm_bindgen]
pub fn px_to_rem(px: f64, root_font_px: f64) -> f64 {
    core_px_to_rem(px, root_font_px)
}

/// Convert `rem` units to CSS pixels.
#[wasm_bindgen]
pub fn rem_to_px(rem: f64, root_font_px: f64) -> f64 {
    core_rem_to_px(rem, root_font_px)
}

/// Compute `rem`-based viewport layout metrics serialized as JSON.
#[wasm_bindgen]
pub fn compute_viewport_layout_json(
    width_px: f64,
    height_px: f64,
    root_font_px: f64,
) -> Result<String, JsValue> {
    serde_json::to_string(&compute_viewport_layout(width_px, height_px, root_font_px))
        .map_err(to_js_err)
}

/// Resolve an offline asset category from optional manifest JSON and fallback URL array JSON.
#[wasm_bindgen]
pub fn resolve_asset_category_json(
    category_id: &str,
    manifest_json: Option<String>,
    fallback_urls_json: &str,
) -> Result<String, JsValue> {
    let manifest: Option<AssetManifest> = match manifest_json {
        Some(raw) if !raw.trim().is_empty() => Some(serde_json::from_str(&raw).map_err(to_js_err)?),
        _ => None,
    };
    let fallback_urls: Vec<String> = serde_json::from_str(fallback_urls_json).map_err(to_js_err)?;
    let resolved = resolve_asset_category(category_id, manifest.as_ref(), &fallback_urls);
    serde_json::to_string(&resolved).map_err(to_js_err)
}

/// Return stale `/assets/*` cache URLs as JSON given cached URLs JSON and resolved category JSON.
#[wasm_bindgen]
pub fn prune_stale_cache_entries_json(
    cached_urls_json: &str,
    resolved_json: &str,
) -> Result<String, JsValue> {
    let cached_urls: Vec<String> = serde_json::from_str(cached_urls_json).map_err(to_js_err)?;
    let resolved: ResolvedCategory = serde_json::from_str(resolved_json).map_err(to_js_err)?;
    serde_json::to_string(&prune_stale_cache_entries(&cached_urls, &resolved)).map_err(to_js_err)
}

/// Normalize a cache key URL or relative path to its `/...` pathname without query or fragment.
#[wasm_bindgen]
pub fn normalize_cache_key_pathname(url_or_path: &str) -> String {
    core_normalize_cache_key_pathname(url_or_path)
}

/// Validate a cached HTTP asset response and return JSON `{"ok":true}` or `{"ok":false,"state":"..."}`.
#[wasm_bindgen]
pub fn validate_cached_asset_json(
    url: &str,
    status: u16,
    content_type: Option<String>,
    body: &[u8],
    expected_version: Option<String>,
) -> String {
    let resp = match validate_cached_asset(
        url,
        status,
        content_type.as_deref(),
        body,
        expected_version.as_deref(),
    ) {
        Ok(()) => ValidateCachedAssetResponse {
            ok: true,
            state: None,
        },
        Err(state) => ValidateCachedAssetResponse {
            ok: false,
            state: Some(state),
        },
    };
    serde_json::to_string(&resp).unwrap_or_else(|_| r#"{"ok":false,"state":"unknown"}"#.to_string())
}

/// Select auxiliary cached URLs matching `group_urls_json` by normalized pathname.
#[wasm_bindgen]
pub fn select_group_repair_urls_json(
    group_urls_json: &str,
    auxiliary_urls_json: &str,
) -> Result<String, JsValue> {
    let group_urls: Vec<String> = serde_json::from_str(group_urls_json).map_err(to_js_err)?;
    let auxiliary_urls: Vec<String> =
        serde_json::from_str(auxiliary_urls_json).map_err(to_js_err)?;
    serde_json::to_string(&select_group_repair_urls(&group_urls, &auxiliary_urls))
        .map_err(to_js_err)
}

/// Validate parent `<meta>` and edge `_headers` CSP policies and return JSON `{"ok":bool,"errors":[...]}`.
#[wasm_bindgen]
pub fn validate_parent_csp_policy_json(meta_csp: &str, edge_csp: &str) -> String {
    let resp = match validate_parent_csp_policy(meta_csp, edge_csp) {
        Ok(()) => ValidateParentCspResponse {
            ok: true,
            errors: Vec::new(),
        },
        Err(errors) => ValidateParentCspResponse { ok: false, errors },
    };
    serde_json::to_string(&resp)
        .unwrap_or_else(|_| r#"{"ok":false,"errors":["serialization error"]}"#.to_string())
}

/// Return the outline engine label for `(language, file_name)`.
#[wasm_bindgen]
pub fn outline_mode_label(language: &str, file_name: &str) -> String {
    outline_label(outline_mode(language, file_name)).to_string()
}

/// Extract structural (Markdown/JSON) or status-reported outline serialized as JSON.
#[wasm_bindgen]
pub fn extract_structural_outline_json(
    content: &str,
    language: &str,
    file_name: &str,
) -> Result<String, JsValue> {
    serde_json::to_string(&extract_outline(content, language, file_name)).map_err(to_js_err)
}

#[cfg(test)]
mod wasm_parity_tests {
    use super::*;

    #[test]
    fn test_wasm_hash_and_dirty_state() {
        assert_eq!(fnv1a_hash(""), "811c9dc5");
        assert_eq!(fnv1a_hash("hello"), "4f9f2cab");
        assert_eq!(fnv1a_hash("RPC Line 1\nRPC Line 2\nRPC Line 3"), "a65ae550");
        assert_eq!(fnv1a_hash("İx"), "57736175");
        assert_eq!(fnv1a_hash("🦀"), "bd2bd273");

        let mut buf = WasmOxideBuffer::from_str("hello");
        assert_eq!(buf.compute_hash(), "4f9f2cab");
        assert!(!buf.is_dirty(None));
        assert!(buf.is_dirty(Some("00000000".to_string())));

        let saved = buf.mark_saved();
        assert_eq!(saved, "4f9f2cab");
        assert_eq!(buf.saved_hash().as_deref(), Some("4f9f2cab"));
        assert!(!buf.is_dirty(None));
        assert!(!buf.is_dirty_against(Some("4f9f2cab".to_string())));

        buf.insert(5, "!").unwrap();
        assert!(buf.is_dirty(None));

        buf.set_saved_hash(Some(buf.compute_hash()));
        assert!(!buf.is_dirty(None));
    }

    #[test]
    fn test_wasm_transforms_and_line_ending() {
        let mut buf = WasmOxideBuffer::from_str("  beta  \r\n  alpha  \r\n");
        assert_eq!(buf.line_ending(), "\r\n");

        buf.trim_lines(true, true).unwrap();
        assert_eq!(buf.get_text(), "beta\r\nalpha\r\n");

        buf.sort_lines(false).unwrap();
        assert_eq!(buf.get_text(), "alpha\r\nbeta\r\n");

        buf.transform_case(true).unwrap();
        assert_eq!(buf.get_text(), "ALPHA\r\nBETA\r\n");

        assert!(buf.undo().unwrap());
        assert_eq!(buf.get_text(), "alpha\r\nbeta\r\n");
        assert!(buf.redo().unwrap());
        assert_eq!(buf.get_text(), "ALPHA\r\nBETA\r\n");
    }

    #[test]
    fn test_wasm_parity_helpers() {
        assert!(is_valid_semver("v1.2.3"));
        assert!(!is_valid_semver("1.2.3.4"));
        assert_eq!(compare_semver("1.2.3", "1.2.4"), Some(-1));
        assert_eq!(compare_semver("1.2.3", "v1.2.3"), Some(0));
        assert_eq!(compare_semver("bad", "1.0.0"), None);

        assert!(matches_preview_workspace_file(
            "docs/guide.md",
            "./guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "../guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "https://evil.test/guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "./https://evil.test/guide.md"
        ));

        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/shapes.excalidrawlib"
        ));
        assert!(validate_excalidraw_library_url(
            "https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/user/lib.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/shapes.excalidrawlib"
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
            "https://libraries.excalidraw.com/libraries/%252e%252e/exploit.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "http://libraries.excalidraw.com/libraries/shapes.excalidrawlib"
        ));

        assert!(is_forbidden_html_tag("script"));
        assert!(is_forbidden_html_attr("onerror"));
        assert!((px_to_rem(32.0, 16.0) - 2.0).abs() < 1e-9);
        assert!((rem_to_px(2.0, 20.0) - 40.0).abs() < 1e-9);

        let layout_json = compute_viewport_layout_json(375.0, 667.0, 16.0).unwrap();
        assert!(layout_json.contains("\"compact_ribbon\":true"));
        assert!(layout_json.contains("\"horizontal_overflow\":false"));

        let empty_resolved_json = resolve_asset_category_json(
            "code-langs",
            Some(r#"{"version":"2","categories":{"code-langs":[]}}"#.to_string()),
            r#"["/assets/fallback.js"]"#,
        )
        .unwrap();
        assert_eq!(empty_resolved_json, r#"{"urls":[],"authoritative":false}"#);

        let resolved_json = resolve_asset_category_json(
            "code-langs",
            Some(r#"{"version":"2","categories":{"code-langs":["/assets/good.js"]}}"#.to_string()),
            "[]",
        )
        .unwrap();
        let pruned_json = prune_stale_cache_entries_json(
            r#"["/assets/good.js","/assets/old.js","/fonts/a.woff2"]"#,
            &resolved_json,
        )
        .unwrap();
        assert_eq!(pruned_json, r#"["/assets/old.js"]"#);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_wasm_buffer_flow() {
        let mut buf = WasmOxideBuffer::new();
        buf.insert(0, "Line 1\nLine 2").unwrap();
        assert_eq!(buf.line_count(), 2);
        assert_eq!(buf.char_count(), 13);
        assert_eq!(buf.get_text(), "Line 1\nLine 2");

        let search_json = buf.search("Line", false, true).unwrap();
        assert!(search_json.contains("\"matched_text\":\"Line\""));

        buf.delete(6, 13).unwrap();
        assert_eq!(buf.get_text(), "Line 1");

        assert!(buf.undo().unwrap());
        assert_eq!(buf.get_text(), "Line 1\nLine 2");

        assert!(buf.redo().unwrap());
        assert_eq!(buf.get_text(), "Line 1");
    }

    #[test]
    fn test_wasm_search_streaming_utf8_and_word_boundary() {
        let utf8_text = format!("{}🦀{}", "a".repeat(32_767), "a".repeat(50_000));
        let utf8_buf = WasmOxideBuffer::from_str(&utf8_text);
        let plain_json = utf8_buf.search("🦀", false, true).unwrap();
        assert!(plain_json.contains("\"start_char\":32767"));
        let regex_json = utf8_buf.search(r"🦀", true, true).unwrap();
        assert!(regex_json.contains("\"start_char\":32767"));

        let boundary_text = format!("{}b", "a".repeat(75_000));
        let boundary_buf = WasmOxideBuffer::from_str(&boundary_text);
        let boundary_json = boundary_buf.search(r"\w+\B", true, true).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&boundary_json).unwrap();
        let arr = parsed.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["start_char"], 0);
        assert_eq!(arr[0]["end_char"], 75_000);
    }

    #[test]
    fn test_wasm_format_json_search_timeout_and_multi_cursor() {
        let mut buf = WasmOxideBuffer::from_str(r#"{"z":1,"a":[2,3]}"#);
        assert!(buf.format_json(2).unwrap());
        let formatted = "{\n  \"a\": [\n    2,\n    3\n  ],\n  \"z\": 1\n}";
        assert_eq!(buf.get_text(), formatted);
        // No-op when already formatted.
        assert!(!buf.format_json(2).unwrap());
        assert!(buf.undo().unwrap());
        assert_eq!(buf.get_text(), r#"{"z":1,"a":[2,3]}"#);

        // search_with_timeout plain and regex paths.
        let search_buf = WasmOxideBuffer::from_str("alpha beta ALPHA");
        let plain_json = search_buf
            .search_with_timeout("alpha", false, false, 1_000)
            .unwrap();
        let plain_hits: serde_json::Value = serde_json::from_str(&plain_json).unwrap();
        assert_eq!(plain_hits.as_array().unwrap().len(), 2);

        let regex_json = search_buf
            .search_with_timeout(r"\b[A-Z]+\b", true, true, 1_000)
            .unwrap();
        let regex_hits: serde_json::Value = serde_json::from_str(&regex_json).unwrap();
        assert_eq!(regex_hits.as_array().unwrap().len(), 1);
        assert_eq!(regex_hits[0]["matched_text"], "ALPHA");

        // apply_multi_cursor_replace_json accepts both Selection[] and SelectionSet JSON.
        let mut mc_buf = WasmOxideBuffer::from_str("foo bar foo");
        let list_json = r#"[
            {"anchor":{"line":0,"column":8,"char_idx":8},"head":{"line":0,"column":11,"char_idx":11}},
            {"anchor":{"line":0,"column":0,"char_idx":0},"head":{"line":0,"column":3,"char_idx":3}}
        ]"#;
        let updated_json = mc_buf
            .apply_multi_cursor_replace_json(list_json, "baz")
            .unwrap();
        assert_eq!(mc_buf.get_text(), "baz bar baz");

        // Feed the returned SelectionSet JSON directly back in for a second edit.
        let updated_again = mc_buf
            .apply_multi_cursor_replace_json(&updated_json, "!")
            .unwrap();
        assert_eq!(mc_buf.get_text(), "baz! bar baz!");
        let parsed: SelectionSet = serde_json::from_str(&updated_again).unwrap();
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed.selections()[0].start().char_idx, 4);
        assert_eq!(parsed.selections()[1].start().char_idx, 13);

        assert!(mc_buf.undo().unwrap());
        assert_eq!(mc_buf.get_text(), "baz bar baz");
        assert!(mc_buf.undo().unwrap());
        assert_eq!(mc_buf.get_text(), "foo bar foo");
    }

    #[test]
    fn test_wasm_wave2_parity_helpers() {
        assert_eq!(
            normalize_cache_key_pathname(
                "https://app.example/assets/chunk.js?__WB_REVISION__=abc#top"
            ),
            "/assets/chunk.js"
        );
        assert_eq!(normalize_cache_key_pathname("  "), "");

        let ok_wasm = validate_cached_asset_json(
            "/assets/mod.wasm?__WB_REVISION__=1",
            200,
            Some("application/wasm".to_string()),
            &[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
            None,
        );
        assert_eq!(ok_wasm, r#"{"ok":true}"#);

        let bad_spa = validate_cached_asset_json(
            "/assets/chunk.js",
            200,
            Some("text/html; charset=utf-8".to_string()),
            b"<!doctype html><html></html>",
            None,
        );
        assert_eq!(bad_spa, r#"{"ok":false,"state":"corrupted"}"#);

        let incompatible_manifest = validate_cached_asset_json(
            "/manifest.json",
            200,
            Some("application/json".to_string()),
            br#"{"version":"1.2.0"}"#,
            Some("1.3.0".to_string()),
        );
        assert_eq!(
            incompatible_manifest,
            r#"{"ok":false,"state":"incompatible"}"#
        );

        let repair_json = select_group_repair_urls_json(
            r#"["/assets/code-lang.js","/assets/worker.wasm"]"#,
            r#"["https://host/assets/code-lang.js?__WB_REVISION__=9","/assets/other.js","/assets/worker.wasm"]"#,
        )
        .unwrap();
        assert_eq!(
            repair_json,
            r#"["https://host/assets/code-lang.js?__WB_REVISION__=9","/assets/worker.wasm"]"#
        );

        let good_meta = "frame-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'; worker-src 'self' blob:";
        let good_edge = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";
        assert_eq!(
            validate_parent_csp_policy_json(good_meta, good_edge),
            r#"{"ok":true,"errors":[]}"#
        );

        let bad_csp_json = validate_parent_csp_policy_json(
            "script-src 'self'; frame-src 'none'",
            "script-src 'self'",
        );
        let parsed_csp: serde_json::Value = serde_json::from_str(&bad_csp_json).unwrap();
        assert_eq!(parsed_csp["ok"], false);
        assert!(!parsed_csp["errors"].as_array().unwrap().is_empty());

        assert_eq!(
            outline_mode_label("markdown", "README.md"),
            "Markdown headings · structural (not AST)"
        );
        let md_json =
            extract_structural_outline_json("# Title\n## Sub", "markdown", "README.md").unwrap();
        let parsed_md: serde_json::Value = serde_json::from_str(&md_json).unwrap();
        assert_eq!(parsed_md["status"], "ready");
        assert_eq!(parsed_md["nodes"][0]["name"], "Title");
        assert_eq!(parsed_md["nodes"][0]["children"][0]["name"], "Sub");

        let json_outline =
            extract_structural_outline_json(r#"{"a":1}"#, "json", "data.json").unwrap();
        let parsed_json: serde_json::Value = serde_json::from_str(&json_outline).unwrap();
        assert_eq!(parsed_json["status"], "ready");
        assert_eq!(parsed_json["nodes"][0]["name"], "a");
    }
}

#[cfg(all(test, target_arch = "wasm32"))]
mod wasm_bindgen_node_tests {
    use super::*;
    use wasm_bindgen_test::*;

    #[wasm_bindgen_test]
    fn wasm_node_buffer_crud_unicode_and_crlf() {
        let mut buf = WasmOxideBuffer::from_str("ab\r\nc🚀d\r\nİx");
        assert_eq!(buf.line_ending(), "\r\n");
        assert_eq!(buf.line_count(), 3);
        assert_eq!(buf.char_count(), 11);
        assert_eq!(buf.byte_count(), 15);
        assert_eq!(buf.line_to_char(0).unwrap(), 0);
        assert_eq!(buf.line_to_char(1).unwrap(), 4);
        assert_eq!(buf.line_to_char(2).unwrap(), 9);
        assert_eq!(buf.char_to_line(5).unwrap(), 1);
        assert_eq!(buf.get_line(1).unwrap(), "c🚀d\r\n");
        assert_eq!(buf.slice(4, 7).unwrap(), "c🚀d");

        buf.insert(6, "✨").unwrap();
        assert_eq!(buf.get_line(1).unwrap(), "c🚀✨d\r\n");
        buf.delete(5, 7).unwrap();
        assert_eq!(buf.get_text(), "ab\r\ncd\r\nİx");

        assert!(buf.insert(999, "x").is_err());
        assert!(buf.delete(5, 999).is_err());
        assert!(buf.delete(4, 2).is_err());
        assert!(buf.slice(0, 999).is_err());
        assert!(buf.line_to_char(99).is_err());
        assert!(buf.char_to_line(999).is_err());
        assert!(buf.get_line(99).is_err());
    }

    #[wasm_bindgen_test]
    fn wasm_node_undo_redo_and_fnv1a_dirty_tracking() {
        assert_eq!(fnv1a_hash("hello"), "4f9f2cab");

        let mut buf = WasmOxideBuffer::from_str("hello");
        assert_eq!(buf.compute_hash(), "4f9f2cab");
        assert!(!buf.can_undo());
        assert!(!buf.can_redo());

        let saved = buf.mark_saved();
        assert_eq!(saved, "4f9f2cab");
        assert!(!buf.is_dirty(None));
        assert!(!buf.is_dirty_against(Some("4f9f2cab".to_string())));
        assert!(buf.is_dirty_against(Some("00000000".to_string())));

        buf.insert(5, "!").unwrap();
        assert!(buf.is_dirty(None));
        assert!(buf.can_undo());
        assert!(!buf.can_redo());

        assert!(buf.undo().unwrap());
        assert_eq!(buf.get_text(), "hello");
        assert!(!buf.is_dirty(None));
        assert!(!buf.can_undo());
        assert!(buf.can_redo());

        assert!(buf.redo().unwrap());
        assert_eq!(buf.get_text(), "hello!");
        assert!(buf.is_dirty(None));
        assert!(!buf.redo().unwrap());
    }

    #[wasm_bindgen_test]
    fn wasm_node_transforms_and_format_json() {
        let mut buf = WasmOxideBuffer::from_str("  beta  \r\n  alpha  \r\n");
        buf.trim_lines(true, true).unwrap();
        assert_eq!(buf.get_text(), "beta\r\nalpha\r\n");

        buf.sort_lines(false).unwrap();
        assert_eq!(buf.get_text(), "alpha\r\nbeta\r\n");

        buf.sort_lines(true).unwrap();
        assert_eq!(buf.get_text(), "beta\r\nalpha\r\n");

        buf.transform_case(true).unwrap();
        assert_eq!(buf.get_text(), "BETA\r\nALPHA\r\n");

        buf.transform_case(false).unwrap();
        assert_eq!(buf.get_text(), "beta\r\nalpha\r\n");

        let mut json_buf = WasmOxideBuffer::from_str(r#"{"b":1,"a":[2,3]}"#);
        assert!(json_buf.format_json(2).unwrap());
        assert_eq!(
            json_buf.get_text(),
            "{\n  \"a\": [\n    2,\n    3\n  ],\n  \"b\": 1\n}"
        );
        assert!(!json_buf.format_json(2).unwrap());
        assert!(json_buf.format_json(0).unwrap());
        assert_eq!(json_buf.get_text(), r#"{"a":[2,3],"b":1}"#);

        let mut bad_json = WasmOxideBuffer::from_str("{bad");
        assert!(bad_json.format_json(2).is_err());
    }

    #[wasm_bindgen_test]
    fn wasm_node_multi_cursor_replace_json() {
        let mut buf = WasmOxideBuffer::from_str("foo bar foo");
        let list_json = r#"[
            {"anchor":{"line":0,"column":8,"char_idx":8},"head":{"line":0,"column":11,"char_idx":11}},
            {"anchor":{"line":0,"column":0,"char_idx":0},"head":{"line":0,"column":3,"char_idx":3}}
        ]"#;
        let updated_json = buf
            .apply_multi_cursor_replace_json(list_json, "baz")
            .unwrap();
        assert_eq!(buf.get_text(), "baz bar baz");

        let updated_again = buf
            .apply_multi_cursor_replace_json(&updated_json, "!")
            .unwrap();
        assert_eq!(buf.get_text(), "baz! bar baz!");
        let parsed: serde_json::Value = serde_json::from_str(&updated_again).unwrap();
        assert_eq!(parsed["selections"].as_array().unwrap().len(), 2);

        assert!(buf
            .apply_multi_cursor_replace_json("{not json", "x")
            .is_err());
    }

    #[wasm_bindgen_test]
    fn wasm_node_search_and_timeout_boundary() {
        let buf = WasmOxideBuffer::from_str("Café café İ alpha ALPHA");
        let plain_json = buf.search("alpha", false, true).unwrap();
        let plain_hits: serde_json::Value = serde_json::from_str(&plain_json).unwrap();
        assert_eq!(plain_hits.as_array().unwrap().len(), 1);
        assert_eq!(plain_hits[0]["matched_text"], "alpha");

        let ci_unicode_json = buf.search("café", false, false).unwrap();
        let ci_unicode_hits: serde_json::Value = serde_json::from_str(&ci_unicode_json).unwrap();
        assert_eq!(ci_unicode_hits.as_array().unwrap().len(), 2);

        let regex_json = buf.search(r"\b[A-Z]+\b", true, true).unwrap();
        let regex_hits: serde_json::Value = serde_json::from_str(&regex_json).unwrap();
        assert_eq!(regex_hits.as_array().unwrap().len(), 1);
        assert_eq!(regex_hits[0]["matched_text"], "ALPHA");

        let timed_ok = buf
            .search_with_timeout("alpha", false, false, 1_000)
            .unwrap();
        let timed_hits: serde_json::Value = serde_json::from_str(&timed_ok).unwrap();
        assert_eq!(timed_hits.as_array().unwrap().len(), 2);

        assert!(buf.search_with_timeout("alpha", false, true, 0).is_err());
        assert!(buf.search("[unclosed", true, true).is_err());
        assert!(buf
            .search_with_timeout("[unclosed", true, true, 1_000)
            .is_err());
    }

    #[wasm_bindgen_test]
    fn wasm_node_semver_and_preview_validators() {
        assert!(is_valid_semver("v1.2.3"));
        assert!(!is_valid_semver("1.2.3.4"));
        assert_eq!(compare_semver("1.2.3", "1.2.4"), Some(-1));
        assert_eq!(compare_semver("1.2.3", "v1.2.3"), Some(0));
        assert_eq!(compare_semver("2.0.0", "1.9.9"), Some(1));
        assert_eq!(compare_semver("bad", "1.0.0"), None);

        assert!(matches_preview_workspace_file(
            "docs/guide.md",
            "./guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "../guide.md"
        ));
        assert!(!matches_preview_workspace_file(
            "docs/guide.md",
            "https://evil.test/guide.md"
        ));

        assert!(validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/shapes.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "http://libraries.excalidraw.com/libraries/shapes.excalidrawlib"
        ));
        assert!(!validate_excalidraw_library_url(
            "https://libraries.excalidraw.com/libraries/%252e%252e/exploit.excalidrawlib"
        ));

        assert!(is_forbidden_html_tag("script"));
        assert!(!is_forbidden_html_tag("div"));
        assert!(is_forbidden_html_attr("onerror"));
        assert!(!is_forbidden_html_attr("title"));
    }

    #[wasm_bindgen_test]
    fn wasm_node_viewport_rem_scaling() {
        assert!((px_to_rem(32.0, 16.0) - 2.0).abs() < 1e-9);
        assert!((rem_to_px(2.5, 20.0) - 50.0).abs() < 1e-9);

        let mobile_raw = compute_viewport_layout_json(360.0, 640.0, 16.0).unwrap();
        let mobile: serde_json::Value = serde_json::from_str(&mobile_raw).unwrap();
        assert_eq!(mobile["compact_ribbon"], true);
        assert_eq!(mobile["is_mobile"], true);
        assert_eq!(mobile["horizontal_overflow"], false);

        let desktop_raw = compute_viewport_layout_json(1440.0, 900.0, 16.0).unwrap();
        let desktop: serde_json::Value = serde_json::from_str(&desktop_raw).unwrap();
        assert_eq!(desktop["compact_ribbon"], false);
        assert_eq!(desktop["is_mobile"], false);
        assert_eq!(desktop["horizontal_overflow"], false);

        // Non-finite and non-positive inputs clamp safely without emitting NaN JSON.
        let clamped_raw = compute_viewport_layout_json(-10.0, f64::NAN, 0.0).unwrap();
        let clamped: serde_json::Value = serde_json::from_str(&clamped_raw).unwrap();
        assert_eq!(clamped["width_px"], 0.0);
        assert_eq!(clamped["height_px"], 0.0);
        assert_eq!(clamped["root_font_px"], 16.0);
    }

    #[wasm_bindgen_test]
    fn wasm_node_offline_asset_manifest_resolution_and_pruning() {
        let resolved_json = resolve_asset_category_json(
            "code-langs",
            Some(r#"{"version":"2","categories":{"code-langs":["/assets/good.js"]}}"#.to_string()),
            "[]",
        )
        .unwrap();
        let resolved: serde_json::Value = serde_json::from_str(&resolved_json).unwrap();
        assert_eq!(resolved["authoritative"], true);

        let fallback_json =
            resolve_asset_category_json("code-langs", None, r#"["/assets/fallback.js"]"#).unwrap();
        let fallback: serde_json::Value = serde_json::from_str(&fallback_json).unwrap();
        assert_eq!(fallback["authoritative"], false);
        assert_eq!(fallback["urls"][0], "/assets/fallback.js");

        let pruned_json = prune_stale_cache_entries_json(
            r#"["/assets/good.js","/assets/old.js","/fonts/a.woff2"]"#,
            &resolved_json,
        )
        .unwrap();
        assert_eq!(pruned_json, r#"["/assets/old.js"]"#);

        assert_eq!(
            normalize_cache_key_pathname(
                "https://app.example/assets/chunk.js?__WB_REVISION__=abc#top"
            ),
            "/assets/chunk.js"
        );

        let repair_json = select_group_repair_urls_json(
            r#"["/assets/code-lang.js"]"#,
            r#"["https://host/assets/code-lang.js?__WB_REVISION__=9","/assets/other.js"]"#,
        )
        .unwrap();
        assert_eq!(
            repair_json,
            r#"["https://host/assets/code-lang.js?__WB_REVISION__=9"]"#
        );

        assert!(resolve_asset_category_json("code-langs", None, "{bad").is_err());
    }

    #[wasm_bindgen_test]
    fn wasm_node_validate_cached_asset_binary_slices() {
        let valid_wasm = validate_cached_asset_json(
            "/assets/mod.wasm",
            200,
            Some("application/wasm".to_string()),
            b"\0asm\x01\x00\x00\x00",
            None,
        );
        assert_eq!(valid_wasm, r#"{"ok":true}"#);

        let valid_woff2 = validate_cached_asset_json(
            "/fonts/inter.woff2",
            200,
            Some("font/woff2".to_string()),
            b"wOF2\x00\x01\x00\x00",
            None,
        );
        assert_eq!(valid_woff2, r#"{"ok":true}"#);

        let html_fallback = validate_cached_asset_json(
            "/assets/chunk.js",
            200,
            Some("text/html; charset=utf-8".to_string()),
            b"<!doctype html><html></html>",
            None,
        );
        assert_eq!(html_fallback, r#"{"ok":false,"state":"corrupted"}"#);

        let bad_wasm_magic = validate_cached_asset_json(
            "/assets/mod.wasm",
            200,
            Some("application/wasm".to_string()),
            b"bad!",
            None,
        );
        assert_eq!(bad_wasm_magic, r#"{"ok":false,"state":"corrupted"}"#);

        let http_error = validate_cached_asset_json(
            "/assets/mod.wasm",
            503,
            Some("application/wasm".to_string()),
            b"\0asm\x01\x00\x00\x00",
            None,
        );
        assert_eq!(http_error, r#"{"ok":false,"state":"corrupted"}"#);

        let ok_manifest = validate_cached_asset_json(
            "/manifest.json",
            200,
            Some("application/json".to_string()),
            br#"{"version":"1.3.0"}"#,
            Some("1.3.0".to_string()),
        );
        assert_eq!(ok_manifest, r#"{"ok":true}"#);

        let mismatch_manifest = validate_cached_asset_json(
            "/manifest.json",
            200,
            Some("application/json".to_string()),
            br#"{"version":"1.2.0"}"#,
            Some("1.3.0".to_string()),
        );
        assert_eq!(mismatch_manifest, r#"{"ok":false,"state":"incompatible"}"#);

        assert_eq!(
            serde_json::to_string(&AssetDiagnosticState::Installed).unwrap(),
            r#""installed""#
        );
        assert_eq!(
            serde_json::to_string(&AssetDiagnosticState::DownloadFailed).unwrap(),
            r#""download-failed""#
        );
    }

    #[wasm_bindgen_test]
    fn wasm_node_csp_policy_validator() {
        let good_meta = "frame-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'; worker-src 'self' blob:";
        let good_edge = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'";
        assert_eq!(
            validate_parent_csp_policy_json(good_meta, good_edge),
            r#"{"ok":true,"errors":[]}"#
        );

        let bad_raw = validate_parent_csp_policy_json(
            "script-src 'self'; frame-src 'none'",
            "script-src 'self'",
        );
        let bad: serde_json::Value = serde_json::from_str(&bad_raw).unwrap();
        assert_eq!(bad["ok"], false);
        assert!(bad["errors"].as_array().unwrap().len() >= 3);
    }

    #[wasm_bindgen_test]
    fn wasm_node_structural_outlines_markdown_and_json() {
        assert_eq!(
            outline_mode_label("markdown", "README.md"),
            "Markdown headings · structural (not AST)"
        );
        assert_eq!(
            outline_mode_label("json", "data.json"),
            "JSON structure · structural (not AST)"
        );
        assert_eq!(outline_mode_label("ruby", "app.rb"), "Outline unavailable");

        let md_raw = extract_structural_outline_json(
            "# Top\n```rs\n# NotAHeading\n```\n## Child\n",
            "markdown",
            "README.md",
        )
        .unwrap();
        let md: serde_json::Value = serde_json::from_str(&md_raw).unwrap();
        assert_eq!(md["status"], "ready");
        assert_eq!(md["nodes"].as_array().unwrap().len(), 1);
        assert_eq!(md["nodes"][0]["name"], "Top");
        assert_eq!(md["nodes"][0]["children"][0]["name"], "Child");

        let json_raw =
            extract_structural_outline_json(r#"{"outer":{"dup":1,"dup":2}}"#, "json", "data.json")
                .unwrap();
        let json_outline: serde_json::Value = serde_json::from_str(&json_raw).unwrap();
        assert_eq!(json_outline["status"], "ready");
        assert_eq!(json_outline["nodes"][0]["name"], "outer");
        let inner = json_outline["nodes"][0]["children"].as_array().unwrap();
        assert_eq!(inner.len(), 2);
        assert_eq!(inner[0]["name"], "dup");
        assert_eq!(inner[1]["name"], "dup");

        let unsup_raw = extract_structural_outline_json("puts 'hi'", "ruby", "app.rb").unwrap();
        let unsup: serde_json::Value = serde_json::from_str(&unsup_raw).unwrap();
        assert_eq!(unsup["status"], "unsupported");

        let wasm_rust_raw =
            extract_structural_outline_json("fn main() {}", "rust", "main.rs").unwrap();
        let wasm_rust: serde_json::Value = serde_json::from_str(&wasm_rust_raw).unwrap();
        assert_eq!(wasm_rust["status"], "unsupported");
    }

    #[wasm_bindgen_test]
    fn wasm_node_large_payload_roundtrip() {
        let mut payload = String::with_capacity(10_000 * 11);
        for i in 0..10_000 {
            payload.push_str(&format!("line-{i:05}\n"));
        }

        let buf = WasmOxideBuffer::from_str(&payload);
        assert_eq!(buf.line_count(), 10_001);
        assert_eq!(buf.compute_hash(), fnv1a_hash(&payload));
        assert_eq!(buf.get_line(9_999).unwrap(), "line-09999\n");

        let search_raw = buf.search("line-09999", false, true).unwrap();
        let hits: serde_json::Value = serde_json::from_str(&search_raw).unwrap();
        let arr = hits.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["start_line"], 9_999);
        assert_eq!(arr[0]["matched_text"], "line-09999");

        let start = arr[0]["start_char"].as_u64().unwrap() as usize;
        let end = arr[0]["end_char"].as_u64().unwrap() as usize;
        assert_eq!(buf.slice(start, end).unwrap(), "line-09999");
    }
}
