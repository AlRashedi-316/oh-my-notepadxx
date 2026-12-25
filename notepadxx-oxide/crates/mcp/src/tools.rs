//! MCP tool definitions and handlers backed by `DesktopShell` and `OxideBuffer`.

use crate::bridge::{is_whiteboard_bridge_tool, whiteboard_tool_definitions, DEFAULT_BRIDGE_PORT};
use crate::excalidraw::{
    convert_mermaid_to_excalidraw, inspect_scene, DrawMode, ElementSpec, ExcalidrawScene,
    MermaidConversionOptions,
};
use crate::protocol::INVALID_PARAMS;
use crate::server::McpServer;
use notepadxx_core::buffer::{LineEnding, OxideBuffer};
use notepadxx_core::cursor::{CursorPosition, Selection, SelectionSet};
use notepadxx_core::search::{SearchEngine, SearchMatch, SearchOptions};
use notepadxx_core::syntax::extract_outline;
use notepadxx_desktop::config::{PaneId, SplitDirection};
use notepadxx_desktop::git::{diff_workdir_patch_bounded, inspect_repository};
use notepadxx_desktop::preview::{
    build_html_preview_document, prepare_mermaid_source, render_markdown_preview,
    validate_and_summarize_excalidraw, HtmlPreviewPolicyOptions, PreviewPolicyOptions,
};
use notepadxx_desktop::sandbox::{run_script_sandboxed_with_worker, DEFAULT_SCRIPT_TIMEOUT_MS};
use notepadxx_desktop::shell::{validate_tab_name, DesktopShell, TabDocument};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::ops::Range;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

const MAX_SEARCH_MATCHES: usize = 10_000;
const DEFAULT_SEARCH_TIMEOUT_MS: u64 = 2_000;
const MAX_GIT_DIFF_BYTES: usize = 256 * 1024;
const MAX_UNSAVED_DIFF_BYTES: usize = 8 * 1024;

/// Output returned by executing a valid MCP tool.
pub struct ToolCallOutput {
    pub result: Value,
    pub updated_uris: Vec<String>,
    pub sync_workspace: bool,
}

impl ToolCallOutput {
    fn ok(payload: Value) -> Self {
        let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
        Self {
            result: json!({
                "content": [{ "type": "text", "text": text }],
                "isError": false
            }),
            updated_uris: Vec::new(),
            sync_workspace: false,
        }
    }

    fn err(message: impl Into<String>) -> Self {
        Self {
            result: json!({
                "content": [{ "type": "text", "text": message.into() }],
                "isError": true
            }),
            updated_uris: Vec::new(),
            sync_workspace: false,
        }
    }

    fn with_updates(mut self, uris: Vec<String>, sync_workspace: bool) -> Self {
        self.updated_uris = uris;
        self.sync_workspace = sync_workspace;
        self
    }
}

/// Returns the JSON Schema definitions for all 27 MCP tools (19 offline + 8 opt-in live bridge).
pub fn tool_definitions() -> Value {
    let mut defs = match json!([
        {
            "name": "list_tabs",
            "description": "List open editor tabs, active pane layout, dirty status, and OCC revisions.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "include_unsaved_diff": { "type": "boolean", "default": false }
                }
            }
        },
        {
            "name": "open_tab",
            "description": "Open a workspace file (via mmap) or create an in-memory tab in the specified pane.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "name": { "type": "string" },
                    "content": { "type": "string" },
                    "language": { "type": "string" },
                    "pane": { "type": "string", "enum": ["a", "b"] }
                }
            }
        },
        {
            "name": "close_tab",
            "description": "Close an open tab, refusing dirty buffers unless force is true.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "force": { "type": "boolean", "default": false }
                },
                "required": ["tab_id"]
            }
        },
        {
            "name": "switch_tab",
            "description": "Focus a tab in the active or specified editor pane.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "pane": { "type": "string", "enum": ["a", "b"] }
                },
                "required": ["tab_id"]
            }
        },
        {
            "name": "rename_tab",
            "description": "Rename an open tab (keeping tab_id immutable) and optionally update its language.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "name": { "type": "string" },
                    "language": { "type": "string" },
                    "expected_revision": { "type": "integer", "minimum": 0 }
                },
                "required": ["tab_id", "name"]
            }
        },
        {
            "name": "split_pane",
            "description": "Configure single, horizontal, or vertical split pane layout.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "layout": { "type": "string", "enum": ["single", "horizontal", "vertical"] },
                    "secondary_tab_id": { "type": "string" }
                },
                "required": ["layout"]
            }
        },
        {
            "name": "read_buffer",
            "description": "Read a 1-based inclusive line slice (or full buffer) without copying the full Rope.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "start_line": { "type": "integer", "minimum": 1 },
                    "end_line": { "type": "integer", "minimum": 1 }
                }
            }
        },
        {
            "name": "edit_buffer",
            "description": "Apply one or more non-overlapping 1-based line/column edits atomically with OCC revision checks.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "expected_revision": { "type": "integer", "minimum": 0 },
                    "description": { "type": "string" },
                    "operations": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "properties": {
                                "range": {
                                    "type": "object",
                                    "properties": {
                                        "start_line": { "type": "integer", "minimum": 1 },
                                        "start_column": { "type": "integer", "minimum": 1 },
                                        "end_line": { "type": "integer", "minimum": 1 },
                                        "end_column": { "type": "integer", "minimum": 1 }
                                    },
                                    "required": ["start_line", "start_column", "end_line", "end_column"]
                                },
                                "text": { "type": "string" }
                            },
                            "required": ["text"]
                        }
                    }
                },
                "required": ["operations"]
            }
        },
        {
            "name": "save_tab",
            "description": "Atomically write a tab buffer to disk within the workspace root (blocking .git writes).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "path": { "type": "string" }
                }
            }
        },
        {
            "name": "undo_redo",
            "description": "Undo or redo one or more transactions in a tab buffer.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["undo", "redo"] },
                    "tab_id": { "type": "string" },
                    "steps": { "type": "integer", "minimum": 1, "default": 1 },
                    "expected_revision": { "type": "integer", "minimum": 0 }
                },
                "required": ["action"]
            }
        },
        {
            "name": "search_replace",
            "description": "Search or replace across one tab or all tabs with regex, case-sensitivity, whole-word, and dry-run support.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string" },
                    "replacement": { "type": "string" },
                    "tab_id": { "type": "string" },
                    "is_regex": { "type": "boolean", "default": false },
                    "case_sensitive": { "type": "boolean", "default": false },
                    "whole_word": { "type": "boolean", "default": false },
                    "dry_run": { "type": "boolean", "default": false },
                    "max_matches": { "type": "integer", "minimum": 1, "maximum": 10000 },
                    "timeout_ms": { "type": "integer", "minimum": 1 },
                    "expected_revision": { "type": "integer", "minimum": 0 }
                },
                "required": ["query"]
            }
        },
        {
            "name": "extract_outline",
            "description": "Extract structural or Tree-sitter AST symbol outline for a tab or inline content.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "content": { "type": "string" },
                    "language": { "type": "string" },
                    "file_name": { "type": "string" }
                }
            }
        },
        {
            "name": "transform_buffer",
            "description": "Transform a buffer using built-in operations or a sandboxed --sandbox-worker script.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "mode": {
                        "type": "string",
                        "enum": ["starter", "script", "trim_lines", "uppercase", "lowercase", "sort_lines", "format_json"]
                    },
                    "starter_id": { "type": "string" },
                    "script_code": { "type": "string" },
                    "tab_id": { "type": "string" },
                    "expected_revision": { "type": "integer", "minimum": 0 },
                    "timeout_ms": { "type": "integer", "minimum": 1 }
                },
                "required": ["mode"]
            }
        },
        {
            "name": "validate_document",
            "description": "Validate HTML, Markdown, Mermaid, Excalidraw, or JSON documents and return diagnostics.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "format": { "type": "string", "enum": ["html", "markdown", "mermaid", "excalidraw", "json"] }
                }
            }
        },
        {
            "name": "git_inspect",
            "description": "Inspect local git repository status and optional workdir diff (truncated at 256 KiB).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "rel_path": { "type": "string" },
                    "include_diff": { "type": "boolean", "default": false }
                }
            }
        },
        {
            "name": "create_excalidraw_scene",
            "description": "Create a zero-freeze Excalidraw v2 scene in a new tab and optionally save it atomically to disk. Oh My NotepadXX automatically adapts Excalidraw's canonical light-space canvas (`viewBackgroundColor: \"#ffffff\"`, `#1e1e1e` strokes) to the user's active Dark/Light theme, so omit `theme` unless targeting a standalone external viewer.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" },
                    "name": { "type": "string" },
                    "source": { "type": "string" },
                    "theme": { "type": "string", "enum": ["light", "dark"] },
                    "view_background_color": { "type": "string" },
                    "elements": { "type": "array", "items": { "type": "object" } },
                    "save": { "type": "boolean" },
                    "pretty": { "type": "boolean", "default": true },
                    "pane": { "type": "string", "enum": ["a", "b"] }
                }
            }
        },
        {
            "name": "draw_excalidraw_elements",
            "description": "Append, upsert, replace, group, or delete shapes, text, lines, and bound 2-point arrows in an Excalidraw v2 tab with OCC and zero-freeze normalization.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "expected_revision": { "type": "integer", "minimum": 0 },
                    "mode": { "type": "string", "enum": ["append", "upsert", "replace"], "default": "append" },
                    "elements": { "type": "array", "items": { "type": "object" } },
                    "delete_ids": { "type": "array", "items": { "type": "string" } },
                    "group_element_ids": { "type": "array", "items": { "type": "string" } },
                    "group_id": { "type": "string" },
                    "path": { "type": "string" },
                    "save": { "type": "boolean" },
                    "pretty": { "type": "boolean", "default": true }
                }
            }
        },
        {
            "name": "mermaid_to_excalidraw",
            "description": "Convert Mermaid flowchart/graph or sequenceDiagram into a zero-freeze Excalidraw v2 scene. Oh My NotepadXX automatically adapts Excalidraw's canonical light-space canvas (`viewBackgroundColor: \"#ffffff\"`, `#1e1e1e` strokes) to the user's active Dark/Light theme, so omit `theme` unless targeting a standalone external viewer.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "mermaid": { "type": "string" },
                    "source_tab_id": { "type": "string" },
                    "source_path": { "type": "string" },
                    "target_tab_id": { "type": "string" },
                    "expected_revision": { "type": "integer", "minimum": 0 },
                    "path": { "type": "string" },
                    "name": { "type": "string" },
                    "save": { "type": "boolean" },
                    "theme": { "type": "string", "enum": ["light", "dark"] },
                    "font_size": { "type": "number", "minimum": 6 },
                    "vertical_spacing": { "type": "number", "minimum": 0 },
                    "pretty": { "type": "boolean", "default": true },
                    "pane": { "type": "string", "enum": ["a", "b"] }
                }
            }
        },
        {
            "name": "inspect_excalidraw_scene",
            "description": "Inspect and validate an Excalidraw v2 scene from a tab, file path, or inline JSON, returning metrics, bounds, groups, and zero-freeze diagnostics.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "tab_id": { "type": "string" },
                    "path": { "type": "string" },
                    "content": { "type": "string" },
                    "include_elements": { "type": "boolean", "default": true },
                    "include_deleted": { "type": "boolean", "default": false }
                }
            }
        }
    ]) {
        Value::Array(items) => items,
        _ => Vec::new(),
    };
    defs.extend(whiteboard_tool_definitions());
    Value::Array(defs)
}

