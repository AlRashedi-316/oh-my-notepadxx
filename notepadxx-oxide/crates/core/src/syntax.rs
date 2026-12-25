//! Syntax-aware and structural outline extraction for `notepadxx-oxide`.
//!
//! Provides cross-target (`native` + `wasm32`) language mode mapping, UTF-16
//! source-position conversion, and pure-Rust structural outlines for Markdown
//! and JSON, plus native `tree-sitter` AST outlines for Python, Go, Rust,
//! C++, and Java.

use serde::{Deserialize, Serialize};

/// 1-based line and 1-based UTF-16 code-unit column in a source document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutlinePosition {
    pub line: usize,
    pub column: usize,
}

/// A hierarchical outline symbol or structural heading node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutlineNode {
    pub name: String,
    pub kind: String,
    pub start: OutlinePosition,
    pub end: OutlinePosition,
    pub children: Vec<OutlineNode>,
}

/// Status of an outline extraction request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutlineStatus {
    Ready,
    Unsupported,
    Error,
}

/// Result returned by outline extraction, matching the TS `OutlineResult` JSON contract.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OutlineResult {
    pub status: OutlineStatus,
    pub label: String,
    pub nodes: Vec<OutlineNode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// Resolved outline engine mode for a `(language, file_name)` pair.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OutlineMode {
    Javascript,
    Typescript,
    Jsx,
    Tsx,
    Python,
    Go,
    Rust,
    Cpp,
    Java,
    Markdown,
    Json,
    Unsupported,
}

fn has_extension_ci(file_name: &str, extensions: &[&str]) -> bool {
    let lower = file_name.to_ascii_lowercase();
    extensions.iter().any(|ext| lower.ends_with(ext))
}

/// Resolve the `OutlineMode` from an editor language identifier and file name,
/// matching `dev:src/lib/outline.ts` (`outlineMode`).
pub fn outline_mode(language: &str, file_name: &str) -> OutlineMode {
    let lang = language.to_ascii_lowercase();
    if lang == "javascript" || lang == "jsx" {
        return if has_extension_ci(file_name, &[".jsx"]) || lang == "jsx" {
            OutlineMode::Jsx
        } else {
            OutlineMode::Javascript
        };
    }
    if lang == "typescript" || lang == "tsx" {
        return if has_extension_ci(file_name, &[".tsx"]) || lang == "tsx" {
            OutlineMode::Tsx
        } else {
            OutlineMode::Typescript
        };
    }
    match lang.as_str() {
        "python" => OutlineMode::Python,
        "markdown" => OutlineMode::Markdown,
        "json" => OutlineMode::Json,
        _ if lang == "go" || lang == "golang" || has_extension_ci(file_name, &[".go"]) => {
            OutlineMode::Go
        }
        _ if lang == "rust" || lang == "rs" || has_extension_ci(file_name, &[".rs"]) => {
            OutlineMode::Rust
        }
        _ if lang == "cpp"
            || lang == "c++"
            || has_extension_ci(file_name, &[".cpp", ".cc", ".cxx", ".hpp", ".h"]) =>
        {
            OutlineMode::Cpp
        }
        _ if lang == "java" || has_extension_ci(file_name, &[".java"]) => OutlineMode::Java,
        _ => OutlineMode::Unsupported,
    }
}

/// Human-readable label describing the active outline engine for `mode`.
pub fn outline_label(mode: OutlineMode) -> &'static str {
    match mode {
        OutlineMode::Markdown => "Markdown headings · structural (not AST)",
        OutlineMode::Json => "JSON structure · structural (not AST)",
        OutlineMode::Python => "Python syntax · Tree-sitter AST",
        OutlineMode::Go => "Go syntax · Tree-sitter AST",
        OutlineMode::Rust => "Rust syntax · Tree-sitter AST",
        OutlineMode::Cpp => "C++ syntax · Tree-sitter AST",
        OutlineMode::Java => "Java syntax · Tree-sitter AST",
        OutlineMode::Unsupported => "Outline unavailable",
        OutlineMode::Javascript => "JAVASCRIPT syntax · Monaco AST (TypeScript 5.4.5)",
        OutlineMode::Typescript => "TYPESCRIPT syntax · Monaco AST (TypeScript 5.4.5)",
        OutlineMode::Jsx => "JSX syntax · Monaco AST (TypeScript 5.4.5)",
        OutlineMode::Tsx => "TSX syntax · Monaco AST (TypeScript 5.4.5)",
    }
}

/// Precomputed `\n` line-start UTF-8 byte offsets for fast O(log L) conversion
/// from UTF-8 byte offset to 1-based `(line, UTF-16 column)`.
struct SourcePositions<'a> {
    content: &'a str,
    starts: Vec<usize>,
    line_ascii: Vec<bool>,
    cursor: std::cell::Cell<(usize, usize, usize)>,
}

impl<'a> SourcePositions<'a> {
    fn new(content: &'a str) -> Self {
        let mut starts = vec![0];
        let mut line_ascii = Vec::new();
        let mut current_ascii = true;
        for (idx, &byte) in content.as_bytes().iter().enumerate() {
            if byte == b'\n' {
                line_ascii.push(current_ascii);
                starts.push(idx + 1);
                current_ascii = true;
            } else if byte >= 0x80 {
                current_ascii = false;
            }
        }
        line_ascii.push(current_ascii);
        Self {
            content,
            starts,
            line_ascii,
            cursor: std::cell::Cell::new((0, 0, 0)),
        }
    }

    fn position(&self, byte_offset: usize) -> OutlinePosition {
        let mut bounded = byte_offset.min(self.content.len());
        while bounded > 0 && !self.content.is_char_boundary(bounded) {
            bounded -= 1;
        }
        let line_idx = self
            .starts
            .partition_point(|&s| s <= bounded)
            .saturating_sub(1);
        let line_start = self.starts[line_idx];
        let utf16_offset = if self.line_ascii[line_idx] {
            bounded - line_start
        } else {
            let (cached_line, cached_byte, cached_utf16) = self.cursor.get();
            let col = if cached_line == line_idx && bounded >= cached_byte {
                cached_utf16 + self.content[cached_byte..bounded].encode_utf16().count()
            } else {
                self.content[line_start..bounded].encode_utf16().count()
            };
            self.cursor.set((line_idx, bounded, col));
            col
        };
        OutlinePosition {
            line: line_idx + 1,
            column: utf16_offset + 1,
        }
    }
}

