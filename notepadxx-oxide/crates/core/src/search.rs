use crate::error::OxideError;
use aho_corasick::{AhoCorasick, AhoCorasickBuilder, MatchKind};
use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

const STREAM_WINDOW_BYTES: usize = 64 * 1024;
const STREAM_OVERLAP_BYTES: usize = 8 * 1024;
const REGEX_LEFT_CONTEXT_BYTES: usize = 256;
// Safety cap when extending a window for a synthetic-EOF-hugging match (e.g. `(?s).*`).
const MAX_REGEX_WINDOW_BYTES: usize = 8 * 1024 * 1024;
const WATCHDOG_CHECK_MASK: usize = 255; // Check every 256 iterations.
/// Default maximum number of matches collected by a single search invocation.
pub const DEFAULT_MAX_MATCHES: usize = 1_000_000;

/// Configuration options for streaming search operations.
#[derive(Debug, Clone)]
pub struct SearchOptions {
    pub case_sensitive: bool,
    pub timeout_ms: Option<u64>,
    pub cancel: Option<Arc<AtomicBool>>,
    pub max_matches: Option<usize>,
}

impl Default for SearchOptions {
    fn default() -> Self {
        Self {
            case_sensitive: false,
            timeout_ms: None,
            cancel: None,
            max_matches: Some(DEFAULT_MAX_MATCHES),
        }
    }
}

impl SearchOptions {
    pub fn new(case_sensitive: bool) -> Self {
        Self {
            case_sensitive,
            ..Self::default()
        }
    }

    pub fn with_timeout_ms(mut self, timeout_ms: u64) -> Self {
        self.timeout_ms = Some(timeout_ms);
        self
    }

    pub fn with_cancel(mut self, cancel: Arc<AtomicBool>) -> Self {
        self.cancel = Some(cancel);
        self
    }

    pub fn with_max_matches(mut self, max_matches: Option<usize>) -> Self {
        self.max_matches = max_matches;
        self
    }
}

#[derive(Clone, Copy)]
struct Watchdog<'a> {
    #[cfg(not(target_arch = "wasm32"))]
    start: Option<Instant>,
    options: &'a SearchOptions,
}

impl<'a> Watchdog<'a> {
    fn new(options: &'a SearchOptions) -> Self {
        Self {
            #[cfg(not(target_arch = "wasm32"))]
            start: options.timeout_ms.map(|_| Instant::now()),
            options,
        }
    }

    fn check(&self) -> Result<(), OxideError> {
        if self
            .options
            .cancel
            .as_ref()
            .is_some_and(|cancel| cancel.load(Ordering::Relaxed))
        {
            return Err(OxideError::SearchCancelled);
        }
        if let Some(limit_ms) = self.options.timeout_ms {
            if limit_ms == 0 {
                return Err(OxideError::SearchTimeout { limit_ms: 0 });
            }
            // shortcut: wall-clock timeout_ms > 0 is a no-op on wasm32 where std::time::Instant panics; wire web_time if browser timeouts are needed.
            #[cfg(not(target_arch = "wasm32"))]
            if self
                .start
                .is_some_and(|started| started.elapsed().as_millis() >= u128::from(limit_ms))
            {
                return Err(OxideError::SearchTimeout { limit_ms });
            }
        }
        Ok(())
    }
}

/// Details of a search match in the buffer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchMatch {
    pub start_char: usize,
    pub end_char: usize,
    pub start_line: usize,
    pub start_col: usize,
    pub end_line: usize,
    pub end_col: usize,
    pub matched_text: String,
}

pub struct SearchEngine;

fn floor_char_boundary(s: &str, mut idx: usize) -> usize {
    idx = idx.min(s.len());
    while idx > 0 && !s.is_char_boundary(idx) {
        idx -= 1;
    }
    idx
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    idx = idx.min(s.len());
    while idx < s.len() && !s.is_char_boundary(idx) {
        idx += 1;
    }
    idx
}

fn build_match(
    rope: &ropey::Rope,
    abs_start_byte: usize,
    abs_end_byte: usize,
    matched_text: String,
) -> SearchMatch {
    let start_char = rope.byte_to_char(abs_start_byte);
    let end_char = if abs_end_byte == abs_start_byte {
        start_char
    } else {
        rope.byte_to_char(abs_end_byte)
    };

    let start_line = rope.char_to_line(start_char);
    let start_col = start_char - rope.line_to_char(start_line);

    let end_line = rope.char_to_line(end_char);
    let end_col = end_char - rope.line_to_char(end_line);

    SearchMatch {
        start_char,
        end_char,
        start_line,
        start_col,
        end_line,
        end_col,
        matched_text,
    }
}

/// Maps a byte range `[low_start, low_end)` inside `source.to_lowercase()` back to original UTF-8 byte offsets in `source`.
fn map_lower_byte_range_to_original(
    source: &str,
    low_start: usize,
    low_end: usize,
) -> (usize, usize) {
    let mut low_idx = 0usize;
    let mut orig_start = source.len();
    let mut orig_end = source.len();
    let mut found_start = false;

    for (orig_byte_idx, ch) in source.char_indices() {
        let step: usize = ch.to_lowercase().map(char::len_utf8).sum();
        if !found_start && low_start < low_idx + step {
            orig_start = orig_byte_idx;
            found_start = true;
        }
        if low_end <= low_idx + step {
            orig_end = orig_byte_idx + ch.len_utf8();
            break;
        }
        low_idx += step;
    }

    (orig_start, orig_end)
}