/// Dispatches `tools/call` to one of the 27 registered tool handlers.
pub fn call_tool(
    server: &mut McpServer,
    name: &str,
    raw_args: Option<Value>,
) -> Result<ToolCallOutput, (i64, String)> {
    let args_val = raw_args.unwrap_or_else(|| json!({}));
    if !args_val.is_object() {
        return Err((
            INVALID_PARAMS,
            "Tool 'arguments' must be a JSON object".to_string(),
        ));
    }

    match name {
        "list_tabs" => handle_list_tabs(server, parse_args(args_val)?),
        "open_tab" => handle_open_tab(server, parse_args(args_val)?),
        "close_tab" => handle_close_tab(server, parse_args(args_val)?),
        "switch_tab" => handle_switch_tab(server, parse_args(args_val)?),
        "rename_tab" => handle_rename_tab(server, parse_args(args_val)?),
        "split_pane" => handle_split_pane(server, parse_args(args_val)?),
        "read_buffer" => handle_read_buffer(server, parse_args(args_val)?),
        "edit_buffer" => handle_edit_buffer(server, parse_args(args_val)?),
        "save_tab" => handle_save_tab(server, parse_args(args_val)?),
        "undo_redo" => handle_undo_redo(server, parse_args(args_val)?),
        "search_replace" => handle_search_replace(server, parse_args(args_val)?),
        "extract_outline" => handle_extract_outline(server, parse_args(args_val)?),
        "transform_buffer" => handle_transform_buffer(server, parse_args(args_val)?),
        "validate_document" => handle_validate_document(server, parse_args(args_val)?),
        "git_inspect" => handle_git_inspect(server, parse_args(args_val)?),
        "create_excalidraw_scene" => handle_create_excalidraw_scene(server, parse_args(args_val)?),
        "draw_excalidraw_elements" => {
            handle_draw_excalidraw_elements(server, parse_args(args_val)?)
        }
        "mermaid_to_excalidraw" => handle_mermaid_to_excalidraw(server, parse_args(args_val)?),
        "inspect_excalidraw_scene" => {
            handle_inspect_excalidraw_scene(server, parse_args(args_val)?)
        }
        _ if is_whiteboard_bridge_tool(name) => {
            handle_whiteboard_bridge_tool(server, name, args_val)
        }
        _ => Err((INVALID_PARAMS, format!("Unknown tool: '{name}'"))),
    }
}

fn is_mutating_bridge_tool(name: &str, args: &Value) -> bool {
    match name {
        "insert_whiteboard_stencil"
        | "mutate_whiteboard_elements"
        | "control_whiteboard_viewport"
        | "install_whiteboard_library" => true,
        // Read-only catalog lookup (local stencil library + marketplace index): safe under --read-only.
        "browse_whiteboard_marketplace" => false,
        "render_diagram" => {
            args.get("insertIntoScene").and_then(Value::as_bool) == Some(true)
                || args.get("applyToCanvas").and_then(Value::as_bool) == Some(true)
        }
        _ => false,
    }
}

fn handle_whiteboard_bridge_tool(
    server: &McpServer,
    name: &str,
    args_val: Value,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() && is_mutating_bridge_tool(name, &args_val) {
        return Ok(ToolCallOutput::err(format!(
            "Operation '{name}' denied in --read-only mode"
        )));
    }

    let Some(bridge) = server.bridge.as_ref() else {
        return Ok(ToolCallOutput::err(format!(
            "Live browser whiteboard bridge is not active for '{name}'. Restart notepadxx-mcp with --bridge-port {DEFAULT_BRIDGE_PORT} to enable the opt-in 127.0.0.1 loopback WebSocket bridge, then connect your NotepadXX browser session using the pairing token printed to stderr."
        )));
    };

    match bridge.call_tool(name, args_val) {
        Ok(result) => {
            let is_preformatted_mcp_result = result.as_object().is_some_and(|obj| {
                obj.contains_key("isError") && obj.get("content").is_some_and(Value::is_array)
            });
            if is_preformatted_mcp_result {
                Ok(ToolCallOutput {
                    result,
                    updated_uris: Vec::new(),
                    sync_workspace: false,
                })
            } else {
                Ok(ToolCallOutput::ok(result))
            }
        }
        Err(message) => Ok(ToolCallOutput::err(message)),
    }
}

