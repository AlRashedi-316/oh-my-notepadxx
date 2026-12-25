//! Reusable MCP prompt templates (`summarize_buffer`, `refactor_buffer`, `explain_diagram`).

use crate::protocol::INVALID_PARAMS;
use crate::server::McpServer;
use crate::tools::validate_tab_document;
use notepadxx_core::buffer::LineEnding;
use serde_json::{json, Value};

/// Lists the 3 Phase 2A MCP prompt templates.
pub fn list_prompts() -> Value {
    json!([
        {
            "name": "summarize_buffer",
            "description": "Summarize an open buffer grounded in exact symbol names and line ranges.",
            "arguments": [
                {
                    "name": "tab_id",
                    "description": "Target tab ID to summarize.",
                    "required": true
                },
                {
                    "name": "focus",
                    "description": "Optional focus area such as security, api, or todos.",
                    "required": false
                }
            ]
        },
        {
            "name": "refactor_buffer",
            "description": "Step-by-step refactoring workflow using extract_outline, read_buffer, and atomic edit_buffer with OCC.",
            "arguments": [
                {
                    "name": "tab_id",
                    "description": "Target tab ID to refactor.",
                    "required": true
                },
                {
                    "name": "goal",
                    "description": "Refactoring objective.",
                    "required": true
                },
                {
                    "name": "preserve_api",
                    "description": "Whether public APIs must remain backwards compatible (defaults to true).",
                    "required": false
                }
            ]
        },
        {
            "name": "explain_diagram",
            "description": "Explain a Mermaid, Markdown, or Excalidraw diagram alongside validation diagnostics.",
            "arguments": [
                {
                    "name": "tab_id",
                    "description": "Target diagram tab ID.",
                    "required": true
                },
                {
                    "name": "audience",
                    "description": "Optional target audience such as engineering or executive.",
                    "required": false
                }
            ]
        }
    ])
}

/// Renders one of the 3 MCP prompt templates into `prompts/get` messages.
pub fn get_prompt(
    server: &McpServer,
    name: &str,
    arguments: Option<Value>,
) -> Result<Value, (i64, String)> {
    let args = match arguments {
        None | Some(Value::Null) => serde_json::Map::new(),
        Some(Value::Object(map)) => map,
        Some(_) => {
            return Err((
                INVALID_PARAMS,
                "Prompt 'arguments' must be a JSON object".to_string(),
            ))
        }
    };

    match name {
        "summarize_buffer" => render_summarize_buffer(server, &args),
        "refactor_buffer" => render_refactor_buffer(server, &args),
        "explain_diagram" => render_explain_diagram(server, &args),
        _ => Err((INVALID_PARAMS, format!("Unknown prompt: '{name}'"))),
    }
}

fn require_string_arg<'a>(
    args: &'a serde_json::Map<String, Value>,
    key: &str,
) -> Result<&'a str, (i64, String)> {
    let Some(val) = args.get(key).and_then(Value::as_str) else {
        return Err((
            INVALID_PARAMS,
            format!("Missing required string argument '{key}'"),
        ));
    };
    if val.trim().is_empty() {
        return Err((INVALID_PARAMS, format!("Argument '{key}' cannot be empty")));
    }
    Ok(val)
}

fn optional_string_arg<'a>(
    args: &'a serde_json::Map<String, Value>,
    key: &str,
) -> Result<Option<&'a str>, (i64, String)> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err((INVALID_PARAMS, format!("Argument '{key}' must be a string"))),
    }
}

fn optional_bool_arg(
    args: &serde_json::Map<String, Value>,
    key: &str,
    default: bool,
) -> Result<bool, (i64, String)> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(Value::Bool(b)) => Ok(*b),
        Some(Value::String(s)) if s.eq_ignore_ascii_case("true") => Ok(true),
        Some(Value::String(s)) if s.eq_ignore_ascii_case("false") => Ok(false),
        Some(_) => Err((
            INVALID_PARAMS,
            format!("Argument '{key}' must be a boolean or 'true'/'false' string"),
        )),
    }
}