/// Convert a UTF-8 byte offset in `content` to a 1-based `(line, UTF-16 column)`.
pub fn source_position(content: &str, byte_offset: usize) -> OutlinePosition {
    SourcePositions::new(content).position(byte_offset)
}

fn strip_up_to_3_spaces(line: &str) -> &str {
    let spaces = line.bytes().take(3).take_while(|&b| b == b' ').count();
    &line[spaces..]
}

fn parse_fence_run(s: &str) -> Option<(char, usize, &str)> {
    let rest = strip_up_to_3_spaces(s);
    let first = rest.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let len = rest.bytes().take_while(|&b| b == first as u8).count();
    if len >= 3 {
        Some((first, len, &rest[len..]))
    } else {
        None
    }
}

fn parse_atx_heading(line: &str) -> Option<(usize, String)> {
    let rest = strip_up_to_3_spaces(line);
    let level = rest.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let after = &rest[level..];
    if after.is_empty() {
        return Some((level, String::new()));
    }
    if !after.starts_with(' ') && !after.starts_with('\t') {
        return None;
    }
    let content = after.trim_start_matches([' ', '\t']);
    // Strip optional closing `#+` sequence preceded by horizontal whitespace, matching TS regex.
    let trimmed_end = content.trim_end_matches([' ', '\t']);
    let without_hashes = trimmed_end.trim_end_matches('#');
    let cleaned = if without_hashes.len() < trimmed_end.len()
        && (without_hashes.ends_with(' ') || without_hashes.ends_with('\t'))
    {
        without_hashes.trim()
    } else {
        content.trim()
    };
    Some((level, cleaned.to_string()))
}

fn parse_setext_underline(line: &str) -> Option<usize> {
    let rest = strip_up_to_3_spaces(line).trim_end_matches([' ', '\t']);
    let first = rest.chars().next()?;
    if (first == '=' || first == '-') && rest.bytes().all(|b| b == first as u8) {
        Some(if first == '=' { 1 } else { 2 })
    } else {
        None
    }
}

fn is_setext_candidate(line: &str) -> bool {
    if line.trim().is_empty() || line.starts_with("    ") || line.starts_with('\t') {
        return false;
    }
    let rest = strip_up_to_3_spaces(line);
    if rest.starts_with('>')
        || rest.starts_with("- ")
        || rest.starts_with("+ ")
        || rest.starts_with("* ")
    {
        return false;
    }
    let digit_count = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_count > 0 {
        let after_digits = &rest[digit_count..];
        if after_digits.starts_with(". ") || after_digits.starts_with(") ") {
            return false;
        }
    }
    true
}

fn strip_html_comments(line: &str, in_comment: &mut bool) -> String {
    let mut visible = String::new();
    let mut rest = line;
    while !rest.is_empty() {
        let marker = if *in_comment { "-->" } else { "<!--" };
        match rest.find(marker) {
            None => {
                if !*in_comment {
                    visible.push_str(rest);
                }
                break;
            }
            Some(pos) => {
                if !*in_comment {
                    visible.push_str(&rest[..pos]);
                }
                rest = &rest[pos + marker.len()..];
                *in_comment = !*in_comment;
            }
        }
    }
    visible
}

fn pop_markdown_node(stack: &mut Vec<(usize, OutlineNode)>, root: &mut Vec<OutlineNode>) {
    if let Some((_, completed)) = stack.pop() {
        if let Some((_, parent)) = stack.last_mut() {
            parent.children.push(completed);
        } else {
            root.push(completed);
        }
    }
}

/// Extract structural heading outline from Markdown (`#`..`######` ATX and `===`/`---` setext),
/// skipping fenced code blocks and HTML comments.
pub fn markdown_outline(content: &str) -> OutlineResult {
    let mut nodes: Vec<OutlineNode> = Vec::new();
    let mut stack: Vec<(usize, OutlineNode)> = Vec::new();
    let mut fence: Option<(char, usize)> = None;
    let mut in_comment = false;
    let mut previous: Option<(String, usize)> = None;

    for (index, raw) in content.split('\n').enumerate() {
        let raw_line = raw.strip_suffix('\r').unwrap_or(raw);
        if let Some((fence_char, fence_len)) = fence {
            if let Some((ch, len, trailing)) = parse_fence_run(raw_line) {
                if ch == fence_char
                    && len >= fence_len
                    && trailing.bytes().all(|b| b == b' ' || b == b'\t')
                {
                    fence = None;
                }
            }
            previous = None;
            continue;
        }

        let visible = strip_html_comments(raw_line, &mut in_comment);
        if let Some((ch, len, _)) = parse_fence_run(&visible) {
            fence = Some((ch, len));
            previous = None;
            continue;
        }

        let atx = parse_atx_heading(&visible);
        let setext = if atx.is_none() && previous.is_some() {
            parse_setext_underline(&visible)
        } else {
            None
        };

        if let Some((level, raw_name)) = atx {
            let line = index + 1;
            let name = if raw_name.is_empty() {
                "(empty heading)".to_string()
            } else {
                raw_name
            };
            let node = OutlineNode {
                name,
                kind: format!("heading {level}"),
                start: OutlinePosition { line, column: 1 },
                end: OutlinePosition {
                    line: index + 1,
                    column: raw_line.encode_utf16().count() + 1,
                },
                children: Vec::new(),
            };
            while stack.last().is_some_and(|(lvl, _)| *lvl >= level) {
                pop_markdown_node(&mut stack, &mut nodes);
            }
            stack.push((level, node));
            previous = None;
        } else if let Some(level) = setext {
            let (prev_text, prev_line) = previous.take().expect("checked previous.is_some()");
            let trimmed = prev_text.trim();
            let name = if trimmed.is_empty() {
                "(empty heading)".to_string()
            } else {
                trimmed.to_string()
            };
            let node = OutlineNode {
                name,
                kind: format!("heading {level}"),
                start: OutlinePosition {
                    line: prev_line,
                    column: 1,
                },
                end: OutlinePosition {
                    line: index + 1,
                    column: raw_line.encode_utf16().count() + 1,
                },
                children: Vec::new(),
            };
            while stack.last().is_some_and(|(lvl, _)| *lvl >= level) {
                pop_markdown_node(&mut stack, &mut nodes);
            }
            stack.push((level, node));
        } else {
            previous = if is_setext_candidate(&visible) {
                Some((visible, index + 1))
            } else {
                None
            };
        }
    }

    while !stack.is_empty() {
        pop_markdown_node(&mut stack, &mut nodes);
    }

    OutlineResult {
        status: OutlineStatus::Ready,
        label: outline_label(OutlineMode::Markdown).to_string(),
        nodes,
        message: None,
    }
}