fn parse_args<T: DeserializeOwned>(value: Value) -> Result<T, (i64, String)> {
    serde_json::from_value(value)
        .map_err(|err| (INVALID_PARAMS, format!("Invalid tool arguments: {err}")))
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum PaneArg {
    A,
    B,
}

impl From<PaneArg> for PaneId {
    fn from(value: PaneArg) -> Self {
        match value {
            PaneArg::A => PaneId::A,
            PaneArg::B => PaneId::B,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct ListTabsArgs {
    include_unsaved_diff: bool,
}

fn handle_list_tabs(
    server: &McpServer,
    args: ListTabsArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let layout = server.shell.layout();
    let focused_tab = layout.pane(layout.focused).file_id.as_deref();

    let tabs: Vec<Value> = server
        .shell
        .tabs()
        .iter()
        .map(|tab| {
            let pane = if layout.pane_a.file_id.as_deref() == Some(tab.id.as_str()) {
                Some("a")
            } else if layout.split && layout.pane_b.file_id.as_deref() == Some(tab.id.as_str()) {
                Some("b")
            } else {
                None
            };
            let mut item = json!({
                "id": tab.id,
                "name": tab.name,
                "language": tab.language,
                "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
                "dirty": tab.buffer.is_dirty(),
                "revision": server.tab_revision(&tab.id),
                "line_count": tab.buffer.len_lines(),
                "char_count": tab.buffer.len_chars(),
                "byte_count": tab.buffer.len_bytes(),
                "is_active": focused_tab == Some(tab.id.as_str()),
                "pane": pane,
            });
            if args.include_unsaved_diff && tab.buffer.is_dirty() {
                let diff = build_unsaved_diff_summary(server, tab);
                item.as_object_mut()
                    .expect("object")
                    .insert("unsaved_diff".to_string(), diff);
            }
            item
        })
        .collect();

    Ok(ToolCallOutput::ok(json!({
        "tabs": tabs,
        "layout": layout_json(server.shell.layout()),
    })))
}

fn build_unsaved_diff_summary(server: &McpServer, tab: &TabDocument) -> Value {
    let Some(path) = tab.path.as_ref() else {
        return json!({ "status": "no_backing_file" });
    };
    let raw = path.to_string_lossy();
    let Ok(resolved) = server.policy.resolve_read_path(&raw) else {
        return json!({ "status": "outside_workspace_or_missing" });
    };
    let Ok(disk_text) = read_bounded_utf8(&resolved, server.policy.max_message_bytes()) else {
        return json!({ "status": "unreadable_on_disk" });
    };
    let buf_text = tab.buffer.to_string();
    let disk_lines: Vec<&str> = disk_text.lines().collect();
    let buf_lines: Vec<&str> = buf_text.lines().collect();
    let mut summary = String::new();
    let max_lines = disk_lines.len().max(buf_lines.len());
    for i in 0..max_lines {
        let d = disk_lines.get(i).copied();
        let b = buf_lines.get(i).copied();
        if d != b {
            if let Some(old) = d {
                summary.push_str(&format!("-{}: {old}\n", i + 1));
            }
            if let Some(new) = b {
                summary.push_str(&format!("+{}: {new}\n", i + 1));
            }
            if summary.len() >= MAX_UNSAVED_DIFF_BYTES {
                break;
            }
        }
    }
    let (clipped, truncated) = truncate_utf8_bytes(&summary, MAX_UNSAVED_DIFF_BYTES);
    json!({
        "status": "modified",
        "disk_lines": disk_lines.len(),
        "buffer_lines": buf_lines.len(),
        "preview": clipped,
        "truncated": truncated,
    })
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct OpenTabArgs {
    path: Option<String>,
    name: Option<String>,
    content: Option<String>,
    language: Option<String>,
    pane: Option<PaneArg>,
}

fn handle_open_tab(
    server: &mut McpServer,
    args: OpenTabArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let tab_id = if let (Some(raw_path), None) = (args.path.as_deref(), args.content.as_deref()) {
        let resolved = match server.policy.resolve_read_path(raw_path) {
            Ok(p) => p,
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        };
        let id = match server.shell.open_file(&resolved) {
            Ok(id) => id,
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        };
        if let Some(lang) = args.language.as_deref().filter(|s| !s.is_empty()) {
            if let Some(tab) = server.shell.tab_mut(&id) {
                tab.language = lang.to_string();
            }
        }
        id
    } else {
        let resolved_path = match args.path.as_deref() {
            Some(raw) => match server.policy.resolve_contained_path_no_git(raw) {
                Ok(p) => Some(p),
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            },
            None => None,
        };
        let name = args
            .name
            .clone()
            .filter(|s| !s.is_empty())
            .or_else(|| {
                resolved_path
                    .as_ref()
                    .and_then(|p| p.file_name())
                    .and_then(|n| n.to_str())
                    .map(String::from)
            })
            .unwrap_or_else(|| "untitled.txt".to_string());
        let language = args
            .language
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                resolved_path
                    .as_deref()
                    .map(infer_language_from_path)
                    .unwrap_or_else(|| infer_language_from_path(Path::new(&name)))
                    .to_string()
            });
        let id = next_unique_mcp_tab_id(&server.shell, &name);
        let content = args.content.as_deref().unwrap_or("");
        server
            .shell
            .open_tab(id.clone(), name, language, resolved_path, content);
        id
    };

    if let Some(pane) = args.pane {
        apply_pane_placement(&mut server.shell, &tab_id, pane);
    }

    let rev = server.ensure_tab_revision(&tab_id);
    let tab = server.shell.tab(&tab_id).expect("opened tab exists");
    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab.id,
        "name": tab.name,
        "language": tab.language,
        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "revision": rev,
        "line_count": tab.buffer.len_lines(),
        "dirty": tab.buffer.is_dirty(),
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(vec!["notepadxx://tabs".to_string()], true))
}

#[derive(Debug, Deserialize)]
struct CloseTabArgs {
    tab_id: String,
    #[serde(default)]
    force: bool,
}

fn handle_close_tab(
    server: &mut McpServer,
    args: CloseTabArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'close_tab' denied in --read-only mode",
        ));
    }
    let Some(tab) = server.shell.tab(&args.tab_id) else {
        return Ok(ToolCallOutput::err(format!(
            "Tab not found: '{}'",
            args.tab_id
        )));
    };
    if tab.buffer.is_dirty() && !args.force {
        return Ok(ToolCallOutput::err(format!(
            "Tab '{}' has unsaved changes; pass force=true to close without saving",
            args.tab_id
        )));
    }
    if let Err(err) = server.shell.close_tab(&args.tab_id) {
        return Ok(ToolCallOutput::err(err.to_string()));
    }
    server.tab_revisions.remove(&args.tab_id);

    Ok(ToolCallOutput::ok(json!({
        "closed": args.tab_id,
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(vec!["notepadxx://tabs".to_string()], true))
}

#[derive(Debug, Deserialize)]
struct SwitchTabArgs {
    tab_id: String,
    #[serde(default)]
    pane: Option<PaneArg>,
}

fn handle_switch_tab(
    server: &mut McpServer,
    args: SwitchTabArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.shell.tab(&args.tab_id).is_none() {
        return Ok(ToolCallOutput::err(format!(
            "Tab not found: '{}'",
            args.tab_id
        )));
    }
    if let Some(pane) = args.pane {
        if pane == PaneArg::B && !server.shell.layout().split {
            return Ok(ToolCallOutput::err(
                "Pane 'b' is not open; call split_pane first",
            ));
        }
        server.shell.focus_pane(pane.into());
    }
    let redirected = match server.shell.switch_tab(&args.tab_id) {
        Ok(r) => r,
        Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
    };

    Ok(ToolCallOutput::ok(json!({
        "tab_id": args.tab_id,
        "redirected": redirected,
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(vec!["notepadxx://tabs".to_string()], true))
}

#[derive(Debug, Deserialize)]
struct RenameTabArgs {
    tab_id: String,
    name: String,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    expected_revision: Option<u64>,
}

fn handle_rename_tab(
    server: &mut McpServer,
    args: RenameTabArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'rename_tab' denied in --read-only mode",
        ));
    }

    let trimmed_name = match validate_tab_name(&args.name) {
        Ok(valid) => valid,
        Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
    };

    if server.shell.tab(&args.tab_id).is_none() {
        return Ok(ToolCallOutput::err(format!(
            "Tab not found: '{}'",
            args.tab_id
        )));
    }
    if let Err(msg) = server.check_expected_revision(&args.tab_id, args.expected_revision) {
        return Ok(ToolCallOutput::err(msg));
    }

    if let Err(err) = server
        .shell
        .rename_tab(&args.tab_id, &trimmed_name, args.language.as_deref())
    {
        return Ok(ToolCallOutput::err(err.to_string()));
    }

    let revision = server.bump_tab_revision(&args.tab_id);
    let tab = server.shell.tab(&args.tab_id).expect("renamed tab exists");

    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab.id,
        "name": tab.name,
        "language": tab.language,
        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "revision": revision,
        "dirty": tab.buffer.is_dirty(),
        "config_revision": server.shell.config().revision,
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(
        vec![
            "notepadxx://tabs".to_string(),
            format!("notepadxx://buffer/{}", args.tab_id),
        ],
        true,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum SplitLayoutArg {
    Single,
    Horizontal,
    Vertical,
}

#[derive(Debug, Deserialize)]
struct SplitPaneArgs {
    layout: SplitLayoutArg,
    #[serde(default)]
    secondary_tab_id: Option<String>,
}

fn handle_split_pane(
    server: &mut McpServer,
    args: SplitPaneArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    match args.layout {
        SplitLayoutArg::Single => {
            server.shell.close_pane(PaneId::B);
        }
        SplitLayoutArg::Horizontal | SplitLayoutArg::Vertical => {
            let dir = match args.layout {
                SplitLayoutArg::Horizontal => SplitDirection::Horizontal,
                SplitLayoutArg::Vertical => SplitDirection::Vertical,
                SplitLayoutArg::Single => unreachable!(),
            };
            if let Some(sec_id) = args.secondary_tab_id.as_deref() {
                if server.shell.tab(sec_id).is_none() {
                    return Ok(ToolCallOutput::err(format!(
                        "Secondary tab not found: '{sec_id}'"
                    )));
                }
                if let Err(err) = server.shell.open_in_other_pane(sec_id, dir) {
                    return Ok(ToolCallOutput::err(err.to_string()));
                }
            } else {
                server.shell.split_pane(dir);
            }
        }
    }

    Ok(ToolCallOutput::ok(json!({
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(vec!["notepadxx://tabs".to_string()], true))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct ReadBufferArgs {
    tab_id: Option<String>,
    start_line: Option<usize>,
    end_line: Option<usize>,
}

fn handle_read_buffer(
    server: &McpServer,
    args: ReadBufferArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    let tab = server.shell.tab(&tab_id).expect("resolved tab exists");
    let total_lines = tab.buffer.len_lines();

    let start_line = args.start_line.unwrap_or(1);
    if start_line == 0 || start_line > total_lines {
        return Ok(ToolCallOutput::err(format!(
            "start_line {start_line} out of bounds (1..={total_lines})"
        )));
    }
    let end_line = args.end_line.unwrap_or(total_lines).min(total_lines);
    if end_line < start_line {
        return Ok(ToolCallOutput::err(format!(
            "end_line ({end_line}) must be >= start_line ({start_line})"
        )));
    }

    let mut content = String::new();
    for line_idx in (start_line - 1)..end_line {
        match tab.buffer.line(line_idx) {
            Ok(line) => content.push_str(&line),
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        }
    }

    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab.id,
        "name": tab.name,
        "language": tab.language,
        "revision": server.tab_revision(&tab.id),
        "dirty": tab.buffer.is_dirty(),
        "hash": tab.buffer.compute_hash(),
        "line_ending": line_ending_str(tab.buffer.line_ending()),
        "total_lines": total_lines,
        "start_line": start_line,
        "end_line": end_line,
        "content": content,
    })))
}

#[derive(Debug, Deserialize)]
struct EditRangeArg {
    #[serde(alias = "startLineNumber")]
    start_line: usize,
    #[serde(alias = "start_col", alias = "startColumn")]
    start_column: usize,
    #[serde(alias = "endLineNumber")]
    end_line: usize,
    #[serde(alias = "end_col", alias = "endColumn")]
    end_column: usize,
}

#[derive(Debug, Deserialize)]
struct EditOpArg {
    #[serde(default)]
    range: Option<EditRangeArg>,
    text: String,
}

#[derive(Debug, Deserialize)]
struct EditBufferArgs {
    #[serde(default)]
    tab_id: Option<String>,
    #[serde(default)]
    expected_revision: Option<u64>,
    operations: Vec<EditOpArg>,
    #[serde(default)]
    description: Option<String>,
}

fn handle_edit_buffer(
    server: &mut McpServer,
    args: EditBufferArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'edit_buffer' denied in --read-only mode",
        ));
    }
    if args.operations.is_empty() {
        return Ok(ToolCallOutput::err(
            "operations must contain at least one edit",
        ));
    }

    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    if let Err(msg) = server.check_expected_revision(&tab_id, args.expected_revision) {
        return Ok(ToolCallOutput::err(msg));
    }

    let resolved_ranges: Vec<(Range<usize>, &str)> = {
        let tab = server.shell.tab(&tab_id).expect("resolved tab exists");
        let mut out = Vec::with_capacity(args.operations.len());
        for op in &args.operations {
            let range = match &op.range {
                Some(r) => {
                    let start = match line_col_to_char(&tab.buffer, r.start_line, r.start_column) {
                        Ok(idx) => idx,
                        Err(msg) => return Ok(ToolCallOutput::err(msg)),
                    };
                    let end = match line_col_to_char(&tab.buffer, r.end_line, r.end_column) {
                        Ok(idx) => idx,
                        Err(msg) => return Ok(ToolCallOutput::err(msg)),
                    };
                    if start > end {
                        return Ok(ToolCallOutput::err(format!(
                            "Edit range start ({}:{}) exceeds end ({}:{})",
                            r.start_line, r.start_column, r.end_line, r.end_column
                        )));
                    }
                    start..end
                }
                None => 0..tab.buffer.len_chars(),
            };
            out.push((range, op.text.as_str()));
        }
        out
    };

    let tab = server.shell.tab_mut(&tab_id).expect("resolved tab exists");
    let changed = match tab.buffer.apply_edits(resolved_ranges) {
        Ok(changed) => changed,
        Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
    };
    if changed {
        clamp_tab_cursors(tab);
    }
    let revision = if changed {
        server.bump_tab_revision(&tab_id)
    } else {
        server.tab_revision(&tab_id)
    };
    let tab = server.shell.tab(&tab_id).expect("resolved tab exists");

    let mut updates = Vec::new();
    if changed {
        updates.push(format!("notepadxx://buffer/{tab_id}"));
        updates.push("notepadxx://tabs".to_string());
    }

    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab_id,
        "description": args.description,
        "changed": changed,
        "revision": revision,
        "dirty": tab.buffer.is_dirty(),
        "line_count": tab.buffer.len_lines(),
        "hash": tab.buffer.compute_hash(),
    }))
    .with_updates(updates, false))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct SaveTabArgs {
    tab_id: Option<String>,
    path: Option<String>,
}

