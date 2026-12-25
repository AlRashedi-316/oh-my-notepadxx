//! Core text buffer engine for `notepadxx-oxide`.
//!
//! Provides a high-performance, low-memory Rope-backed buffer (`OxideBuffer`),
//! cursor manipulation (`CursorPosition`, `Selection`), search engine (`SearchEngine`),
//! and transaction-based undo/redo mechanics designed for both WebAssembly and native targets.

pub mod buffer;
pub mod cursor;
pub mod error;
pub mod parity;
pub mod search;
pub mod syntax;

pub use buffer::{
    detect_line_ending, fnv1a, fnv1a_rope, EditOp, LineEnding, OxideBuffer, Transaction,
};
pub use cursor::{CursorPosition, Selection, SelectionSet};
pub use error::OxideError;
pub use parity::{
    compare_semver, compute_viewport_layout, is_forbidden_html_attr, is_forbidden_html_tag,
    is_valid_semver, matches_preview_workspace_file, normalize_cache_key_pathname, parse_semver,
    prune_stale_cache_entries, px_to_rem, rem_to_px, resolve_asset_category,
    select_group_repair_urls, validate_cached_asset, validate_excalidraw_library_url,
    validate_parent_csp_policy, AssetDiagnosticState, AssetManifest, ResolvedCategory,
    ViewportLayout, FORBIDDEN_HTML_ATTRS, FORBIDDEN_HTML_TAGS,
};
pub use search::{SearchEngine, SearchMatch, SearchOptions};
#[cfg(not(target_arch = "wasm32"))]
pub use syntax::{cpp_outline, go_outline, java_outline, python_outline, rust_outline};
pub use syntax::{
    extract_outline, json_outline, markdown_outline, outline_label, outline_mode, source_position,
    OutlineMode, OutlineNode, OutlinePosition, OutlineResult, OutlineStatus,
};
