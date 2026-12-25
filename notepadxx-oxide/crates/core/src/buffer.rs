use crate::cursor::{CursorPosition, Selection, SelectionSet};
use crate::error::OxideError;
use crate::search::{SearchEngine, SearchMatch};
use ropey::{Rope, RopeBuilder, RopeSlice};
use serde::{Deserialize, Serialize};
use std::borrow::Cow;
use std::cell::Cell;
use std::collections::VecDeque;
use std::io::{self, Read};
use std::ops::Range;

const FNV1A_OFFSET_BASIS: u32 = 0x811c_9dc5;
const FNV1A_PRIME: u32 = 0x0100_0193;
const STREAM_READER_CHUNK_BYTES: usize = 64 * 1024;
/// Default maximum total byte budget retained across undo or redo history (64 MiB).
pub const DEFAULT_MAX_HISTORY_BYTES: usize = 64 * 1024 * 1024;

/// Line ending style detected in or preserved by a buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum LineEnding {
    #[default]
    Lf,
    Crlf,
}

impl LineEnding {
    /// Returns the literal line separator sequence (`"\n"` or `"\r\n"`).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Lf => "\n",
            Self::Crlf => "\r\n",
        }
    }
}

/// Detects the buffer line ending from a string slice, defaulting to `Lf` unless `\r\n` is present.
pub fn detect_line_ending(text: &str) -> LineEnding {
    if text.contains("\r\n") {
        LineEnding::Crlf
    } else {
        LineEnding::Lf
    }
}

/// Detects the buffer line ending across `ropey::Rope` chunks without full-buffer allocation.
fn detect_rope_line_ending(rope: &Rope) -> LineEnding {
    let mut prev_ended_with_cr = false;
    for chunk in rope.chunks() {
        if prev_ended_with_cr && chunk.starts_with('\n') {
            return LineEnding::Crlf;
        }
        if chunk.contains("\r\n") {
            return LineEnding::Crlf;
        }
        prev_ended_with_cr = chunk.ends_with('\r');
    }
    LineEnding::Lf
}

fn is_line_break_char(c: char) -> bool {
    matches!(
        c,
        '\n' | '\r' | '\u{000B}' | '\u{000C}' | '\u{0085}' | '\u{2028}' | '\u{2029}'
    )
}

fn line_ending_char_len(line: RopeSlice<'_>) -> usize {
    let len = line.len_chars();
    if len >= 2 && line.char(len - 2) == '\r' && line.char(len - 1) == '\n' {
        2
    } else if len >= 1 && is_line_break_char(line.char(len - 1)) {
        1
    } else {
        0
    }
}

fn char_changes_case(c: char, uppercase: bool) -> bool {
    if c.is_ascii() {
        if uppercase {
            c.is_ascii_lowercase()
        } else {
            c.is_ascii_uppercase()
        }
    } else if uppercase {
        let mut iter = c.to_uppercase();
        iter.next() != Some(c) || iter.next().is_some()
    } else {
        let mut iter = c.to_lowercase();
        iter.next() != Some(c) || iter.next().is_some()
    }
}

fn fnv1a_update_str(mut hash: u32, text: &str) -> u32 {
    for code_unit in text.encode_utf16() {
        hash ^= u32::from(code_unit);
        hash = hash.wrapping_mul(FNV1A_PRIME);
    }
    hash
}

/// Computes a 32-bit FNV-1a hash over UTF-16 code units, matching TypeScript `fnv1a()`.
pub fn fnv1a(text: &str) -> String {
    let hash = fnv1a_update_str(FNV1A_OFFSET_BASIS, text);
    format!("{hash:08x}")
}

fn fnv1a_rope_u32(rope: &Rope) -> u32 {
    let mut hash = FNV1A_OFFSET_BASIS;
    for chunk in rope.chunks() {
        hash = fnv1a_update_str(hash, chunk);
    }
    hash
}

/// Streaming 32-bit FNV-1a hash over a `ropey::Rope` with zero heap allocation.
pub fn fnv1a_rope(rope: &Rope) -> String {
    let hash = fnv1a_rope_u32(rope);
    format!("{hash:08x}")
}

/// An atomic edit operation recorded in transaction history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum EditOp {
    Insert {
        char_idx: usize,
        text: String,
    },
    Delete {
        char_idx: usize,
        deleted_text: String,
    },
}

/// A transaction consisting of one or more edit operations.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transaction {
    pub ops: Vec<EditOp>,
}

fn transaction_bytes(tx: &Transaction) -> usize {
    tx.ops
        .iter()
        .fold(std::mem::size_of::<Transaction>(), |acc, op| {
            let payload = match op {
                EditOp::Insert { text, .. } => text.len(),
                EditOp::Delete { deleted_text, .. } => deleted_text.len(),
            };
            acc.saturating_add(std::mem::size_of::<EditOp>())
                .saturating_add(payload)
        })
}

/// High-performance, low-memory Rope-backed text buffer with undo/redo, dirty hashing, and search.
#[derive(Debug, Clone)]
pub struct OxideBuffer {
    rope: Rope,
    undo_stack: VecDeque<Transaction>,
    redo_stack: VecDeque<Transaction>,
    max_history: usize,
    max_history_bytes: usize,
    undo_bytes: usize,
    redo_bytes: usize,
    saved_content_hash: Option<String>,
    cached_hash: Cell<Option<u32>>,
}

impl Default for OxideBuffer {
    fn default() -> Self {
        Self::new()
    }
}

impl OxideBuffer {
    /// Create a new empty `OxideBuffer`.
    pub fn new() -> Self {
        Self::from_rope(Rope::new())
    }

    /// Create an `OxideBuffer` initialized from a string slice.
    #[allow(clippy::should_implement_trait)]
    pub fn from_str(initial_text: &str) -> Self {
        Self::from_rope(Rope::from_str(initial_text))
    }

    /// Build an `OxideBuffer` incrementally from UTF-8 string chunks without full-file concatenation.
    pub fn from_utf8_chunks<'a, I>(chunks: I) -> Self
    where
        I: IntoIterator<Item = &'a str>,
    {
        let mut builder = RopeBuilder::new();
        for chunk in chunks {
            builder.append(chunk);
        }
        Self::from_rope(builder.finish())
    }

    /// Stream UTF-8 bytes from a reader in 64 KB chunks into `ropey::RopeBuilder`.
    pub fn from_reader<R: Read>(mut reader: R) -> io::Result<Self> {
        let mut builder = RopeBuilder::new();
        let mut buf = vec![0u8; STREAM_READER_CHUNK_BYTES];
        let mut pending_len = 0usize;

        loop {
            let read_len = match reader.read(&mut buf[pending_len..]) {
                Ok(0) => break,
                Ok(n) => n,
                Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
                Err(err) => return Err(err),
            };

            let total = pending_len + read_len;
            match std::str::from_utf8(&buf[..total]) {
                Ok(valid) => {
                    builder.append(valid);
                    pending_len = 0;
                }
                Err(err) => {
                    let valid_up_to = err.valid_up_to();
                    if valid_up_to > 0 {
                        let valid =
                            std::str::from_utf8(&buf[..valid_up_to]).map_err(|utf8_err| {
                                io::Error::new(io::ErrorKind::InvalidData, utf8_err)
                            })?;
                        builder.append(valid);
                    }
                    if err.error_len().is_some() {
                        return Err(io::Error::new(io::ErrorKind::InvalidData, err));
                    }
                    // Carry incomplete multi-byte UTF-8 suffix (<= 3 bytes) to the next read.
                    buf.copy_within(valid_up_to..total, 0);
                    pending_len = total - valid_up_to;
                }
            }
        }

        if pending_len > 0 {
            if let Err(err) = std::str::from_utf8(&buf[..pending_len]) {
                return Err(io::Error::new(io::ErrorKind::InvalidData, err));
            }
        }

        Ok(Self::from_rope(builder.finish()))
    }