enum JsonContainerKind {
    Object,
    Array,
}

impl JsonContainerKind {
    fn close_byte(&self) -> u8 {
        match self {
            Self::Object => b'}',
            Self::Array => b']',
        }
    }

    fn kind_str(&self) -> &'static str {
        match self {
            Self::Object => "object",
            Self::Array => "array",
        }
    }
}

struct JsonContainerFrame {
    name: String,
    kind: JsonContainerKind,
    start: OutlinePosition,
    children: Vec<OutlineNode>,
}

fn skip_json_ws(bytes: &[u8], idx: &mut usize) {
    while *idx < bytes.len() && matches!(bytes[*idx], b' ' | b'\t' | b'\n' | b'\r') {
        *idx += 1;
    }
}

fn parse_json_string(content: &str, idx: &mut usize) -> Result<String, String> {
    let bytes = content.as_bytes();
    if *idx >= bytes.len() || bytes[*idx] != b'"' {
        return Err(format!("Expected JSON string at byte offset {}", *idx));
    }
    let start = *idx;
    let mut cursor = start + 1;
    let mut closed = false;
    while cursor < bytes.len() {
        match bytes[cursor] {
            b'\\' => {
                cursor += 2;
            }
            b'"' => {
                cursor += 1;
                closed = true;
                break;
            }
            _ => {
                cursor += 1;
            }
        }
    }
    if !closed {
        return Err("Unterminated JSON string.".to_string());
    }
    let parsed: String = serde_json::from_str(&content[start..cursor])
        .map_err(|err| format!("Invalid JSON string: {err}"))?;
    *idx = cursor;
    Ok(parsed)
}

const MAX_JSON_DEPTH: usize = 128;
const MAX_JSON_OUTLINE_NODES: usize = 100_000;

fn count_json_outline_node(node_count: &mut usize) -> Result<(), String> {
    *node_count += 1;
    if *node_count > MAX_JSON_OUTLINE_NODES {
        return Err(format!(
            "JSON outline exceeds {MAX_JSON_OUTLINE_NODES} nodes."
        ));
    }
    Ok(())
}

fn parse_json_outline_nodes(content: &str) -> Result<Vec<OutlineNode>, String> {
    let positions = SourcePositions::new(content);
    let bytes = content.as_bytes();
    let mut idx = 0;
    let mut stack: Vec<JsonContainerFrame> = Vec::new();
    let mut pending_name = "(root)".to_string();
    let mut pending_start_offset: usize;
    let mut node_count = 0usize;

    skip_json_ws(bytes, &mut idx);
    pending_start_offset = idx;

    let root = loop {
        let depth = stack.len();
        if depth > MAX_JSON_DEPTH {
            return Err("JSON outline nesting exceeds 128 levels.".to_string());
        }
        skip_json_ws(bytes, &mut idx);
        if idx >= bytes.len() {
            return Err("Unexpected end of JSON input.".to_string());
        }

        let completed_node = match bytes[idx] {
            b'{' | b'[' => {
                if stack.len() + 1 > MAX_JSON_DEPTH {
                    return Err("JSON outline nesting exceeds 128 levels.".to_string());
                }
                if !stack.is_empty() {
                    count_json_outline_node(&mut node_count)?;
                }
                let kind = if bytes[idx] == b'{' {
                    JsonContainerKind::Object
                } else {
                    JsonContainerKind::Array
                };
                let container_start = positions.position(pending_start_offset);
                idx += 1;
                skip_json_ws(bytes, &mut idx);
                if idx < bytes.len() && bytes[idx] == kind.close_byte() {
                    idx += 1;
                    OutlineNode {
                        name: std::mem::take(&mut pending_name),
                        kind: kind.kind_str().to_string(),
                        start: container_start,
                        end: positions.position(idx),
                        children: Vec::new(),
                    }
                } else {
                    stack.push(JsonContainerFrame {
                        name: std::mem::take(&mut pending_name),
                        kind,
                        start: container_start,
                        children: Vec::new(),
                    });
                    // Prepare next child of newly opened container.
                    if stack.len() > MAX_JSON_DEPTH {
                        return Err("JSON outline nesting exceeds 128 levels.".to_string());
                    }
                    skip_json_ws(bytes, &mut idx);
                    pending_start_offset = idx;
                    let top = stack.last().expect("just pushed");
                    match top.kind {
                        JsonContainerKind::Object => {
                            pending_name = parse_json_string(content, &mut idx)?;
                            skip_json_ws(bytes, &mut idx);
                            if idx >= bytes.len() || bytes[idx] != b':' {
                                return Err(format!("Expected ':' after object key at byte {idx}"));
                            }
                            idx += 1;
                        }
                        JsonContainerKind::Array => {
                            pending_name = format!("[{}]", top.children.len());
                        }
                    }
                    continue;
                }
            }
            b'"' => {
                let start_pos = positions.position(pending_start_offset);
                let _ = parse_json_string(content, &mut idx)?;
                count_json_outline_node(&mut node_count)?;
                OutlineNode {
                    name: std::mem::take(&mut pending_name),
                    kind: "string".to_string(),
                    start: start_pos,
                    end: positions.position(idx),
                    children: Vec::new(),
                }
            }
            b't' | b'f' => {
                let start_pos = positions.position(pending_start_offset);
                let expected = if bytes[idx] == b't' { "true" } else { "false" };
                if !content[idx..].starts_with(expected) {
                    return Err(format!("Invalid JSON literal at byte offset {idx}"));
                }
                idx += expected.len();
                count_json_outline_node(&mut node_count)?;
                OutlineNode {
                    name: std::mem::take(&mut pending_name),
                    kind: "boolean".to_string(),
                    start: start_pos,
                    end: positions.position(idx),
                    children: Vec::new(),
                }
            }
            b'n' => {
                let start_pos = positions.position(pending_start_offset);
                if !content[idx..].starts_with("null") {
                    return Err(format!("Invalid JSON literal at byte offset {idx}"));
                }
                idx += 4;
                count_json_outline_node(&mut node_count)?;
                OutlineNode {
                    name: std::mem::take(&mut pending_name),
                    kind: "null".to_string(),
                    start: start_pos,
                    end: positions.position(idx),
                    children: Vec::new(),
                }
            }
            b'-' | b'0'..=b'9' => {
                let start_pos = positions.position(pending_start_offset);
                let num_start = idx;
                while idx < bytes.len()
                    && !matches!(
                        bytes[idx],
                        b' ' | b'\t' | b'\n' | b'\r' | b',' | b'}' | b']'
                    )
                {
                    idx += 1;
                }
                serde_json::from_str::<serde::de::IgnoredAny>(&content[num_start..idx])
                    .map_err(|err| format!("Invalid JSON number: {err}"))?;
                count_json_outline_node(&mut node_count)?;
                OutlineNode {
                    name: std::mem::take(&mut pending_name),
                    kind: "number".to_string(),
                    start: start_pos,
                    end: positions.position(idx),
                    children: Vec::new(),
                }
            }
            other => {
                return Err(format!(
                    "Unexpected JSON token '{}' at byte offset {idx}",
                    other as char
                ));
            }
        };

        // Attach completed node and close any completed parent containers.
        let mut current = completed_node;
        let finished_root = loop {
            let Some(top) = stack.last_mut() else {
                break Some(current);
            };
            top.children.push(current);
            skip_json_ws(bytes, &mut idx);
            if idx >= bytes.len() {
                return Err("Unexpected end of JSON input.".to_string());
            }
            if bytes[idx] == top.kind.close_byte() {
                idx += 1;
                let frame = stack.pop().expect("top exists");
                current = OutlineNode {
                    name: frame.name,
                    kind: frame.kind.kind_str().to_string(),
                    start: frame.start,
                    end: positions.position(idx),
                    children: frame.children,
                };
            } else if bytes[idx] == b',' {
                idx += 1;
                skip_json_ws(bytes, &mut idx);
                if idx < bytes.len() && bytes[idx] == top.kind.close_byte() {
                    return Err("Trailing comma is not valid JSON.".to_string());
                }
                break None;
            } else {
                return Err(format!(
                    "Expected ',' or '{}' at byte offset {idx}",
                    top.kind.close_byte() as char
                ));
            }
        };

        if let Some(root_node) = finished_root {
            break root_node;
        }

        // Prepare next sibling of `stack.last()`.
        if stack.len() > 128 {
            return Err("JSON outline nesting exceeds 128 levels.".to_string());
        }
        skip_json_ws(bytes, &mut idx);
        pending_start_offset = idx;
        let top = stack.last().expect("non-empty stack");
        match top.kind {
            JsonContainerKind::Object => {
                pending_name = parse_json_string(content, &mut idx)?;
                skip_json_ws(bytes, &mut idx);
                if idx >= bytes.len() || bytes[idx] != b':' {
                    return Err(format!("Expected ':' after object key at byte {idx}"));
                }
                idx += 1;
            }
            JsonContainerKind::Array => {
                pending_name = format!("[{}]", top.children.len());
            }
        }
    };

    skip_json_ws(bytes, &mut idx);
    if idx < bytes.len() {
        return Err(format!(
            "Unexpected trailing JSON content at byte offset {idx}"
        ));
    }

    Ok(if root.kind == "object" || root.kind == "array" {
        root.children
    } else {
        vec![root]
    })
}