struct PlainWindow<'a> {
    text: &'a str,
    start_byte: usize,
    core_end: usize,
    is_final: bool,
}

fn reached_match_limit(matches: &[SearchMatch], max_matches: Option<usize>) -> bool {
    max_matches.is_some_and(|limit| matches.len() >= limit)
}

fn search_plain_ac_window(
    rope: &ropey::Rope,
    win: &PlainWindow<'_>,
    ac: &AhoCorasick,
    watchdog: Watchdog<'_>,
    max_matches: Option<usize>,
    min_next_abs_byte: &mut usize,
    matches: &mut Vec<SearchMatch>,
) -> Result<(), OxideError> {
    if reached_match_limit(matches, max_matches) {
        return Ok(());
    }
    let pos = min_next_abs_byte
        .saturating_sub(win.start_byte)
        .min(win.text.len());
    let slice = &win.text[pos..];
    for (idx, m) in ac.find_iter(slice).enumerate() {
        if (idx & WATCHDOG_CHECK_MASK) == 0 {
            watchdog.check()?;
        }
        let orig_start = pos + m.start();
        if !win.is_final && orig_start >= win.core_end {
            break;
        }
        let orig_end = pos + m.end();
        let abs_start = win.start_byte + orig_start;
        let abs_end = win.start_byte + orig_end;
        matches.push(build_match(
            rope,
            abs_start,
            abs_end,
            win.text[orig_start..orig_end].to_string(),
        ));
        *min_next_abs_byte = abs_end.max(abs_start + 1);
        if reached_match_limit(matches, max_matches) {
            break;
        }
    }
    Ok(())
}

fn search_plain_ci_unicode_window(
    rope: &ropey::Rope,
    win: &PlainWindow<'_>,
    ac_lower: &AhoCorasick,
    watchdog: Watchdog<'_>,
    max_matches: Option<usize>,
    min_next_abs_byte: &mut usize,
    matches: &mut Vec<SearchMatch>,
) -> Result<(), OxideError> {
    if reached_match_limit(matches, max_matches) {
        return Ok(());
    }
    let target_lower = win.text.to_lowercase();

    let mut low_pos = 0usize;
    let mut cursor_orig = 0usize;
    let mut cursor_low = 0usize;
    let mut iter_count = 0usize;

    while let Some(m) = ac_lower.find(&target_lower[low_pos..]) {
        if (iter_count & WATCHDOG_CHECK_MASK) == 0 {
            watchdog.check()?;
        }
        iter_count += 1;

        let low_start = low_pos + m.start();
        let low_end = low_pos + m.end();

        while let Some(ch) = win.text[cursor_orig..].chars().next() {
            let step: usize = ch.to_lowercase().map(char::len_utf8).sum();
            if cursor_low + step > low_start {
                break;
            }
            cursor_low += step;
            cursor_orig += ch.len_utf8();
        }
        let (rel_start, rel_end) = map_lower_byte_range_to_original(
            &win.text[cursor_orig..],
            low_start - cursor_low,
            low_end - cursor_low,
        );
        let orig_start = cursor_orig + rel_start;
        let orig_end = cursor_orig + rel_end;

        if !win.is_final && orig_start >= win.core_end {
            break;
        }
        let abs_start = win.start_byte + orig_start;
        let abs_end = win.start_byte + orig_end;
        if abs_start >= *min_next_abs_byte {
            matches.push(build_match(
                rope,
                abs_start,
                abs_end,
                win.text[orig_start..orig_end].to_string(),
            ));
            *min_next_abs_byte = abs_end.max(abs_start + 1);
            if reached_match_limit(matches, max_matches) {
                break;
            }
            low_pos = low_end;
        } else {
            let next_char_len = target_lower[low_start..]
                .chars()
                .next()
                .map_or(1, char::len_utf8);
            low_pos = low_start + next_char_len;
        }
    }
    Ok(())
}