    fn from_rope(rope: Rope) -> Self {
        Self {
            rope,
            undo_stack: VecDeque::new(),
            redo_stack: VecDeque::new(),
            max_history: 1000,
            max_history_bytes: DEFAULT_MAX_HISTORY_BYTES,
            undo_bytes: 0,
            redo_bytes: 0,
            saved_content_hash: None,
            cached_hash: Cell::new(None),
        }
    }

    /// Insert text at the specified 0-indexed character offset.
    pub fn insert(&mut self, char_idx: usize, text: &str) -> Result<(), OxideError> {
        let total_chars = self.rope.len_chars();
        if char_idx > total_chars {
            return Err(OxideError::CharIndexOutOfBounds(char_idx, total_chars));
        }

        if text.is_empty() {
            return Ok(());
        }

        self.rope.insert(char_idx, text);
        self.cached_hash.set(None);

        let tx = Transaction {
            ops: vec![EditOp::Insert {
                char_idx,
                text: text.to_string(),
            }],
        };
        self.push_undo(tx);
        self.clear_redo();

        Ok(())
    }

    /// Delete text in the specified character range `start..end`.
    pub fn delete(&mut self, range: Range<usize>) -> Result<(), OxideError> {
        let total_chars = self.rope.len_chars();
        if range.start > range.end || range.end > total_chars {
            return Err(OxideError::InvalidRange(
                range.start,
                range.end,
                total_chars,
            ));
        }

        if range.start == range.end {
            return Ok(());
        }

        let deleted_text = self.rope.slice(range.clone()).to_string();
        self.rope.remove(range.clone());
        self.cached_hash.set(None);

        let tx = Transaction {
            ops: vec![EditOp::Delete {
                char_idx: range.start,
                deleted_text,
            }],
        };
        self.push_undo(tx);
        self.clear_redo();

        Ok(())
    }

    /// Slice a range of characters from the buffer.
    pub fn slice(&self, range: Range<usize>) -> Result<String, OxideError> {
        let total_chars = self.rope.len_chars();
        if range.start > range.end || range.end > total_chars {
            return Err(OxideError::InvalidRange(
                range.start,
                range.end,
                total_chars,
            ));
        }

        Ok(self.rope.slice(range).to_string())
    }

    /// Total number of characters in the buffer.
    pub fn len_chars(&self) -> usize {
        self.rope.len_chars()
    }

    /// Total number of UTF-8 bytes in the buffer.
    pub fn len_bytes(&self) -> usize {
        self.rope.len_bytes()
    }

    /// Total number of lines in the buffer.
    pub fn len_lines(&self) -> usize {
        self.rope.len_lines()
    }

    /// Detects the predominant line ending in the buffer (`Crlf` if any `\r\n` exists, else `Lf`).
    pub fn line_ending(&self) -> LineEnding {
        detect_rope_line_ending(&self.rope)
    }

    /// Computes the current 32-bit FNV-1a hash over UTF-16 code units without concatenating the rope.
    pub fn compute_hash(&self) -> String {
        let hash = if let Some(h) = self.cached_hash.get() {
            h
        } else {
            let h = fnv1a_rope_u32(&self.rope);
            self.cached_hash.set(Some(h));
            h
        };
        format!("{hash:08x}")
    }

    /// Records the current content hash as the saved baseline and returns it.
    pub fn mark_saved(&mut self) -> String {
        let hash = self.compute_hash();
        self.saved_content_hash = Some(hash.clone());
        hash
    }

    /// Sets or clears the stored saved-content baseline hash.
    pub fn set_saved_hash(&mut self, hash: Option<String>) {
        self.saved_content_hash = hash;
    }

    /// Returns the stored saved-content baseline hash, if present.
    pub fn saved_hash(&self) -> Option<&str> {
        self.saved_content_hash.as_deref()
    }

    /// Returns `true` when a saved baseline hash is set and differs from the current buffer hash.
    pub fn is_dirty(&self) -> bool {
        self.is_dirty_against(self.saved_content_hash.as_deref())
    }

    /// Compares the current buffer hash against an external saved baseline hash (`None` => clean).
    pub fn is_dirty_against(&self, saved_hash: Option<&str>) -> bool {
        match saved_hash {
            None => false,
            Some(saved) => self.compute_hash() != saved,
        }
    }

    /// Converts a 0-indexed line index to its starting character index.
    pub fn line_to_char(&self, line_idx: usize) -> Result<usize, OxideError> {
        let lines = self.rope.len_lines();
        if line_idx >= lines {
            return Err(OxideError::LineIndexOutOfBounds(line_idx, lines));
        }
        Ok(self.rope.line_to_char(line_idx))
    }

    /// Converts a 0-indexed character index to its containing line index.
    pub fn char_to_line(&self, char_idx: usize) -> Result<usize, OxideError> {
        let total_chars = self.rope.len_chars();
        if char_idx > total_chars {
            return Err(OxideError::CharIndexOutOfBounds(char_idx, total_chars));
        }
        Ok(self.rope.char_to_line(char_idx))
    }

    /// Returns the text content of a 0-indexed line.
    pub fn line(&self, line_idx: usize) -> Result<String, OxideError> {
        let lines = self.rope.len_lines();
        if line_idx >= lines {
            return Err(OxideError::LineIndexOutOfBounds(line_idx, lines));
        }
        Ok(self.rope.line(line_idx).to_string())
    }

    /// Access reference to the underlying `Rope`.
    pub fn rope(&self) -> &Rope {
        &self.rope
    }

    /// Convert entire buffer content to a `String`.
    #[allow(clippy::inherent_to_string)]
    pub fn to_string(&self) -> String {
        self.rope.to_string()
    }

    /// Undo the most recent transaction. Returns `true` if an action was undone.
    pub fn undo(&mut self) -> Result<bool, OxideError> {
        let Some(tx) = self.undo_stack.pop_back() else {
            return Ok(false);
        };
        self.undo_bytes = self.undo_bytes.saturating_sub(transaction_bytes(&tx));
        let inverted = self.apply_inverted_transaction(tx);
        self.push_redo(inverted);
        Ok(true)
    }

    /// Redo the most recently undone transaction. Returns `true` if an action was redone.
    pub fn redo(&mut self) -> Result<bool, OxideError> {
        let Some(tx) = self.redo_stack.pop_back() else {
            return Ok(false);
        };
        self.redo_bytes = self.redo_bytes.saturating_sub(transaction_bytes(&tx));
        let inverted = self.apply_inverted_transaction(tx);
        self.push_undo(inverted);
        Ok(true)
    }

    fn apply_inverted_transaction(&mut self, tx: Transaction) -> Transaction {
        let mut inverted_ops = Vec::with_capacity(tx.ops.len());
        for op in tx.ops.iter().rev() {
            match op {
                EditOp::Insert { char_idx, text } => {
                    let len = text.chars().count();
                    let range = *char_idx..(*char_idx + len);
                    let deleted = self.rope.slice(range.clone()).to_string();
                    self.rope.remove(range);
                    inverted_ops.push(EditOp::Delete {
                        char_idx: *char_idx,
                        deleted_text: deleted,
                    });
                }
                EditOp::Delete {
                    char_idx,
                    deleted_text,
                } => {
                    self.rope.insert(*char_idx, deleted_text);
                    inverted_ops.push(EditOp::Insert {
                        char_idx: *char_idx,
                        text: deleted_text.clone(),
                    });
                }
            }
        }
        if !inverted_ops.is_empty() {
            self.cached_hash.set(None);
        }
        Transaction { ops: inverted_ops }
    }