fn handle_save_tab(
    server: &mut McpServer,
    args: SaveTabArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'save_tab' denied in --read-only mode",
        ));
    }

    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let target_override: Option<PathBuf> = if let Some(raw_path) = args.path.as_deref() {
        match server.policy.resolve_write_path(raw_path) {
            Ok(p) => Some(p),
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        }
    } else {
        let existing = server
            .shell
            .tab(&tab_id)
            .and_then(|t| t.path.as_ref())
            .map(|p| p.to_string_lossy().into_owned());
        let Some(raw_existing) = existing else {
            return Ok(ToolCallOutput::err(format!(
                "Tab '{tab_id}' has no file path; specify 'path'"
            )));
        };
        if let Err(err) = server.policy.resolve_write_path(&raw_existing) {
            return Ok(ToolCallOutput::err(err.to_string()));
        }
        None
    };

    let saved_path = match server
        .shell
        .save_tab_to(&tab_id, target_override.as_deref())
    {
        Ok(path) => path,
        Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
    };

    let tab = server.shell.tab(&tab_id).expect("saved tab exists");
    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab_id,
        "path": saved_path.to_string_lossy(),
        "name": tab.name,
        "language": tab.language,
        "dirty": tab.buffer.is_dirty(),
        "saved_hash": tab.buffer.saved_hash(),
        "revision": server.tab_revision(&tab_id),
        "config_revision": server.shell.config().revision,
    }))
    .with_updates(vec!["notepadxx://tabs".to_string()], true))
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum UndoRedoAction {
    Undo,
    Redo,
}

#[derive(Debug, Deserialize)]
struct UndoRedoArgs {
    action: UndoRedoAction,
    #[serde(default)]
    tab_id: Option<String>,
    #[serde(default = "default_one")]
    steps: usize,
    #[serde(default)]
    expected_revision: Option<u64>,
}

fn default_one() -> usize {
    1
}

fn handle_undo_redo(
    server: &mut McpServer,
    args: UndoRedoArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'undo_redo' denied in --read-only mode",
        ));
    }
    if args.steps == 0 {
        return Ok(ToolCallOutput::err("steps must be >= 1"));
    }

    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    if let Err(msg) = server.check_expected_revision(&tab_id, args.expected_revision) {
        return Ok(ToolCallOutput::err(msg));
    }

    let mut applied_steps = 0usize;
    {
        let tab = server.shell.tab_mut(&tab_id).expect("resolved tab exists");
        for _ in 0..args.steps {
            let res = match args.action {
                UndoRedoAction::Undo => tab.buffer.undo(),
                UndoRedoAction::Redo => tab.buffer.redo(),
            };
            match res {
                Ok(true) => applied_steps += 1,
                Ok(false) => break,
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            }
        }
        if applied_steps > 0 {
            clamp_tab_cursors(tab);
        }
    }

    let revision = if applied_steps > 0 {
        server.bump_tab_revision(&tab_id)
    } else {
        server.tab_revision(&tab_id)
    };
    let tab = server.shell.tab(&tab_id).expect("resolved tab exists");

    let mut updates = Vec::new();
    if applied_steps > 0 {
        updates.push(format!("notepadxx://buffer/{tab_id}"));
        updates.push("notepadxx://tabs".to_string());
    }

    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab_id,
        "action": match args.action { UndoRedoAction::Undo => "undo", UndoRedoAction::Redo => "redo" },
        "requested_steps": args.steps,
        "applied_steps": applied_steps,
        "revision": revision,
        "dirty": tab.buffer.is_dirty(),
        "can_undo": tab.buffer.can_undo(),
        "can_redo": tab.buffer.can_redo(),
        "hash": tab.buffer.compute_hash(),
    }))
    .with_updates(updates, false))
}

#[derive(Debug, Deserialize)]
struct SearchReplaceArgs {
    query: String,
    #[serde(default)]
    replacement: Option<String>,
    #[serde(default)]
    tab_id: Option<String>,
    #[serde(default)]
    is_regex: bool,
    #[serde(default, alias = "match_case")]
    case_sensitive: bool,
    #[serde(default, alias = "match_whole_word")]
    whole_word: bool,
    #[serde(default)]
    dry_run: bool,
    #[serde(default)]
    max_matches: Option<usize>,
    #[serde(default)]
    timeout_ms: Option<u64>,
    #[serde(default)]
    expected_revision: Option<u64>,
}

fn handle_search_replace(
    server: &mut McpServer,
    args: SearchReplaceArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if args.query.is_empty() {
        return Ok(ToolCallOutput::err("Search query cannot be empty"));
    }

    let is_replacing = args.replacement.is_some() && !args.dry_run;
    if is_replacing && server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Mutating 'search_replace' denied in --read-only mode (pass dry_run: true)",
        ));
    }

    let max_matches = args
        .max_matches
        .unwrap_or(MAX_SEARCH_MATCHES)
        .clamp(1, MAX_SEARCH_MATCHES);
    let timeout_ms = args
        .timeout_ms
        .unwrap_or(DEFAULT_SEARCH_TIMEOUT_MS)
        .clamp(1, 30_000);

    let target_ids: Vec<String> = if args.tab_id.as_deref() == Some("all") {
        if args.expected_revision.is_some() {
            return Ok(ToolCallOutput::err(
                "expected_revision cannot be used with tab_id='all'",
            ));
        }
        server.shell.tabs().iter().map(|t| t.id.clone()).collect()
    } else {
        let tid = match server.resolve_tab_id(args.tab_id.as_deref()) {
            Ok(id) => id,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        };
        if let Err(msg) = server.check_expected_revision(&tid, args.expected_revision) {
            return Ok(ToolCallOutput::err(msg));
        }
        vec![tid]
    };

    let search_cap = if args.whole_word {
        None
    } else {
        Some(max_matches.saturating_add(1))
    };
    let opts = SearchOptions::new(args.case_sensitive)
        .with_timeout_ms(timeout_ms)
        .with_max_matches(search_cap);

    let mut total_matches = 0usize;
    let mut total_replacements = 0usize;
    let mut truncated = false;
    let mut tab_summaries = Vec::with_capacity(target_ids.len());
    let mut updated_uris = Vec::new();

    for tid in target_ids {
        let mut matches = {
            let tab = server.shell.tab(&tid).expect("target tab exists");
            let raw = if args.is_regex {
                SearchEngine::search_regex_with_options(tab.buffer.rope(), &args.query, &opts)
            } else {
                SearchEngine::search_plain_with_options(tab.buffer.rope(), &args.query, &opts)
            };
            let mut found = match raw {
                Ok(m) => m,
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            };
            if args.whole_word {
                found.retain(|m| is_whole_word_match(&tab.buffer, m));
            }
            if found.len() > max_matches {
                found.truncate(max_matches);
                truncated = true;
            }
            found
        };

        let match_count = matches.len();
        total_matches += match_count;

        let mut replaced_count = 0usize;
        if let (Some(rep), true) = (
            args.replacement.as_deref(),
            !args.dry_run && match_count > 0,
        ) {
            let changed = {
                let tab = server.shell.tab_mut(&tid).expect("target tab exists");
                let edits: Vec<(Range<usize>, &str)> = matches
                    .iter()
                    .map(|m| (m.start_char..m.end_char, rep))
                    .collect();
                match tab.buffer.apply_edits(edits) {
                    Ok(c) => {
                        if c {
                            clamp_tab_cursors(tab);
                        }
                        c
                    }
                    Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
                }
            };
            replaced_count = match_count;
            total_replacements += replaced_count;
            if changed {
                server.bump_tab_revision(&tid);
                updated_uris.push(format!("notepadxx://buffer/{tid}"));
            }
        }

        let tab = server.shell.tab(&tid).expect("target tab exists");
        let match_entries: Vec<Value> = matches
            .drain(..)
            .map(|m| {
                json!({
                    "line": m.start_line + 1,
                    "column": m.start_col + 1,
                    "end_line": m.end_line + 1,
                    "end_column": m.end_col + 1,
                    "matched_text": m.matched_text,
                })
            })
            .collect();

        tab_summaries.push(json!({
            "tab_id": tid,
            "name": tab.name,
            "revision": server.tab_revision(&tid),
            "match_count": match_count,
            "replaced_count": replaced_count,
            "matches": match_entries,
        }));
    }

    if !updated_uris.is_empty() {
        updated_uris.push("notepadxx://tabs".to_string());
    }

    Ok(ToolCallOutput::ok(json!({
        "total_matches": total_matches,
        "total_replacements": total_replacements,
        "dry_run": args.dry_run,
        "truncated": truncated,
        "tabs": tab_summaries,
    }))
    .with_updates(updated_uris, false))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct ExtractOutlineArgs {
    tab_id: Option<String>,
    content: Option<String>,
    language: Option<String>,
    file_name: Option<String>,
}