fn stream_plain_windows<F>(
    rope: &ropey::Rope,
    overlap: usize,
    watchdog: Watchdog<'_>,
    max_matches: Option<usize>,
    mut scan: F,
) -> Result<Vec<SearchMatch>, OxideError>
where
    F: FnMut(&PlainWindow<'_>, &mut usize, &mut Vec<SearchMatch>) -> Result<(), OxideError>,
{
    let mut matches = Vec::new();
    if reached_match_limit(&matches, max_matches) {
        watchdog.check()?;
        return Ok(matches);
    }
    let mut min_next_abs_byte = 0usize;
    let mut chunks = rope.chunks().peekable();
    let first_chunk = chunks.next().unwrap_or("");

    if chunks.peek().is_none() {
        watchdog.check()?;
        let win = PlainWindow {
            text: first_chunk,
            start_byte: 0,
            core_end: first_chunk.len(),
            is_final: true,
        };
        scan(&win, &mut min_next_abs_byte, &mut matches)?;
        watchdog.check()?;
        return Ok(matches);
    }

    let step = STREAM_WINDOW_BYTES.max(overlap.max(1));
    let mut window = String::with_capacity(step + overlap);
    window.push_str(first_chunk);
    let mut window_start_byte = 0usize;

    loop {
        watchdog.check()?;
        while window.len() < step + overlap {
            let Some(chunk) = chunks.next() else {
                break;
            };
            window.push_str(chunk);
        }
        let is_final = chunks.peek().is_none();
        let core_end = if is_final {
            window.len()
        } else {
            floor_char_boundary(&window, window.len() - overlap)
        };

        let win = PlainWindow {
            text: &window,
            start_byte: window_start_byte,
            core_end,
            is_final,
        };
        scan(&win, &mut min_next_abs_byte, &mut matches)?;
        watchdog.check()?;

        if is_final || reached_match_limit(&matches, max_matches) {
            break;
        }

        let advance_to = core_end
            .max(min_next_abs_byte.saturating_sub(window_start_byte))
            .min(window.len());
        window.drain(..advance_to);
        window_start_byte += advance_to;
    }

    Ok(matches)
}

fn pick_regex_core_end(window: &str, owned_start: usize) -> usize {
    let search_limit =
        floor_char_boundary(window, window.len().saturating_sub(STREAM_OVERLAP_BYTES));
    let min_end = floor_char_boundary(window, owned_start.saturating_add(STREAM_WINDOW_BYTES / 2));
    if search_limit > min_end {
        if let Some(nl_offset) = window[min_end..search_limit].rfind('\n') {
            return min_end + nl_offset + 1;
        }
    }
    let min_progress = ceil_char_boundary(window, owned_start.saturating_add(1));
    search_limit.max(min_progress)
}

impl SearchEngine {
    /// Perform plain text search over a `ropey::Rope` without materializing the full buffer.
    pub fn search_plain(rope: &ropey::Rope, query: &str, case_sensitive: bool) -> Vec<SearchMatch> {
        Self::search_plain_with_options(rope, query, &SearchOptions::new(case_sensitive))
            .unwrap_or_default()
    }

    /// Perform plain text search with configurable case sensitivity, timeout, and cancellation.
    pub fn search_plain_with_options(
        rope: &ropey::Rope,
        query: &str,
        options: &SearchOptions,
    ) -> Result<Vec<SearchMatch>, OxideError> {
        if query.is_empty() {
            return Ok(Vec::new());
        }
        Self::search_plain_multi(rope, &[query], options)
    }

    /// Perform multi-pattern plain text search over a `ropey::Rope` using Aho-Corasick streaming windows.
    pub fn search_plain_multi(
        rope: &ropey::Rope,
        queries: &[&str],
        options: &SearchOptions,
    ) -> Result<Vec<SearchMatch>, OxideError> {
        let active_queries: Vec<&str> = queries.iter().copied().filter(|q| !q.is_empty()).collect();
        if active_queries.is_empty() {
            return Ok(Vec::new());
        }

        let watchdog = Watchdog::new(options);
        watchdog.check()?;
        if rope.len_chars() == 0 {
            return Ok(Vec::new());
        }

        if options.case_sensitive {
            let ac = AhoCorasickBuilder::new()
                .match_kind(MatchKind::LeftmostFirst)
                .build(&active_queries)
                .map_err(|e| OxideError::RegexError(e.to_string()))?;
            let overlap = active_queries
                .iter()
                .copied()
                .map(str::len)
                .max()
                .unwrap_or(0)
                .saturating_sub(1);
            return stream_plain_windows(
                rope,
                overlap,
                watchdog,
                options.max_matches,
                |win, min_next, matches| {
                    search_plain_ac_window(
                        rope,
                        win,
                        &ac,
                        watchdog,
                        options.max_matches,
                        min_next,
                        matches,
                    )
                },
            );
        }

        let lowered_queries: Vec<String> =
            active_queries.iter().map(|q| q.to_lowercase()).collect();
        let has_ascii_query = lowered_queries.iter().any(|q| q.is_ascii());
        let ac_ascii = if has_ascii_query {
            Some(
                AhoCorasickBuilder::new()
                    .match_kind(MatchKind::LeftmostFirst)
                    .ascii_case_insensitive(true)
                    .build(&lowered_queries)
                    .map_err(|e| OxideError::RegexError(e.to_string()))?,
            )
        } else {
            None
        };
        let mut ac_lower: Option<AhoCorasick> = None;

        // Case-folded characters can expand in UTF-8 (e.g., 'İ' 2B -> "i\u{0307}" 3B),
        // while each lowercase char corresponds to at most one 4-byte original UTF-8 scalar.
        let overlap = active_queries
            .iter()
            .zip(lowered_queries.iter())
            .map(|(q, ql)| q.len().max(ql.chars().count().saturating_mul(4)))
            .max()
            .unwrap_or(0)
            .max(4);

        stream_plain_windows(
            rope,
            overlap,
            watchdog,
            options.max_matches,
            |win, min_next, matches| {
                if win.text.is_ascii() {
                    if let Some(ac) = &ac_ascii {
                        return search_plain_ac_window(
                            rope,
                            win,
                            ac,
                            watchdog,
                            options.max_matches,
                            min_next,
                            matches,
                        );
                    }
                    return Ok(());
                }
                if ac_lower.is_none() {
                    let built = AhoCorasickBuilder::new()
                        .match_kind(MatchKind::LeftmostFirst)
                        .build(&lowered_queries)
                        .map_err(|e| OxideError::RegexError(e.to_string()))?;
                    ac_lower = Some(built);
                }
                if let Some(ac) = ac_lower.as_ref() {
                    search_plain_ci_unicode_window(
                        rope,
                        win,
                        ac,
                        watchdog,
                        options.max_matches,
                        min_next,
                        matches,
                    )?;
                }
                Ok(())
            },
        )
    }

    /// Perform regex search over a `ropey::Rope` using bounded streaming windows.
    pub fn search_regex(
        rope: &ropey::Rope,
        pattern: &str,
        case_sensitive: bool,
    ) -> Result<Vec<SearchMatch>, OxideError> {
        Self::search_regex_with_options(rope, pattern, &SearchOptions::new(case_sensitive))
    }

    /// Perform regex search over a `ropey::Rope` with configurable case sensitivity, timeout, and cancellation.
    pub fn search_regex_with_options(
        rope: &ropey::Rope,
        pattern: &str,
        options: &SearchOptions,
    ) -> Result<Vec<SearchMatch>, OxideError> {
        if pattern.is_empty() {
            return Ok(Vec::new());
        }

        let watchdog = Watchdog::new(options);
        watchdog.check()?;
        if rope.len_chars() == 0 {
            return Ok(Vec::new());
        }

        let re = RegexBuilder::new(pattern)
            .case_insensitive(!options.case_sensitive)
            .build()
            .map_err(|e| OxideError::RegexError(e.to_string()))?;

        if options.max_matches == Some(0) {
            return Ok(Vec::new());
        }

        let mut single_check = rope.chunks();
        let first_chunk = single_check.next().unwrap_or("");
        if single_check.next().is_none() {
            watchdog.check()?;
            let mut matches = Vec::new();
            for (idx, m) in re.find_iter(first_chunk).enumerate() {
                if (idx & WATCHDOG_CHECK_MASK) == 0 {
                    watchdog.check()?;
                }
                matches.push(build_match(
                    rope,
                    m.start(),
                    m.end(),
                    m.as_str().to_string(),
                ));
                if reached_match_limit(&matches, options.max_matches) {
                    break;
                }
            }
            watchdog.check()?;
            return Ok(matches);
        }

        let mut matches = Vec::new();
        let target_len = STREAM_WINDOW_BYTES + STREAM_OVERLAP_BYTES;
        let mut chunks = rope.chunks().peekable();
        let mut window = String::with_capacity(target_len);
        let mut window_start_byte = 0usize;
        let mut owned_start = 0usize;
        let mut last_match_end_abs: Option<usize> = None;

        loop {
            watchdog.check()?;
            while window.len().saturating_sub(owned_start) < target_len {
                let Some(chunk) = chunks.next() else {
                    break;
                };
                window.push_str(chunk);
            }

            let mut eof = chunks.peek().is_none();
            let mut core_end = if eof {
                window.len()
            } else {
                pick_regex_core_end(&window, owned_start)
            };

            let mut pos = owned_start;
            if let Some(last_end) = last_match_end_abs {
                let min_pos = last_end.saturating_sub(window_start_byte);
                if min_pos > pos {
                    pos = min_pos.min(window.len());
                }
            }

            let mut iter_count = 0usize;
            while pos <= window.len() {
                if (iter_count & WATCHDOG_CHECK_MASK) == 0 {
                    watchdog.check()?;
                }
                iter_count += 1;

                let Some(m) = re.find_at(&window, pos) else {
                    break;
                };
                // Extend when a match ends at or inside the final UTF-8 scalar of a non-EOF
                // window so assertions like `\B` do not truncate against synthetic EOF.
                let last_char_start = floor_char_boundary(&window, window.len().saturating_sub(1));
                if !eof
                    && m.start() < core_end
                    && m.end() >= last_char_start
                    && window.len() < MAX_REGEX_WINDOW_BYTES
                {
                    watchdog.check()?;
                    let prev_len = window.len();
                    while window.len() < prev_len + STREAM_WINDOW_BYTES {
                        let Some(chunk) = chunks.next() else {
                            break;
                        };
                        window.push_str(chunk);
                    }
                    eof = chunks.peek().is_none();
                    if eof || window.len() == prev_len {
                        eof = true;
                        core_end = window.len();
                    }
                    continue;
                }
                if !eof && m.start() >= core_end {
                    break;
                }

                let abs_start = window_start_byte + m.start();
                let abs_end = window_start_byte + m.end();
                if m.is_empty() && Some(abs_end) == last_match_end_abs {
                    if pos >= window.len() {
                        break;
                    }
                    let step = window[pos..].chars().next().map_or(1, char::len_utf8);
                    pos += step;
                    continue;
                }

                matches.push(build_match(
                    rope,
                    abs_start,
                    abs_end,
                    m.as_str().to_string(),
                ));
                last_match_end_abs = Some(abs_end);
                pos = m.end();
                if reached_match_limit(&matches, options.max_matches) {
                    break;
                }
            }

            watchdog.check()?;
            if eof || reached_match_limit(&matches, options.max_matches) {
                break;
            }

            let next_owned_in_window = core_end.max(pos).min(window.len());
            let keep_from = if next_owned_in_window <= REGEX_LEFT_CONTEXT_BYTES {
                0
            } else {
                let mut candidate = next_owned_in_window - REGEX_LEFT_CONTEXT_BYTES;
                while candidate < next_owned_in_window && !window.is_char_boundary(candidate) {
                    candidate += 1;
                }
                candidate
            };
            window.drain(..keep_from);
            window_start_byte += keep_from;
            owned_start = next_owned_in_window - keep_from;
        }

        Ok(matches)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ropey::Rope;

    #[test]
    fn test_plain_search() {
        let rope = Rope::from_str("Hello World\nHello Rust\nhello oxide");
        let matches = SearchEngine::search_plain(&rope, "Hello", true);
        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0].start_line, 0);
        assert_eq!(matches[0].start_col, 0);
        assert_eq!(matches[1].start_line, 1);
        assert_eq!(matches[1].start_col, 0);

        let ci_matches = SearchEngine::search_plain(&rope, "hello", false);
        assert_eq!(ci_matches.len(), 3);
    }

    #[test]
    fn test_regex_search() {
        let rope = Rope::from_str("fn main() {\n    let x = 42;\n    let y = 100;\n}");
        let matches = SearchEngine::search_regex(&rope, r"let\s+(\w+)\s*=\s*(\d+);", true).unwrap();
        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0].matched_text, "let x = 42;");
        assert_eq!(matches[0].start_line, 1);
        assert_eq!(matches[1].matched_text, "let y = 100;");
        assert_eq!(matches[1].start_line, 2);
    }

    #[test]
    fn test_case_insensitive_unicode_i_dot_single_and_multichunk() {
        let single = Rope::from_str("İx");
        let m_x = SearchEngine::search_plain(&single, "x", false);
        assert_eq!(m_x.len(), 1);
        assert_eq!(m_x[0].start_char, 1);
        assert_eq!(m_x[0].end_char, 2);
        assert_eq!(m_x[0].start_line, 0);
        assert_eq!(m_x[0].start_col, 1);
        assert_eq!(m_x[0].end_line, 0);
        assert_eq!(m_x[0].end_col, 2);
        assert_eq!(m_x[0].matched_text, "x");

        let m_cap_i = SearchEngine::search_plain(&single, "İ", false);
        assert_eq!(m_cap_i.len(), 1);
        assert_eq!(m_cap_i[0].start_char, 0);
        assert_eq!(m_cap_i[0].end_char, 1);
        assert_eq!(m_cap_i[0].matched_text, "İ");

        let m_decomp = SearchEngine::search_plain(&single, "i\u{0307}x", false);
        assert_eq!(m_decomp.len(), 1);
        assert_eq!(m_decomp[0].start_char, 0);
        assert_eq!(m_decomp[0].end_char, 2);
        assert_eq!(m_decomp[0].start_col, 0);
        assert_eq!(m_decomp[0].end_col, 2);
        assert_eq!(m_decomp[0].matched_text, "İx");

        // Test across >1KB ropey chunk boundaries AND across >64KB streaming window boundaries.
        for pad_len in [1023usize, 1024, 65_520, 65_534, 65_535, 65_536, 73_715] {
            let text = format!("{}İx{}", "A".repeat(pad_len), "B".repeat(20_000));
            let rope = Rope::from_str(&text);
            assert!(rope.chunks().count() > 1);

            for query in ["i\u{0307}x", "İx"] {
                let hits = SearchEngine::search_plain(&rope, query, false);
                assert_eq!(hits.len(), 1, "pad_len={pad_len}, query={query:?}");
                assert_eq!(hits[0].start_char, pad_len);
                assert_eq!(hits[0].end_char, pad_len + 2);
                assert_eq!(hits[0].start_line, 0);
                assert_eq!(hits[0].start_col, pad_len);
                assert_eq!(hits[0].end_line, 0);
                assert_eq!(hits[0].end_col, pad_len + 2);
                assert_eq!(hits[0].matched_text, "İx");
            }
        }
    }

    #[test]
    fn test_streaming_plain_and_regex_across_window_boundaries() {
        // Construct >200KB multi-line buffer spanning multiple 64KB windows.
        let line = "alpha beta gamma delta\n";
        let repeat_count = 10_000; // ~230 KB
        let mut text = String::with_capacity(line.len() * repeat_count + 64);
        text.push_str("START_MARKER\n");
        for _ in 0..repeat_count {
            text.push_str(line);
        }
        text.push_str("END_MARKER");

        let rope = Rope::from_str(&text);
        assert!(rope.len_bytes() > 200_000);
        assert!(rope.chunks().count() > 100);

        // Plain CS & CI across multiple 64KB windows.
        let cs_hits = SearchEngine::search_plain(&rope, "beta gamma", true);
        assert_eq!(cs_hits.len(), repeat_count);
        let ci_hits = SearchEngine::search_plain(&rope, "BETA GAMMA", false);
        assert_eq!(ci_hits.len(), repeat_count);

        // Unflagged `^` and `$` must only match start/end of buffer, never window boundaries.
        let start_hits = SearchEngine::search_regex(&rope, r"^START_MARKER", true).unwrap();
        assert_eq!(start_hits.len(), 1);
        assert_eq!(start_hits[0].start_char, 0);

        let false_start_hits = SearchEngine::search_regex(&rope, r"^alpha", true).unwrap();
        assert_eq!(false_start_hits.len(), 0);

        let end_hits = SearchEngine::search_regex(&rope, r"END_MARKER$", true).unwrap();
        assert_eq!(end_hits.len(), 1);

        let false_end_hits = SearchEngine::search_regex(&rope, r"delta$", true).unwrap();
        assert_eq!(false_end_hits.len(), 0);

        // Multiline `(?m)^` and `(?m)$` and word boundaries `\b` across all windows.
        let ml_start = SearchEngine::search_regex(&rope, r"(?m)^alpha", true).unwrap();
        assert_eq!(ml_start.len(), repeat_count);

        let ml_end = SearchEngine::search_regex(&rope, r"(?m)delta$", true).unwrap();
        assert_eq!(ml_end.len(), repeat_count);

        let word_hits = SearchEngine::search_regex(&rope, r"\bgamma\b", true).unwrap();
        assert_eq!(word_hits.len(), repeat_count);
    }

    #[test]
    fn test_streaming_regex_zero_length_and_large_span_parity() {
        let mut text = String::new();
        for i in 0..2_000 {
            text.push_str(&format!("line_{i:04}: aba\n"));
        }
        let rope = Rope::from_str(&text);

        // Compare streaming results directly against full-text regex::Regex::find_iter.
        for pattern in [r"^", r"(?m)^", r"(?m)$", r"$", r"a*", r"\baba\b"] {
            let re = RegexBuilder::new(pattern).build().unwrap();
            let expected: Vec<(usize, usize, String)> = re
                .find_iter(&text)
                .map(|m| {
                    (
                        rope.byte_to_char(m.start()),
                        rope.byte_to_char(m.end()),
                        m.as_str().to_string(),
                    )
                })
                .collect();
            let got: Vec<(usize, usize, String)> = SearchEngine::search_regex(&rope, pattern, true)
                .unwrap()
                .into_iter()
                .map(|m| (m.start_char, m.end_char, m.matched_text))
                .collect();
            assert_eq!(got, expected, "mismatch for pattern {pattern}");
        }

        // Single huge word spanning > 64KB streaming window.
        let huge_word = format!("{} {}", "w".repeat(90_000), "tail");
        let huge_rope = Rope::from_str(&huge_word);
        let word_matches = SearchEngine::search_regex(&huge_rope, r"\w+", true).unwrap();
        assert_eq!(word_matches.len(), 2);
        assert_eq!(
            word_matches[0].end_char - word_matches[0].start_char,
            90_000
        );
        assert_eq!(word_matches[1].matched_text, "tail");
    }

    #[test]
    fn test_streaming_multi_mb_buffer_search() {
        // >2 MB buffer verifying bounded streaming search over hundreds of chunks.
        let chunk = "0123456789abcdef_NEEDLE_ghijklmnop\n".repeat(1000);
        let mut builder = ropey::RopeBuilder::new();
        for _ in 0..64 {
            builder.append(&chunk);
        }
        let rope = builder.finish();
        assert!(rope.len_bytes() > 2 * 1024 * 1024);

        let plain_hits = SearchEngine::search_plain(&rope, "needle", false);
        assert_eq!(plain_hits.len(), 64_000);

        let regex_hits = SearchEngine::search_regex(&rope, r"_NEEDLE_", true).unwrap();
        assert_eq!(regex_hits.len(), 64_000);
    }

    #[test]
    fn test_streaming_utf8_char_boundary_at_mid_window() {
        assert_eq!(pick_regex_core_end("🦀a", 0), 4);
        assert!(pick_regex_core_end(&"🦀".repeat(25_000), 0) > 0);

        for pad in [32_765usize, 32_766, 32_767] {
            let text = format!("{}🦀{}", "a".repeat(pad), "a".repeat(50_000));
            let rope = Rope::from_str(&text);
            assert!(rope.chunks().count() > 1);

            let plain_cs = SearchEngine::search_plain(&rope, "🦀", true);
            assert_eq!(plain_cs.len(), 1, "pad={pad}");
            assert_eq!(plain_cs[0].start_char, pad);
            assert_eq!(plain_cs[0].end_char, pad + 1);
            assert_eq!(plain_cs[0].matched_text, "🦀");

            let plain_ci = SearchEngine::search_plain(&rope, "A🦀A", false);
            assert_eq!(plain_ci.len(), 1, "pad={pad}");
            assert_eq!(plain_ci[0].start_char, pad - 1);
            assert_eq!(plain_ci[0].end_char, pad + 2);
            assert_eq!(plain_ci[0].matched_text, "a🦀a");

            for pattern in [r"🦀", r"a+🦀a+", r"\w+", r"\w+\B"] {
                let re = RegexBuilder::new(pattern).build().unwrap();
                let expected: Vec<(usize, usize)> = re
                    .find_iter(&text)
                    .map(|m| (rope.byte_to_char(m.start()), rope.byte_to_char(m.end())))
                    .collect();
                let got: Vec<(usize, usize)> = SearchEngine::search_regex(&rope, pattern, true)
                    .unwrap()
                    .into_iter()
                    .map(|m| (m.start_char, m.end_char))
                    .collect();
                assert_eq!(got, expected, "pad={pad}, pattern={pattern}");
            }
        }

        let all_crabs = "🦀".repeat(25_000);
        let crab_rope = Rope::from_str(&all_crabs);
        assert_eq!(
            SearchEngine::search_plain(&crab_rope, "🦀🦀", true).len(),
            12_500
        );
        assert_eq!(
            SearchEngine::search_regex(&crab_rope, r"🦀+", true)
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn test_streaming_regex_boundary_assertion_no_truncation() {
        // 75,001 chars -> `\w+\B` matches the first 75,000 chars as a single span across window boundary.
        let full_text = format!("{}b", "a".repeat(75_000));
        let full_rope = Rope::from_str(&full_text);
        let full_hits = SearchEngine::search_regex(&full_rope, r"\w+\B", true).unwrap();
        assert_eq!(full_hits.len(), 1);
        assert_eq!(full_hits[0].start_char, 0);
        assert_eq!(full_hits[0].end_char, 75_000);

        // Exact 75,000 chars -> must match full-text `regex::Regex::find_iter` without splitting.
        let text_75k = "a".repeat(75_000);
        let rope_75k = Rope::from_str(&text_75k);
        let re_wb = RegexBuilder::new(r"\w+\B").build().unwrap();
        let expected_75k: Vec<(usize, usize)> = re_wb
            .find_iter(&text_75k)
            .map(|m| {
                (
                    rope_75k.byte_to_char(m.start()),
                    rope_75k.byte_to_char(m.end()),
                )
            })
            .collect();
        let got_75k: Vec<(usize, usize)> = SearchEngine::search_regex(&rope_75k, r"\w+\B", true)
            .unwrap()
            .into_iter()
            .map(|m| (m.start_char, m.end_char))
            .collect();
        assert_eq!(got_75k, expected_75k);
        assert_eq!(got_75k, vec![(0, 74_999)]);

        // 4-byte UTF-8 word chars (`𐐷`) and `"🦀"` non-word delimiters across 64KB+ boundaries.
        let cases = [
            ("𐐷".repeat(20_000), r"\w+\B"),
            (
                format!("{}🦀{}", "a".repeat(75_000), "🦀".repeat(100)),
                r"\w+\B",
            ),
            (
                format!("{}🦀{}", "a".repeat(75_000), "🦀".repeat(100)),
                r".+\B",
            ),
            (
                format!(
                    "{}🦀{}🦀{}",
                    "a".repeat(73_727),
                    "𐐷".repeat(20_000),
                    "b".repeat(10_000)
                ),
                r"\w+\B",
            ),
            (
                format!(
                    "{}🦀{}🦀{}",
                    "a".repeat(73_727),
                    "𐐷".repeat(20_000),
                    "b".repeat(10_000)
                ),
                r"[^🦀]+",
            ),
        ];

        for (case_text, pattern) in cases {
            let rope = Rope::from_str(&case_text);
            let re = RegexBuilder::new(pattern).build().unwrap();
            let expected: Vec<(usize, usize)> = re
                .find_iter(&case_text)
                .map(|m| (rope.byte_to_char(m.start()), rope.byte_to_char(m.end())))
                .collect();
            let got: Vec<(usize, usize)> = SearchEngine::search_regex(&rope, pattern, true)
                .unwrap()
                .into_iter()
                .map(|m| (m.start_char, m.end_char))
                .collect();
            assert_eq!(got, expected, "pattern={pattern}");
        }
    }

    #[test]
    fn test_search_cancellation_watchdog() {
        let rope = Rope::from_str(&"hello world\n".repeat(10_000));
        let cancel = Arc::new(AtomicBool::new(true));
        let opts = SearchOptions::new(true).with_cancel(Arc::clone(&cancel));

        assert_eq!(
            SearchEngine::search_plain_with_options(&rope, "hello", &opts),
            Err(OxideError::SearchCancelled)
        );
        assert_eq!(
            SearchEngine::search_plain_multi(&rope, &["hello", "world"], &opts),
            Err(OxideError::SearchCancelled)
        );
        assert_eq!(
            SearchEngine::search_regex_with_options(&rope, r"hello\s+\w+", &opts),
            Err(OxideError::SearchCancelled)
        );

        cancel.store(false, Ordering::Relaxed);
        let matches = SearchEngine::search_plain_with_options(&rope, "hello", &opts).unwrap();
        assert_eq!(matches.len(), 10_000);
    }

    #[test]
    fn test_search_timeout_watchdog() {
        let rope = Rope::from_str(&"alpha beta gamma\n".repeat(5_000));
        let opts = SearchOptions::new(false).with_timeout_ms(0);

        assert_eq!(
            SearchEngine::search_plain_with_options(&rope, "beta", &opts),
            Err(OxideError::SearchTimeout { limit_ms: 0 })
        );
        assert_eq!(
            SearchEngine::search_plain_multi(&rope, &["alpha", "gamma"], &opts),
            Err(OxideError::SearchTimeout { limit_ms: 0 })
        );
        assert_eq!(
            SearchEngine::search_regex_with_options(&rope, r"beta", &opts),
            Err(OxideError::SearchTimeout { limit_ms: 0 })
        );

        // Empty queries return immediately without tripping the watchdog.
        assert_eq!(
            SearchEngine::search_plain_with_options(&rope, "", &opts),
            Ok(Vec::new())
        );
        assert_eq!(
            SearchEngine::search_plain_multi(&rope, &["", ""], &opts),
            Ok(Vec::new())
        );
        assert_eq!(
            SearchEngine::search_regex_with_options(&rope, "", &opts),
            Ok(Vec::new())
        );
    }

    #[test]
    fn test_search_plain_multi_across_window_boundaries() {
        let text = format!(
            "{}BOUNDARY_TOKEN{}SECOND_NEEDLE{}boundary_token second_needle",
            ".".repeat(65_530),
            ".".repeat(65_520),
            ".".repeat(20_000),
        );
        let rope = Rope::from_str(&text);
        assert!(rope.len_bytes() > 150_000);
        assert!(rope.chunks().count() > 50);

        let cs_hits = SearchEngine::search_plain_multi(
            &rope,
            &["", "BOUNDARY_TOKEN", "SECOND_NEEDLE", ""],
            &SearchOptions::new(true),
        )
        .unwrap();
        assert_eq!(cs_hits.len(), 2);
        assert_eq!(cs_hits[0].start_char, 65_530);
        assert_eq!(cs_hits[0].end_char, 65_544);
        assert_eq!(cs_hits[0].matched_text, "BOUNDARY_TOKEN");
        assert_eq!(cs_hits[1].start_char, 131_064);
        assert_eq!(cs_hits[1].end_char, 131_077);
        assert_eq!(cs_hits[1].matched_text, "SECOND_NEEDLE");

        let ci_hits = SearchEngine::search_plain_multi(
            &rope,
            &["", "boundary_token", "second_needle"],
            &SearchOptions::new(false),
        )
        .unwrap();
        assert_eq!(ci_hits.len(), 4);
        assert_eq!(
            ci_hits
                .iter()
                .map(|m| (m.start_char, m.end_char, m.matched_text.as_str()))
                .collect::<Vec<_>>(),
            vec![
                (65_530, 65_544, "BOUNDARY_TOKEN"),
                (131_064, 131_077, "SECOND_NEEDLE"),
                (151_077, 151_091, "boundary_token"),
                (151_092, 151_105, "second_needle"),
            ]
        );
        for pair in ci_hits.windows(2) {
            assert!(pair[0].end_char <= pair[1].start_char);
        }
    }

    #[test]
    fn test_hybrid_ascii_unicode_i_dot_fast_path() {
        let text = format!("{}İx{}X_TAIL", "a".repeat(70_000), "b".repeat(70_000));
        let rope = Rope::from_str(&text);
        assert!(rope.chunks().count() > 50);

        let ci_opts = SearchOptions::new(false);

        let x_hits = SearchEngine::search_plain_with_options(&rope, "x", &ci_opts).unwrap();
        assert_eq!(x_hits.len(), 2);
        assert_eq!((x_hits[0].start_char, x_hits[0].end_char), (70_001, 70_002));
        assert_eq!(x_hits[0].matched_text, "x");
        assert_eq!(
            (x_hits[1].start_char, x_hits[1].end_char),
            (140_002, 140_003)
        );
        assert_eq!(x_hits[1].matched_text, "X");

        let i_hits = SearchEngine::search_plain_with_options(&rope, "i", &ci_opts).unwrap();
        assert_eq!(i_hits.len(), 2);
        assert_eq!((i_hits[0].start_char, i_hits[0].end_char), (70_000, 70_001));
        assert_eq!(i_hits[0].matched_text, "İ");
        assert_eq!(
            (i_hits[1].start_char, i_hits[1].end_char),
            (140_006, 140_007)
        );
        assert_eq!(i_hits[1].matched_text, "I");

        for query in ["İx", "i\u{0307}x"] {
            let hits = SearchEngine::search_plain_with_options(&rope, query, &ci_opts).unwrap();
            assert_eq!(hits.len(), 1, "query={query:?}");
            assert_eq!((hits[0].start_char, hits[0].end_char), (70_000, 70_002));
            assert_eq!(hits[0].matched_text, "İx");
        }

        let multi_hits =
            SearchEngine::search_plain_multi(&rope, &["İx", "x_tail"], &ci_opts).unwrap();
        assert_eq!(multi_hits.len(), 2);
        assert_eq!(
            (
                multi_hits[0].start_char,
                multi_hits[0].end_char,
                multi_hits[0].matched_text.as_str()
            ),
            (70_000, 70_002, "İx")
        );
        assert_eq!(
            (
                multi_hits[1].start_char,
                multi_hits[1].end_char,
                multi_hits[1].matched_text.as_str()
            ),
            (140_002, 140_008, "X_TAIL")
        );
    }

    #[test]
    fn test_search_max_matches_cap_and_default() {
        assert_eq!(
            SearchOptions::default().max_matches,
            Some(DEFAULT_MAX_MATCHES)
        );
        assert_eq!(
            SearchOptions::new(true).max_matches,
            Some(DEFAULT_MAX_MATCHES)
        );

        // Single-chunk buffer
        let small_rope = Rope::from_str(&"foo bar ".repeat(50));
        let cap_zero = SearchOptions::new(true).with_max_matches(Some(0));
        assert!(
            SearchEngine::search_plain_with_options(&small_rope, "foo", &cap_zero)
                .unwrap()
                .is_empty()
        );
        assert!(
            SearchEngine::search_plain_multi(&small_rope, &["foo", "bar"], &cap_zero)
                .unwrap()
                .is_empty()
        );
        assert!(
            SearchEngine::search_regex_with_options(&small_rope, r"foo", &cap_zero)
                .unwrap()
                .is_empty()
        );
        assert!(
            SearchEngine::search_regex_with_options(&small_rope, r"[invalid", &cap_zero).is_err()
        );

        let cap_five = SearchOptions::new(true).with_max_matches(Some(5));
        assert_eq!(
            SearchEngine::search_plain_with_options(&small_rope, "foo", &cap_five)
                .unwrap()
                .len(),
            5
        );
        assert_eq!(
            SearchEngine::search_plain_multi(&small_rope, &["foo", "bar"], &cap_five)
                .unwrap()
                .len(),
            5
        );
        assert_eq!(
            SearchEngine::search_regex_with_options(&small_rope, r"foo", &cap_five)
                .unwrap()
                .len(),
            5
        );

        // Multi-chunk streaming (>100KB) including Unicode CI path
        let large_text = format!("{}İx ", "hit ".repeat(25_000));
        let large_rope = Rope::from_str(&large_text);
        assert!(large_rope.len_bytes() > 90_000);
        let cap_seven = SearchOptions::new(false).with_max_matches(Some(7));
        assert_eq!(
            SearchEngine::search_plain_with_options(&large_rope, "hit", &cap_seven)
                .unwrap()
                .len(),
            7
        );
        assert_eq!(
            SearchEngine::search_plain_multi(&large_rope, &["hit", "i\u{0307}x"], &cap_seven)
                .unwrap()
                .len(),
            7
        );
        assert_eq!(
            SearchEngine::search_regex_with_options(&large_rope, r"hit", &cap_seven)
                .unwrap()
                .len(),
            7
        );

        let unlimited = SearchOptions::new(true).with_max_matches(None);
        assert_eq!(
            SearchEngine::search_plain_with_options(&small_rope, "foo", &unlimited)
                .unwrap()
                .len(),
            50
        );
    }
}