    /// Trims leading and/or trailing whitespace on each line while preserving `\r\n` / `\n` endings.
    pub fn trim_lines(&mut self, leading: bool, trailing: bool) -> Result<(), OxideError> {
        if (!leading && !trailing) || self.rope.len_chars() == 0 {
            return Ok(());
        }

        let mut deletions: Vec<Range<usize>> = Vec::new();
        let mut line_start_char = 0usize;

        for line in self.rope.lines() {
            let line_len = line.len_chars();
            let ending_len = line_ending_char_len(line);
            let body_len = line_len - ending_len;

            if body_len > 0 {
                let body = line.slice(..body_len);
                let leading_ws = if leading {
                    body.chars().take_while(|c| c.is_whitespace()).count()
                } else {
                    0
                };

                if leading_ws > 0 {
                    deletions.push(line_start_char..(line_start_char + leading_ws));
                }

                if trailing && leading_ws < body_len {
                    let trailing_ws = body
                        .chars_at(body_len)
                        .reversed()
                        .take_while(|c| c.is_whitespace())
                        .count();
                    if trailing_ws > 0 {
                        let trim_start = line_start_char + body_len - trailing_ws;
                        deletions.push(trim_start..(line_start_char + body_len));
                    }
                }
            }

            line_start_char += line_len;
        }

        if deletions.is_empty() {
            return Ok(());
        }

        let mut ops = Vec::with_capacity(deletions.len());
        for range in deletions.into_iter().rev() {
            let deleted_text = self.rope.slice(range.clone()).to_string();
            self.rope.remove(range.clone());
            ops.push(EditOp::Delete {
                char_idx: range.start,
                deleted_text,
            });
        }

        self.cached_hash.set(None);
        self.push_undo(Transaction { ops });
        self.clear_redo();
        Ok(())
    }

    /// Converts the buffer to uppercase or lowercase while preserving line endings.
    pub fn transform_case(&mut self, uppercase: bool) -> Result<(), OxideError> {
        if self.rope.len_chars() == 0 {
            return Ok(());
        }

        let mut edits: Vec<(Range<usize>, String)> = Vec::new();
        let mut line_start_char = 0usize;

        for line in self.rope.lines() {
            let line_len = line.len_chars();
            if line_len > 0
                && line
                    .chunks()
                    .any(|chunk| chunk.chars().any(|c| char_changes_case(c, uppercase)))
            {
                let old_line: Cow<'_, str> = match line.as_str() {
                    Some(s) => Cow::Borrowed(s),
                    None => Cow::Owned(line.to_string()),
                };
                let new_line = if uppercase {
                    old_line.to_uppercase()
                } else {
                    old_line.to_lowercase()
                };

                if new_line != old_line.as_ref() {
                    let mut prefix_chars = 0usize;
                    let mut prefix_bytes = 0usize;
                    for (a, b) in old_line.chars().zip(new_line.chars()) {
                        if a != b {
                            break;
                        }
                        prefix_chars += 1;
                        prefix_bytes += a.len_utf8();
                    }

                    let old_rest = &old_line[prefix_bytes..];
                    let new_rest = &new_line[prefix_bytes..];
                    let mut suffix_chars = 0usize;
                    let mut suffix_bytes = 0usize;
                    for (a, b) in old_rest.chars().rev().zip(new_rest.chars().rev()) {
                        if a != b {
                            break;
                        }
                        suffix_chars += 1;
                        suffix_bytes += a.len_utf8();
                    }

                    let span_start = line_start_char + prefix_chars;
                    let span_end = line_start_char + line_len - suffix_chars;
                    let replacement = new_rest[..new_rest.len() - suffix_bytes].to_string();
                    if span_start < span_end || !replacement.is_empty() {
                        edits.push((span_start..span_end, replacement));
                    }
                }
            }

            line_start_char += line_len;
        }

        if edits.is_empty() {
            return Ok(());
        }

        let mut ops = Vec::with_capacity(edits.len() * 2);
        for (range, replacement) in edits.into_iter().rev() {
            if range.start < range.end {
                let deleted_text = self.rope.slice(range.clone()).to_string();
                self.rope.remove(range.clone());
                ops.push(EditOp::Delete {
                    char_idx: range.start,
                    deleted_text,
                });
            }
            if !replacement.is_empty() {
                self.rope.insert(range.start, &replacement);
                ops.push(EditOp::Insert {
                    char_idx: range.start,
                    text: replacement,
                });
            }
        }