fn handle_extract_outline(
    server: &McpServer,
    args: ExtractOutlineArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let outline = if let Some(content) = args.content.as_deref() {
        let lang = args.language.as_deref().unwrap_or("plaintext");
        let name = args.file_name.as_deref().unwrap_or("untitled");
        extract_outline(content, lang, name)
    } else {
        let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
            Ok(id) => id,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        };
        let tab = server.shell.tab(&tab_id).expect("resolved tab exists");
        let lang = args.language.as_deref().unwrap_or(&tab.language);
        let name = args.file_name.as_deref().unwrap_or(&tab.name);
        extract_outline(&tab.buffer.to_string(), lang, name)
    };

    Ok(ToolCallOutput::ok(
        serde_json::to_value(outline).unwrap_or_default(),
    ))
}

#[derive(Debug, Deserialize)]
struct TransformBufferArgs {
    mode: String,
    #[serde(default)]
    starter_id: Option<String>,
    #[serde(default)]
    script_code: Option<String>,
    #[serde(default)]
    tab_id: Option<String>,
    #[serde(default)]
    expected_revision: Option<u64>,
    #[serde(default)]
    timeout_ms: Option<u64>,
}

fn handle_transform_buffer(
    server: &mut McpServer,
    args: TransformBufferArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'transform_buffer' denied in --read-only mode",
        ));
    }

    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    if let Err(msg) = server.check_expected_revision(&tab_id, args.expected_revision) {
        return Ok(ToolCallOutput::err(msg));
    }

    let resolved_builtin = match args.mode.as_str() {
        "starter" => match args.starter_id.as_deref() {
            Some("starter-trim-trailing-whitespace" | "trim_lines") => Some("trim_lines"),
            Some("starter-format-json-document" | "format_json") => Some("format_json"),
            Some("starter-uppercase-selection" | "uppercase") => Some("uppercase"),
            Some("starter-lowercase-selection" | "lowercase") => Some("lowercase"),
            Some("starter-sort-lines-alphabetically" | "sort_lines") => Some("sort_lines"),
            Some(other) => {
                return Ok(ToolCallOutput::err(format!(
                    "Unknown starter_id: '{other}'"
                )));
            }
            None => {
                return Ok(ToolCallOutput::err(
                    "starter_id is required when mode is 'starter'",
                ));
            }
        },
        "trim_lines" | "uppercase" | "lowercase" | "sort_lines" | "format_json" => {
            Some(args.mode.as_str())
        }
        "script" => None,
        other => {
            return Ok(ToolCallOutput::err(format!(
                "Unknown transform mode: '{other}'"
            )))
        }
    };

    let (changed, sandbox_status, elapsed_ms) = if let Some(builtin) = resolved_builtin {
        let tab = server.shell.tab_mut(&tab_id).expect("resolved tab exists");
        let hash_before = tab.buffer.compute_hash();
        let res = match builtin {
            "trim_lines" => tab.buffer.trim_lines(false, true),
            "uppercase" => tab.buffer.transform_case(true),
            "lowercase" => tab.buffer.transform_case(false),
            "sort_lines" => tab.buffer.sort_lines(false),
            "format_json" => tab.buffer.format_json(2).map(|_| ()),
            _ => unreachable!(),
        };
        if let Err(err) = res {
            return Ok(ToolCallOutput::err(err.to_string()));
        }
        let changed = tab.buffer.compute_hash() != hash_before;
        if changed {
            clamp_tab_cursors(tab);
        }
        (changed, Value::Null, 0u64)
    } else {
        let Some(script_code) = args.script_code.as_deref().filter(|s| !s.trim().is_empty()) else {
            return Ok(ToolCallOutput::err(
                "script_code is required when mode is 'script'",
            ));
        };
        let timeout = Duration::from_millis(
            args.timeout_ms
                .unwrap_or(DEFAULT_SCRIPT_TIMEOUT_MS)
                .clamp(10, 30_000),
        );
        let input = server
            .shell
            .tab(&tab_id)
            .expect("resolved tab exists")
            .buffer
            .to_string();

        let (output, status_val, elapsed) = if let Some(worker_exe) = server.worker_exe.as_deref() {
            match run_script_sandboxed_with_worker(
                worker_exe,
                &input,
                script_code,
                timeout,
                None,
                false,
            ) {
                Ok(report) => (
                    report.output,
                    serde_json::to_value(&report.sandbox_status).unwrap_or(Value::Null),
                    report.elapsed_ms,
                ),
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            }
        } else {
            return Ok(ToolCallOutput::err(
                "Sandboxed script execution is unavailable: no sandbox worker executable configured",
            ));
        };

        let changed = if output != input {
            let tab = server.shell.tab_mut(&tab_id).expect("resolved tab exists");
            let total_chars = tab.buffer.len_chars();
            match tab.buffer.apply_edits([(0..total_chars, output.as_str())]) {
                Ok(c) => {
                    if c {
                        clamp_tab_cursors(tab);
                    }
                    c
                }
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            }
        } else {
            false
        };
        (changed, status_val, elapsed)
    };

    let revision = if changed {
        server.bump_tab_revision(&tab_id)
    } else {
        server.tab_revision(&tab_id)
    };
    let tab = server.shell.tab(&tab_id).expect("resolved tab exists");

    let mut updates = Vec::new();
    if changed {
        updates.push(format!("notepadxx://buffer/{tab_id}"));
        updates.push("notepadxx://tabs".to_string());
    }

    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab_id,
        "mode": args.mode,
        "changed": changed,
        "revision": revision,
        "dirty": tab.buffer.is_dirty(),
        "hash": tab.buffer.compute_hash(),
        "sandbox_status": sandbox_status,
        "elapsed_ms": elapsed_ms,
    }))
    .with_updates(updates, false))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct ValidateDocumentArgs {
    tab_id: Option<String>,
    format: Option<String>,
}

fn handle_validate_document(
    server: &McpServer,
    args: ValidateDocumentArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    match validate_tab_document(&server.shell, &tab_id, args.format.as_deref()) {
        Ok(report) => Ok(ToolCallOutput::ok(report)),
        Err(msg) => Ok(ToolCallOutput::err(msg)),
    }
}