/// Validate JSON syntax and extract a structural outline preserving duplicate object keys
/// and exact UTF-16 key positions (max nesting depth 128).
pub fn json_outline(content: &str) -> OutlineResult {
    let label = outline_label(OutlineMode::Json).to_string();
    match parse_json_outline_nodes(content) {
        Ok(nodes) => OutlineResult {
            status: OutlineStatus::Ready,
            label,
            nodes,
            message: None,
        },
        Err(msg) => OutlineResult {
            status: OutlineStatus::Error,
            label,
            nodes: Vec::new(),
            message: Some(msg),
        },
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod native_ast {
    use super::{
        outline_label, OutlineMode, OutlineNode, OutlineResult, OutlineStatus, SourcePositions,
    };
    use tree_sitter::{Language, Node, Parser};

    struct ExtractedSymbol {
        name: String,
        kind: &'static str,
        start_byte: usize,
        end_byte: usize,
    }

    fn node_text<'a>(node: Node<'_>, source: &'a str) -> &'a str {
        &source[node.start_byte()..node.end_byte()]
    }

    fn named_symbol(syntax: Node<'_>, kind: &'static str, source: &str) -> Option<ExtractedSymbol> {
        let name_node = syntax.child_by_field_name("name")?;
        Some(ExtractedSymbol {
            name: node_text(name_node, source).to_string(),
            kind,
            start_byte: name_node.start_byte(),
            end_byte: syntax.end_byte(),
        })
    }

    fn pop_ast_parent(parents: &mut Vec<(usize, OutlineNode)>, root: &mut Vec<OutlineNode>) {
        if let Some((_, completed)) = parents.pop() {
            if let Some((_, parent)) = parents.last_mut() {
                parent.children.push(completed);
            } else {
                root.push(completed);
            }
        }
    }

    fn walk_outline<F>(
        mode: OutlineMode,
        language: Language,
        content: &str,
        extract: F,
    ) -> OutlineResult
    where
        F: Fn(Node<'_>, &str) -> Option<ExtractedSymbol>,
    {
        let label = outline_label(mode).to_string();
        let mut parser = Parser::new();
        if let Err(err) = parser.set_language(&language) {
            return OutlineResult {
                status: OutlineStatus::Error,
                label,
                nodes: Vec::new(),
                message: Some(format!("Failed to initialize parser: {err}")),
            };
        }
        let Some(tree) = parser.parse(content, None) else {
            return OutlineResult {
                status: OutlineStatus::Error,
                label,
                nodes: Vec::new(),
                message: Some("Tree-sitter parser did not produce a syntax tree.".to_string()),
            };
        };

        let positions = SourcePositions::new(content);
        let mut nodes: Vec<OutlineNode> = Vec::new();
        let mut parents: Vec<(usize, OutlineNode)> = Vec::new();
        let mut cursor = tree.walk();
        let mut depth: usize = 0;

        loop {
            while parents.last().is_some_and(|(d, _)| *d >= depth) {
                pop_ast_parent(&mut parents, &mut nodes);
            }

            let syntax = cursor.node();
            if let Some(symbol) = extract(syntax, content) {
                let node = OutlineNode {
                    name: symbol.name,
                    kind: symbol.kind.to_string(),
                    start: positions.position(symbol.start_byte),
                    end: positions.position(symbol.end_byte),
                    children: Vec::new(),
                };
                parents.push((depth, node));
            }

            if cursor.goto_first_child() {
                depth += 1;
                continue;
            }
            while !cursor.goto_next_sibling() {
                if !cursor.goto_parent() {
                    while !parents.is_empty() {
                        pop_ast_parent(&mut parents, &mut nodes);
                    }
                    let message = if tree.root_node().has_error() {
                        Some("Syntax errors detected; recovered declarations shown.".to_string())
                    } else {
                        None
                    };
                    return OutlineResult {
                        status: OutlineStatus::Ready,
                        label,
                        nodes,
                        message,
                    };
                }
                depth -= 1;
            }
        }
    }

    pub fn python_outline(content: &str) -> OutlineResult {
        walk_outline(
            OutlineMode::Python,
            tree_sitter_python::LANGUAGE.into(),
            content,
            |syntax, src| match syntax.kind() {
                "class_definition" => named_symbol(syntax, "class", src),
                "function_definition" => named_symbol(syntax, "function", src),
                _ => None,
            },
        )
    }

    pub fn go_outline(content: &str) -> OutlineResult {
        walk_outline(
            OutlineMode::Go,
            tree_sitter_go::LANGUAGE.into(),
            content,
            |syntax, src| match syntax.kind() {
                "function_declaration" => named_symbol(syntax, "function", src),
                "method_declaration" => named_symbol(syntax, "method", src),
                "type_spec" => {
                    let name_node = syntax.child_by_field_name("name")?;
                    let kind = match syntax.child_by_field_name("type").map(|t| t.kind()) {
                        Some("struct_type") => "struct",
                        Some("interface_type") => "interface",
                        _ => "type",
                    };
                    Some(ExtractedSymbol {
                        name: node_text(name_node, src).to_string(),
                        kind,
                        start_byte: name_node.start_byte(),
                        end_byte: syntax.end_byte(),
                    })
                }
                _ => None,
            },
        )
    }

    pub fn rust_outline(content: &str) -> OutlineResult {
        walk_outline(
            OutlineMode::Rust,
            tree_sitter_rust::LANGUAGE.into(),
            content,
            |syntax, src| match syntax.kind() {
                "function_item" => named_symbol(syntax, "function", src),
                "struct_item" => named_symbol(syntax, "struct", src),
                "enum_item" => named_symbol(syntax, "enum", src),
                "trait_item" => named_symbol(syntax, "trait", src),
                "impl_item" => {
                    let trait_node = syntax.child_by_field_name("trait");
                    let type_node = syntax.child_by_field_name("type");
                    let name = match (trait_node, type_node) {
                        (Some(t), Some(ty)) => {
                            format!("impl {} for {}", node_text(t, src), node_text(ty, src))
                        }
                        (None, Some(ty)) => format!("impl {}", node_text(ty, src)),
                        _ => "impl".to_string(),
                    };
                    let start_byte = trait_node.or(type_node).unwrap_or(syntax).start_byte();
                    Some(ExtractedSymbol {
                        name,
                        kind: "impl",
                        start_byte,
                        end_byte: syntax.end_byte(),
                    })
                }
                _ => None,
            },
        )
    }

    const MAX_DECLARATOR_DEPTH: usize = 64;

    fn extract_cpp_declarator_name<'a>(
        declarator: Option<Node<'a>>,
        mut depth: usize,
    ) -> Option<Node<'a>> {
        let mut curr = declarator;
        while let Some(node) = curr {
            if depth > MAX_DECLARATOR_DEPTH {
                return None;
            }
            match node.kind() {
                "identifier"
                | "field_identifier"
                | "qualified_identifier"
                | "destructor_name"
                | "operator_name" => return Some(node),
                _ => {}
            }
            if let Some(inner) = node.child_by_field_name("declarator") {
                depth += 1;
                curr = Some(inner);
                continue;
            }
            for i in 0..node.named_child_count() {
                if let Some(child) = node.named_child(i) {
                    if child.kind() != "parameter_list" {
                        if let Some(found) = extract_cpp_declarator_name(Some(child), depth + 1) {
                            return Some(found);
                        }
                    }
                }
            }
            break;
        }
        None
    }

    pub fn cpp_outline(content: &str) -> OutlineResult {
        walk_outline(
            OutlineMode::Cpp,
            tree_sitter_cpp::LANGUAGE.into(),
            content,
            |syntax, src| match syntax.kind() {
                "namespace_definition" => named_symbol(syntax, "namespace", src),
                "class_specifier" => named_symbol(syntax, "class", src),
                "struct_specifier" => named_symbol(syntax, "struct", src),
                "function_definition" => {
                    let declarator = syntax.child_by_field_name("declarator");
                    let name_node = extract_cpp_declarator_name(declarator, 0)?;
                    Some(ExtractedSymbol {
                        name: node_text(name_node, src).to_string(),
                        kind: "function",
                        start_byte: name_node.start_byte(),
                        end_byte: syntax.end_byte(),
                    })
                }
                _ => None,
            },
        )
    }

    pub fn java_outline(content: &str) -> OutlineResult {
        walk_outline(
            OutlineMode::Java,
            tree_sitter_java::LANGUAGE.into(),
            content,
            |syntax, src| match syntax.kind() {
                "class_declaration" => named_symbol(syntax, "class", src),
                "interface_declaration" => named_symbol(syntax, "interface", src),
                "enum_declaration" => named_symbol(syntax, "enum", src),
                "method_declaration" => named_symbol(syntax, "method", src),
                "constructor_declaration" => named_symbol(syntax, "constructor", src),
                _ => None,
            },
        )
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub use native_ast::{cpp_outline, go_outline, java_outline, python_outline, rust_outline};

/// Extract a syntax or structural outline for `(content, language, file_name)`.
///
/// - `Markdown` and `Json` run on all targets (native and `wasm32`).
/// - `Python`, `Go`, `Rust`, `Cpp`, and `Java` use native `tree-sitter` on `not(wasm32)` and
///   return `OutlineStatus::Unsupported` on `wasm32`.
/// - `Javascript`, `Typescript`, `Jsx`, `Tsx`, and `Unsupported` return `OutlineStatus::Unsupported`
///   with an explanatory message (Monaco handles JS/TS in the web host).
pub fn extract_outline(content: &str, language: &str, file_name: &str) -> OutlineResult {
    let mode = outline_mode(language, file_name);
    match mode {
        OutlineMode::Markdown => markdown_outline(content),
        OutlineMode::Json => json_outline(content),
        #[cfg(not(target_arch = "wasm32"))]
        OutlineMode::Python => python_outline(content),
        #[cfg(not(target_arch = "wasm32"))]
        OutlineMode::Go => go_outline(content),
        #[cfg(not(target_arch = "wasm32"))]
        OutlineMode::Rust => rust_outline(content),
        #[cfg(not(target_arch = "wasm32"))]
        OutlineMode::Cpp => cpp_outline(content),
        #[cfg(not(target_arch = "wasm32"))]
        OutlineMode::Java => java_outline(content),
        #[cfg(target_arch = "wasm32")]
        OutlineMode::Python
        | OutlineMode::Go
        | OutlineMode::Rust
        | OutlineMode::Cpp
        | OutlineMode::Java => OutlineResult {
            status: OutlineStatus::Unsupported,
            label: outline_label(mode).to_string(),
            nodes: Vec::new(),
            message: Some(format!(
                "Native Tree-sitter AST outline for {} is unavailable on wasm32 targets.",
                outline_label(mode)
            )),
        },
        OutlineMode::Javascript | OutlineMode::Typescript | OutlineMode::Jsx | OutlineMode::Tsx => {
            let label = outline_label(mode).to_string();
            OutlineResult {
                status: OutlineStatus::Unsupported,
                label: label.clone(),
                nodes: Vec::new(),
                message: Some(format!(
                    "Monaco handles {label} in the web host; native AST extraction is not used."
                )),
            }
        }
        OutlineMode::Unsupported => OutlineResult {
            status: OutlineStatus::Unsupported,
            label: outline_label(mode).to_string(),
            nodes: Vec::new(),
            message: Some(format!(
                "No syntax outline for {language}. Supported AST: JavaScript/JSX, TypeScript/TSX, Python, Go, Rust, C++, Java. Structural: Markdown, JSON."
            )),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_outline_mode_and_label_parity() {
        assert_eq!(
            outline_mode("typescript", "Component.TSX"),
            OutlineMode::Tsx
        );
        assert_eq!(
            outline_mode("javascript", "Component.jsx"),
            OutlineMode::Jsx
        );
        assert_eq!(
            outline_mode("javascript", "app.js"),
            OutlineMode::Javascript
        );
        assert_eq!(
            outline_mode("typescript", "Component.ts"),
            OutlineMode::Typescript
        );
        assert_eq!(outline_mode("python", "script.py"), OutlineMode::Python);
        assert_eq!(outline_mode("rust", "lib.rs"), OutlineMode::Rust);
        assert_eq!(outline_mode("rs", "unknown"), OutlineMode::Rust);
        assert_eq!(outline_mode("go", "main.go"), OutlineMode::Go);
        assert_eq!(outline_mode("golang", "unknown"), OutlineMode::Go);
        assert_eq!(outline_mode("cpp", "main.cpp"), OutlineMode::Cpp);
        assert_eq!(outline_mode("c++", "header.hpp"), OutlineMode::Cpp);
        assert_eq!(outline_mode("plaintext", "foo.h"), OutlineMode::Cpp);
        assert_eq!(outline_mode("java", "App.java"), OutlineMode::Java);
        assert_eq!(outline_mode("markdown", "README.md"), OutlineMode::Markdown);
        assert_eq!(outline_mode("json", "pkg.json"), OutlineMode::Json);
        assert_eq!(outline_mode("ruby", "fake.ts"), OutlineMode::Unsupported);
        assert_eq!(
            outline_mode("plaintext", "fake.py"),
            OutlineMode::Unsupported
        );
        assert_eq!(
            outline_mode("javascript", "fake.go"),
            OutlineMode::Javascript
        );

        assert_eq!(
            outline_label(OutlineMode::Markdown),
            "Markdown headings · structural (not AST)"
        );
        assert_eq!(
            outline_label(OutlineMode::Json),
            "JSON structure · structural (not AST)"
        );
        assert_eq!(
            outline_label(OutlineMode::Python),
            "Python syntax · Tree-sitter AST"
        );
        assert_eq!(
            outline_label(OutlineMode::Tsx),
            "TSX syntax · Monaco AST (TypeScript 5.4.5)"
        );
        assert_eq!(
            outline_label(OutlineMode::Unsupported),
            "Outline unavailable"
        );
    }

    #[test]
    fn test_utf16_source_positions() {
        let source = "🐍 Café\r\n  méthode";
        let methode_offset = source.find("méthode").unwrap();
        assert_eq!(
            source_position(source, methode_offset),
            OutlinePosition { line: 2, column: 3 }
        );
        // After '🐍' (4 UTF-8 bytes = 2 UTF-16 code units), column is 3.
        assert_eq!(
            source_position(source, "🐍".len()),
            OutlinePosition { line: 1, column: 3 }
        );
        // Byte offset beyond end clamps safely.
        assert_eq!(
            source_position(source, 9999),
            OutlinePosition {
                line: 2,
                column: 10
            }
        );
    }

    #[test]
    fn test_markdown_outline_fences_comments_setext_empty() {
        let source = "# Café\r\n## Child ##\r\n```python\r\n# Fake\r\n```\r\n<!--\r\n# Hidden\r\n-->\r\nNext 🐍\r\n=======\r\n    # Indented\r\n\"# string\"";
        let result = markdown_outline(source);
        assert_eq!(result.status, OutlineStatus::Ready);
        assert_eq!(result.label, "Markdown headings · structural (not AST)");
        let names: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(names, vec!["Café", "Next 🐍"]);
        assert_eq!(result.nodes[0].kind, "heading 1");
        assert_eq!(result.nodes[0].children.len(), 1);
        assert_eq!(result.nodes[0].children[0].name, "Child");
        assert_eq!(result.nodes[0].children[0].kind, "heading 2");
        assert_eq!(
            result.nodes[1].start,
            OutlinePosition { line: 9, column: 1 }
        );
        assert_eq!(result.nodes[1].kind, "heading 1");

        // Longer fence + #real rejection
        let longer = markdown_outline("~~~\n# fake\n~~~~\n#real\n# Real");
        assert_eq!(longer.nodes.len(), 1);
        assert_eq!(longer.nodes[0].name, "Real");

        // Comment inside code fence must not swallow subsequent heading
        let comment_in_fence = markdown_outline("```html\n<!--\n```\n# Visible");
        assert_eq!(comment_in_fence.nodes.len(), 1);
        assert_eq!(comment_in_fence.nodes[0].name, "Visible");

        // Empty heading & setext h2 & list exclusion
        let edge = markdown_outline("##   \n- not setext\n---\nSubheading\n---");
        assert_eq!(edge.nodes.len(), 2);
        assert_eq!(edge.nodes[0].name, "(empty heading)");
        assert_eq!(edge.nodes[0].kind, "heading 2");
        assert_eq!(edge.nodes[1].name, "Subheading");
        assert_eq!(edge.nodes[1].kind, "heading 2");
    }

    #[test]
    fn test_json_outline_unicode_duplicates_and_depth_limit() {
        let source =
            "{\n  \"🐍\": {\"quote\\\"\": [true, null, \"class Fake:\"]},\n  \"x\": 1, \"x\": 2\n}";
        let result = json_outline(source);
        assert_eq!(result.status, OutlineStatus::Ready);
        let top_names: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
        assert_eq!(top_names, vec!["🐍", "x", "x"]);
        assert_eq!(
            result.nodes[0].start,
            OutlinePosition { line: 2, column: 3 }
        );
        assert_eq!(result.nodes[0].children[0].name, "quote\"");
        let arr_kinds: Vec<&str> = result.nodes[0].children[0]
            .children
            .iter()
            .map(|n| n.kind.as_str())
            .collect();
        assert_eq!(arr_kinds, vec!["boolean", "null", "string"]);

        // Invalid JSON produces Error
        let bad = json_outline("{\"unfinished\":");
        assert_eq!(bad.status, OutlineStatus::Error);
        assert!(bad.nodes.is_empty());
        assert!(bad.message.is_some());

        // Large flat array (10,000 items) succeeds without truncation
        let large = format!(
            "[{}]",
            (0..10_000)
                .map(|i| i.to_string())
                .collect::<Vec<_>>()
                .join(",")
        );
        let large_res = json_outline(&large);
        assert_eq!(large_res.status, OutlineStatus::Ready);
        assert_eq!(large_res.nodes.len(), 10_000);

        // Depth 128 succeeds (128 nested `[` means `0` is at depth 128)
        let ok_128 = format!("{}0{}", "[".repeat(128), "]".repeat(128));
        assert_eq!(json_outline(&ok_128).status, OutlineStatus::Ready);

        // Depth > 128 fails with exact message
        let too_deep = format!("{}0{}", "[".repeat(130), "]".repeat(130));
        let deep_res = json_outline(&too_deep);
        assert_eq!(deep_res.status, OutlineStatus::Error);
        assert_eq!(
            deep_res.message.as_deref(),
            Some("JSON outline nesting exceeds 128 levels.")
        );

        // Scalar root
        let scalar = json_outline("42");
        assert_eq!(scalar.status, OutlineStatus::Ready);
        assert_eq!(scalar.nodes.len(), 1);
        assert_eq!(scalar.nodes[0].name, "(root)");
        assert_eq!(scalar.nodes[0].kind, "number");
    }

    #[test]
    fn test_json_outline_empty_container_depth_and_node_cap() {
        // Empty container at exact depth 128 succeeds, depth 129 fails consistently.
        let empty_128 = format!("{}{}", "[".repeat(128), "]".repeat(128));
        assert_eq!(json_outline(&empty_128).status, OutlineStatus::Ready);

        let empty_129 = format!("{}{}", "[".repeat(129), "]".repeat(129));
        let res_129 = json_outline(&empty_129);
        assert_eq!(res_129.status, OutlineStatus::Error);
        assert_eq!(
            res_129.message.as_deref(),
            Some("JSON outline nesting exceeds 128 levels.")
        );

        let mixed_129 = format!("{}{{}}{}", "[".repeat(128), "]".repeat(128));
        assert_eq!(json_outline(&mixed_129).status, OutlineStatus::Error);

        // Node cap: 100,000 nodes succeeds, 100,001 fails cleanly.
        let at_cap = format!("[{}]", vec!["0"; 100_000].join(","));
        let ok_cap = json_outline(&at_cap);
        assert_eq!(ok_cap.status, OutlineStatus::Ready);
        assert_eq!(ok_cap.nodes.len(), 100_000);

        let over_cap = format!("[{}]", vec!["0"; 100_001].join(","));
        let err_cap = json_outline(&over_cap);
        assert_eq!(err_cap.status, OutlineStatus::Error);
        assert_eq!(
            err_cap.message.as_deref(),
            Some("JSON outline exceeds 100000 nodes.")
        );

        let empty_arrays_over_cap = format!("[{}]", vec!["[]"; 100_001].join(","));
        assert_eq!(
            json_outline(&empty_arrays_over_cap).status,
            OutlineStatus::Error
        );
    }

    #[test]
    fn test_serde_json_contract() {
        let res = extract_outline("# Hello", "markdown", "README.md");
        let serialized = serde_json::to_value(&res).unwrap();
        assert_eq!(serialized["status"], "ready");
        assert_eq!(
            serialized["label"],
            "Markdown headings · structural (not AST)"
        );
        assert!(serialized.get("message").is_none());
        assert_eq!(serialized["nodes"][0]["name"], "Hello");
        assert_eq!(serialized["nodes"][0]["kind"], "heading 1");
        assert_eq!(serialized["nodes"][0]["start"]["line"], 1);
        assert_eq!(serialized["nodes"][0]["start"]["column"], 1);

        let unsup = extract_outline("puts 'hi'", "ruby", "app.rb");
        let unsup_json = serde_json::to_value(&unsup).unwrap();
        assert_eq!(unsup_json["status"], "unsupported");
        assert_eq!(unsup_json["label"], "Outline unavailable");
        assert!(unsup_json["message"].as_str().unwrap().contains("ruby"));
    }

    #[cfg(not(target_arch = "wasm32"))]
    mod native_tests {
        use super::*;

        #[test]
        fn test_python_tree_sitter_unicode_nested_and_error_recovery() {
            let content = "# def fake():\ntext=\"class Fake:\"\n@decorator\nclass Café:\n    async def méthode(self):\n        def inner():\n            return \"🐍\"\n        return inner()\n\ndef broken(:\n    pass\n";
            let result = extract_outline(content, "python", "app.py");
            assert_eq!(result.status, OutlineStatus::Ready);
            assert_eq!(result.label, "Python syntax · Tree-sitter AST");
            let top: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
            assert_eq!(top, vec!["Café", "broken"]);
            assert_eq!(result.nodes[0].kind, "class");
            assert_eq!(result.nodes[0].children[0].name, "méthode");
            assert_eq!(result.nodes[0].children[0].kind, "function");
            assert_eq!(
                result.nodes[0].children[0].start,
                OutlinePosition {
                    line: 5,
                    column: 15
                }
            );
            assert_eq!(result.nodes[0].children[0].children[0].name, "inner");
            assert_eq!(
                result.message.as_deref(),
                Some("Syntax errors detected; recovered declarations shown.")
            );

            // Comments and strings do not invent symbols
            let clean = python_outline("text=\"def fake():\"\n# class Fake:\n");
            assert!(clean.nodes.is_empty());
            assert!(clean.message.is_none());

            // UTF-16 column after emoji
            let emoji = python_outline("if \"🐍\":\n    def méthode():\n        pass\n");
            assert_eq!(emoji.nodes[0].start, OutlinePosition { line: 2, column: 9 });
        }

        #[test]
        fn test_go_tree_sitter() {
            let content = r#"package main

type Config struct {
    Host string
}

type Reader interface {
    Read() []byte
}

type Alias string

func NewConfig() *Config {
    return &Config{}
}

func (c *Config) GetHost() string {
    return c.Host
}
"#;
            let result = extract_outline(content, "go", "main.go");
            assert_eq!(result.status, OutlineStatus::Ready);
            assert_eq!(result.label, "Go syntax · Tree-sitter AST");
            let summary: Vec<(&str, &str)> = result
                .nodes
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                summary,
                vec![
                    ("Config", "struct"),
                    ("Reader", "interface"),
                    ("Alias", "type"),
                    ("NewConfig", "function"),
                    ("GetHost", "method"),
                ]
            );
        }

        #[test]
        fn test_rust_tree_sitter() {
            let content = r#"
struct Point {
    x: i32,
    y: i32,
}

enum State {
    Running,
    Stopped,
}

trait Action {
    fn execute(&self);
}

impl Action for Point {
    fn execute(&self) {}
}

impl Point {
    fn origin() -> Self {
        Self { x: 0, y: 0 }
    }
}

fn calculate() -> i32 {
    42
}
"#;
            let result = extract_outline(content, "rust", "lib.rs");
            assert_eq!(result.status, OutlineStatus::Ready);
            assert_eq!(result.label, "Rust syntax · Tree-sitter AST");
            let summary: Vec<(&str, &str)> = result
                .nodes
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                summary,
                vec![
                    ("Point", "struct"),
                    ("State", "enum"),
                    ("Action", "trait"),
                    ("impl Action for Point", "impl"),
                    ("impl Point", "impl"),
                    ("calculate", "function"),
                ]
            );
            assert_eq!(result.nodes[3].children[0].name, "execute");
            assert_eq!(result.nodes[4].children[0].name, "origin");
        }

        #[test]
        fn test_cpp_tree_sitter() {
            let content = r#"
namespace Engine {
    class Renderer {
    public:
        void render() {}
        ~Renderer() {}
    };

    struct Vertex {
        float x, y, z;
    };
}

int main() {
    return 0;
}
"#;
            let result = extract_outline(content, "cpp", "main.cpp");
            assert_eq!(result.status, OutlineStatus::Ready);
            assert_eq!(result.label, "C++ syntax · Tree-sitter AST");
            let top: Vec<&str> = result.nodes.iter().map(|n| n.name.as_str()).collect();
            assert_eq!(top, vec!["Engine", "main"]);
            let ns_children: Vec<(&str, &str)> = result.nodes[0]
                .children
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                ns_children,
                vec![("Renderer", "class"), ("Vertex", "struct")]
            );
            let renderer_children: Vec<(&str, &str)> = result.nodes[0].children[0]
                .children
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                renderer_children,
                vec![("render", "function"), ("~Renderer", "function")]
            );
        }

        #[test]
        fn test_java_tree_sitter() {
            let content = r#"
public class Server {
    public Server() {}
    public void start() {}
}

public interface Service {
    void handle();
}

public enum Status {
    ONLINE,
    OFFLINE
}
"#;
            let result = extract_outline(content, "java", "Server.java");
            assert_eq!(result.status, OutlineStatus::Ready);
            assert_eq!(result.label, "Java syntax · Tree-sitter AST");
            let top: Vec<(&str, &str)> = result
                .nodes
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                top,
                vec![
                    ("Server", "class"),
                    ("Service", "interface"),
                    ("Status", "enum"),
                ]
            );
            let server_children: Vec<(&str, &str)> = result.nodes[0]
                .children
                .iter()
                .map(|n| (n.name.as_str(), n.kind.as_str()))
                .collect();
            assert_eq!(
                server_children,
                vec![("Server", "constructor"), ("start", "method")]
            );
        }

        #[test]
        fn test_js_ts_returns_unsupported_noting_monaco() {
            let ts_res = extract_outline("export function hi() {}", "typescript", "app.ts");
            assert_eq!(ts_res.status, OutlineStatus::Unsupported);
            assert!(ts_res.message.as_deref().unwrap().contains("Monaco"));
        }

        #[test]
        fn test_cpp_deeply_nested_declarator_bounded() {
            let nested = format!("int {}f(){}{{}}", "(*".repeat(80), ")()".repeat(80));
            let res = cpp_outline(&nested);
            assert_eq!(res.status, OutlineStatus::Ready);
            assert!(res.nodes.is_empty());
        }
    }
}
