//! MCP JSON-RPC 2.0 server lifecycle, handshake enforcement, and stdio loop.

use crate::bridge::{BridgeHandle, WorkspaceTabSnapshot};
use crate::prompts;
use crate::protocol::{
    parse_jsonrpc_frame, read_ndjson_frame, write_json_line, FrameError, JsonRpcNotification,
    JsonRpcRequest, JsonRpcResponse, INVALID_PARAMS, INVALID_REQUEST, METHOD_NOT_FOUND,
    RESOURCE_NOT_FOUND,
};
use crate::resources;
use crate::security::WorkspacePolicy;
use crate::tools;
use notepadxx_desktop::config::DesktopConfig;
use notepadxx_desktop::ipc::{FileJournalSync, WorkspaceSyncMessage, WorkspaceSyncOutcome};
use notepadxx_desktop::shell::DesktopShell;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26"];
const DEFAULT_PROTOCOL_VERSION: &str = "2024-11-05";

/// Result of dispatching a single incoming JSON-RPC frame.
#[derive(Debug, Default)]
pub struct DispatchOutput {
    pub response: Option<JsonRpcResponse>,
    pub notifications: Vec<JsonRpcNotification>,
}

/// Stateful local-only MCP server backed by `DesktopShell`.
pub struct McpServer {
    pub(crate) shell: DesktopShell,
    pub(crate) policy: WorkspacePolicy,
    pub(crate) journal: Option<FileJournalSync>,
    pub(crate) worker_exe: Option<PathBuf>,
    pub(crate) bridge: Option<BridgeHandle>,
    pub(crate) tab_revisions: HashMap<String, u64>,
    pub(crate) subscriptions: HashSet<String>,
    pub(crate) initialized: bool,
}

impl McpServer {
    /// Creates a new MCP server bound to `policy` with optional journal sync and sandbox worker path.
    pub fn new(
        policy: WorkspacePolicy,
        journal: Option<FileJournalSync>,
        worker_exe: Option<PathBuf>,
    ) -> Self {
        Self {
            shell: DesktopShell::new("notepadxx-mcp", DesktopConfig::default()),
            policy,
            journal,
            worker_exe,
            bridge: None,
            tab_revisions: HashMap::new(),
            subscriptions: HashSet::new(),
            initialized: false,
        }
    }

    pub fn with_bridge(mut self, bridge: BridgeHandle) -> Self {
        self.set_bridge(Some(bridge));
        self
    }

    pub fn set_bridge(&mut self, bridge: Option<BridgeHandle>) {
        if let Some(ref handle) = bridge {
            let active_tab_id = self.shell.active_tab().map(|t| t.id.clone());
            let tabs = self.collect_bridge_tabs();
            handle.seed_snapshot(active_tab_id, tabs);
        }
        self.bridge = bridge;
    }

    pub fn bridge(&self) -> Option<&BridgeHandle> {
        self.bridge.as_ref()
    }

    pub fn policy(&self) -> &WorkspacePolicy {
        &self.policy
    }

    pub fn shell(&self) -> &DesktopShell {
        &self.shell
    }

    pub fn shell_mut(&mut self) -> &mut DesktopShell {
        &mut self.shell
    }

    pub fn is_initialized(&self) -> bool {
        self.initialized
    }

    pub fn tab_revision(&self, tab_id: &str) -> u64 {
        *self.tab_revisions.get(tab_id).unwrap_or(&1)
    }

    pub(crate) fn ensure_tab_revision(&mut self, tab_id: &str) -> u64 {
        *self.tab_revisions.entry(tab_id.to_string()).or_insert(1)
    }

    pub(crate) fn bump_tab_revision(&mut self, tab_id: &str) -> u64 {
        let entry = self.tab_revisions.entry(tab_id.to_string()).or_insert(1);
        *entry += 1;
        *entry
    }

    pub(crate) fn check_expected_revision(
        &self,
        tab_id: &str,
        expected: Option<u64>,
    ) -> Result<(), String> {
        if let Some(exp) = expected {
            let current = self.tab_revision(tab_id);
            if exp != current {
                return Err(format!(
                    "Revision conflict for tab '{tab_id}': expected {exp}, current {current}"
                ));
            }
        }
        Ok(())
    }

    pub(crate) fn resolve_tab_id(&self, tab_id: Option<&str>) -> Result<String, String> {
        match tab_id {
            Some(id) => {
                if self.shell.tab(id).is_some() {
                    Ok(id.to_string())
                } else {
                    Err(format!("Tab not found: '{id}'"))
                }
            }
            None => self
                .shell
                .active_tab()
                .map(|t| t.id.clone())
                .ok_or_else(|| "No active tab".to_string()),
        }
    }

    /// Runs the blocking newline-delimited JSON-RPC loop over `reader` and `writer` until EOF.
    pub fn run_stdio<R: BufRead, W: Write>(
        &mut self,
        reader: &mut R,
        writer: &mut W,
    ) -> io::Result<()> {
        let max_bytes = self.policy.max_message_bytes();
        loop {
            match read_ndjson_frame(reader, max_bytes) {
                Ok(None) => break,
                Ok(Some(bytes)) => {
                    let out = self.dispatch_bytes(&bytes);
                    if let Some(resp) = out.response {
                        write_json_line(writer, &resp)?;
                    }
                    for notif in out.notifications {
                        write_json_line(writer, &notif)?;
                    }
                }
                Err(FrameError::FrameTooLarge { .. }) => {
                    let resp = JsonRpcResponse::error(
                        Value::Null,
                        INVALID_REQUEST,
                        format!("Frame exceeded max_message_bytes ({max_bytes})"),
                    );
                    write_json_line(writer, &resp)?;
                }
                Err(FrameError::Io(err)) => return Err(err),
            }
        }
        Ok(())
    }

    /// Parses and dispatches a single raw JSON-RPC frame.
    pub fn dispatch_bytes(&mut self, bytes: &[u8]) -> DispatchOutput {
        let req = match parse_jsonrpc_frame(bytes) {
            Ok(req) => req,
            Err(resp) => {
                return DispatchOutput {
                    response: Some(*resp),
                    notifications: Vec::new(),
                };
            }
        };
        self.dispatch_request(req)
    }

    /// Dispatches a validated `JsonRpcRequest` (returning `None` response for notifications).
    pub fn dispatch_request(&mut self, req: JsonRpcRequest) -> DispatchOutput {
        let mut notifications = self.poll_journal_updates();

        if req.id.is_none() {
            // Notifications never emit a JSON-RPC response on stdout.
            if req.method == "notifications/initialized" {
                self.initialized = true;
            }
            return DispatchOutput {
                response: None,
                notifications: Vec::new(),
            };
        }

        let id = req.id.expect("checked Some");

        if req.method == "ping" {
            return DispatchOutput {
                response: Some(JsonRpcResponse::success(id, json!({}))),
                notifications,
            };
        }

        if req.method == "initialize" {
            let response = match self.handle_initialize(req.params) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            };
            return DispatchOutput {
                response: Some(response),
                notifications,
            };
        }