/// Validates a tab's document as HTML, Markdown, Mermaid, Excalidraw, or JSON.
pub(crate) fn validate_tab_document(
    shell: &DesktopShell,
    tab_id: &str,
    explicit_format: Option<&str>,
) -> Result<Value, String> {
    let tab = shell
        .tab(tab_id)
        .ok_or_else(|| format!("Tab not found: '{tab_id}'"))?;
    let format = explicit_format
        .map(str::to_ascii_lowercase)
        .or_else(|| infer_document_format(tab))
        .ok_or_else(|| {
            "Unable to infer document format; specify format as html, markdown, mermaid, excalidraw, or json".to_string()
        })?;
    let content = tab.buffer.to_string();
    let workspace_files: Vec<String> = shell.tabs().iter().map(|t| t.name.clone()).collect();

    match format.as_str() {
        "json" => match serde_json::from_str::<Value>(&content) {
            Ok(_) => Ok(json!({
                "tab_id": tab_id,
                "format": "json",
                "valid": true,
                "blocked_elements": 0,
                "warnings": [],
            })),
            Err(err) => Ok(json!({
                "tab_id": tab_id,
                "format": "json",
                "valid": false,
                "blocked_elements": 0,
                "warnings": [err.to_string()],
            })),
        },
        "excalidraw" => match validate_and_summarize_excalidraw(&content) {
            Ok(summary) => Ok(json!({
                "tab_id": tab_id,
                "format": "excalidraw",
                "valid": true,
                "blocked_elements": 0,
                "warnings": [],
                "summary": {
                    "version": summary.version,
                    "element_count": summary.element_count,
                    "non_deleted_count": summary.non_deleted_count,
                    "app_state_theme": summary.app_state_theme,
                }
            })),
            Err(err) => Ok(json!({
                "tab_id": tab_id,
                "format": "excalidraw",
                "valid": false,
                "blocked_elements": 1,
                "warnings": [err.to_string()],
            })),
        },
        "mermaid" => match prepare_mermaid_source(&content) {
            Ok(sanitized) => Ok(json!({
                "tab_id": tab_id,
                "format": "mermaid",
                "valid": true,
                "blocked_elements": 0,
                "warnings": [],
                "sanitized_bytes": sanitized.len(),
            })),
            Err(err) => Ok(json!({
                "tab_id": tab_id,
                "format": "mermaid",
                "valid": false,
                "blocked_elements": 1,
                "warnings": [err.to_string()],
            })),
        },
        "markdown" | "md" => {
            let doc = render_markdown_preview(
                &content,
                &workspace_files,
                &PreviewPolicyOptions::default(),
            );
            let valid = doc.blocked_elements == 0 && doc.warnings.is_empty();
            Ok(json!({
                "tab_id": tab_id,
                "format": "markdown",
                "valid": valid,
                "blocked_elements": doc.blocked_elements,
                "warnings": doc.warnings,
            }))
        }
        "html" | "htm" => {
            let doc = build_html_preview_document(&content, &HtmlPreviewPolicyOptions::default());
            let valid = doc.blocked_elements == 0 && doc.warnings.is_empty();
            Ok(json!({
                "tab_id": tab_id,
                "format": "html",
                "valid": valid,
                "blocked_elements": doc.blocked_elements,
                "warnings": doc.warnings,
                "csp": doc.csp,
            }))
        }
        other => Err(format!(
            "Unsupported validation format '{other}'; expected html, markdown, mermaid, excalidraw, or json"
        )),
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct GitInspectArgs {
    rel_path: Option<String>,
    include_diff: bool,
}

fn handle_git_inspect(
    server: &McpServer,
    args: GitInspectArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let root = server.policy.canonical_root();
    let status = inspect_repository(root);

    let (diff, diff_truncated) = if args.include_diff {
        if let Some(rel) = args.rel_path.as_deref() {
            if let Err(msg) = validate_git_rel_path(rel) {
                return Ok(ToolCallOutput::err(msg));
            }
        }
        match diff_workdir_patch_bounded(
            root,
            args.rel_path.as_deref().map(Path::new),
            MAX_GIT_DIFF_BYTES,
        ) {
            Ok((patch, truncated)) => (Some(patch), truncated),
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        }
    } else {
        (None, false)
    };

    Ok(ToolCallOutput::ok(json!({
        "status": status.status,
        "branch": status.branch,
        "head": status.head,
        "changes": status.changes,
        "truncated": status.truncated,
        "diagnostics": status.diagnostics,
        "diff": diff,
        "diff_truncated": diff_truncated,
    })))
}

fn apply_pane_placement(shell: &mut DesktopShell, tab_id: &str, pane: PaneArg) {
    match pane {
        PaneArg::A => {
            shell.focus_pane(PaneId::A);
            let _ = shell.switch_tab(tab_id);
        }
        PaneArg::B => {
            if shell.layout().split {
                shell.focus_pane(PaneId::B);
                let _ = shell.switch_tab(tab_id);
            } else {
                let _ = shell.open_in_other_pane(tab_id, SplitDirection::Horizontal);
            }
        }
    }
}

fn resolve_tab_save_override(
    server: &McpServer,
    tab_id: &str,
    explicit_path: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    if let Some(raw_path) = explicit_path {
        let resolved = server
            .policy
            .resolve_write_path(raw_path)
            .map_err(|e| e.to_string())?;
        Ok(Some(resolved))
    } else {
        let existing = server
            .shell
            .tab(tab_id)
            .and_then(|t| t.path.as_ref())
            .map(|p| p.to_string_lossy().into_owned())
            .ok_or_else(|| format!("Tab '{tab_id}' has no file path; specify 'path'"))?;
        server
            .policy
            .resolve_write_path(&existing)
            .map_err(|e| e.to_string())?;
        Ok(None)
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct CreateExcalidrawSceneArgs {
    path: Option<String>,
    name: Option<String>,
    source: Option<String>,
    theme: Option<String>,
    view_background_color: Option<String>,
    elements: Vec<ElementSpec>,
    save: Option<bool>,
    pretty: Option<bool>,
    pane: Option<PaneArg>,
}

fn handle_create_excalidraw_scene(
    server: &mut McpServer,
    args: CreateExcalidrawSceneArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'create_excalidraw_scene' denied in --read-only mode",
        ));
    }

    let resolved_path = match args.path.as_deref() {
        Some(raw) => match server.policy.resolve_write_path(raw) {
            Ok(p) => Some(p),
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        },
        None => None,
    };
    let should_save = args.save.unwrap_or(resolved_path.is_some());
    if should_save && resolved_path.is_none() {
        return Ok(ToolCallOutput::err(
            "save=true requires a 'path'".to_string(),
        ));
    }

    let mut scene = ExcalidrawScene::new(
        args.source.as_deref(),
        args.theme.as_deref(),
        args.view_background_color.as_deref(),
    );
    let added_ids = if args.elements.is_empty() {
        scene.normalize();
        Vec::new()
    } else {
        match scene.apply_draw(&args.elements, DrawMode::Append, &[], &[], None) {
            Ok(out) => out.added_ids,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        }
    };

    let (json_str, summary) = match scene.to_json_validated(args.pretty.unwrap_or(true)) {
        Ok(res) => res,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let name = args
        .name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            resolved_path
                .as_ref()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .map(String::from)
        })
        .unwrap_or_else(|| "scene.excalidraw".to_string());
    let tab_id = next_unique_mcp_tab_id(&server.shell, &name);
    server.shell.open_tab(
        tab_id.clone(),
        name,
        "excalidraw",
        resolved_path.clone(),
        &json_str,
    );
    if let Some(pane) = args.pane {
        apply_pane_placement(&mut server.shell, &tab_id, pane);
    }

    if should_save {
        if let Err(err) = server.shell.save_tab_to(&tab_id, resolved_path.as_deref()) {
            return Ok(ToolCallOutput::err(err.to_string()));
        }
    }

    let rev = server.ensure_tab_revision(&tab_id);
    let tab = server.shell.tab(&tab_id).expect("created scene tab exists");
    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab.id,
        "name": tab.name,
        "language": tab.language,
        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "revision": rev,
        "dirty": tab.buffer.is_dirty(),
        "saved": should_save,
        "element_ids": added_ids,
        "summary": {
            "version": summary.version,
            "element_count": summary.element_count,
            "non_deleted_count": summary.non_deleted_count,
            "app_state_theme": summary.app_state_theme,
        },
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(
        vec![
            format!("notepadxx://buffer/{tab_id}"),
            "notepadxx://tabs".to_string(),
        ],
        true,
    ))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct DrawExcalidrawElementsArgs {
    tab_id: Option<String>,
    expected_revision: Option<u64>,
    mode: DrawMode,
    elements: Vec<ElementSpec>,
    delete_ids: Vec<String>,
    group_element_ids: Vec<String>,
    group_id: Option<String>,
    path: Option<String>,
    save: Option<bool>,
    pretty: Option<bool>,
}

fn handle_draw_excalidraw_elements(
    server: &mut McpServer,
    args: DrawExcalidrawElementsArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'draw_excalidraw_elements' denied in --read-only mode",
        ));
    }

    let tab_id = match server.resolve_tab_id(args.tab_id.as_deref()) {
        Ok(id) => id,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };
    if let Err(msg) = server.check_expected_revision(&tab_id, args.expected_revision) {
        return Ok(ToolCallOutput::err(msg));
    }

    let should_save = args.save.unwrap_or(args.path.is_some());
    let save_override = if should_save {
        match resolve_tab_save_override(server, &tab_id, args.path.as_deref()) {
            Ok(p) => p,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        }
    } else {
        None
    };

    let current_text = server
        .shell
        .tab(&tab_id)
        .expect("resolved tab exists")
        .buffer
        .to_string();
    let mut scene = match ExcalidrawScene::from_json_str(&current_text) {
        Ok(s) => s,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let outcome = match scene.apply_draw(
        &args.elements,
        args.mode,
        &args.delete_ids,
        &args.group_element_ids,
        args.group_id.as_deref(),
    ) {
        Ok(out) => out,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let (new_json, summary) = match scene.to_json_validated(args.pretty.unwrap_or(true)) {
        Ok(res) => res,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let changed = new_json != current_text;
    if changed {
        let tab = server.shell.tab_mut(&tab_id).expect("resolved tab exists");
        let total_chars = tab.buffer.len_chars();
        match tab
            .buffer
            .apply_edits([(0..total_chars, new_json.as_str())])
        {
            Ok(c) => {
                if c {
                    clamp_tab_cursors(tab);
                }
            }
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        }
        server.bump_tab_revision(&tab_id);
    }

    if should_save {
        if let Err(err) = server.shell.save_tab_to(&tab_id, save_override.as_deref()) {
            return Ok(ToolCallOutput::err(err.to_string()));
        }
    }

    let mut updates = Vec::new();
    if changed || should_save {
        updates.push(format!("notepadxx://buffer/{tab_id}"));
        updates.push("notepadxx://tabs".to_string());
    }

    let tab = server.shell.tab(&tab_id).expect("resolved tab exists");
    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab_id,
        "name": tab.name,
        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "changed": changed,
        "revision": server.tab_revision(&tab_id),
        "dirty": tab.buffer.is_dirty(),
        "saved": should_save,
        "added_ids": outcome.added_ids,
        "updated_ids": outcome.updated_ids,
        "deleted_ids": outcome.deleted_ids,
        "summary": {
            "version": summary.version,
            "element_count": summary.element_count,
            "non_deleted_count": summary.non_deleted_count,
            "app_state_theme": summary.app_state_theme,
        },
    }))
    .with_updates(updates, should_save))
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct MermaidToExcalidrawArgs {
    mermaid: Option<String>,
    source_tab_id: Option<String>,
    source_path: Option<String>,
    target_tab_id: Option<String>,
    expected_revision: Option<u64>,
    path: Option<String>,
    name: Option<String>,
    save: Option<bool>,
    theme: Option<String>,
    font_size: Option<f64>,
    vertical_spacing: Option<f64>,
    pretty: Option<bool>,
    pane: Option<PaneArg>,
}