        self.cached_hash.set(None);
        self.push_undo(Transaction { ops });
        self.clear_redo();
        Ok(())
    }

    /// Sorts lines alphabetically (ascending or descending) while preserving `\r\n` vs `\n` and trailing newline.
    pub fn sort_lines(&mut self, descending: bool) -> Result<(), OxideError> {
        let total_chars = self.rope.len_chars();
        if total_chars == 0 {
            return Ok(());
        }

        let has_trailing_newline = is_line_break_char(self.rope.char(total_chars - 1));
        let mut line_spans: Vec<(usize, usize, usize)> = Vec::with_capacity(self.rope.len_lines());
        let mut char_offset = 0usize;
        for line in self.rope.lines() {
            let full_len = line.len_chars();
            let ending_len = line_ending_char_len(line);
            line_spans.push((char_offset, full_len - ending_len, full_len));
            char_offset += full_len;
        }

        if has_trailing_newline
            && line_spans.len() > 1
            && line_spans
                .last()
                .is_some_and(|&(_, _, full_len)| full_len == 0)
        {
            line_spans.pop();
        }

        let n = line_spans.len();
        if n <= 1 {
            return Ok(());
        }

        let mut order: Vec<usize> = (0..n).collect();
        order.sort_by(|&a, &b| {
            let (a_start, a_body_len, _) = line_spans[a];
            let (b_start, b_body_len, _) = line_spans[b];
            let slice_a = self.rope.slice(a_start..(a_start + a_body_len));
            let slice_b = self.rope.slice(b_start..(b_start + b_body_len));
            if descending {
                slice_b.cmp(&slice_a)
            } else {
                slice_a.cmp(&slice_b)
            }
        });

        if order.iter().enumerate().all(|(idx, &orig)| idx == orig) {
            return Ok(());
        }

        let sep = self.line_ending().as_str();
        let mut builder = RopeBuilder::new();
        for (idx, &orig) in order.iter().enumerate() {
            if idx > 0 {
                builder.append(sep);
            }
            let (start, body_len, _) = line_spans[orig];
            for chunk in self.rope.slice(start..(start + body_len)).chunks() {
                builder.append(chunk);
            }
        }
        if has_trailing_newline {
            builder.append(sep);
        }
        let new_rope = builder.finish();

        let mut ops = Vec::new();
        let mut ops_bytes = std::mem::size_of::<Transaction>();
        let mut exceeded_budget = false;
        if self.max_history > 0 && self.max_history_bytes > 0 {
            for idx in (0..n).rev() {
                let orig = order[idx];
                let (old_start, old_body_len, old_full_len) = line_spans[idx];
                let (new_start, new_body_len, _) = line_spans[orig];
                let expected_sep = if idx + 1 < n || has_trailing_newline {
                    sep
                } else {
                    ""
                };

                let old_body = self.rope.slice(old_start..(old_start + old_body_len));
                let new_body = self.rope.slice(new_start..(new_start + new_body_len));
                let old_ending = self
                    .rope
                    .slice((old_start + old_body_len)..(old_start + old_full_len));

                if old_body == new_body && old_ending == expected_sep {
                    continue;
                }

                if old_full_len > 0 {
                    let deleted_text = self
                        .rope
                        .slice(old_start..(old_start + old_full_len))
                        .to_string();
                    ops_bytes = ops_bytes
                        .saturating_add(std::mem::size_of::<EditOp>())
                        .saturating_add(deleted_text.len());
                    if ops_bytes > self.max_history_bytes {
                        exceeded_budget = true;
                        break;
                    }
                    ops.push(EditOp::Delete {
                        char_idx: old_start,
                        deleted_text,
                    });
                }

                let new_line_bytes = new_body.len_bytes() + expected_sep.len();
                if new_line_bytes > 0 {
                    let mut text = String::with_capacity(new_line_bytes);
                    for chunk in new_body.chunks() {
                        text.push_str(chunk);
                    }
                    text.push_str(expected_sep);
                    ops_bytes = ops_bytes
                        .saturating_add(std::mem::size_of::<EditOp>())
                        .saturating_add(text.len());
                    if ops_bytes > self.max_history_bytes {
                        exceeded_budget = true;
                        break;
                    }
                    ops.push(EditOp::Insert {
                        char_idx: old_start,
                        text,
                    });
                }
            }
        }

        self.rope = new_rope;
        self.cached_hash.set(None);
        if exceeded_budget {
            self.undo_stack.clear();
            self.undo_bytes = 0;
        } else if !ops.is_empty() {
            self.push_undo(Transaction { ops });
        }
        self.clear_redo();
        Ok(())
    }

    /// Parses the buffer as JSON and reformats it with `indent` spaces (clamped to `0..=8`;
    /// `0` emits compact JSON).
    ///
    /// Returns `Ok(false)` without mutating history when already formatted identically,
    /// `Ok(true)` after recording a single atomic transaction, or `Err(OxideError::InvalidJson(_))`
    /// without touching the buffer or history.
    pub fn format_json(&mut self, indent: usize) -> Result<bool, OxideError> {
        let formatted = {
            let raw: Cow<'_, str> = match self.rope.slice(..).as_str() {
                Some(s) => Cow::Borrowed(s),
                None => Cow::Owned(self.rope.to_string()),
            };
            let value: serde_json::Value =
                serde_json::from_str(&raw).map_err(|e| OxideError::InvalidJson(e.to_string()))?;

            let clamped_indent = indent.min(8);
            let formatted = if clamped_indent == 0 {
                serde_json::to_string(&value).map_err(|e| OxideError::InvalidJson(e.to_string()))?
            } else {
                let spaces = [b' '; 8];
                let formatter =
                    serde_json::ser::PrettyFormatter::with_indent(&spaces[..clamped_indent]);
                let mut out = Vec::with_capacity(raw.len());
                let mut serializer = serde_json::Serializer::with_formatter(&mut out, formatter);
                value
                    .serialize(&mut serializer)
                    .map_err(|e| OxideError::InvalidJson(e.to_string()))?;
                String::from_utf8(out).map_err(|e| OxideError::InvalidJson(e.to_string()))?
            };

            if raw.as_ref() == formatted.as_str() {
                return Ok(false);
            }
            formatted
        };

        let old_chars = self.rope.len_chars();
        let mut prefix_chars = 0usize;
        let mut prefix_bytes = 0usize;
        for (a, b) in self.rope.chars().zip(formatted.chars()) {
            if a != b {
                break;
            }
            prefix_chars += 1;
            prefix_bytes += b.len_utf8();
        }

        let old_rem = old_chars - prefix_chars;
        let new_rest = &formatted[prefix_bytes..];
        let mut suffix_chars = 0usize;
        let mut suffix_bytes = 0usize;
        for (a, b) in self
            .rope
            .chars_at(old_chars)
            .reversed()
            .take(old_rem)
            .zip(new_rest.chars().rev())
        {
            if a != b {
                break;
            }
            suffix_chars += 1;
            suffix_bytes += b.len_utf8();
        }

        let delete_end = old_chars - suffix_chars;
        let insert_slice = &new_rest[..new_rest.len() - suffix_bytes];

        let mut ops = Vec::with_capacity(2);
        if prefix_chars < delete_end {
            let deleted_text = self.rope.slice(prefix_chars..delete_end).to_string();
            self.rope.remove(prefix_chars..delete_end);
            ops.push(EditOp::Delete {
                char_idx: prefix_chars,
                deleted_text,
            });
        }
        if !insert_slice.is_empty() {
            self.rope.insert(prefix_chars, insert_slice);
            ops.push(EditOp::Insert {
                char_idx: prefix_chars,
                text: insert_slice.to_string(),
            });
        }

        if !ops.is_empty() {
            self.cached_hash.set(None);
        }
        self.push_undo(Transaction { ops });
        self.clear_redo();
        Ok(true)
    }

    /// Replaces all selections in `selections` with `replacement` inside a single atomic transaction.
    ///
    /// Validates every selection range before mutating the buffer and returns the updated
    /// `SelectionSet` with each cursor placed at the end of its inserted replacement.
    pub fn apply_multi_cursor_replace(
        &mut self,
        selections: &SelectionSet,
        replacement: &str,
    ) -> Result<SelectionSet, OxideError> {
        let sels = selections.selections();
        if sels.is_empty() {
            return Ok(SelectionSet::new(Vec::new()));
        }

        let total_chars = self.rope.len_chars();
        let mut prev_end = 0usize;
        for sel in sels {
            let range = sel.char_range();
            if range.end > total_chars {
                return Err(if range.start == range.end {
                    OxideError::CharIndexOutOfBounds(range.start, total_chars)
                } else {
                    OxideError::InvalidRange(range.start, range.end, total_chars)
                });
            }
            if range.start < prev_end {
                return Err(OxideError::InvalidRange(
                    range.start,
                    range.end,
                    total_chars,
                ));
            }
            prev_end = range.end;
        }

        let mut ops = Vec::with_capacity(sels.len() * 2);
        for sel in sels.iter().rev() {
            let range = sel.char_range();
            if range.start < range.end {
                let deleted_text = self.rope.slice(range.clone()).to_string();
                self.rope.remove(range.clone());
                ops.push(EditOp::Delete {
                    char_idx: range.start,
                    deleted_text,
                });
            }
            if !replacement.is_empty() {
                self.rope.insert(range.start, replacement);
                ops.push(EditOp::Insert {
                    char_idx: range.start,
                    text: replacement.to_string(),
                });
            }
        }

        if !ops.is_empty() {
            self.cached_hash.set(None);
            self.push_undo(Transaction { ops });
            self.clear_redo();
        }

        let replacement_len = replacement.chars().count();
        let mut added_chars = 0usize;
        let mut removed_chars = 0usize;
        let mut updated = Vec::with_capacity(sels.len());

        for sel in sels {
            let range = sel.char_range();
            let deleted_len = range.end - range.start;
            let adjusted_start = range.start + added_chars - removed_chars;
            let new_char_idx = adjusted_start + replacement_len;
            updated.push(Selection::point(self.cursor_position_at(new_char_idx)));
            added_chars += replacement_len;
            removed_chars += deleted_len;
        }

        Ok(SelectionSet::new(updated))
    }

    /// Inserts `text` at every cursor (replacing any non-empty selections) in a single atomic transaction.
    pub fn insert_at_cursors(
        &mut self,
        selections: &SelectionSet,
        text: &str,
    ) -> Result<SelectionSet, OxideError> {
        self.apply_multi_cursor_replace(selections, text)
    }

    /// Deletes all selected ranges in a single atomic transaction.
    pub fn delete_selections(
        &mut self,
        selections: &SelectionSet,
    ) -> Result<SelectionSet, OxideError> {
        self.apply_multi_cursor_replace(selections, "")
    }

    /// Applies multiple non-overlapping `(char_range, replacement)` edits in one atomic transaction.
    ///
    /// Validates every range before mutating the buffer and returns `Ok(true)` if any edit applied.
    pub fn apply_edits<'a, I>(&mut self, edits: I) -> Result<bool, OxideError>
    where
        I: IntoIterator<Item = (Range<usize>, &'a str)>,
    {
        let total_chars = self.rope.len_chars();
        let mut normalized: Vec<(Range<usize>, &'a str)> = edits.into_iter().collect();
        for (range, _) in &normalized {
            if range.start > range.end || range.end > total_chars {
                return Err(OxideError::InvalidRange(
                    range.start,
                    range.end,
                    total_chars,
                ));
            }
        }

        normalized.sort_by_key(|(r, _)| (r.start, r.end));
        let mut prev_end = 0usize;
        let mut prev_empty_at: Option<usize> = None;
        for (range, _) in &normalized {
            if range.start < prev_end || (range.is_empty() && prev_empty_at == Some(range.start)) {
                return Err(OxideError::InvalidRange(
                    range.start,
                    range.end,
                    total_chars,
                ));
            }
            prev_end = range.end;
            prev_empty_at = range.is_empty().then_some(range.start);
        }

        let mut ops = Vec::with_capacity(normalized.len() * 2);
        for (range, replacement) in normalized.into_iter().rev() {
            if range.start < range.end {
                let deleted_text = self.rope.slice(range.clone()).to_string();
                self.rope.remove(range.clone());
                ops.push(EditOp::Delete {
                    char_idx: range.start,
                    deleted_text,
                });
            }
            if !replacement.is_empty() {
                self.rope.insert(range.start, replacement);
                ops.push(EditOp::Insert {
                    char_idx: range.start,
                    text: replacement.to_string(),
                });
            }
        }

        if ops.is_empty() {
            return Ok(false);
        }

        self.cached_hash.set(None);
        self.push_undo(Transaction { ops });
        self.clear_redo();
        Ok(true)
    }

    fn cursor_position_at(&self, char_idx: usize) -> CursorPosition {
        let line = self.rope.char_to_line(char_idx);
        let line_start = self.rope.line_to_char(line);
        CursorPosition::new(line, char_idx - line_start, char_idx)
    }

    /// Whether undo is currently available.
    pub fn can_undo(&self) -> bool {
        !self.undo_stack.is_empty()
    }

    /// Whether redo is currently available.
    pub fn can_redo(&self) -> bool {
        !self.redo_stack.is_empty()
    }

    /// Clear all undo and redo history.
    pub fn clear_history(&mut self) {
        self.undo_stack.clear();
        self.undo_bytes = 0;
        self.clear_redo();
    }

    /// Set maximum history entries retained in memory.
    pub fn set_max_history(&mut self, max: usize) {
        self.max_history = max;
        self.trim_history();
    }

    /// Set maximum total byte budget retained in undo and redo history.
    pub fn set_max_history_bytes(&mut self, max_bytes: usize) {
        self.max_history_bytes = max_bytes;
        self.trim_history();
    }

    /// Search the buffer for literal query occurrences.
    pub fn search_plain(&self, query: &str, case_sensitive: bool) -> Vec<SearchMatch> {
        SearchEngine::search_plain(&self.rope, query, case_sensitive)
    }

    /// Search the buffer using a regular expression.
    pub fn search_regex(
        &self,
        pattern: &str,
        case_sensitive: bool,
    ) -> Result<Vec<SearchMatch>, OxideError> {
        SearchEngine::search_regex(&self.rope, pattern, case_sensitive)
    }

    fn clear_redo(&mut self) {
        self.redo_stack.clear();
        self.redo_bytes = 0;
    }

    fn trim_history(&mut self) {
        while self.undo_stack.len() > self.max_history || self.undo_bytes > self.max_history_bytes {
            let Some(evicted) = self.undo_stack.pop_front() else {
                self.undo_bytes = 0;
                break;
            };
            self.undo_bytes = self.undo_bytes.saturating_sub(transaction_bytes(&evicted));
        }
        while self.redo_stack.len() > self.max_history || self.redo_bytes > self.max_history_bytes {
            let Some(evicted) = self.redo_stack.pop_front() else {
                self.redo_bytes = 0;
                break;
            };
            self.redo_bytes = self.redo_bytes.saturating_sub(transaction_bytes(&evicted));
        }
    }

    fn push_undo(&mut self, tx: Transaction) {
        let tx_bytes = transaction_bytes(&tx);
        if self.max_history == 0 || tx_bytes > self.max_history_bytes {
            self.undo_stack.clear();
            self.undo_bytes = 0;
            return;
        }
        while self.undo_stack.len() >= self.max_history
            || self.undo_bytes.saturating_add(tx_bytes) > self.max_history_bytes
        {
            let Some(evicted) = self.undo_stack.pop_front() else {
                self.undo_bytes = 0;
                break;
            };
            self.undo_bytes = self.undo_bytes.saturating_sub(transaction_bytes(&evicted));
        }
        self.undo_bytes = self.undo_bytes.saturating_add(tx_bytes);
        self.undo_stack.push_back(tx);
    }

    fn push_redo(&mut self, tx: Transaction) {
        let tx_bytes = transaction_bytes(&tx);
        if self.max_history == 0 || tx_bytes > self.max_history_bytes {
            self.redo_stack.clear();
            self.redo_bytes = 0;
            return;
        }
        while self.redo_stack.len() >= self.max_history
            || self.redo_bytes.saturating_add(tx_bytes) > self.max_history_bytes
        {
            let Some(evicted) = self.redo_stack.pop_front() else {
                self.redo_bytes = 0;
                break;
            };
            self.redo_bytes = self.redo_bytes.saturating_sub(transaction_bytes(&evicted));
        }
        self.redo_bytes = self.redo_bytes.saturating_add(tx_bytes);
        self.redo_stack.push_back(tx);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    struct ChunkedReader<'a> {
        data: &'a [u8],
        step: usize,
        offset: usize,
    }

    impl<'a> Read for ChunkedReader<'a> {
        fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
            if self.offset >= self.data.len() {
                return Ok(0);
            }
            let end = (self.offset + self.step.min(out.len())).min(self.data.len());
            let count = end - self.offset;
            out[..count].copy_from_slice(&self.data[self.offset..end]);
            self.offset = end;
            Ok(count)
        }
    }

    #[test]
    fn test_buffer_creation_and_stats() {
        let buf = OxideBuffer::from_str("Hello World\nLine 2\nLine 3");
        assert_eq!(buf.len_lines(), 3);
        assert_eq!(buf.len_chars(), 25);
        assert_eq!(buf.len_bytes(), 25);
        assert_eq!(buf.line(0).unwrap(), "Hello World\n");
        assert_eq!(buf.line(1).unwrap(), "Line 2\n");
        assert_eq!(buf.line(2).unwrap(), "Line 3");
    }

    #[test]
    fn test_buffer_insert_delete_slice() {
        let mut buf = OxideBuffer::new();
        assert_eq!(buf.len_chars(), 0);

        buf.insert(0, "NotepadXX").unwrap();
        assert_eq!(buf.to_string(), "NotepadXX");
        assert_eq!(buf.len_chars(), 9);

        buf.insert(9, " Oxide").unwrap();
        assert_eq!(buf.to_string(), "NotepadXX Oxide");

        let slice = buf.slice(9..15).unwrap();
        assert_eq!(slice, " Oxide");

        buf.delete(7..9).unwrap();
        assert_eq!(buf.to_string(), "Notepad Oxide");
    }

    #[test]
    fn test_line_indexing() {
        let buf = OxideBuffer::from_str("Alpha\nBeta\nGamma\n");
        assert_eq!(buf.line_to_char(0).unwrap(), 0);
        assert_eq!(buf.line_to_char(1).unwrap(), 6);
        assert_eq!(buf.line_to_char(2).unwrap(), 11);

        assert_eq!(buf.char_to_line(0).unwrap(), 0);
        assert_eq!(buf.char_to_line(5).unwrap(), 0);
        assert_eq!(buf.char_to_line(6).unwrap(), 1);
        assert_eq!(buf.char_to_line(12).unwrap(), 2);
    }

    #[test]
    fn test_undo_redo_stack() {
        let mut buf = OxideBuffer::new();
        assert!(!buf.can_undo());
        assert!(!buf.can_redo());

        buf.insert(0, "First").unwrap();
        assert!(buf.can_undo());
        assert!(!buf.can_redo());
        assert_eq!(buf.to_string(), "First");

        buf.insert(5, " Second").unwrap();
        assert_eq!(buf.to_string(), "First Second");

        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "First");
        assert!(buf.can_redo());

        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "");
        assert!(!buf.can_undo());

        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "First");

        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "First Second");

        buf.delete(0..6).unwrap();
        assert_eq!(buf.to_string(), "Second");

        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "First Second");

        buf.redo().unwrap();
        assert_eq!(buf.to_string(), "Second");
    }

    #[test]
    fn test_fnv1a_matches_typescript_reference() {
        assert_eq!(fnv1a(""), "811c9dc5");
        assert_eq!(fnv1a("hello"), "4f9f2cab");
        assert_eq!(fnv1a("RPC Line 1\nRPC Line 2\nRPC Line 3"), "a65ae550");
        assert_eq!(fnv1a("İx"), "57736175");
        assert_eq!(fnv1a("🦀"), "bd2bd273");
        assert_eq!(fnv1a("a\r\nb\nc"), "9cd31d20");

        let rope = Rope::from_str(&format!("{}🦀İx", "a".repeat(70_000)));
        assert!(rope.chunks().count() > 1);
        assert_eq!(fnv1a_rope(&rope), fnv1a(&rope.to_string()));
    }

    #[test]
    fn test_dirty_state_and_line_endings() {
        let mut buf = OxideBuffer::from_str("hello");
        assert_eq!(buf.saved_hash(), None);
        assert!(!buf.is_dirty());
        assert!(!buf.is_dirty_against(None));
        assert!(buf.is_dirty_against(Some("00000000")));
        assert!(!buf.is_dirty_against(Some("4f9f2cab")));
        assert_eq!(buf.line_ending(), LineEnding::Lf);

        let saved = buf.mark_saved();
        assert_eq!(saved, "4f9f2cab");
        assert_eq!(buf.saved_hash(), Some("4f9f2cab"));
        assert!(!buf.is_dirty());

        buf.insert(5, "!").unwrap();
        assert!(buf.is_dirty());
        buf.undo().unwrap();
        assert!(!buf.is_dirty());

        buf.set_saved_hash(Some("deadbeef".to_string()));
        assert!(buf.is_dirty());
        buf.set_saved_hash(None);
        assert!(!buf.is_dirty());

        let crlf_buf = OxideBuffer::from_str("line1\r\nline2\r\n");
        assert_eq!(crlf_buf.line_ending(), LineEnding::Crlf);
        assert_eq!(detect_line_ending("a\nb"), LineEnding::Lf);
        assert_eq!(detect_line_ending("a\r\nb"), LineEnding::Crlf);

        // Verify CRLF spanning a ropey chunk boundary is detected.
        let boundary_crlf = format!("{}\r\nend", "x".repeat(2047));
        let crlf_chunked = OxideBuffer::from_str(&boundary_crlf);
        assert_eq!(crlf_chunked.line_ending(), LineEnding::Crlf);
    }

    #[test]
    fn test_from_utf8_chunks_and_from_reader() {
        let chunked = OxideBuffer::from_utf8_chunks(["hello ", "İx ", "🦀"]);
        assert_eq!(chunked.to_string(), "hello İx 🦀");
        assert_eq!(chunked.compute_hash(), fnv1a("hello İx 🦀"));

        // Split 4-byte emoji and 2-byte BMP characters across 1-byte and 64KB+ read boundaries.
        let payload = format!("{}🦀İx\r\n{}", "A".repeat(65_535), "B".repeat(5_000));
        let byte_by_byte = ChunkedReader {
            data: payload.as_bytes(),
            step: 3,
            offset: 0,
        };
        let streamed = OxideBuffer::from_reader(byte_by_byte).unwrap();
        assert_eq!(streamed.to_string(), payload);
        assert_eq!(streamed.line_ending(), LineEnding::Crlf);

        let invalid = OxideBuffer::from_reader(Cursor::new(vec![0xff, 0xfe]));
        assert!(invalid.is_err());

        let truncated = OxideBuffer::from_reader(Cursor::new(vec![0xf0, 0x9f]));
        assert!(truncated.is_err());
    }

    #[test]
    fn test_vecdeque_undo_eviction_and_max_history() {
        let mut buf = OxideBuffer::new();
        buf.set_max_history(0);
        buf.insert(0, "a").unwrap();
        assert!(!buf.can_undo());
        assert_eq!(buf.to_string(), "a");

        buf.set_max_history(3);
        buf.insert(1, "b").unwrap();
        buf.insert(2, "c").unwrap();
        buf.insert(3, "d").unwrap();
        buf.insert(4, "e").unwrap();
        assert_eq!(buf.to_string(), "abcde");

        // Only the last 3 edits (c, d, e) remain in undo history.
        assert!(buf.undo().unwrap());
        assert!(buf.undo().unwrap());
        assert!(buf.undo().unwrap());
        assert!(!buf.undo().unwrap());
        assert_eq!(buf.to_string(), "ab");

        // Redo is also trimmed to tightened max_history.
        buf.set_max_history(2);
        assert!(buf.redo().unwrap());
        assert!(buf.redo().unwrap());
        assert!(!buf.redo().unwrap());
        assert_eq!(buf.to_string(), "abcd");
        assert!(buf.undo().unwrap());
        assert!(buf.undo().unwrap());
        assert!(!buf.undo().unwrap());
        assert_eq!(buf.to_string(), "ab");
    }

    #[test]
    fn test_starter_text_transforms_with_undo_and_crlf() {
        let mut buf = OxideBuffer::from_str("  beta  \r\n  alpha\t \r\n");
        buf.trim_lines(false, true).unwrap();
        assert_eq!(buf.to_string(), "  beta\r\n  alpha\r\n");
        assert_eq!(buf.line_ending(), LineEnding::Crlf);

        buf.trim_lines(true, true).unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");

        // No-op trim does not push duplicate history or clear redo.
        buf.undo().unwrap();
        assert!(buf.can_redo());
        buf.trim_lines(false, false).unwrap();
        assert!(buf.can_redo());
        buf.redo().unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");

        buf.sort_lines(false).unwrap();
        assert_eq!(buf.to_string(), "alpha\r\nbeta\r\n");
        buf.sort_lines(true).unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");

        buf.transform_case(true).unwrap();
        assert_eq!(buf.to_string(), "BETA\r\nALPHA\r\n");
        buf.transform_case(false).unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");

        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "BETA\r\nALPHA\r\n");
        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");
        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "alpha\r\nbeta\r\n");
        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "beta\r\nalpha\r\n");
        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "  beta\r\n  alpha\r\n");
        buf.undo().unwrap();
        assert_eq!(buf.to_string(), "  beta  \r\n  alpha\t \r\n");
        assert!(!buf.can_undo());

        // Verify character-expanding case transform undo/redo.
        let mut special = OxideBuffer::from_str("ß");
        special.transform_case(true).unwrap();
        assert_eq!(special.to_string(), "SS");
        special.undo().unwrap();
        assert_eq!(special.to_string(), "ß");
        special.redo().unwrap();
        assert_eq!(special.to_string(), "SS");
    }

    #[test]
    fn test_search_integration() {
        let buf =
            OxideBuffer::from_str("The quick brown fox\njumps over the lazy dog\nFOX in a box");

        let matches = buf.search_plain("fox", false);
        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0].start_line, 0);
        assert_eq!(matches[1].start_line, 2);

        let re_matches = buf.search_regex(r"\b\w{4}\b", true).unwrap();
        assert!(!re_matches.is_empty());
        let words: Vec<&str> = re_matches.iter().map(|m| m.matched_text.as_str()).collect();
        assert!(words.contains(&"over"));
        assert!(words.contains(&"lazy"));
    }

    #[test]
    fn test_streaming_trim_lines_mixed_endings_and_noop_redo() {
        let mut buf = OxideBuffer::from_str("  alpha  \r\n\tbeta\t\n   \r\ngamma");
        buf.trim_lines(true, true).unwrap();
        assert_eq!(buf.to_string(), "alpha\r\nbeta\n\r\ngamma");
        assert_eq!(buf.line_ending(), LineEnding::Crlf);

        // Undo then redo is atomic in one step.
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "  alpha  \r\n\tbeta\t\n   \r\ngamma");
        assert!(buf.can_redo());

        // Redo restores trimmed content, then a no-op trim preserves redo after another undo.
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "alpha\r\nbeta\n\r\ngamma");

        // Create a redo entry, then run a no-op trim on already-clean text.
        buf.insert(0, "X").unwrap();
        assert!(buf.undo().unwrap());
        assert!(buf.can_redo());
        buf.trim_lines(true, true).unwrap();
        assert!(buf.can_redo());
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "Xalpha\r\nbeta\n\r\ngamma");
    }

    #[test]
    fn test_streaming_transform_case_unicode_noop_and_multichunk() {
        // Greek final sigma context, expanding ß -> SS, unchanged numeric line, and CRLF.
        let mut buf = OxideBuffer::from_str("12345\r\nΟΣ\r\nΟΣΑ\r\nß\r\n");
        buf.transform_case(false).unwrap();
        assert_eq!(buf.to_string(), "12345\r\nος\r\nοσα\r\nß\r\n");

        // Already-lowercase no-op preserves redo_stack.
        buf.insert(0, "Z").unwrap();
        assert!(buf.undo().unwrap());
        assert!(buf.can_redo());
        buf.transform_case(false).unwrap();
        assert!(buf.can_redo());

        // Single-step undo restores exact original text.
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "12345\r\nΟΣ\r\nΟΣΑ\r\nß\r\n");
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "12345\r\nος\r\nοσα\r\nß\r\n");

        // Multi-chunk line (> 2KB) exercises Cow::Owned path and round-trips undo/redo.
        let long_line = format!("{}ß{}", "a".repeat(3000), "b".repeat(3000));
        let expected_upper = format!("{}SS{}", "A".repeat(3000), "B".repeat(3000));
        let mut long_buf = OxideBuffer::from_str(&long_line);
        long_buf.transform_case(true).unwrap();
        assert_eq!(long_buf.to_string(), expected_upper);
        assert!(long_buf.undo().unwrap());
        assert_eq!(long_buf.to_string(), long_line);
        assert!(long_buf.redo().unwrap());
        assert_eq!(long_buf.to_string(), expected_upper);
    }

    #[test]
    fn test_streaming_sort_lines_semantics_and_noop_redo() {
        // Without trailing newline.
        let mut buf = OxideBuffer::from_str("cherry\napple\nbanana");
        buf.sort_lines(false).unwrap();
        assert_eq!(buf.to_string(), "apple\nbanana\ncherry");

        // Already-sorted no-op preserves redo stack.
        buf.insert(0, "!").unwrap();
        assert!(buf.undo().unwrap());
        assert!(buf.can_redo());
        buf.sort_lines(false).unwrap();
        assert!(buf.can_redo());

        // Sort descending and verify atomic undo/redo.
        buf.sort_lines(true).unwrap();
        assert_eq!(buf.to_string(), "cherry\nbanana\napple");
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "apple\nbanana\ncherry");
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "cherry\napple\nbanana");
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "apple\nbanana\ncherry");
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "cherry\nbanana\napple");

        // With trailing CRLF and blank line.
        let mut crlf_buf = OxideBuffer::from_str("b\r\n\r\na\r\n");
        crlf_buf.sort_lines(false).unwrap();
        assert_eq!(crlf_buf.to_string(), "\r\na\r\nb\r\n");
        assert!(crlf_buf.undo().unwrap());
        assert_eq!(crlf_buf.to_string(), "b\r\n\r\na\r\n");
        assert!(crlf_buf.redo().unwrap());
        assert_eq!(crlf_buf.to_string(), "\r\na\r\nb\r\n");
    }

    #[test]
    fn test_multi_cursor_replace_deltas_and_atomic_undo_redo() {
        let mut buf = OxideBuffer::from_str("foo\nbar\nfoo");
        // Select first "foo" (0..3) and reverse-select second "foo" (11..8).
        let selections = SelectionSet::new(vec![
            Selection::new(CursorPosition::new(2, 3, 11), CursorPosition::new(2, 0, 8)),
            Selection::new(CursorPosition::new(0, 0, 0), CursorPosition::new(0, 3, 3)),
        ]);

        let updated = buf
            .apply_multi_cursor_replace(&selections, "X\nYZ")
            .unwrap();
        assert_eq!(buf.to_string(), "X\nYZ\nbar\nX\nYZ");
        assert_eq!(updated.len(), 2);
        // First cursor after "X\nYZ" -> line 1, col 2, char_idx 4.
        assert_eq!(
            updated.selections()[0],
            Selection::point(CursorPosition::new(1, 2, 4))
        );
        // Second cursor after second "X\nYZ" -> line 4, col 2, char_idx 13.
        assert_eq!(
            updated.selections()[1],
            Selection::point(CursorPosition::new(4, 2, 13))
        );

        // Single undo reverts both edits atomically; single redo reapplies both.
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "foo\nbar\nfoo");
        assert!(!buf.can_undo());
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), "X\nYZ\nbar\nX\nYZ");
    }

    #[test]
    fn test_multi_cursor_insert_delete_and_oob_atomic_rollback() {
        let mut buf = OxideBuffer::from_str("line1\nline2\nline3");
        let cursors = SelectionSet::new(vec![
            Selection::point(CursorPosition::new(0, 0, 0)),
            Selection::point(CursorPosition::new(1, 0, 6)),
            Selection::point(CursorPosition::new(2, 0, 12)),
        ]);

        let after_insert = buf.insert_at_cursors(&cursors, "// ").unwrap();
        assert_eq!(buf.to_string(), "// line1\n// line2\n// line3");
        assert_eq!(
            after_insert.selections(),
            &[
                Selection::point(CursorPosition::new(0, 3, 3)),
                Selection::point(CursorPosition::new(1, 3, 12)),
                Selection::point(CursorPosition::new(2, 3, 21)),
            ]
        );

        // Select the "// " prefixes and delete them atomically.
        let prefixes = SelectionSet::new(vec![
            Selection::new(CursorPosition::new(0, 0, 0), CursorPosition::new(0, 3, 3)),
            Selection::new(CursorPosition::new(1, 0, 9), CursorPosition::new(1, 3, 12)),
            Selection::new(CursorPosition::new(2, 0, 18), CursorPosition::new(2, 3, 21)),
        ]);
        let after_delete = buf.delete_selections(&prefixes).unwrap();
        assert_eq!(buf.to_string(), "line1\nline2\nline3");
        assert_eq!(
            after_delete.selections(),
            &[
                Selection::point(CursorPosition::new(0, 0, 0)),
                Selection::point(CursorPosition::new(1, 0, 6)),
                Selection::point(CursorPosition::new(2, 0, 12)),
            ]
        );

        // Undo deletion restores prefixes in one step.
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "// line1\n// line2\n// line3");
        assert!(buf.can_redo());

        // Out-of-bounds selection fails atomically: buffer and history remain completely untouched.
        let bad = SelectionSet::new(vec![
            Selection::new(CursorPosition::new(0, 0, 0), CursorPosition::new(0, 2, 2)),
            Selection::new(
                CursorPosition::new(2, 0, 20),
                CursorPosition::new(2, 50, 999),
            ),
        ]);
        let err = buf.apply_multi_cursor_replace(&bad, "BOOM").unwrap_err();
        assert_eq!(err, OxideError::InvalidRange(20, 999, buf.len_chars()));
        assert_eq!(buf.to_string(), "// line1\n// line2\n// line3");
        assert!(buf.can_redo());

        // Adjacent selections deleted to same offset collapse cleanly into one cursor.
        let mut adj = OxideBuffer::from_str("abab");
        let adj_sels = SelectionSet::new(vec![
            Selection::new(CursorPosition::new(0, 0, 0), CursorPosition::new(0, 2, 2)),
            Selection::new(CursorPosition::new(0, 2, 2), CursorPosition::new(0, 4, 4)),
        ]);
        let collapsed = adj.delete_selections(&adj_sels).unwrap();
        assert_eq!(adj.to_string(), "");
        assert_eq!(collapsed.len(), 1);
        assert_eq!(
            collapsed.primary(),
            Some(&Selection::point(CursorPosition::new(0, 0, 0)))
        );
        assert!(adj.undo().unwrap());
        assert_eq!(adj.to_string(), "abab");
    }

    #[test]
    fn test_format_json_pretty_compact_clamped_and_undo_redo() {
        let mut buf = OxideBuffer::from_str(r#"{"b":[1,2],"a":true}"#);

        assert!(buf.format_json(2).unwrap());
        let expected_2 = "{\n  \"a\": true,\n  \"b\": [\n    1,\n    2\n  ]\n}";
        assert_eq!(buf.to_string(), expected_2);

        // Single undo restores exact original JSON; single redo restores formatted JSON.
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), r#"{"b":[1,2],"a":true}"#);
        assert!(!buf.can_undo());
        assert!(buf.redo().unwrap());
        assert_eq!(buf.to_string(), expected_2);

        // Compact formatting (indent == 0).
        assert!(buf.format_json(0).unwrap());
        assert_eq!(buf.to_string(), r#"{"a":true,"b":[1,2]}"#);

        // Indent above 8 clamps to 8 spaces.
        assert!(buf.format_json(20).unwrap());
        assert_eq!(
            buf.to_string(),
            "{\n        \"a\": true,\n        \"b\": [\n                1,\n                2\n        ]\n}"
        );
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), r#"{"a":true,"b":[1,2]}"#);
    }

    #[test]
    fn test_format_json_noop_preserves_redo_and_invalid_leaves_buffer_untouched() {
        let mut buf = OxideBuffer::from_str("{\n  \"k\": 1\n}");
        // Create a redo entry so we can verify no-op and error both preserve redo_stack.
        buf.insert(0, " ").unwrap();
        assert!(buf.undo().unwrap());
        assert!(buf.can_redo());

        // Already formatted -> Ok(false) and redo_stack remains intact.
        assert!(!buf.format_json(2).unwrap());
        assert!(buf.can_redo());
        assert_eq!(buf.to_string(), "{\n  \"k\": 1\n}");

        // Invalid JSON -> Err(OxideError::InvalidJson(_)), buffer and history untouched.
        let mut broken = OxideBuffer::from_str("{invalid");
        broken.insert(8, "}").unwrap();
        assert!(broken.undo().unwrap());
        assert!(broken.can_redo());
        let err = broken.format_json(2).unwrap_err();
        assert!(matches!(err, OxideError::InvalidJson(_)));
        assert_eq!(broken.to_string(), "{invalid");
        assert!(broken.can_redo());
    }

    #[test]
    fn test_unicode_and_cr_line_breaks_trim_and_sort() {
        let raw = "  beta  \r  alpha \u{000B}  gamma\t\u{000C} delta \u{0085} epsilon \u{2028} zeta \u{2029} eta ";
        let mut buf = OxideBuffer::from_str(raw);
        buf.trim_lines(true, true).unwrap();
        assert_eq!(
            buf.to_string(),
            "beta\ralpha\u{000B}gamma\u{000C}delta\u{0085}epsilon\u{2028}zeta\u{2029}eta"
        );
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), raw);

        // Trailing standalone \r and Unicode line breaks must not merge or introduce a blank line when sorted.
        let mut cr_sort = OxideBuffer::from_str("banana\rapple\r");
        cr_sort.sort_lines(false).unwrap();
        assert_eq!(cr_sort.to_string(), "apple\nbanana\n");
        assert!(cr_sort.undo().unwrap());
        assert_eq!(cr_sort.to_string(), "banana\rapple\r");

        let mut unicode_sort = OxideBuffer::from_str("c\u{2028}a\u{000C}b");
        unicode_sort.sort_lines(false).unwrap();
        assert_eq!(unicode_sort.to_string(), "a\nb\nc");
    }

    #[test]
    fn test_cached_hash_invalidation_across_all_mutations() {
        let mut buf = OxideBuffer::from_str("  {\"b\":1,\"a\":2}  \n  hello  ");
        assert_eq!(buf.cached_hash.get(), None);
        let h0 = buf.compute_hash();
        assert_eq!(h0, fnv1a(&buf.to_string()));
        assert!(buf.cached_hash.get().is_some());

        buf.mark_saved();
        assert!(!buf.is_dirty());

        let cloned = buf.clone();
        assert_eq!(cloned.compute_hash(), h0);

        buf.insert(0, " ").unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));
        assert!(buf.is_dirty());

        buf.delete(0..1).unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));
        assert!(!buf.is_dirty());

        buf.undo().unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));
        assert!(buf.is_dirty());

        buf.redo().unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));

        buf.trim_lines(true, true).unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));

        buf.transform_case(true).unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));

        buf.sort_lines(false).unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));

        let sels = SelectionSet::new(vec![Selection::point(CursorPosition::new(0, 0, 0))]);
        buf.apply_multi_cursor_replace(&sels, "X").unwrap();
        assert_eq!(buf.cached_hash.get(), None);
        assert_eq!(buf.compute_hash(), fnv1a(&buf.to_string()));

        let mut json_buf = OxideBuffer::from_str(r#"{"b":1,"a":2}"#);
        let _ = json_buf.compute_hash();
        assert!(json_buf.format_json(2).unwrap());
        assert_eq!(json_buf.cached_hash.get(), None);
        assert_eq!(json_buf.compute_hash(), fnv1a(&json_buf.to_string()));
    }

    #[test]
    fn test_history_byte_budget_and_redo_trim() {
        assert_eq!(DEFAULT_MAX_HISTORY_BYTES, 64 * 1024 * 1024);

        let mut buf = OxideBuffer::new();
        let tx_overhead = std::mem::size_of::<Transaction>() + std::mem::size_of::<EditOp>();
        buf.set_max_history_bytes(tx_overhead + 100);

        // Two 60-byte inserts fit individually, but together exceed the byte budget -> oldest evicted.
        buf.insert(0, &"a".repeat(60)).unwrap();
        let len_after_first = buf.len_chars();
        buf.insert(len_after_first, &"b".repeat(60)).unwrap();
        assert!(buf.undo_bytes <= tx_overhead + 100);
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "a".repeat(60));
        assert!(!buf.undo().unwrap());

        // Single transaction exceeding budget clears undo history so stale edits cannot corrupt buffer.
        buf.insert(60, &"c".repeat(40)).unwrap();
        assert!(buf.can_undo());
        buf.insert(100, &"d".repeat(200)).unwrap();
        assert!(!buf.can_undo());
        assert_eq!(buf.undo_bytes, 0);

        // Tightening byte budget trims both undo and redo stacks.
        buf.set_max_history_bytes(1024);
        buf.insert(300, &"e".repeat(100)).unwrap();
        buf.insert(400, &"f".repeat(100)).unwrap();
        assert!(buf.undo().unwrap());
        assert!(buf.can_undo());
        assert!(buf.can_redo());
        buf.set_max_history_bytes(10);
        assert!(!buf.can_undo());
        assert!(!buf.can_redo());
        assert_eq!(buf.undo_bytes, 0);
        assert_eq!(buf.redo_bytes, 0);
    }

    #[test]
    fn test_apply_edits_atomic_and_rejects_invalid() {
        let mut buf = OxideBuffer::from_str("alpha beta gamma");
        assert!(buf
            .apply_edits([(6..10, "BETA_UPDATED"), (0..5, "A")])
            .unwrap());
        assert_eq!(buf.to_string(), "A BETA_UPDATED gamma");
        assert!(buf.undo().unwrap());
        assert_eq!(buf.to_string(), "alpha beta gamma");
        assert!(!buf.undo().unwrap());

        // Overlapping and out-of-bounds edits fail without mutating the buffer.
        assert!(buf.apply_edits([(0..6, "x"), (4..8, "y")]).is_err());
        assert!(buf.apply_edits([(0..2, "x"), (10..99, "y")]).is_err());
        assert_eq!(buf.to_string(), "alpha beta gamma");
    }
}