        if !self.initialized
            && (req.method.starts_with("tools/")
                || req.method.starts_with("resources/")
                || req.method.starts_with("prompts/"))
        {
            return DispatchOutput {
                response: Some(JsonRpcResponse::error(
                    id,
                    RESOURCE_NOT_FOUND,
                    "Server not initialized; send 'initialize' before calling tools, resources, or prompts",
                )),
                notifications,
            };
        }

        let response = match req.method.as_str() {
            "tools/list" => {
                JsonRpcResponse::success(id, json!({ "tools": tools::tool_definitions() }))
            }
            "tools/call" => match self.handle_tools_call(req.params, &mut notifications) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            },
            "resources/list" => {
                JsonRpcResponse::success(id, json!({ "resources": resources::list_resources() }))
            }
            "resources/templates/list" => JsonRpcResponse::success(
                id,
                json!({ "resourceTemplates": resources::list_resource_templates() }),
            ),
            "resources/read" => match self.handle_resources_read(req.params) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            },
            "resources/subscribe" => match self.handle_resources_subscribe(req.params, true) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            },
            "resources/unsubscribe" => match self.handle_resources_subscribe(req.params, false) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            },
            "prompts/list" => {
                JsonRpcResponse::success(id, json!({ "prompts": prompts::list_prompts() }))
            }
            "prompts/get" => match self.handle_prompts_get(req.params) {
                Ok(res) => JsonRpcResponse::success(id, res),
                Err((code, msg)) => JsonRpcResponse::error(id, code, msg),
            },
            other => {
                JsonRpcResponse::error(id, METHOD_NOT_FOUND, format!("Method not found: '{other}'"))
            }
        };

        DispatchOutput {
            response: Some(response),
            notifications,
        }
    }

    fn handle_initialize(&mut self, params: Option<Value>) -> Result<Value, (i64, String)> {
        let negotiated = match params {
            None => DEFAULT_PROTOCOL_VERSION,
            Some(Value::Object(map)) => match map.get("protocolVersion") {
                None | Some(Value::Null) => DEFAULT_PROTOCOL_VERSION,
                Some(Value::String(ver)) => {
                    if let Some(&matched) = SUPPORTED_PROTOCOL_VERSIONS.iter().find(|&&v| v == ver)
                    {
                        matched
                    } else {
                        DEFAULT_PROTOCOL_VERSION
                    }
                }
                Some(_) => {
                    return Err((
                        INVALID_PARAMS,
                        "initialize 'protocolVersion' must be a string".to_string(),
                    ));
                }
            },
            Some(_) => {
                return Err((
                    INVALID_PARAMS,
                    "initialize 'params' must be a JSON object".to_string(),
                ));
            }
        };

        self.initialized = true;
        Ok(json!({
            "protocolVersion": negotiated,
            "capabilities": {
                "tools": { "listChanged": false },
                "resources": { "subscribe": true, "listChanged": false },
                "prompts": { "listChanged": false },
            },
            "serverInfo": {
                "name": "notepadxx-mcp",
                "version": env!("CARGO_PKG_VERSION"),
            }
        }))
    }

    fn handle_tools_call(
        &mut self,
        params: Option<Value>,
        notifications: &mut Vec<JsonRpcNotification>,
    ) -> Result<Value, (i64, String)> {
        let Some(Value::Object(map)) = params else {
            return Err((
                INVALID_PARAMS,
                "tools/call params must be a JSON object".to_string(),
            ));
        };
        let Some(name) = map.get("name").and_then(Value::as_str) else {
            return Err((
                INVALID_PARAMS,
                "tools/call missing string 'name'".to_string(),
            ));
        };
        let args = match map.get("arguments") {
            None | Some(Value::Null) => None,
            Some(v) if v.is_object() => Some(v.clone()),
            Some(_) => {
                return Err((
                    INVALID_PARAMS,
                    "tools/call 'arguments' must be a JSON object".to_string(),
                ));
            }
        };

        let output = tools::call_tool(self, name, args.clone())?;
        if output.sync_workspace {
            self.publish_journal_state();
        }
        let is_tool_error = output.result.get("isError").and_then(Value::as_bool) == Some(true);
        if !is_tool_error {
            self.maybe_publish_bridge_mutation(name, args.as_ref(), &output.result);
        }
        for uri in output.updated_uris {
            if self.subscriptions.contains(&uri) {
                notifications.push(JsonRpcNotification::new(
                    "notifications/resources/updated",
                    Some(json!({ "uri": uri })),
                ));
            }
        }
        Ok(output.result)
    }

    fn handle_resources_read(&self, params: Option<Value>) -> Result<Value, (i64, String)> {
        let Some(Value::Object(map)) = params else {
            return Err((
                INVALID_PARAMS,
                "resources/read params must be a JSON object".to_string(),
            ));
        };
        let Some(uri) = map.get("uri").and_then(Value::as_str) else {
            return Err((
                INVALID_PARAMS,
                "resources/read missing string 'uri'".to_string(),
            ));
        };
        resources::read_resource(self, uri)
    }

    fn handle_resources_subscribe(
        &mut self,
        params: Option<Value>,
        subscribe: bool,
    ) -> Result<Value, (i64, String)> {
        let Some(Value::Object(map)) = params else {
            return Err((
                INVALID_PARAMS,
                "resources/subscribe params must be a JSON object".to_string(),
            ));
        };
        let Some(uri) = map.get("uri").and_then(Value::as_str) else {
            return Err((
                INVALID_PARAMS,
                "resources/subscribe missing string 'uri'".to_string(),
            ));
        };
        if subscribe {
            self.subscriptions.insert(uri.to_string());
        } else {
            self.subscriptions.remove(uri);
        }
        Ok(json!({}))
    }

    fn handle_prompts_get(&self, params: Option<Value>) -> Result<Value, (i64, String)> {
        let Some(Value::Object(map)) = params else {
            return Err((
                INVALID_PARAMS,
                "prompts/get params must be a JSON object".to_string(),
            ));
        };
        let Some(name) = map.get("name").and_then(Value::as_str) else {
            return Err((
                INVALID_PARAMS,
                "prompts/get missing string 'name'".to_string(),
            ));
        };
        let arguments = map.get("arguments").cloned();
        prompts::get_prompt(self, name, arguments)
    }

    fn poll_journal_updates(&mut self) -> Vec<JsonRpcNotification> {
        let Some(journal) = self.journal.as_mut() else {
            return Vec::new();
        };
        let Ok(messages) = journal.poll_new() else {
            return Vec::new();
        };
        let mut adopted = false;
        for msg in &messages {
            if matches!(
                self.shell.apply_sync(msg),
                WorkspaceSyncOutcome::Adopted { .. }
            ) {
                adopted = true;
            }
        }
        let mut notifs = Vec::new();
        if adopted && self.subscriptions.contains("notepadxx://tabs") {
            notifs.push(JsonRpcNotification::new(
                "notifications/resources/updated",
                Some(json!({ "uri": "notepadxx://tabs" })),
            ));
        }
        notifs
    }

    fn publish_journal_state(&self) {
        let Some(journal) = self.journal.as_ref() else {
            return;
        };
        let timestamp_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
        let msg = WorkspaceSyncMessage {
            window_id: self.shell.sync_engine().window_id().to_string(),
            revision: self.shell.sync_engine().local_revision(),
            config: self.shell.config().clone(),
            timestamp_ms,
        };
        let _ = journal.append(&msg);
    }

    fn collect_bridge_tabs(&self) -> Vec<WorkspaceTabSnapshot> {
        let root = self.policy.canonical_root();
        self.shell
            .tabs()
            .iter()
            .map(|tab| {
                let path = tab.path.as_ref().map(|p| p.to_string_lossy().into_owned());
                let relative_path = tab.path.as_deref().and_then(|p| {
                    p.strip_prefix(root)
                        .ok()
                        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
                });
                WorkspaceTabSnapshot {
                    mcp_tab_id: tab.id.clone(),
                    name: tab.name.clone(),
                    language: tab.language.clone(),
                    content: tab.buffer.to_string(),
                    path,
                    relative_path,
                    dirty: tab.buffer.is_dirty(),
                    revision: self.tab_revision(&tab.id),
                }
            })
            .collect()
    }

    fn maybe_publish_bridge_mutation(&self, name: &str, args: Option<&Value>, result: &Value) {
        let Some(bridge) = self.bridge.as_ref() else {
            return;
        };

        let payload = result
            .get("content")
            .and_then(Value::as_array)
            .and_then(|arr| arr.first())
            .and_then(|item| item.get("text"))
            .and_then(Value::as_str)
            .and_then(|txt| serde_json::from_str::<Value>(txt).ok())
            .unwrap_or(Value::Null);

        let payload_str = |key: &str| -> Option<String> {
            payload.get(key).and_then(Value::as_str).map(str::to_string)
        };
        let arg_str = |key: &str| -> Option<String> {
            args.and_then(|a| a.get(key))
                .and_then(Value::as_str)
                .map(str::to_string)
        };

        let (action, summary, closed_tab_ids): (Option<String>, Option<String>, Vec<String>) =
            match name {
                "open_tab" => (
                    Some("open".to_string()),
                    Some(format!(
                        "Opened {}",
                        payload_str("name").as_deref().unwrap_or("tab")
                    )),
                    Vec::new(),
                ),
                "edit_buffer" => (
                    Some("edit".to_string()),
                    Some(format!(
                        "Edited {}",
                        payload_str("tab_id").as_deref().unwrap_or("tab")
                    )),
                    Vec::new(),
                ),
                "rename_tab" => (
                    Some("rename".to_string()),
                    Some(format!(
                        "Renamed {} to {}",
                        payload_str("tab_id").as_deref().unwrap_or("tab"),
                        payload_str("name").as_deref().unwrap_or("tab")
                    )),
                    Vec::new(),
                ),
                "switch_tab" => (
                    Some("switch".to_string()),
                    Some(format!(
                        "Switched to {}",
                        payload_str("tab_id").as_deref().unwrap_or("tab")
                    )),
                    Vec::new(),
                ),
                "close_tab" => {
                    let closed_id = payload_str("closed").or_else(|| arg_str("tab_id"));
                    let summary = format!("Closed {}", closed_id.as_deref().unwrap_or("tab"));
                    let closed_tab_ids = closed_id.into_iter().collect();
                    (Some("close".to_string()), Some(summary), closed_tab_ids)
                }
                "save_tab" => (
                    Some("save".to_string()),
                    Some(format!(
                        "Saved {}",
                        payload_str("name").as_deref().unwrap_or("tab")
                    )),
                    Vec::new(),
                ),
                "undo_redo" => {
                    let act = payload_str("action")
                        .or_else(|| arg_str("action"))
                        .unwrap_or_else(|| "undo".to_string());
                    let tid = payload_str("tab_id").unwrap_or_else(|| "tab".to_string());
                    let summary = format!("{act} on {tid}");
                    (Some(act), Some(summary), Vec::new())
                }
                "search_replace" => {
                    let is_dry_run =
                        args.and_then(|a| a.get("dry_run")).and_then(Value::as_bool) == Some(true);
                    let has_replacement = args
                        .and_then(|a| a.get("replacement"))
                        .is_some_and(|v| !v.is_null());
                    if is_dry_run || !has_replacement {
                        return;
                    }
                    let count = payload
                        .get("total_replacements")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    (
                        Some("replace".to_string()),
                        Some(format!("Replaced {count} match(es)")),
                        Vec::new(),
                    )
                }
                "transform_buffer" => {
                    let mode = payload_str("mode")
                        .or_else(|| arg_str("mode"))
                        .unwrap_or_else(|| "transform".to_string());
                    let tid = payload_str("tab_id").unwrap_or_else(|| "tab".to_string());
                    let summary = format!("Transformed {tid} ({mode})");
                    (Some(mode), Some(summary), Vec::new())
                }
                "create_excalidraw_scene" => (
                    Some("create".to_string()),
                    Some(format!(
                        "Created {}",
                        payload_str("name").as_deref().unwrap_or("scene.excalidraw")
                    )),
                    Vec::new(),
                ),
                "draw_excalidraw_elements" => {
                    let mode = arg_str("mode").unwrap_or_else(|| "append".to_string());
                    let tid = payload_str("tab_id").unwrap_or_else(|| "scene".to_string());
                    (
                        Some(mode.clone()),
                        Some(format!("Updated Excalidraw elements in {tid} ({mode})")),
                        Vec::new(),
                    )
                }
                "mermaid_to_excalidraw" => (
                    Some("convert".to_string()),
                    Some(format!(
                        "Converted Mermaid to {}",
                        payload_str("name")
                            .as_deref()
                            .unwrap_or("diagram.excalidraw")
                    )),
                    Vec::new(),
                ),
                _ => return,
            };

        let active_tab_id = self.shell.active_tab().map(|t| t.id.clone());
        let tabs = self.collect_bridge_tabs();
        bridge.publish_workspace_mutation(
            name,
            action.as_deref(),
            summary.as_deref(),
            active_tab_id,
            closed_tab_ids,
            tabs,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::security::DEFAULT_MAX_MESSAGE_BYTES;
    use std::fs;
    use std::process;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let dir = std::env::temp_dir().join(format!(
                "notepadxx-mcp-srv-{label}-{}-{nanos}",
                process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn rpc(server: &mut McpServer, req: Value) -> JsonRpcResponse {
        let bytes = serde_json::to_vec(&req).unwrap();
        server
            .dispatch_bytes(&bytes)
            .response
            .expect("expected response")
    }

    fn call_tool_json(server: &mut McpServer, id: i64, name: &str, args: Value) -> (bool, Value) {
        let resp = rpc(
            server,
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/call",
                "params": { "name": name, "arguments": args }
            }),
        );
        assert!(
            resp.error.is_none(),
            "unexpected RPC error: {:?}",
            resp.error
        );
        let result = resp.result.unwrap();
        let is_err = result["isError"].as_bool().unwrap_or(false);
        let text = result["content"][0]["text"].as_str().unwrap_or("");
        let parsed = serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_string()));
        (is_err, parsed)
    }

    fn init_server(root: &std::path::Path, read_only: bool) -> McpServer {
        let policy = WorkspacePolicy::new(root, read_only, DEFAULT_MAX_MESSAGE_BYTES).unwrap();
        let mut server = McpServer::new(policy, None, None);
        let resp = rpc(
            &mut server,
            json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2025-03-26" }
            }),
        );
        assert_eq!(resp.result.unwrap()["protocolVersion"], "2025-03-26");
        let notif_bytes = br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
        assert!(server.dispatch_bytes(notif_bytes).response.is_none());
        server
    }

    #[test]
    fn test_handshake_enforcement_ping_and_protocol_errors() {
        let dir = TempDirGuard::new("handshake");
        let policy = WorkspacePolicy::new(&dir.0, false, DEFAULT_MAX_MESSAGE_BYTES).unwrap();
        let mut server = McpServer::new(policy, None, None);

        // ping works before initialize.
        let ping = rpc(&mut server, json!({"jsonrpc":"2.0","id":1,"method":"ping"}));
        assert_eq!(ping.result.unwrap(), json!({}));

        // tools/list, resources/list, prompts/list fail with -32002 before initialize.
        for method in ["tools/list", "resources/list", "prompts/list"] {
            let err_resp = rpc(&mut server, json!({"jsonrpc":"2.0","id":2,"method":method}));
            assert_eq!(err_resp.error.unwrap().code, RESOURCE_NOT_FOUND);
        }

        // Unknown method -> -32601.
        let unknown_method = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":3,"method":"no/such"}),
        );
        assert_eq!(unknown_method.error.unwrap().code, METHOD_NOT_FOUND);

        // Initialize with unsupported version falls back to 2024-11-05.
        let init = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":4,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}),
        );
        assert_eq!(init.result.unwrap()["protocolVersion"], "2024-11-05");

        // Unknown tool -> -32602; unknown resource -> -32002; unknown prompt -> -32602.
        let bad_tool = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"nope"}}),
        );
        assert_eq!(bad_tool.error.unwrap().code, INVALID_PARAMS);

        let bad_res = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":6,"method":"resources/read","params":{"uri":"notepadxx://missing"}}),
        );
        assert_eq!(bad_res.error.unwrap().code, RESOURCE_NOT_FOUND);

        let bad_prompt = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":7,"method":"prompts/get","params":{"name":"nope"}}),
        );
        assert_eq!(bad_prompt.error.unwrap().code, INVALID_PARAMS);
    }

    #[test]
    fn test_all_27_tools_occ_resources_and_prompts() {
        let dir = TempDirGuard::new("all-tools");
        fs::write(dir.0.join("sample.rs"), "fn alpha() {\n    let x = 1;\n}\n").unwrap();
        let mut server = init_server(&dir.0, false);

        // tools/list has all 27 tools (19 offline + 8 opt-in bridge).
        let list_resp = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        );
        let tools_arr = list_resp.result.unwrap()["tools"]
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(tools_arr.len(), 27);
        for name in [
            "browse_whiteboard_marketplace",
            "install_whiteboard_library",
        ] {
            assert!(
                tools_arr.iter().any(|t| t["name"] == name),
                "tools/list missing {name}"
            );
        }

        // open_tab from file + second inline tab.
        let (err, opened) =
            call_tool_json(&mut server, 3, "open_tab", json!({"path": "sample.rs"}));
        assert!(!err);
        let rs_id = opened["tab_id"].as_str().unwrap().to_string();
        assert_eq!(opened["language"], "rust");
        let rev1 = opened["revision"].as_u64().unwrap();

        let (err, opened_md) = call_tool_json(
            &mut server,
            4,
            "open_tab",
            json!({"name": "diagram.mmd", "content": "flowchart LR\n  A --> B\n", "pane": "b"}),
        );
        assert!(!err);
        let mmd_id = opened_md["tab_id"].as_str().unwrap().to_string();

        // split_pane + switch_tab + list_tabs.
        let (err, _) = call_tool_json(
            &mut server,
            5,
            "split_pane",
            json!({"layout": "vertical", "secondary_tab_id": mmd_id}),
        );
        assert!(!err);
        let (err, _) = call_tool_json(
            &mut server,
            6,
            "switch_tab",
            json!({"tab_id": rs_id, "pane": "a"}),
        );
        assert!(!err);

        // Subscribe to buffer updates and edit_buffer atomically with OCC.
        let _ = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":7,"method":"resources/subscribe","params":{"uri": format!("notepadxx://buffer/{rs_id}")}}),
        );

        let edit_bytes = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": {
                "name": "edit_buffer",
                "arguments": {
                    "tab_id": rs_id,
                    "expected_revision": rev1,
                    "operations": [
                        { "range": { "start_line": 1, "start_column": 4, "end_line": 1, "end_column": 9 }, "text": "beta" },
                        { "range": { "start_line": 2, "start_column": 13, "end_line": 2, "end_column": 14 }, "text": "42" }
                    ]
                }
            }
        }))
        .unwrap();
        let edit_out = server.dispatch_bytes(&edit_bytes);
        assert_eq!(edit_out.notifications.len(), 1);
        assert_eq!(
            edit_out.notifications[0].method,
            "notifications/resources/updated"
        );
        let edit_res: Value = serde_json::from_str(
            edit_out.response.unwrap().result.unwrap()["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        let rev2 = edit_res["revision"].as_u64().unwrap();
        assert_eq!(rev2, rev1 + 1);

        // Stale expected_revision fails without mutating buffer.
        let (err, stale_msg) = call_tool_json(
            &mut server,
            9,
            "edit_buffer",
            json!({"tab_id": rs_id, "expected_revision": rev1, "operations": [{"text": "boom"}]}),
        );
        assert!(err);
        assert!(stale_msg.as_str().unwrap().contains(&rev2.to_string()));

        // read_buffer line slice.
        let (err, read_slice) = call_tool_json(
            &mut server,
            10,
            "read_buffer",
            json!({"tab_id": rs_id, "start_line": 1, "end_line": 2}),
        );
        assert!(!err);
        assert_eq!(read_slice["content"], "fn beta() {\n    let x = 42;\n");

        // list_tabs with unsaved diff.
        let (err, tabs_res) = call_tool_json(
            &mut server,
            11,
            "list_tabs",
            json!({"include_unsaved_diff": true}),
        );
        assert!(!err);
        assert_eq!(tabs_res["tabs"].as_array().unwrap().len(), 2);

        // undo_redo reverts the whole multi-op edit in 1 step, then redo restores it.
        let (err, undo_res) = call_tool_json(
            &mut server,
            12,
            "undo_redo",
            json!({"action": "undo", "tab_id": rs_id}),
        );
        assert!(!err);
        assert_eq!(undo_res["applied_steps"], 1);
        let (err, after_undo) =
            call_tool_json(&mut server, 13, "read_buffer", json!({"tab_id": rs_id}));
        assert!(!err);
        assert_eq!(after_undo["content"], "fn alpha() {\n    let x = 1;\n}\n");

        let (err, _) = call_tool_json(
            &mut server,
            14,
            "undo_redo",
            json!({"action": "redo", "tab_id": rs_id}),
        );
        assert!(!err);

        // search_replace dry_run + whole_word + regex + actual replace.
        let (err, dry) = call_tool_json(
            &mut server,
            15,
            "search_replace",
            json!({"tab_id": rs_id, "query": "beta", "replacement": "gamma", "whole_word": true, "dry_run": true}),
        );
        assert!(!err);
        assert_eq!(dry["total_matches"], 1);
        assert_eq!(dry["total_replacements"], 0);

        let (err, rep) = call_tool_json(
            &mut server,
            16,
            "search_replace",
            json!({"tab_id": rs_id, "query": "beta", "replacement": "gamma", "whole_word": true}),
        );
        assert!(!err);
        assert_eq!(rep["total_replacements"], 1);

        // extract_outline.
        let (err, outline) =
            call_tool_json(&mut server, 17, "extract_outline", json!({"tab_id": rs_id}));
        assert!(!err);
        assert_eq!(outline["status"], "ready");
        assert_eq!(outline["nodes"][0]["name"], "gamma");

        // validate_document on mermaid and json.
        let (err, valid_mmd) = call_tool_json(
            &mut server,
            18,
            "validate_document",
            json!({"tab_id": mmd_id}),
        );
        assert!(!err);
        assert_eq!(valid_mmd["valid"], true);

        // transform_buffer (uppercase + script in-memory + format_json).
        let (err, _) = call_tool_json(
            &mut server,
            19,
            "open_tab",
            json!({"name": "data.json", "content": "{\"b\":1,\"a\":2}   \n"}),
        );
        assert!(!err);
        let (err, _) = call_tool_json(
            &mut server,
            20,
            "transform_buffer",
            json!({"mode": "trim_lines"}),
        );
        assert!(!err);
        let (err, _) = call_tool_json(
            &mut server,
            21,
            "transform_buffer",
            json!({"mode": "starter", "starter_id": "starter-format-json-document"}),
        );
        assert!(!err);
        // script mode fails closed when no sandbox worker executable is configured.
        let (err, script_err) = call_tool_json(
            &mut server,
            22,
            "transform_buffer",
            json!({"mode": "script", "script_code": "buffer.transformCase('upper');"}),
        );
        assert!(err);
        assert!(script_err
            .as_str()
            .is_some_and(|s| s.contains("sandbox worker")));

        // save_tab blocks .git and saves valid file.
        let (err, _) = call_tool_json(
            &mut server,
            23,
            "save_tab",
            json!({"tab_id": "data.json", "path": ".git/hooks/pre-commit"}),
        );
        assert!(err);
        let (err, saved) = call_tool_json(
            &mut server,
            24,
            "save_tab",
            json!({"tab_id": "data.json", "path": "out/formatted.json"}),
        );
        assert!(!err);
        assert_eq!(saved["dirty"], false);
        assert!(dir.0.join("out/formatted.json").exists());

        // git_inspect on non-repo reports unavailable cleanly.
        let (err, git_res) = call_tool_json(&mut server, 25, "git_inspect", json!({}));
        assert!(!err);
        assert_eq!(git_res["status"], "unavailable");

        // close_tab refuses dirty rs_id without force, succeeds with force=true.
        let (err, _) = call_tool_json(&mut server, 26, "close_tab", json!({"tab_id": rs_id}));
        assert!(err);
        let (err, _) = call_tool_json(
            &mut server,
            27,
            "close_tab",
            json!({"tab_id": rs_id, "force": true}),
        );
        assert!(!err);

        // All 4 static resources + 2 templates.
        let r_list = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":28,"method":"resources/list"}),
        );
        assert_eq!(
            r_list.result.unwrap()["resources"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        let rt_list = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":29,"method":"resources/templates/list"}),
        );
        assert_eq!(
            rt_list.result.unwrap()["resourceTemplates"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        for uri in [
            "notepadxx://workspace/info".to_string(),
            "notepadxx://tabs".to_string(),
            "notepadxx://workspace/git".to_string(),
            "notepadxx://macros/starters".to_string(),
            format!("notepadxx://buffer/{mmd_id}"),
            format!("notepadxx://outline/{mmd_id}"),
        ] {
            let r = rpc(
                &mut server,
                json!({"jsonrpc":"2.0","id":30,"method":"resources/read","params":{"uri":uri}}),
            );
            assert!(r.error.is_none(), "failed reading {uri}: {:?}", r.error);
        }

        // All 3 prompts.
        let p_list = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":31,"method":"prompts/list"}),
        );
        assert_eq!(
            p_list.result.unwrap()["prompts"].as_array().unwrap().len(),
            3
        );
        for (name, args) in [
            (
                "summarize_buffer",
                json!({"tab_id": mmd_id, "focus": "flow"}),
            ),
            (
                "refactor_buffer",
                json!({"tab_id": "data.json", "goal": "rename keys", "preserve_api": true}),
            ),
            (
                "explain_diagram",
                json!({"tab_id": mmd_id, "audience": "executive"}),
            ),
        ] {
            let p = rpc(
                &mut server,
                json!({"jsonrpc":"2.0","id":32,"method":"prompts/get","params":{"name":name,"arguments":args}}),
            );
            assert!(p.error.is_none(), "prompt {name} failed: {:?}", p.error);
        }
    }

    #[test]
    fn test_read_only_mode_blocks_all_mutations() {
        let dir = TempDirGuard::new("ro-mode");
        fs::write(dir.0.join("note.txt"), "hello world\n").unwrap();
        let mut server = init_server(&dir.0, true);

        let (err, open) = call_tool_json(&mut server, 2, "open_tab", json!({"path": "note.txt"}));
        assert!(!err);
        let tid = open["tab_id"].as_str().unwrap().to_string();

        for (name, args) in [
            (
                "edit_buffer",
                json!({"tab_id": tid, "operations": [{"text": "x"}]}),
            ),
            ("rename_tab", json!({"tab_id": tid, "name": "renamed.txt"})),
            ("close_tab", json!({"tab_id": tid, "force": true})),
            ("save_tab", json!({"tab_id": tid})),
            ("undo_redo", json!({"action": "undo", "tab_id": tid})),
            (
                "transform_buffer",
                json!({"mode": "uppercase", "tab_id": tid}),
            ),
            (
                "search_replace",
                json!({"query": "hello", "replacement": "hi", "tab_id": tid}),
            ),
            ("create_excalidraw_scene", json!({"path": "ro.excalidraw"})),
            (
                "draw_excalidraw_elements",
                json!({"tab_id": tid, "elements": [{"type": "rectangle"}]}),
            ),
            (
                "mermaid_to_excalidraw",
                json!({"mermaid": "graph TD\nA-->B"}),
            ),
            ("insert_whiteboard_stencil", json!({"stencilId": "db"})),
            ("mutate_whiteboard_elements", json!({"operations": []})),
            ("control_whiteboard_viewport", json!({"action": "reset"})),
            (
                "install_whiteboard_library",
                json!({"libraryUrl": "https://libraries.excalidraw.com/libraries/aws.excalidrawlib"}),
            ),
            (
                "render_diagram",
                json!({"direction": "mermaid_to_excalidraw", "source": "graph TD\nA-->B", "insertIntoScene": true}),
            ),
            (
                "render_diagram",
                json!({"direction": "mermaid_to_excalidraw", "mermaid": "graph TD\nA-->B", "applyToCanvas": true}),
            ),
        ] {
            let (is_err, msg) = call_tool_json(&mut server, 3, name, args);
            assert!(
                is_err,
                "{name} must return isError=true in --read-only mode"
            );
            assert!(
                msg.as_str().unwrap_or("").contains("--read-only"),
                "expected --read-only denial for {name}, got: {msg}"
            );
            if name == "install_whiteboard_library" {
                assert_eq!(
                    msg.as_str().unwrap_or(""),
                    "Operation 'install_whiteboard_library' denied in --read-only mode"
                );
            }
        }

        // Non-mutating bridge tools are NOT rejected for --read-only (they report bridge inactive).
        for (name, args) in [
            ("read_whiteboard", json!({})),
            ("export_whiteboard", json!({"format": "svg"})),
            ("browse_whiteboard_marketplace", json!({"query": "aws"})),
            (
                "render_diagram",
                json!({"direction": "excalidraw_to_mermaid", "useCurrentScene": true}),
            ),
        ] {
            let (is_err, msg) = call_tool_json(&mut server, 3, name, args);
            assert!(is_err);
            assert!(
                msg.as_str().unwrap_or("").contains("--bridge-port 31600"),
                "expected bridge inactive guidance for {name} in --read-only mode, got: {msg}"
            );
        }

        // inspect_excalidraw_scene succeeds in --read-only mode.
        let (err, inspected) = call_tool_json(
            &mut server,
            4,
            "inspect_excalidraw_scene",
            json!({"content": "{\"type\":\"excalidraw\",\"version\":2,\"elements\":[]}"}),
        );
        assert!(!err);
        assert_eq!(inspected["valid"], true);

        // dry_run search_replace and read_buffer still succeed.
        let (err, dry) = call_tool_json(
            &mut server,
            4,
            "search_replace",
            json!({"query": "hello", "replacement": "hi", "dry_run": true, "tab_id": tid}),
        );
        assert!(!err);
        assert_eq!(dry["total_matches"], 1);
    }

    #[test]
    fn test_bridge_tools_return_opt_in_guidance_when_inactive() {
        let dir = TempDirGuard::new("bridge-inactive");
        let mut server = init_server(&dir.0, false);

        for name in crate::bridge::WHITEBOARD_BRIDGE_TOOLS {
            let (is_err, msg) = call_tool_json(&mut server, 2, name, json!({}));
            assert!(
                is_err,
                "{name} should return isError=true when bridge inactive"
            );
            let text = msg.as_str().unwrap_or("");
            assert!(
                text.contains("--bridge-port 31600"),
                "expected --bridge-port 31600 instructions for {name}, got: {text}"
            );
        }

        // Verify workspace/info reflects capabilities.tools = 27 and bridge_active = false.
        let info = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"notepadxx://workspace/info"}}),
        );
        let parsed: Value = serde_json::from_str(
            info.result.unwrap()["contents"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(parsed["capabilities"]["tools"], 27);
        assert_eq!(parsed["capabilities"]["bridge_active"], false);
    }

    fn read_http_upgrade_status(stream: &mut std::net::TcpStream) -> String {
        use std::io::Read;
        let mut buf = Vec::new();
        let mut byte = [0u8; 1];
        while !buf.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).expect("read upgrade header byte");
            assert!(n > 0, "unexpected EOF reading upgrade headers");
            buf.push(byte[0]);
            assert!(buf.len() <= 16 * 1024, "upgrade headers too large");
        }
        String::from_utf8_lossy(&buf)
            .lines()
            .next()
            .unwrap_or_default()
            .to_string()
    }

    #[test]
    fn test_live_bridge_tool_dispatch_roundtrip_via_mcp_server() {
        use crate::bridge::{base64_encode, read_ws_frame, write_ws_frame, BridgeHandle, WsOpcode};
        use std::io::Write;
        use std::net::TcpStream;
        use std::thread;
        use std::time::Duration;

        let dir = TempDirGuard::new("bridge-live");
        let mut server = init_server(&dir.0, false);
        let bridge = BridgeHandle::start(0).expect("bind ephemeral loopback bridge");
        let addr = bridge.local_addr();
        let port = bridge.port();
        let token = bridge.pairing_token().to_string();
        server.set_bridge(Some(bridge));

        let browser = thread::spawn(move || {
            let mut stream = TcpStream::connect(addr).expect("connect loopback bridge");
            let key = base64_encode(b"1234567890123456");
            let req = format!(
                "GET /ws?token={token} HTTP/1.1\r\n\
                 Host: {addr}\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Origin: http://127.0.0.1:5173\r\n\
                 Sec-WebSocket-Key: {key}\r\n\
                 Sec-WebSocket-Version: 13\r\n\r\n"
            );
            stream.write_all(req.as_bytes()).unwrap();
            stream.flush().unwrap();

            let status_line = read_http_upgrade_status(&mut stream);
            assert!(status_line.starts_with("HTTP/1.1 101"), "{status_line}");

            let mask = [0x12, 0x34, 0x56, 0x78];
            let connect_frame = read_ws_frame(&mut stream, 65536).unwrap();
            assert_eq!(connect_frame.opcode, WsOpcode::Text);
            let connect_msg: Value = serde_json::from_slice(&connect_frame.payload).unwrap();
            assert_eq!(connect_msg["method"], "workspace/sync");
            assert_eq!(connect_msg["params"]["reason"], "connect");

            let frame = read_ws_frame(&mut stream, 65536).unwrap();
            assert_eq!(frame.opcode, WsOpcode::Text);
            let rpc_req: Value = serde_json::from_slice(&frame.payload).unwrap();
            assert_eq!(rpc_req["method"], "read_whiteboard");

            let rpc_resp = json!({
                "jsonrpc": "2.0",
                "id": rpc_req["id"],
                "result": {
                    "elements": [{ "id": "live-1", "type": "rectangle" }],
                    "viewport": { "scrollX": 0, "scrollY": 0, "zoom": 1 }
                }
            });
            let txt = serde_json::to_string(&rpc_resp).unwrap();
            write_ws_frame(&mut stream, WsOpcode::Text, txt.as_bytes(), Some(mask)).unwrap();
        });

        // Wait briefly for the background accept thread to register the authenticated session.
        for _ in 0..50 {
            if server
                .bridge()
                .is_some_and(BridgeHandle::is_client_connected)
            {
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        assert!(server.bridge().unwrap().is_client_connected());

        let (is_err, res) = call_tool_json(
            &mut server,
            10,
            "read_whiteboard",
            json!({"includeFiles": false}),
        );
        assert!(!is_err, "live bridge call failed: {res}");
        assert_eq!(res["elements"][0]["id"], "live-1");

        let info = rpc(
            &mut server,
            json!({"jsonrpc":"2.0","id":11,"method":"resources/read","params":{"uri":"notepadxx://workspace/info"}}),
        );
        let parsed: Value = serde_json::from_str(
            info.result.unwrap()["contents"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(parsed["capabilities"]["bridge_active"], true);
        assert_eq!(parsed["capabilities"]["bridge_port"], port);

        browser.join().unwrap();
    }

    #[test]
    fn test_rename_tab_tool_occ_invalid_names_and_notifications() {
        let dir = TempDirGuard::new("rename-tab-tool");
        let mut server = init_server(&dir.0, false);

        let (err, opened) = call_tool_json(
            &mut server,
            2,
            "open_tab",
            json!({"name": "scratch.txt", "content": "fn hello() {}\n"}),
        );
        assert!(!err);
        let tid = opened["tab_id"].as_str().unwrap().to_string();
        let rev1 = opened["revision"].as_u64().unwrap();

        // Subscribe to both tabs and buffer URI.
        for (id, uri) in [
            (3, "notepadxx://tabs".to_string()),
            (4, format!("notepadxx://buffer/{tid}")),
        ] {
            let _ = rpc(
                &mut server,
                json!({"jsonrpc":"2.0","id":id,"method":"resources/subscribe","params":{"uri":uri}}),
            );
        }

        // Rename with inferred language from extension.
        let rename_bytes = serde_json::to_vec(&json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "rename_tab",
                "arguments": {
                    "tab_id": tid,
                    "name": "hello.rs",
                    "expected_revision": rev1
                }
            }
        }))
        .unwrap();
        let out = server.dispatch_bytes(&rename_bytes);
        let uris: Vec<&str> = out
            .notifications
            .iter()
            .filter_map(|n| n.params.as_ref()?.get("uri")?.as_str())
            .collect();
        assert!(uris.contains(&"notepadxx://tabs"));
        assert!(uris.contains(&format!("notepadxx://buffer/{tid}").as_str()));

        let res_payload: Value = serde_json::from_str(
            out.response.unwrap().result.unwrap()["content"][0]["text"]
                .as_str()
                .unwrap(),
        )
        .unwrap();
        assert_eq!(res_payload["tab_id"], tid);
        assert_eq!(res_payload["name"], "hello.rs");
        assert_eq!(res_payload["language"], "rust");
        let rev2 = res_payload["revision"].as_u64().unwrap();
        assert_eq!(rev2, rev1 + 1);

        // Stale expected_revision fails OCC without mutating.
        let (err, conflict) = call_tool_json(
            &mut server,
            6,
            "rename_tab",
            json!({"tab_id": tid, "name": "stale.md", "expected_revision": rev1}),
        );
        assert!(err);
        assert!(conflict.as_str().unwrap().contains("Revision conflict"));
        assert_eq!(server.shell().tab(&tid).unwrap().name, "hello.rs");

        // Reject invalid names (empty, whitespace, NUL/control chars, '/', '\\', '.', '..', reserved, >255 chars).
        let too_long = "x".repeat(256);
        for bad in [
            "",
            "   ",
            ".",
            "foo.",
            "a/b.rs",
            "a\\b.rs",
            "a\0b.rs",
            "a\nb.rs",
            "a\x1b[31mb.rs",
            "bad:name.rs",
            "CON",
            "nul.txt",
            "..",
            "foo..bar",
            too_long.as_str(),
        ] {
            let (err, msg) = call_tool_json(
                &mut server,
                7,
                "rename_tab",
                json!({"tab_id": tid, "name": bad}),
            );
            assert!(err, "invalid name '{bad}' must be rejected: {msg}");
        }
    }

    #[test]
    fn test_server_publishes_workspace_sync_on_all_mutating_tools() {
        use crate::bridge::{base64_encode, read_ws_frame, write_ws_frame, BridgeHandle, WsOpcode};
        use std::io::Write;
        use std::net::TcpStream;
        use std::time::Duration;

        let dir = TempDirGuard::new("bridge-sync-tools");
        let mut server = init_server(&dir.0, false);
        let bridge = BridgeHandle::start(0).unwrap();
        let addr = bridge.local_addr();
        let token = bridge.pairing_token().to_string();
        server.set_bridge(Some(bridge));

        let mut ws = TcpStream::connect(addr).unwrap();
        ws.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let key = base64_encode(b"1234567890123456");
        let req = format!(
            "GET /ws?token={token} HTTP/1.1\r\n\
             Host: {addr}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Origin: http://127.0.0.1:5173\r\n\
             Sec-WebSocket-Key: {key}\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        ws.write_all(req.as_bytes()).unwrap();
        ws.flush().unwrap();
        let status_line = read_http_upgrade_status(&mut ws);
        assert!(status_line.starts_with("HTTP/1.1 101"));

        let read_sync = |sock: &mut TcpStream| -> Value {
            let frame = read_ws_frame(sock, 1024 * 1024).unwrap();
            assert_eq!(frame.opcode, WsOpcode::Text);
            serde_json::from_slice(&frame.payload).unwrap()
        };

        // Initial connect push.
        let connect_msg = read_sync(&mut ws);
        assert_eq!(connect_msg["method"], "workspace/sync");
        assert_eq!(connect_msg["params"]["reason"], "connect");
        assert_eq!(connect_msg["params"]["seq"], 0);

        // 1. open_tab
        let (err, opened) = call_tool_json(
            &mut server,
            2,
            "open_tab",
            json!({"name": "a.txt", "content": "hello world\n"}),
        );
        assert!(!err);
        let tid = opened["tab_id"].as_str().unwrap().to_string();
        let m1 = read_sync(&mut ws);
        assert_eq!(m1["params"]["seq"], 1);
        assert_eq!(m1["params"]["reason"], "tool_mutation");
        assert_eq!(m1["params"]["tool"], "open_tab");
        assert_eq!(m1["params"]["activeTabId"], tid);
        assert_eq!(m1["params"]["tabs"][0]["mcpTabId"], tid);

        // 2. edit_buffer
        let (err, _) = call_tool_json(
            &mut server,
            3,
            "edit_buffer",
            json!({"tab_id": tid, "operations": [{"text": "hello rust\n"}]}),
        );
        assert!(!err);
        let m2 = read_sync(&mut ws);
        assert_eq!(m2["params"]["seq"], 2);
        assert_eq!(m2["params"]["tool"], "edit_buffer");
        assert_eq!(m2["params"]["tabs"][0]["content"], "hello rust\n");

        // 3. rename_tab
        let (err, _) = call_tool_json(
            &mut server,
            4,
            "rename_tab",
            json!({"tab_id": tid, "name": "main.rs"}),
        );
        assert!(!err);
        let m3 = read_sync(&mut ws);
        assert_eq!(m3["params"]["seq"], 3);
        assert_eq!(m3["params"]["tool"], "rename_tab");
        assert_eq!(m3["params"]["tabs"][0]["name"], "main.rs");
        assert_eq!(m3["params"]["tabs"][0]["language"], "rust");

        // 4. dry_run search_replace and read_buffer must NOT emit workspace/sync.
        let (err, _) = call_tool_json(
            &mut server,
            5,
            "search_replace",
            json!({"tab_id": tid, "query": "rust", "replacement": "mcp", "dry_run": true}),
        );
        assert!(!err);
        let (err, _) = call_tool_json(&mut server, 6, "read_buffer", json!({"tab_id": tid}));
        assert!(!err);

        // 5. non-dry-run search_replace DOES emit workspace/sync.
        let (err, _) = call_tool_json(
            &mut server,
            7,
            "search_replace",
            json!({"tab_id": tid, "query": "rust", "replacement": "mcp"}),
        );
        assert!(!err);
        let m4 = read_sync(&mut ws);
        assert_eq!(m4["params"]["seq"], 4);
        assert_eq!(m4["params"]["tool"], "search_replace");
        assert_eq!(m4["params"]["tabs"][0]["content"], "hello mcp\n");

        // 6. undo_redo
        let (err, _) = call_tool_json(
            &mut server,
            8,
            "undo_redo",
            json!({"action": "undo", "tab_id": tid}),
        );
        assert!(!err);
        let m5 = read_sync(&mut ws);
        assert_eq!(m5["params"]["seq"], 5);
        assert_eq!(m5["params"]["tool"], "undo_redo");
        assert_eq!(m5["params"]["action"], "undo");

        // 7. transform_buffer
        let (err, _) = call_tool_json(
            &mut server,
            9,
            "transform_buffer",
            json!({"mode": "uppercase", "tab_id": tid}),
        );
        assert!(!err);
        let m6 = read_sync(&mut ws);
        assert_eq!(m6["params"]["seq"], 6);
        assert_eq!(m6["params"]["tool"], "transform_buffer");
        assert_eq!(m6["params"]["tabs"][0]["content"], "HELLO RUST\n");

        // 8. save_tab
        let (err, _) = call_tool_json(
            &mut server,
            10,
            "save_tab",
            json!({"tab_id": tid, "path": "src/main.rs"}),
        );
        assert!(!err);
        let m7 = read_sync(&mut ws);
        assert_eq!(m7["params"]["seq"], 7);
        assert_eq!(m7["params"]["tool"], "save_tab");
        assert_eq!(m7["params"]["tabs"][0]["relativePath"], "src/main.rs");
        assert_eq!(m7["params"]["tabs"][0]["dirty"], false);

        // 9. create_excalidraw_scene + draw_excalidraw_elements + mermaid_to_excalidraw + switch_tab + close_tab
        let (err, scene) = call_tool_json(
            &mut server,
            11,
            "create_excalidraw_scene",
            json!({"name": "arch.excalidraw"}),
        );
        assert!(!err);
        let scene_id = scene["tab_id"].as_str().unwrap().to_string();
        let m8 = read_sync(&mut ws);
        assert_eq!(m8["params"]["seq"], 8);
        assert_eq!(m8["params"]["tool"], "create_excalidraw_scene");

        let (err, _) = call_tool_json(
            &mut server,
            12,
            "draw_excalidraw_elements",
            json!({"tab_id": scene_id, "elements": [{"type": "rectangle", "x": 0, "y": 0}]}),
        );
        assert!(!err);
        let m9 = read_sync(&mut ws);
        assert_eq!(m9["params"]["seq"], 9);
        assert_eq!(m9["params"]["tool"], "draw_excalidraw_elements");

        let (err, mmd) = call_tool_json(
            &mut server,
            13,
            "mermaid_to_excalidraw",
            json!({"mermaid": "graph TD\nA-->B"}),
        );
        assert!(!err);
        let mmd_id = mmd["tab_id"].as_str().unwrap().to_string();
        let m10 = read_sync(&mut ws);
        assert_eq!(m10["params"]["seq"], 10);
        assert_eq!(m10["params"]["tool"], "mermaid_to_excalidraw");

        let (err, _) = call_tool_json(&mut server, 14, "switch_tab", json!({"tab_id": tid}));
        assert!(!err);
        let m11 = read_sync(&mut ws);
        assert_eq!(m11["params"]["seq"], 11);
        assert_eq!(m11["params"]["tool"], "switch_tab");
        assert_eq!(m11["params"]["activeTabId"], tid);

        let (err, _) = call_tool_json(
            &mut server,
            15,
            "close_tab",
            json!({"tab_id": mmd_id, "force": true}),
        );
        assert!(!err);
        let m12 = read_sync(&mut ws);
        assert_eq!(m12["params"]["seq"], 12);
        assert_eq!(m12["params"]["tool"], "close_tab");
        assert_eq!(m12["params"]["closedTabIds"], json!([mmd_id]));

        // Clean close.
        let _ = write_ws_frame(
            &mut ws,
            WsOpcode::Close,
            &1000u16.to_be_bytes(),
            Some([1, 2, 3, 4]),
        );
    }
}