fn handle_mermaid_to_excalidraw(
    server: &mut McpServer,
    args: MermaidToExcalidrawArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    if server.policy.is_read_only() {
        return Ok(ToolCallOutput::err(
            "Operation 'mermaid_to_excalidraw' denied in --read-only mode",
        ));
    }

    let source_count = usize::from(args.mermaid.is_some())
        + usize::from(args.source_tab_id.is_some())
        + usize::from(args.source_path.is_some());
    if source_count == 0 {
        return Ok(ToolCallOutput::err(
            "Specify one of 'mermaid', 'source_tab_id', or 'source_path'".to_string(),
        ));
    }
    if source_count > 1 {
        return Ok(ToolCallOutput::err(
            "Specify only one of 'mermaid', 'source_tab_id', or 'source_path'".to_string(),
        ));
    }

    let raw_mermaid = if let Some(inline) = args.mermaid.as_deref() {
        inline.to_string()
    } else if let Some(src_tid) = args.source_tab_id.as_deref() {
        let tid = match server.resolve_tab_id(Some(src_tid)) {
            Ok(id) => id,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        };
        server
            .shell
            .tab(&tid)
            .expect("resolved tab exists")
            .buffer
            .to_string()
    } else {
        let raw_src_path = args
            .source_path
            .as_deref()
            .expect("checked source_count == 1");
        let resolved_src = match server.policy.resolve_read_path(raw_src_path) {
            Ok(p) => p,
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        };
        match read_bounded_utf8(&resolved_src, server.policy.max_message_bytes()) {
            Ok(s) => s,
            Err(err) => return Ok(ToolCallOutput::err(err)),
        }
    };

    if let Some(target_tid) = args.target_tab_id.as_deref() {
        if let Err(msg) = server.resolve_tab_id(Some(target_tid)) {
            return Ok(ToolCallOutput::err(msg));
        }
        if let Err(msg) = server.check_expected_revision(target_tid, args.expected_revision) {
            return Ok(ToolCallOutput::err(msg));
        }
    }

    let resolved_path = match args.path.as_deref() {
        Some(raw) => match server.policy.resolve_write_path(raw) {
            Ok(p) => Some(p),
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        },
        None => None,
    };
    let should_save = args.save.unwrap_or(resolved_path.is_some());
    let save_override = if should_save {
        if let Some(target_tid) = args.target_tab_id.as_deref() {
            match resolve_tab_save_override(server, target_tid, args.path.as_deref()) {
                Ok(p) => p,
                Err(msg) => return Ok(ToolCallOutput::err(msg)),
            }
        } else if let Some(ref p) = resolved_path {
            Some(p.clone())
        } else {
            return Ok(ToolCallOutput::err(
                "save=true requires a 'path' when creating a new tab".to_string(),
            ));
        }
    } else {
        None
    };

    let conv_opts = MermaidConversionOptions {
        source: None,
        theme: args.theme.clone(),
        font_size: args.font_size,
        vertical_spacing: args.vertical_spacing,
    };
    let converted = match convert_mermaid_to_excalidraw(&raw_mermaid, &conv_opts) {
        Ok(out) => out,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let (json_str, summary) = match converted
        .scene
        .to_json_validated(args.pretty.unwrap_or(true))
    {
        Ok(res) => res,
        Err(msg) => return Ok(ToolCallOutput::err(msg)),
    };

    let tab_id = if let Some(target_tid) = args.target_tab_id {
        let tab = server
            .shell
            .tab_mut(&target_tid)
            .expect("verified target tab exists");
        let total_chars = tab.buffer.len_chars();
        if tab.buffer.to_string() != json_str {
            match tab
                .buffer
                .apply_edits([(0..total_chars, json_str.as_str())])
            {
                Ok(c) => {
                    if c {
                        clamp_tab_cursors(tab);
                    }
                }
                Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
            }
            server.bump_tab_revision(&target_tid);
        }
        target_tid
    } else {
        let name = args
            .name
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                resolved_path
                    .as_ref()
                    .and_then(|p| p.file_name())
                    .and_then(|n| n.to_str())
                    .map(String::from)
            })
            .unwrap_or_else(|| "diagram.excalidraw".to_string());
        let id = next_unique_mcp_tab_id(&server.shell, &name);
        server.shell.open_tab(
            id.clone(),
            name,
            "excalidraw",
            resolved_path.clone(),
            &json_str,
        );
        server.ensure_tab_revision(&id);
        id
    };

    if let Some(pane) = args.pane {
        apply_pane_placement(&mut server.shell, &tab_id, pane);
    }

    if should_save {
        if let Err(err) = server.shell.save_tab_to(&tab_id, save_override.as_deref()) {
            return Ok(ToolCallOutput::err(err.to_string()));
        }
    }

    let tab = server.shell.tab(&tab_id).expect("converted tab exists");
    Ok(ToolCallOutput::ok(json!({
        "tab_id": tab.id,
        "name": tab.name,
        "language": tab.language,
        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "revision": server.tab_revision(&tab_id),
        "dirty": tab.buffer.is_dirty(),
        "saved": should_save,
        "stats": converted.stats,
        "summary": {
            "version": summary.version,
            "element_count": summary.element_count,
            "non_deleted_count": summary.non_deleted_count,
            "app_state_theme": summary.app_state_theme,
        },
        "layout": layout_json(server.shell.layout()),
    }))
    .with_updates(
        vec![
            format!("notepadxx://buffer/{tab_id}"),
            "notepadxx://tabs".to_string(),
        ],
        true,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(default)]
struct InspectExcalidrawSceneArgs {
    tab_id: Option<String>,
    path: Option<String>,
    content: Option<String>,
    include_elements: bool,
    include_deleted: bool,
}

impl Default for InspectExcalidrawSceneArgs {
    fn default() -> Self {
        Self {
            tab_id: None,
            path: None,
            content: None,
            include_elements: true,
            include_deleted: false,
        }
    }
}

fn handle_inspect_excalidraw_scene(
    server: &McpServer,
    args: InspectExcalidrawSceneArgs,
) -> Result<ToolCallOutput, (i64, String)> {
    let (tab_id, path, revision, raw_json) = if let Some(content) = args.content {
        (None, None, None, content)
    } else if let Some(raw_path) = args.path.as_deref() {
        let resolved = match server.policy.resolve_read_path(raw_path) {
            Ok(p) => p,
            Err(err) => return Ok(ToolCallOutput::err(err.to_string())),
        };
        let content = match read_bounded_utf8(&resolved, server.policy.max_message_bytes()) {
            Ok(c) => c,
            Err(err) => return Ok(ToolCallOutput::err(err)),
        };
        (
            None,
            Some(resolved.to_string_lossy().into_owned()),
            None,
            content,
        )
    } else {
        let tid = match server.resolve_tab_id(args.tab_id.as_deref()) {
            Ok(id) => id,
            Err(msg) => return Ok(ToolCallOutput::err(msg)),
        };
        let tab = server.shell.tab(&tid).expect("resolved tab exists");
        (
            Some(tid.clone()),
            tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
            Some(server.tab_revision(&tid)),
            tab.buffer.to_string(),
        )
    };

    match inspect_scene(&raw_json, args.include_elements, args.include_deleted) {
        Ok(inspection) => Ok(ToolCallOutput::ok(json!({
            "tab_id": tab_id,
            "path": path,
            "revision": revision,
            "valid": inspection.valid,
            "version": inspection.version,
            "source": inspection.source,
            "element_count": inspection.element_count,
            "non_deleted_count": inspection.non_deleted_count,
            "app_state_theme": inspection.app_state_theme,
            "type_counts": inspection.type_counts,
            "bounds": inspection.bounds,
            "groups": inspection.groups,
            "diagnostics": inspection.diagnostics,
            "elements": inspection.elements,
        }))),
        Err(msg) => Ok(ToolCallOutput::err(msg)),
    }
}

fn validate_git_rel_path(raw: &str) -> Result<(), String> {
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err("rel_path cannot be empty or contain NUL".to_string());
    }
    let path = Path::new(raw);
    if path.is_absolute()
        || path.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(format!(
            "rel_path '{raw}' must be relative without '..' or root prefixes"
        ));
    }
    Ok(())
}

