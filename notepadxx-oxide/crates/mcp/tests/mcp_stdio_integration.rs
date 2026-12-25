use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{self, Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const MCP_BIN: &str = env!("CARGO_BIN_EXE_notepadxx-mcp");

struct TempDirGuard(PathBuf);

impl TempDirGuard {
    fn new(label: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!(
            "notepadxx-mcp-it-{label}-{}-{nanos}",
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

struct McpChild {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
}

impl McpChild {
    fn spawn(root: &Path, extra_args: &[&str]) -> Self {
        let mut cmd = Command::new(MCP_BIN);
        cmd.arg("--root").arg(root);
        for arg in extra_args {
            cmd.arg(arg);
        }
        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("spawn notepadxx-mcp");
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = BufReader::new(child.stdout.take().expect("piped stdout"));
        Self {
            child,
            stdin: Some(stdin),
            stdout,
        }
    }

    fn send_raw_line(&mut self, line: &str) {
        let stdin = self.stdin.as_mut().expect("stdin open");
        stdin.write_all(line.as_bytes()).unwrap();
        stdin.write_all(b"\n").unwrap();
        stdin.flush().unwrap();
    }

    fn request(&mut self, msg: Value) -> Value {
        let line = serde_json::to_string(&msg).unwrap();
        self.send_raw_line(&line);
        self.read_response()
    }

    fn read_response(&mut self) -> Value {
        let mut line = String::new();
        let n = self.stdout.read_line(&mut line).unwrap();
        assert!(n > 0, "unexpected EOF on mcp stdout");
        serde_json::from_str(&line).expect("valid json-rpc response")
    }

    fn call_tool(&mut self, id: i64, name: &str, arguments: Value) -> (bool, Value) {
        let resp = self.request(json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": { "name": name, "arguments": arguments }
        }));
        assert!(resp.get("error").is_none(), "unexpected RPC error: {resp}");
        let result = &resp["result"];
        let is_err = result["isError"].as_bool().unwrap_or(false);
        let text = result["content"][0]["text"].as_str().unwrap_or("");
        let parsed = serde_json::from_str(text).unwrap_or_else(|_| Value::String(text.to_string()));
        (is_err, parsed)
    }

    fn shutdown(mut self) -> (process::ExitStatus, String) {
        drop(self.stdin.take());
        let mut rest = String::new();
        self.stdout.read_to_string(&mut rest).unwrap();
        assert!(rest.is_empty(), "trailing unexpected stdout: {rest}");
        let status = self.child.wait().unwrap();
        let mut stderr = String::new();
        if let Some(mut err) = self.child.stderr.take() {
            let _ = err.read_to_string(&mut stderr);
        }
        (status, stderr)
    }
}

fn init_git_repo(root: &Path) {
    let run = |args: &[&str]| {
        let out = Command::new("git")
            .args(args)
            .current_dir(root)
            .output()
            .expect("run git");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    run(&["init"]);
    run(&["config", "user.name", "NotepadXX Test"]);
    run(&["config", "user.email", "test@notepadxx.local"]);
    fs::write(
        root.join("lib.rs"),
        "pub fn greet() -> &'static str {\n    \"hello\"\n}\n",
    )
    .unwrap();
    run(&["add", "lib.rs"]);
    run(&["commit", "-m", "init"]);
}

#[test]
fn test_stdio_full_lifecycle_sandbox_journal_and_git() {
    let ws = TempDirGuard::new("lifecycle");
    init_git_repo(&ws.0);

    let mut client = McpChild::spawn(&ws.0, &["--journal", "sync/journal.jsonl"]);

    // 1. Initialize & silent notifications/initialized.
    let init = client.request(json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": { "protocolVersion": "2024-11-05" }
    }));
    assert_eq!(init["result"]["protocolVersion"], "2024-11-05");
    assert_eq!(init["result"]["serverInfo"]["name"], "notepadxx-mcp");

    client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    // 2. List 27 tools (19 offline + 8 opt-in bridge), 4 resources, 2 templates, 3 prompts.
    let tools = client.request(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
    let tool_list = tools["result"]["tools"].as_array().unwrap();
    assert_eq!(tool_list.len(), 27);
    for name in [
        "browse_whiteboard_marketplace",
        "install_whiteboard_library",
    ] {
        assert!(
            tool_list.iter().any(|t| t["name"] == name),
            "tools/list missing {name}"
        );
    }
    let resources = client.request(json!({"jsonrpc":"2.0","id":3,"method":"resources/list"}));
    assert_eq!(
        resources["result"]["resources"].as_array().unwrap().len(),
        4
    );
    let templates =
        client.request(json!({"jsonrpc":"2.0","id":4,"method":"resources/templates/list"}));
    assert_eq!(
        templates["result"]["resourceTemplates"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let prompts = client.request(json!({"jsonrpc":"2.0","id":5,"method":"prompts/list"}));
    assert_eq!(prompts["result"]["prompts"].as_array().unwrap().len(), 3);

    // 3. Open file, read_buffer, edit_buffer, save_tab -> updates FileJournalSync.
    let (err, opened) = client.call_tool(6, "open_tab", json!({"path": "lib.rs"}));
    assert!(!err);
    let tab_id = opened["tab_id"].as_str().unwrap().to_string();
    let rev1 = opened["revision"].as_u64().unwrap();

    let (err, read) = client.call_tool(
        7,
        "read_buffer",
        json!({"tab_id": tab_id, "start_line": 2, "end_line": 2}),
    );
    assert!(!err);
    assert_eq!(read["content"], "    \"hello\"\n");

    let (err, edited) = client.call_tool(
        8,
        "edit_buffer",
        json!({
            "tab_id": tab_id,
            "expected_revision": rev1,
            "operations": [
                {
                    "range": { "start_line": 2, "start_column": 6, "end_line": 2, "end_column": 11 },
                    "text": "oxide"
                }
            ]
        }),
    );
    assert!(!err);
    let rev2 = edited["revision"].as_u64().unwrap();
    assert_eq!(rev2, rev1 + 1);

    // 4. Real --sandbox-worker script transform via transform_buffer.
    let (err, transformed) = client.call_tool(
        9,
        "transform_buffer",
        json!({
            "tab_id": tab_id,
            "expected_revision": rev2,
            "mode": "script",
            "script_code": "buffer.replace('oxide', 'sandbox_ok');"
        }),
    );
    assert!(!err, "sandbox transform failed: {transformed}");
    assert_eq!(transformed["changed"], true);
    assert!(
        !transformed["sandbox_status"].is_null(),
        "expected sandbox_status to be present: {transformed}"
    );
    #[cfg(target_os = "linux")]
    assert!(
        transformed["sandbox_status"].is_object(),
        "expected SeccompApplied object on Linux, got: {}",
        transformed["sandbox_status"]
    );
    #[cfg(not(target_os = "linux"))]
    assert!(
        transformed["sandbox_status"].is_string() || transformed["sandbox_status"].is_object(),
        "expected sandbox_status string or object on non-Linux, got: {}",
        transformed["sandbox_status"]
    );

    // 5. Reject .git/hooks/pre-commit write, then save_tab to lib.rs and check FileJournalSync.
    let (err, _) = client.call_tool(
        10,
        "save_tab",
        json!({"tab_id": tab_id, "path": ".git/hooks/pre-commit"}),
    );
    assert!(err);

    let (err, saved) = client.call_tool(11, "save_tab", json!({"tab_id": tab_id}));
    assert!(!err);
    assert_eq!(saved["dirty"], false);
    assert!(ws.0.join("sync/journal.jsonl").exists());
    let journal_lines = fs::read_to_string(ws.0.join("sync/journal.jsonl")).unwrap();
    assert!(!journal_lines.trim().is_empty());

    // 6. git_inspect reports ready repo + diff containing sandbox_ok.
    let (err, git) = client.call_tool(12, "git_inspect", json!({"include_diff": true}));
    assert!(!err);
    assert_eq!(git["status"], "ready");
    assert_eq!(git["diff_truncated"], false);
    assert!(git["diff"].as_str().unwrap().contains("sandbox_ok"));

    let (status, _stderr) = client.shutdown();
    assert!(status.success());
}

#[cfg(unix)]
#[test]
fn test_stdio_symlink_escape_rejected() {
    use std::os::unix::fs::symlink;

    let ws = TempDirGuard::new("symlink-ws");
    let outside = TempDirGuard::new("symlink-out");
    let outside_secret = outside.0.join("secret.txt");
    fs::write(&outside_secret, "top secret").unwrap();
    symlink(&outside_secret, ws.0.join("leak.txt")).unwrap();

    let mut client = McpChild::spawn(&ws.0, &[]);
    let _ = client.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let (err, _) = client.call_tool(2, "open_tab", json!({"path": "leak.txt"}));
    assert!(err, "opening symlink escaping --root must fail");

    let (status, _) = client.shutdown();
    assert!(status.success());
}

#[test]
fn test_stdio_read_only_mode_and_oversized_frame_recovery() {
    let ws = TempDirGuard::new("ro-oversize");
    fs::write(ws.0.join("doc.txt"), "immutable\n").unwrap();

    let mut client = McpChild::spawn(&ws.0, &["--read-only", "--max-message-bytes", "256"]);
    let _ = client.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let (err, opened) = client.call_tool(2, "open_tab", json!({"path": "doc.txt"}));
    assert!(!err);
    let tid = opened["tab_id"].as_str().unwrap().to_string();

    let (err, _) = client.call_tool(
        3,
        "edit_buffer",
        json!({"tab_id": tid, "operations": [{"text": "mutated"}]}),
    );
    assert!(err, "edit_buffer must fail in --read-only mode");

    let (err, close_msg) = client.call_tool(30, "close_tab", json!({"tab_id": tid, "force": true}));
    assert!(err, "close_tab must fail in --read-only mode: {close_msg}");

    // Send oversized line (>256 bytes), expect -32600, then recover cleanly with ping.
    let oversized = format!(
        "{{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"ping\",\"params\":{{\"pad\":\"{}\"}}}}",
        "a".repeat(512)
    );
    client.send_raw_line(&oversized);
    let err_resp = client.read_response();
    assert_eq!(err_resp["error"]["code"], -32600);

    let ping = client.request(json!({"jsonrpc":"2.0","id":5,"method":"ping"}));
    assert_eq!(ping["result"], json!({}));

    let (status, _) = client.shutdown();
    assert!(status.success());
}

#[test]
fn test_cli_unknown_flag_exits_2_with_empty_stdout() {
    let out = Command::new(MCP_BIN)
        .arg("--definitely-unknown-flag")
        .output()
        .expect("run notepadxx-mcp");
    assert_eq!(out.status.code(), Some(2));
    assert!(out.stdout.is_empty(), "stdout must be empty on CLI error");
    assert!(!out.stderr.is_empty(), "stderr must include usage");
}

#[test]
fn test_stdio_excalidraw_create_draw_mermaid_and_inspect() {
    let ws = TempDirGuard::new("excalidraw");
    init_git_repo(&ws.0);

    let mut client = McpChild::spawn(&ws.0, &["--journal", "sync/journal.jsonl"]);
    let _ = client.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    // 1. Create a scene with an initial shape and save atomically under --root.
    let (err, created) = client.call_tool(
        2,
        "create_excalidraw_scene",
        json!({
            "path": "diagrams/arch.excalidraw",
            "theme": "light",
            "elements": [
                {
                    "id": "client",
                    "type": "rectangle",
                    "x": 40,
                    "y": 40,
                    "width": 160,
                    "height": 64,
                    "label": "Browser PWA",
                    "strokeColor": "#1d4ed8",
                    "backgroundColor": "#dbeafe"
                }
            ]
        }),
    );
    assert!(!err, "create_excalidraw_scene failed: {created}");
    let scene_tab = created["tab_id"].as_str().unwrap().to_string();
    let rev1 = created["revision"].as_u64().unwrap();
    assert_eq!(created["saved"], true);
    assert!(ws.0.join("diagrams/arch.excalidraw").exists());

    // 2. Reject .git writes from create_excalidraw_scene and mermaid_to_excalidraw.
    let (err, _) = client.call_tool(
        3,
        "create_excalidraw_scene",
        json!({"path": ".git/evil.excalidraw"}),
    );
    assert!(err, ".git write must be blocked");

    // 3. Draw another shape + bound arrow using OCC and save atomically.
    let (err, drawn) = client.call_tool(
        4,
        "draw_excalidraw_elements",
        json!({
            "tab_id": scene_tab,
            "expected_revision": rev1,
            "elements": [
                {
                    "id": "api",
                    "type": "ellipse",
                    "x": 300,
                    "y": 40,
                    "width": 160,
                    "height": 70,
                    "label": "Rust MCP"
                },
                {
                    "id": "conn",
                    "type": "arrow",
                    "fromId": "client",
                    "toId": "api",
                    "label": "JSON-RPC"
                }
            ],
            "group_element_ids": ["client", "api"],
            "group_id": "core-pair",
            "save": true
        }),
    );
    assert!(!err, "draw_excalidraw_elements failed: {drawn}");
    let rev2 = drawn["revision"].as_u64().unwrap();
    assert_eq!(rev2, rev1 + 1);
    assert_eq!(drawn["saved"], true);

    // Stale expected_revision must fail OCC.
    let (err, _) = client.call_tool(
        5,
        "draw_excalidraw_elements",
        json!({
            "tab_id": scene_tab,
            "expected_revision": rev1,
            "elements": [{ "type": "rectangle", "x": 10, "y": 10 }]
        }),
    );
    assert!(err, "stale expected_revision must fail");

    // 4. Inspect saved scene and verify zero-freeze diagnostics == 0.
    let (err, inspected) = client.call_tool(
        6,
        "inspect_excalidraw_scene",
        json!({"path": "diagrams/arch.excalidraw"}),
    );
    assert!(!err, "inspect_excalidraw_scene failed: {inspected}");
    assert_eq!(inspected["valid"], true);
    assert_eq!(inspected["version"], 2);
    assert_eq!(inspected["groups"]["core-pair"], 2);
    assert_eq!(inspected["diagnostics"]["locked_count"], 0);
    assert_eq!(inspected["diagnostics"]["dangling_binding_count"], 0);
    assert_eq!(
        inspected["diagnostics"]["missing_reciprocal_bound_count"],
        0
    );
    assert_eq!(
        inspected["diagnostics"]["non_two_point_bound_arrow_count"],
        0
    );

    // 5. Convert Mermaid flowchart and sequenceDiagram to .excalidraw over stdio.
    let (err, flow_res) = client.call_tool(
        7,
        "mermaid_to_excalidraw",
        json!({
            "mermaid": "flowchart LR\n  subgraph Core\n    A[Start] -->|ok| B(Process)\n  end\n  B -.-> C{Valid?}\n  C ==> D((End))",
            "path": "diagrams/flow.excalidraw"
        }),
    );
    assert!(!err, "mermaid_to_excalidraw flowchart failed: {flow_res}");
    assert_eq!(flow_res["saved"], true);
    assert_eq!(flow_res["stats"]["diagram_type"], "flowchart");
    assert_eq!(flow_res["stats"]["node_count"], 4);
    assert_eq!(flow_res["stats"]["subgraph_count"], 1);
    assert!(ws.0.join("diagrams/flow.excalidraw").exists());

    let (err, seq_res) = client.call_tool(
        8,
        "mermaid_to_excalidraw",
        json!({
            "mermaid": "sequenceDiagram\n  participant U as User\n  participant M as MCP\n  U->>M: tools/call\n  M-->>U: result",
            "path": "diagrams/seq.excalidraw",
            "theme": "dark"
        }),
    );
    assert!(!err, "mermaid_to_excalidraw sequence failed: {seq_res}");
    assert_eq!(seq_res["stats"]["diagram_type"], "sequence");
    assert_eq!(seq_res["stats"]["participant_count"], 2);
    assert_eq!(seq_res["summary"]["app_state_theme"], "dark");

    // 6. Unsafe Mermaid CSS url(...) must be blocked by prepare_mermaid_source.
    let (err, blocked) = client.call_tool(
        9,
        "mermaid_to_excalidraw",
        json!({
            "mermaid": "graph TD\nstyle A fill:url(https://evil.example/a.png)\nA --> B"
        }),
    );
    assert!(err, "unsafe mermaid CSS must be rejected: {blocked}");

    // 7. validate_document confirms saved .excalidraw passes desktop validation.
    let (err, val_res) = client.call_tool(
        10,
        "validate_document",
        json!({"tab_id": flow_res["tab_id"], "format": "excalidraw"}),
    );
    assert!(!err, "validate_document failed: {val_res}");
    assert_eq!(val_res["valid"], true);

    let (status, _) = client.shutdown();
    assert!(status.success());
}

#[test]
fn test_stdio_bridge_opt_in_stderr_only_read_only_and_inactive_errors() {
    let ws = TempDirGuard::new("bridge-stdio");

    // 1. Default invocation (no --bridge-port): bridge tools return clear isError=true guidance
    //    and never panic or break stdio.
    let mut default_client = McpChild::spawn(&ws.0, &[]);
    let _ = default_client.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    default_client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let (is_err, msg) = default_client.call_tool(2, "read_whiteboard", json!({}));
    assert!(is_err);
    assert!(msg.as_str().unwrap_or("").contains("--bridge-port 31600"));

    let (is_err, browse_msg) =
        default_client.call_tool(3, "browse_whiteboard_marketplace", json!({"query": "aws"}));
    assert!(is_err);
    assert!(browse_msg
        .as_str()
        .unwrap_or("")
        .contains("--bridge-port 31600"));

    let ping = default_client.request(json!({"jsonrpc":"2.0","id":4,"method":"ping"}));
    assert_eq!(ping["result"], json!({}));

    let (status, stderr) = default_client.shutdown();
    assert!(status.success());
    assert!(
        !stderr.contains("ws://127.0.0.1:"),
        "default mode must not start a loopback listener: {stderr}"
    );

    // 2. Opt-in --bridge-port 0 with --read-only: URL + pairing token go to stderr ONLY,
    //    stdout remains pure JSON-RPC, and mutating bridge tools are denied.
    let mut bridge_client = McpChild::spawn(&ws.0, &["--bridge-port", "0", "--read-only"]);
    let _ = bridge_client.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    bridge_client.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let tools = bridge_client.request(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}));
    let bridge_tool_list = tools["result"]["tools"].as_array().unwrap();
    assert_eq!(bridge_tool_list.len(), 27);
    for name in [
        "browse_whiteboard_marketplace",
        "install_whiteboard_library",
    ] {
        assert!(
            bridge_tool_list.iter().any(|t| t["name"] == name),
            "tools/list missing {name}"
        );
    }

    for (id, name, args) in [
        (3, "insert_whiteboard_stencil", json!({"stencilId": "db"})),
        (4, "mutate_whiteboard_elements", json!({"operations": []})),
        (5, "control_whiteboard_viewport", json!({"action": "reset"})),
        (
            6,
            "install_whiteboard_library",
            json!({"libraryUrl": "https://libraries.excalidraw.com/libraries/aws.excalidrawlib"}),
        ),
        (
            7,
            "render_diagram",
            json!({"direction": "mermaid_to_excalidraw", "source": "graph TD\nA-->B", "insertIntoScene": true}),
        ),
    ] {
        let (err, ro_msg) = bridge_client.call_tool(id, name, args);
        assert!(err);
        assert_eq!(
            ro_msg.as_str().unwrap_or(""),
            format!("Operation '{name}' denied in --read-only mode"),
            "expected --read-only denial for {name}, got: {ro_msg}"
        );
    }

    for (id, name, args) in [
        (8, "read_whiteboard", json!({})),
        (9, "browse_whiteboard_marketplace", json!({"query": "aws"})),
    ] {
        let (err, no_client_msg) = bridge_client.call_tool(id, name, args);
        assert!(err);
        assert!(
            no_client_msg
                .as_str()
                .unwrap_or("")
                .contains("ws://127.0.0.1:"),
            "expected connected URL instructions when no client connected for {name}: {no_client_msg}"
        );
    }

    let (status, stderr) = bridge_client.shutdown();
    assert!(status.success());
    assert!(
        stderr.contains("ws://127.0.0.1:"),
        "missing URL on stderr: {stderr}"
    );
    assert!(
        stderr.contains("Bridge pairing token"),
        "missing pairing token instructions on stderr: {stderr}"
    );
}

#[test]
fn test_stdio_rename_tab_static_bridge_token_live_sync_and_reconnect() {
    use notepadxx_mcp::bridge::{base64_encode, read_ws_frame, write_ws_frame, WsOpcode};
    use std::io::BufRead as _;
    use std::net::TcpStream;
    use std::thread;
    use std::time::Duration;

    let ws = TempDirGuard::new("bridge-static-token");
    let upper_token = "0123456789ABCDEF".repeat(4);
    let lower_token = upper_token.to_ascii_lowercase();

    // 1. CLI error cases for --bridge-token / --bridge-token-env exit with 2 and empty stdout.
    for bad_args in [
        vec!["--bridge-token", &lower_token],
        vec!["--bridge-token-env", "NOTEPADXX_TEST_TOKEN"],
        vec![
            "--bridge-port",
            "0",
            "--bridge-token",
            &lower_token,
            "--bridge-token-env",
            "NOTEPADXX_TEST_TOKEN",
        ],
        vec!["--bridge-port", "0", "--bridge-token", "not-64-hex"],
        vec![
            "--bridge-port",
            "0",
            "--bridge-token-env",
            "DEFINITELY_UNSET_NOTEPADXX_VAR_999",
        ],
    ] {
        let out = Command::new(MCP_BIN)
            .args(&bad_args)
            .output()
            .expect("run notepadxx-mcp");
        assert_eq!(
            out.status.code(),
            Some(2),
            "expected exit 2 for {:?}",
            bad_args
        );
        assert!(out.stdout.is_empty(), "stdout must be empty on CLI error");
    }

    // 2. Spawn live stdio server with --bridge-port 0 --bridge-token-env NOTEPADXX_TEST_TOKEN.
    let mut cmd = Command::new(MCP_BIN);
    cmd.arg("--root")
        .arg(&ws.0)
        .arg("--bridge-port")
        .arg("0")
        .arg("--bridge-token-env")
        .arg("NOTEPADXX_TEST_TOKEN")
        .env("NOTEPADXX_TEST_TOKEN", &upper_token)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .expect("spawn notepadxx-mcp with static env token");
    let stdin = child.stdin.take().unwrap();
    let stdout = BufReader::new(child.stdout.take().unwrap());
    let mut stderr_reader = BufReader::new(child.stderr.take().unwrap());

    // Read stderr lines until ws://127.0.0.1:<port>/ws and Bridge pairing token are printed.
    let mut ws_url = String::new();
    let mut saw_token_line = false;
    for _ in 0..10 {
        let mut line = String::new();
        let n = stderr_reader.read_line(&mut line).unwrap();
        if n == 0 {
            break;
        }
        if let Some(idx) = line.find("ws://127.0.0.1:") {
            ws_url = line[idx..].trim().to_string();
        }
        if line.contains("Bridge pairing token") {
            saw_token_line = true;
        }
        if !ws_url.is_empty() && saw_token_line {
            break;
        }
    }
    assert!(
        ws_url.starts_with("ws://127.0.0.1:") && ws_url.ends_with("/ws"),
        "expected ws URL on stderr, got '{ws_url}'"
    );
    assert!(
        saw_token_line,
        "expected Bridge pairing token line on stderr"
    );
    let stderr_drain = thread::spawn(move || {
        let mut rest = String::new();
        let _ = stderr_reader.read_to_string(&mut rest);
        rest
    });

    let host_port = ws_url
        .trim_start_matches("ws://")
        .trim_end_matches("/ws")
        .to_string();

    let mut mcp = McpChild {
        child,
        stdin: Some(stdin),
        stdout,
    };

    let _ = mcp.request(json!({"jsonrpc":"2.0","id":1,"method":"initialize"}));
    mcp.send_raw_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);

    let connect_ws = |addr: &str, token: &str| -> TcpStream {
        let mut stream = TcpStream::connect(addr).expect("connect bridge");
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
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
        let mut hdr_buf = Vec::new();
        let mut byte = [0u8; 1];
        while !hdr_buf.ends_with(b"\r\n\r\n") {
            let n = stream.read(&mut byte).expect("read upgrade header byte");
            assert!(n > 0, "unexpected EOF reading upgrade headers");
            hdr_buf.push(byte[0]);
            assert!(hdr_buf.len() <= 16 * 1024, "upgrade headers too large");
        }
        let hdr_text = String::from_utf8_lossy(&hdr_buf);
        let status = hdr_text.lines().next().unwrap_or_default();
        assert!(status.starts_with("HTTP/1.1 101"), "got: {status}");
        stream
    };

    let read_ws_json = |stream: &mut TcpStream| -> Value {
        let frame = read_ws_frame(stream, 1024 * 1024).unwrap();
        assert_eq!(frame.opcode, WsOpcode::Text);
        serde_json::from_slice(&frame.payload).unwrap()
    };

    let mut ws1 = connect_ws(&host_port, &lower_token);
    let init_sync = read_ws_json(&mut ws1);
    assert_eq!(init_sync["method"], "workspace/sync");
    assert_eq!(init_sync["params"]["reason"], "connect");
    assert_eq!(init_sync["params"]["seq"], 0);

    // open_tab -> edit_buffer -> rename_tab -> live workspace/sync pushes.
    let (err, opened) = mcp.call_tool(
        2,
        "open_tab",
        json!({"name": "notes.txt", "content": "initial\n"}),
    );
    assert!(!err);
    let tab_id = opened["tab_id"].as_str().unwrap().to_string();
    let push1 = read_ws_json(&mut ws1);
    assert_eq!(push1["params"]["seq"], 1);
    assert_eq!(push1["params"]["tool"], "open_tab");

    let (err, _) = mcp.call_tool(
        3,
        "rename_tab",
        json!({"tab_id": tab_id, "name": "notes.md"}),
    );
    assert!(!err);
    let push2 = read_ws_json(&mut ws1);
    assert_eq!(push2["params"]["seq"], 2);
    assert_eq!(push2["params"]["tool"], "rename_tab");
    assert_eq!(push2["params"]["tabs"][0]["mcpTabId"], tab_id);
    assert_eq!(push2["params"]["tabs"][0]["name"], "notes.md");
    assert_eq!(push2["params"]["tabs"][0]["language"], "markdown");

    // Disconnect ws1, mutate over stdio, reconnect, and verify catch-up + sync_workspace RPC.
    let mask = [0x11, 0x22, 0x33, 0x44];
    write_ws_frame(
        &mut ws1,
        WsOpcode::Close,
        &1000u16.to_be_bytes(),
        Some(mask),
    )
    .unwrap();
    drop(ws1);
    thread::sleep(Duration::from_millis(30));

    let (err, _) = mcp.call_tool(
        4,
        "edit_buffer",
        json!({"tab_id": tab_id, "operations": [{"text": "# Heading\n"}]}),
    );
    assert!(!err);

    let mut ws2 = connect_ws(&host_port, &lower_token);
    let catchup = read_ws_json(&mut ws2);
    assert_eq!(catchup["params"]["reason"], "connect");
    assert_eq!(catchup["params"]["seq"], 3);
    assert_eq!(catchup["params"]["tabs"][0]["name"], "notes.md");
    assert_eq!(catchup["params"]["tabs"][0]["content"], "# Heading\n");

    let resync_req = serde_json::to_vec(&json!({
        "jsonrpc": "2.0",
        "id": 55,
        "method": "sync_workspace",
        "params": {}
    }))
    .unwrap();
    write_ws_frame(&mut ws2, WsOpcode::Text, &resync_req, Some(mask)).unwrap();
    let resync_resp = read_ws_json(&mut ws2);
    assert_eq!(resync_resp["id"], 55);
    assert_eq!(resync_resp["result"]["reason"], "resync");
    assert_eq!(resync_resp["result"]["seq"], 3);
    assert_eq!(resync_resp["result"]["tabs"][0]["content"], "# Heading\n");

    drop(ws2);
    let (status, _) = mcp.shutdown();
    let _ = stderr_drain.join();
    assert!(status.success());
}
