//! Static MCP resources and URI templates backed by `DesktopShell` and `git2`.

use crate::protocol::RESOURCE_NOT_FOUND;
use crate::server::McpServer;
use notepadxx_desktop::git::inspect_repository;
use notepadxx_desktop::macros::BUILTIN_STARTER_MACROS;
use serde_json::{json, Value};

/// Lists the 4 static `notepadxx://` resources.
pub fn list_resources() -> Value {
    json!([
        {
            "uri": "notepadxx://workspace/info",
            "name": "Workspace Info",
            "description": "Canonical workspace root, read-only mode, DesktopConfig, and server capabilities.",
            "mimeType": "application/json"
        },
        {
            "uri": "notepadxx://tabs",
            "name": "Open Tabs",
            "description": "Currently open tabs, dirty state, OCC revisions, and active pane layout.",
            "mimeType": "application/json"
        },
        {
            "uri": "notepadxx://workspace/git",
            "name": "Workspace Git Status",
            "description": "Local Git repository status from git2 without network access.",
            "mimeType": "application/json"
        },
        {
            "uri": "notepadxx://macros/starters",
            "name": "Starter Macro Templates",
            "description": "Built-in starter macro templates from notepadxx-desktop.",
            "mimeType": "application/json"
        }
    ])
}

/// Lists the 2 parameterized `notepadxx://` resource templates.
pub fn list_resource_templates() -> Value {
    json!([
        {
            "uriTemplate": "notepadxx://buffer/{tabId}",
            "name": "Buffer Contents",
            "description": "Full UTF-8 text contents of an open editor buffer.",
            "mimeType": "text/plain"
        },
        {
            "uriTemplate": "notepadxx://outline/{tabId}",
            "name": "Buffer Outline",
            "description": "Structural or Tree-sitter AST symbol outline for an open tab.",
            "mimeType": "application/json"
        }
    ])
}

/// Reads a static resource or instantiated URI template, returning `-32002` when missing.
pub fn read_resource(server: &McpServer, uri: &str) -> Result<Value, (i64, String)> {
    match uri {
        "notepadxx://workspace/info" => {
            let cfg = server.shell.config();
            let payload = json!({
                "root": server.policy.canonical_root().to_string_lossy(),
                "read_only": server.policy.is_read_only(),
                "max_message_bytes": server.policy.max_message_bytes(),
                "config": {
                    "revision": cfg.revision,
                    "theme": cfg.theme,
                    "font_size": cfg.font_size,
                    "quick_slash_action": cfg.quick_slash_action,
                    "layout": cfg.layout,
                },
                "capabilities": {
                    "tools": crate::tools::tool_definitions().as_array().map_or(0, Vec::len),
                    "resources": 4,
                    "resource_templates": 2,
                    "prompts": 3,
                    "sandbox_worker": server.worker_exe.is_some(),
                    "journal_sync": server.journal.is_some(),
                    "bridge_active": server.bridge.is_some(),
                    "bridge_port": server.bridge.as_ref().map(|b| b.port()),
                }
            });
            Ok(json_resource_response(uri, &payload))
        }
        "notepadxx://tabs" => {
            let layout = server.shell.layout();
            let tabs: Vec<Value> = server
                .shell
                .tabs()
                .iter()
                .map(|tab| {
                    json!({
                        "id": tab.id,
                        "name": tab.name,
                        "language": tab.language,
                        "path": tab.path.as_ref().map(|p| p.to_string_lossy().into_owned()),
                        "dirty": tab.buffer.is_dirty(),
                        "revision": server.tab_revision(&tab.id),
                        "line_count": tab.buffer.len_lines(),
                    })
                })
                .collect();
            let payload = json!({
                "focused_pane": layout.focused,
                "split": layout.split,
                "direction": layout.direction,
                "pane_a": layout.pane_a,
                "pane_b": layout.pane_b,
                "tabs": tabs,
            });
            Ok(json_resource_response(uri, &payload))
        }
        "notepadxx://workspace/git" => {
            let status = inspect_repository(server.policy.canonical_root());
            let payload = serde_json::to_value(status).unwrap_or_default();
            Ok(json_resource_response(uri, &payload))
        }
        "notepadxx://macros/starters" => {
            let starters: Vec<Value> = BUILTIN_STARTER_MACROS
                .iter()
                .map(|m| {
                    json!({
                        "id": m.id,
                        "name": m.name,
                        "description": m.description,
                        "tags": m.tags,
                        "script_code": m.script_code,
                    })
                })
                .collect();
            Ok(json_resource_response(uri, &Value::Array(starters)))
        }
        _ if uri.starts_with("notepadxx://buffer/") => {
            let tab_id = &uri["notepadxx://buffer/".len()..];
            if tab_id.is_empty() {
                return Err((RESOURCE_NOT_FOUND, format!("Resource not found: '{uri}'")));
            }
            let Some(tab) = server.shell.tab(tab_id) else {
                return Err((RESOURCE_NOT_FOUND, format!("Tab not found: '{tab_id}'")));
            };
            Ok(json!({
                "contents": [{
                    "uri": uri,
                    "mimeType": "text/plain",
                    "text": tab.buffer.to_string(),
                }]
            }))
        }
        _ if uri.starts_with("notepadxx://outline/") => {
            let tab_id = &uri["notepadxx://outline/".len()..];
            if tab_id.is_empty() {
                return Err((RESOURCE_NOT_FOUND, format!("Resource not found: '{uri}'")));
            }
            let Some(outline) = server.shell.tab_outline(tab_id) else {
                return Err((RESOURCE_NOT_FOUND, format!("Tab not found: '{tab_id}'")));
            };
            let payload = serde_json::to_value(outline).unwrap_or_default();
            Ok(json_resource_response(uri, &payload))
        }
        _ => Err((RESOURCE_NOT_FOUND, format!("Resource not found: '{uri}'"))),
    }
}

fn json_resource_response(uri: &str, value: &Value) -> Value {
    let text = serde_json::to_string_pretty(value).unwrap_or_else(|_| value.to_string());
    json!({
        "contents": [{
            "uri": uri,
            "mimeType": "application/json",
            "text": text,
        }]
    })
}