fn line_col_to_char(buffer: &OxideBuffer, line_1: usize, col_1: usize) -> Result<usize, String> {
    let total_lines = buffer.len_lines();
    if line_1 == 0 || line_1 > total_lines {
        return Err(format!(
            "Line {line_1} out of bounds (valid range: 1..={total_lines})"
        ));
    }
    if col_1 == 0 {
        return Err("Column must be >= 1".to_string());
    }
    let line_0 = line_1 - 1;
    let line_start = buffer.line_to_char(line_0).map_err(|e| e.to_string())?;
    let line_text = buffer.line(line_0).map_err(|e| e.to_string())?;
    let full_len = line_text.chars().count();
    let body_len = line_text
        .trim_end_matches(|c: char| {
            matches!(
                c,
                '\n' | '\r' | '\u{000B}' | '\u{000C}' | '\u{0085}' | '\u{2028}' | '\u{2029}'
            )
        })
        .chars()
        .count();
    let col_0 = col_1 - 1;
    if col_0 > body_len && col_0 != full_len {
        return Err(format!(
            "Column {col_1} out of bounds on line {line_1} (max column: {})",
            body_len + 1
        ));
    }
    Ok(line_start + col_0)
}

fn clamp_tab_cursors(tab: &mut TabDocument) {
    let total = tab.buffer.len_chars();
    let cur = tab
        .cursors
        .primary()
        .map_or(0, |s| s.head.char_idx)
        .min(total);
    let line = tab.buffer.char_to_line(cur).unwrap_or(0);
    let line_start = tab.buffer.line_to_char(line).unwrap_or(0);
    let pos = CursorPosition::new(line, cur.saturating_sub(line_start), cur);
    tab.cursors = SelectionSet::single(Selection::point(pos));
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn is_whole_word_match(buffer: &OxideBuffer, m: &SearchMatch) -> bool {
    let rope = buffer.rope();
    let mut chars = m.matched_text.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    let last = chars.next_back().unwrap_or(first);
    if is_word_char(first) && m.start_char > 0 && is_word_char(rope.char(m.start_char - 1)) {
        return false;
    }
    if is_word_char(last) && m.end_char < rope.len_chars() && is_word_char(rope.char(m.end_char)) {
        return false;
    }
    true
}

fn read_bounded_utf8(path: &Path, max_bytes: usize) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|err| err.to_string())?;
    if !meta.is_file() {
        return Err(format!("Path '{}' is not a regular file", path.display()));
    }
    if meta.len() > max_bytes as u64 {
        return Err(format!(
            "File '{}' exceeds maximum allowed size ({max_bytes} bytes)",
            path.display()
        ));
    }
    let file = fs::File::open(path).map_err(|err| err.to_string())?;
    let mut bytes = Vec::new();
    let limit = max_bytes.saturating_add(1) as u64;
    file.take(limit)
        .read_to_end(&mut bytes)
        .map_err(|err| err.to_string())?;
    if bytes.len() > max_bytes {
        return Err(format!(
            "File '{}' exceeds maximum allowed size ({max_bytes} bytes)",
            path.display()
        ));
    }
    String::from_utf8(bytes).map_err(|err| err.to_string())
}

fn truncate_utf8_bytes(input: &str, max_bytes: usize) -> (String, bool) {
    if input.len() <= max_bytes {
        return (input.to_string(), false);
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    (input[..end].to_string(), true)
}

fn line_ending_str(ending: LineEnding) -> &'static str {
    match ending {
        LineEnding::Lf => "lf",
        LineEnding::Crlf => "crlf",
    }
}

fn layout_json(layout: &notepadxx_desktop::config::LayoutState) -> Value {
    json!({
        "split": layout.split,
        "direction": layout.direction,
        "focused": layout.focused,
        "pane_a": layout.pane_a,
        "pane_b": layout.pane_b,
    })
}

fn next_unique_mcp_tab_id(shell: &DesktopShell, base: &str) -> String {
    let base = if base.is_empty() { "untitled" } else { base };
    if shell.tab(base).is_none() {
        return base.to_string();
    }
    let mut suffix = 2usize;
    loop {
        let candidate = format!("{base}-{suffix}");
        if shell.tab(&candidate).is_none() {
            return candidate;
        }
        suffix += 1;
    }
}

fn infer_document_format(tab: &TabDocument) -> Option<String> {
    let ext = tab
        .path
        .as_deref()
        .and_then(|p| p.extension())
        .or_else(|| Path::new(&tab.name).extension())
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("html" | "htm") => Some("html".to_string()),
        Some("md" | "markdown") => Some("markdown".to_string()),
        Some("mmd" | "mermaid") => Some("mermaid".to_string()),
        Some("excalidraw") => Some("excalidraw".to_string()),
        Some("json") => Some("json".to_string()),
        _ => match tab.language.to_ascii_lowercase().as_str() {
            "html" => Some("html".to_string()),
            "markdown" => Some("markdown".to_string()),
            "mermaid" => Some("mermaid".to_string()),
            "excalidraw" => Some("excalidraw".to_string()),
            "json" => Some("json".to_string()),
            _ => None,
        },
    }
}

fn infer_language_from_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());
    match ext.as_deref() {
        Some("rs") => "rust",
        Some("md" | "markdown") => "markdown",
        Some("json") => "json",
        Some("py" | "pyw") => "python",
        Some("go") => "go",
        Some("cpp" | "cc" | "cxx" | "c++" | "h" | "hpp" | "hh") => "cpp",
        Some("c") => "c",
        Some("java") => "java",
        Some("html" | "htm") => "html",
        Some("js" | "mjs" | "cjs" | "ts" | "tsx" | "jsx") => "typescript",
        Some("toml") => "toml",
        Some("yaml" | "yml") => "yaml",
        Some("css" | "scss") => "css",
        Some("sh" | "bash" | "zsh") => "bash",
        Some("sql") => "sql",
        Some("xml" | "svg") => "xml",
        Some("mmd" | "mermaid") => "mermaid",
        Some("excalidraw") => "excalidraw",
        _ => "plaintext",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tool_definitions_include_27_tools_with_marketplace_bridge_tools() {
        let defs = tool_definitions();
        let arr = defs.as_array().unwrap();
        assert_eq!(arr.len(), 27);
        for name in [
            "browse_whiteboard_marketplace",
            "install_whiteboard_library",
        ] {
            assert!(
                arr.iter().any(|d| d["name"] == name),
                "missing tool definition for {name}"
            );
        }
        let mut names: Vec<&str> = arr.iter().filter_map(|d| d["name"].as_str()).collect();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), 27, "tool names must be unique");
    }

    #[test]
    fn test_marketplace_bridge_tool_read_only_classification() {
        assert!(!is_mutating_bridge_tool(
            "browse_whiteboard_marketplace",
            &json!({})
        ));
        assert!(!is_mutating_bridge_tool(
            "browse_whiteboard_marketplace",
            &json!({"query": "aws", "source": "marketplace", "limit": 50})
        ));
        assert!(is_mutating_bridge_tool(
            "install_whiteboard_library",
            &json!({"libraryUrl": "https://libraries.excalidraw.com/libraries/aws.excalidrawlib"})
        ));
        assert!(is_mutating_bridge_tool(
            "install_whiteboard_library",
            &json!({})
        ));
        // Existing classifications unchanged.
        assert!(!is_mutating_bridge_tool("read_whiteboard", &json!({})));
        assert!(!is_mutating_bridge_tool("export_whiteboard", &json!({})));
        assert!(is_mutating_bridge_tool(
            "insert_whiteboard_stencil",
            &json!({})
        ));
        assert!(!is_mutating_bridge_tool("render_diagram", &json!({})));
        assert!(is_mutating_bridge_tool(
            "render_diagram",
            &json!({"insertIntoScene": true})
        ));
    }

    #[test]
    fn test_excalidraw_scene_tool_descriptions_document_theme_adaptation() {
        let defs = tool_definitions();
        for name in ["create_excalidraw_scene", "mermaid_to_excalidraw"] {
            let def = defs
                .as_array()
                .unwrap()
                .iter()
                .find(|d| d["name"] == name)
                .unwrap();
            let desc = def["description"].as_str().unwrap();
            assert!(
                desc.contains("Oh My NotepadXX automatically adapts"),
                "{name}: {desc}"
            );
            assert!(
                desc.contains("viewBackgroundColor: \"#ffffff\""),
                "{name}: {desc}"
            );
            assert!(desc.contains("#1e1e1e"), "{name}: {desc}");
            assert!(desc.contains("Dark/Light theme"), "{name}: {desc}");
            assert!(desc.contains("omit `theme`"), "{name}: {desc}");
            // Explicit theme remains supported for standalone external viewers.
            assert_eq!(
                def["inputSchema"]["properties"]["theme"]["enum"],
                json!(["light", "dark"])
            );
        }
    }

    #[test]
    fn test_read_bounded_utf8_rejects_oversize_and_non_regular_files() {
        let dir =
            std::env::temp_dir().join(format!("notepadxx-mcp-bounded-read-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let file_path = dir.join("sample.txt");
        fs::write(&file_path, "hello world").unwrap();

        assert_eq!(read_bounded_utf8(&file_path, 11).unwrap(), "hello world");
        assert!(read_bounded_utf8(&file_path, 5)
            .unwrap_err()
            .contains("exceeds maximum allowed size"));
        assert!(read_bounded_utf8(&dir, 1024)
            .unwrap_err()
            .contains("not a regular file"));

        let _ = fs::remove_dir_all(&dir);
    }
}