fn render_summarize_buffer(
    server: &McpServer,
    args: &serde_json::Map<String, Value>,
) -> Result<Value, (i64, String)> {
    let tab_id = require_string_arg(args, "tab_id")?;
    let focus = optional_string_arg(args, "focus")?;
    let Some(tab) = server.shell.tab(tab_id) else {
        return Err((INVALID_PARAMS, format!("Tab not found: '{tab_id}'")));
    };
    let outline = server.shell.tab_outline(tab_id).expect("tab exists");
    let outline_json = serde_json::to_string_pretty(&outline).unwrap_or_default();
    let content = tab.buffer.to_string();
    let focus_clause = focus
        .filter(|s| !s.trim().is_empty())
        .map(|f| format!("Prioritize findings related to: {f}.\n"))
        .unwrap_or_default();

    let text = format!(
        "Produce a concise summary of tab '{tab_id}' ({name}, language: {lang}, lines: {lines}) grounded in exact symbol names and 1-based line ranges.\n{focus_clause}\n\
        Outline (`notepadxx://outline/{tab_id}`):\n```json\n{outline_json}\n```\n\n\
        Buffer (`notepadxx://buffer/{tab_id}`):\n```\n{content}\n```",
        name = tab.name,
        lang = tab.language,
        lines = tab.buffer.len_lines(),
    );

    Ok(json!({
        "description": format!("Summarize buffer '{tab_id}' with outline symbols and line ranges"),
        "messages": [{
            "role": "user",
            "content": { "type": "text", "text": text }
        }]
    }))
}

fn render_refactor_buffer(
    server: &McpServer,
    args: &serde_json::Map<String, Value>,
) -> Result<Value, (i64, String)> {
    let tab_id = require_string_arg(args, "tab_id")?;
    let goal = require_string_arg(args, "goal")?;
    let preserve_api = optional_bool_arg(args, "preserve_api", true)?;
    let Some(tab) = server.shell.tab(tab_id) else {
        return Err((INVALID_PARAMS, format!("Tab not found: '{tab_id}'")));
    };
    let revision = server.tab_revision(tab_id);
    let line_ending = match tab.buffer.line_ending() {
        LineEnding::Lf => "lf",
        LineEnding::Crlf => "crlf",
    };

    let text = format!(
        "Refactor tab '{tab_id}' ({name}, language: {lang}, current revision: {revision}, line_ending: {line_ending}).\n\
        Goal: {goal}\n\
        Preserve public APIs: {preserve_api}\n\n\
        Follow these steps:\n\
        1. Call `extract_outline` for `{tab_id}` to locate target symbols.\n\
        2. Call `read_buffer` with `start_line` and `end_line` to inspect the target lines and confirm `{line_ending}` line endings.\n\
        3. Apply changes atomically in one `edit_buffer` call passing `expected_revision: {revision}` and 1-based line/column ranges.\n\
        4. Re-run `extract_outline` or `validate_document` to verify the updated buffer.",
        name = tab.name,
        lang = tab.language,
    );

    Ok(json!({
        "description": format!("Guided atomic refactoring workflow for '{tab_id}'"),
        "messages": [{
            "role": "user",
            "content": { "type": "text", "text": text }
        }]
    }))
}

fn render_explain_diagram(
    server: &McpServer,
    args: &serde_json::Map<String, Value>,
) -> Result<Value, (i64, String)> {
    let tab_id = require_string_arg(args, "tab_id")?;
    let audience = optional_string_arg(args, "audience")?.unwrap_or("engineering");
    let Some(tab) = server.shell.tab(tab_id) else {
        return Err((INVALID_PARAMS, format!("Tab not found: '{tab_id}'")));
    };
    let diagnostics = match validate_tab_document(&server.shell, tab_id, None) {
        Ok(report) => serde_json::to_string_pretty(&report).unwrap_or_default(),
        Err(msg) => json!({ "valid": false, "warnings": [msg] }).to_string(),
    };
    let content = tab.buffer.to_string();

    let text = format!(
        "Explain the diagram in tab '{tab_id}' ({name}, language: {lang}) for an {audience} audience. \
        Describe the key nodes, edges/relationships, and call out any validation warnings.\n\n\
        Validation diagnostics (`validate_document`):\n```json\n{diagnostics}\n```\n\n\
        Diagram source:\n```\n{content}\n```",
        name = tab.name,
        lang = tab.language,
    );

    Ok(json!({
        "description": format!("Explain diagram '{tab_id}' with validation diagnostics"),
        "messages": [{
            "role": "user",
            "content": { "type": "text", "text": text }
        }]
    }))
}
