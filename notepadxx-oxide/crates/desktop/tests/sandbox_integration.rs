use notepadxx_core::parity::{AssetDiagnosticState, AssetManifest};
use notepadxx_desktop::assets::{HttpResponse, HttpTransport, OfflineAssetManager, TransportError};
use notepadxx_desktop::config::{DesktopConfig, SplitDirection, ThemeMode};
use notepadxx_desktop::gui::SoftwareGuiRenderer;
use notepadxx_desktop::macros::{MacroAction, MacroKind, MacroRecord};
use notepadxx_desktop::preview::{HtmlPreviewPolicyOptions, PreviewOrigin, PreviewPolicyOptions};
use notepadxx_desktop::sandbox::{
    execute_macro_record_with_worker, run_script_sandboxed_with_worker, SandboxStatus,
    DEFAULT_SCRIPT_TIMEOUT_MS, MAX_SCRIPT_OUTPUT_BYTES, MAX_WORKER_IPC_BYTES,
};
use notepadxx_desktop::shell::DesktopShell;
use notepadxx_desktop::updater::{CheckUpdateOptions, UpdateCheckStatus};
use notepadxx_desktop::DesktopError;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::process;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let seq = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}-{seq}", process::id()));
        fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

struct MockTransport {
    online: bool,
    routes: HashMap<String, Result<HttpResponse, TransportError>>,
}

impl HttpTransport for MockTransport {
    fn is_online(&self) -> bool {
        self.online
    }

    fn get(
        &self,
        url: &str,
        _timeout: Duration,
        cancel: Option<&AtomicBool>,
    ) -> Result<HttpResponse, TransportError> {
        if !self.online {
            return Err(TransportError::Offline);
        }
        if cancel.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
            return Err(TransportError::Aborted);
        }
        let path_only = url.split('?').next().unwrap_or(url);
        self.routes
            .get(url)
            .or_else(|| self.routes.get(path_only))
            .cloned()
            .unwrap_or_else(|| {
                Ok(HttpResponse {
                    status: 404,
                    content_type: Some("text/plain".to_string()),
                    body: b"not found".to_vec(),
                })
            })
    }
}

fn worker_exe_path() -> &'static Path {
    Path::new(env!("CARGO_BIN_EXE_notepadxx-oxide"))
}

#[test]
fn test_sandbox_multistep_crlf_shell_undo_and_saved_hash() {
    let mut shell = DesktopShell::new("win-sandbox", DesktopConfig::default());
    let original = "  zebra  \r\n  alpha\t \r\n  zebra  \r\n";
    shell.open_tab("doc", "list.txt", "plaintext", None, original);
    let saved_hash = shell
        .active_tab()
        .unwrap()
        .buffer
        .saved_hash()
        .map(str::to_string)
        .expect("open_tab sets saved_hash");

    let script = "buffer.trimLines({ leading: true, trailing: true }); buffer.deduplicateLines(); buffer.sortLines(); buffer.transformCase('upper');";
    let report = shell
        .run_script_on_active_with_worker(
            worker_exe_path(),
            script,
            Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
        )
        .expect("sandboxed script should succeed");

    assert_eq!(report.output, "ALPHA\r\nZEBRA\r\n");
    let tab = shell.active_tab().unwrap();
    assert_eq!(tab.buffer.to_string(), "ALPHA\r\nZEBRA\r\n");
    assert!(tab.buffer.is_dirty());
    assert_eq!(tab.buffer.saved_hash(), Some(saved_hash.as_str()));

    let tab_mut = shell.active_tab_mut().unwrap();
    assert!(tab_mut.buffer.undo().unwrap());
    assert_eq!(tab_mut.buffer.to_string(), original);
    assert!(!tab_mut.buffer.is_dirty());
    assert_eq!(tab_mut.buffer.saved_hash(), Some(saved_hash.as_str()));
}

#[test]
fn test_sandbox_watchdog_kills_runaway_loop_and_leaves_shell_untouched() {
    assert_eq!(DEFAULT_SCRIPT_TIMEOUT_MS, 5_000);

    let mut shell = DesktopShell::new("win-watchdog", DesktopConfig::default());
    let original = "safe content\nline 2";
    shell.open_tab("doc", "safe.txt", "plaintext", None, original);

    let err = shell
        .run_script_on_active_with_worker(
            worker_exe_path(),
            "while (true) {}",
            Duration::from_millis(150),
        )
        .expect_err("watchdog must kill runaway loop");

    assert!(
        matches!(err, DesktopError::ScriptTimeout(150)),
        "expected ScriptTimeout(150), got {err:?}"
    );
    let tab = shell.active_tab().unwrap();
    assert_eq!(tab.buffer.to_string(), original);
    assert!(!tab.buffer.is_dirty());
}

#[cfg(target_os = "linux")]
#[test]
fn test_linux_seccomp_blocks_fs_and_net_while_stdio_succeeds() {
    let report = run_script_sandboxed_with_worker(
        worker_exe_path(),
        "hello\n",
        "buffer.transformCase('upper');",
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
        None,
        true,
    )
    .expect("seccomp worker probe should complete cleanly");

    assert_eq!(report.output, "HELLO\n");
    assert!(matches!(
        report.sandbox_status,
        SandboxStatus::SeccompApplied {
            syscalls_allowed
        } if syscalls_allowed > 0
    ));
    assert_eq!(report.blocked_fs_open, Some(true));
    assert_eq!(report.blocked_net_connect, Some(true));
}

#[test]
fn test_keystroke_macro_transform_runs_sandboxed_and_respects_timeout() {
    let valid_rec = MacroRecord {
        id: "k-transform".to_string(),
        name: "Insert and uppercase".to_string(),
        description: None,
        kind: MacroKind::Keystroke,
        tags: vec![],
        created_at: 1,
        updated_at: 1,
        shortcut: None,
        repeat_count: 2,
        actions: vec![
            MacroAction::InsertText {
                text: "ab!".to_string(),
            },
            MacroAction::DeleteBackward { count: 1 },
            MacroAction::Transform {
                script_code: "buffer.transformCase('upper');".to_string(),
            },
        ],
        script_code: None,
    };
    let out = execute_macro_record_with_worker(
        worker_exe_path(),
        "start-",
        &valid_rec,
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
        None,
    )
    .expect("sandboxed keystroke macro transform should succeed");
    assert_eq!(out, "START-ABAB");

    let runaway_rec = MacroRecord {
        id: "k-timeout".to_string(),
        name: "Runaway transform".to_string(),
        description: None,
        kind: MacroKind::Keystroke,
        tags: vec![],
        created_at: 1,
        updated_at: 1,
        shortcut: None,
        repeat_count: 1,
        actions: vec![MacroAction::Transform {
            script_code: "while (true) {}".to_string(),
        }],
        script_code: None,
    };
    let err = execute_macro_record_with_worker(
        worker_exe_path(),
        "safe",
        &runaway_rec,
        Duration::from_millis(150),
        None,
    )
    .expect_err("keystroke Transform with infinite loop must time out");
    assert!(
        matches!(err, DesktopError::ScriptTimeout(150)),
        "expected ScriptTimeout(150), got {err:?}"
    );
}

#[test]
fn test_desktop_shell_e2e_preview_assets_updater_and_software_gui() {
    let temp_dir = TempDirGuard::new("oxide-shell-e2e");
    let mut manager = OfflineAssetManager::new(&temp_dir.path).unwrap();

    let mut categories = BTreeMap::new();
    categories.insert("fonts".to_string(), vec!["/fonts/inter.woff2".to_string()]);
    categories.insert(
        "treesitter".to_string(),
        vec!["/assets/tree-sitter.wasm".to_string()],
    );
    manager.set_manifest(Some(AssetManifest {
        version: "1.3.1".to_string(),
        assets: Vec::new(),
        categories: Some(categories),
    }));

    let mut routes = HashMap::new();
    routes.insert(
        "http://127.0.0.1:9090/fonts/inter.woff2".to_string(),
        Ok(HttpResponse {
            status: 200,
            content_type: Some("font/woff2".to_string()),
            body: b"wOF2-font-payload".to_vec(),
        }),
    );
    routes.insert(
        "http://127.0.0.1:9090/assets/tree-sitter.wasm".to_string(),
        Ok(HttpResponse {
            status: 200,
            content_type: Some("application/wasm".to_string()),
            body: b"\0asm\x01\x00\x00\x00".to_vec(),
        }),
    );
    routes.insert(
        "http://127.0.0.1:9090/version.json".to_string(),
        Ok(HttpResponse {
            status: 200,
            content_type: Some("application/json".to_string()),
            body: br#"{"version":"2.0.0","releaseDate":"2026-11-27","notes":"Wave 3"}"#.to_vec(),
        }),
    );
    let transport = MockTransport {
        online: true,
        routes,
    };

    let mut shell = DesktopShell::new(
        "win-e2e",
        DesktopConfig {
            theme: ThemeMode::Dark,
            font_size: 14,
            ..Default::default()
        },
    );

    // 1. Preview containment across HTML, Markdown, Mermaid, and Excalidraw.
    let policy = HtmlPreviewPolicyOptions {
        policy: PreviewPolicyOptions {
            allow_external_resources: false,
            source_lines: true,
        },
        allow_scripts: false,
    };
    shell.open_tab(
        "html",
        "index.html",
        "html",
        None,
        "<h1>Hello</h1><script>alert(1)</script>",
    );
    let html_doc = shell.render_active_preview(&policy).unwrap();
    assert_eq!(html_doc.origin, PreviewOrigin::Opaque);
    assert!(html_doc.blocked_elements >= 1);
    assert!(!html_doc.html.contains("alert(1)"));

    shell.open_tab(
        "md",
        "README.md",
        "markdown",
        None,
        "# Guide\nSee [Index](index.html)\n",
    );
    let md_doc = shell.render_active_preview(&policy).unwrap();
    assert!(md_doc
        .html
        .contains("<h1 data-source-line=\"1\">Guide</h1>"));
    assert!(md_doc.html.contains("href=\"index.html\""));

    shell.open_tab(
        "mmd",
        "flow.mmd",
        "mermaid",
        None,
        "graph TD\n  A-->B\n  style A fill:url(https://evil.test/x)",
    );
    let mmd_doc = shell.render_active_preview(&policy).unwrap();
    assert!(mmd_doc.blocked_elements >= 1);
    assert!(mmd_doc.html.contains("mermaid-diagnostic-alert"));

    shell.open_tab(
        "draw",
        "diagram.excalidraw",
        "excalidraw",
        None,
        r#"{"type":"excalidraw","version":2,"elements":[{"id":"1","isDeleted":false},{"id":"2","isDeleted":true}],"appState":{"theme":"dark"}}"#,
    );
    let draw_doc = shell.render_active_preview(&policy).unwrap();
    assert!(draw_doc.html.contains("1 active / 2 total elements"));
    assert!(draw_doc.html.contains("data-theme=\"dark\""));

    // 2. 6-state asset diagnostics, install, repair, and retry_init.
    let empty_fallback: Vec<String> = Vec::new();
    shell.sync_asset_diagnostics(
        &manager,
        &[
            ("fonts", &empty_fallback, Some("1.3.1")),
            ("treesitter", &empty_fallback, Some("1.3.1")),
        ],
    );
    assert_eq!(
        shell.asset_diagnostics().get("fonts"),
        Some(&AssetDiagnosticState::NotInstalled)
    );

    let font_state = shell.install_asset_category(
        &mut manager,
        "fonts",
        "http://127.0.0.1:9090",
        &empty_fallback,
        Some("1.3.1"),
        &transport,
        Duration::from_secs(2),
    );
    assert_eq!(font_state, AssetDiagnosticState::Installed);

    // Corrupt treesitter, verify Corrupted, then repair_asset_group without disturbing fonts.
    manager
        .insert_cached_entry_raw(
            "/assets/tree-sitter.wasm",
            200,
            Some("application/wasm"),
            b"bad-bytes",
            Some("1.3.1"),
        )
        .unwrap();
    shell.sync_asset_diagnostics(&manager, &[("treesitter", &empty_fallback, Some("1.3.1"))]);
    assert_eq!(
        shell.asset_diagnostics().get("treesitter"),
        Some(&AssetDiagnosticState::Corrupted)
    );

    let group_urls = vec!["/assets/tree-sitter.wasm".to_string()];
    let repaired = shell.repair_asset_group(
        &mut manager,
        "treesitter",
        "http://127.0.0.1:9090",
        &group_urls,
        &[],
        Some("1.3.1"),
        &transport,
        Duration::from_secs(2),
    );
    assert_eq!(repaired, AssetDiagnosticState::Installed);
    assert_eq!(
        manager.inspect_category("fonts", &empty_fallback, Some("1.3.1")),
        AssetDiagnosticState::Installed
    );

    manager.record_init_failure("treesitter");
    shell.sync_asset_diagnostics(&manager, &[("treesitter", &empty_fallback, Some("1.3.1"))]);
    assert_eq!(
        shell.asset_diagnostics().get("treesitter"),
        Some(&AssetDiagnosticState::InitFailed)
    );
    let retried: Result<(), &str> = shell.retry_asset_category_init(
        &mut manager,
        "treesitter",
        &empty_fallback,
        Some("1.3.1"),
        || Ok(()),
    );
    assert!(retried.is_ok());
    assert_eq!(
        shell.asset_diagnostics().get("treesitter"),
        Some(&AssetDiagnosticState::Installed)
    );

    // 3. Update checker wiring.
    let update = shell.check_for_updates(
        &transport,
        &CheckUpdateOptions {
            base_url: "http://127.0.0.1:9090".to_string(),
            current_version: "1.3.1".to_string(),
            ..Default::default()
        },
    );
    assert_eq!(update.status, UpdateCheckStatus::UpdateAvailable);
    assert_eq!(update.version.as_deref(), Some("2.0.0"));
    assert_eq!(shell.last_update_check(), Some(&update));

    // 4. SoftwareGuiRenderer output.
    shell.split_pane(SplitDirection::Horizontal);
    shell.set_viewport(1280.0, 800.0, 16.0);
    let mut renderer = SoftwareGuiRenderer::new(1280, 800);
    shell.render_frame(&mut renderer);
    assert_eq!(renderer.rendered_frames(), 1);
    assert!(renderer.non_background_pixel_count() > 10_000);
}

#[test]
fn test_sandbox_rejects_nested_repeat_dos_oversized_input_and_clean_cancel() {
    // 1. Nested repeat() DoS fails immediately inside the worker instead of running 10^8+ ops.
    let err = run_script_sandboxed_with_worker(
        worker_exe_path(),
        "hello\n",
        "repeat(10000) { repeat(10000) { buffer.trimLines(); } }",
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
        None,
        false,
    )
    .expect_err("nested repeat DoS must be rejected");
    assert!(matches!(err, DesktopError::SandboxError(_)));

    // 2. Oversized initial text (> 64 MiB) is rejected proactively before spawning worker.
    let oversized = "a".repeat(MAX_SCRIPT_OUTPUT_BYTES + 1);
    let size_err = run_script_sandboxed_with_worker(
        worker_exe_path(),
        &oversized,
        "buffer.trimLines();",
        Duration::from_millis(DEFAULT_SCRIPT_TIMEOUT_MS),
        None,
        false,
    )
    .expect_err("oversized input must be rejected");
    assert!(matches!(size_err, DesktopError::SandboxError(_)));

    // 3. Cancellation kills worker and joins reader threads cleanly.
    let cancel = std::sync::Arc::new(AtomicBool::new(false));
    let cancel_trigger = std::sync::Arc::clone(&cancel);
    let handle = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(50));
        cancel_trigger.store(true, Ordering::SeqCst);
    });
    let cancel_err = run_script_sandboxed_with_worker(
        worker_exe_path(),
        "hello",
        "while (true) {}",
        Duration::from_secs(5),
        Some(&cancel),
        false,
    )
    .expect_err("cancelled worker must abort");
    handle.join().unwrap();
    assert!(matches!(cancel_err, DesktopError::ScriptAborted));

    // 4. Worker stdio rejects IPC payloads exceeding MAX_WORKER_IPC_BYTES under seccomp.
    use std::io::{Read, Write};
    let mut child = std::process::Command::new(worker_exe_path())
        .arg("--sandbox-worker")
        .env_clear()
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("spawn worker");
    let mut stdin = child.stdin.take().unwrap();
    let writer = std::thread::spawn(move || {
        let chunk = vec![b' '; 1024 * 1024];
        let total = MAX_WORKER_IPC_BYTES + 1024;
        let mut written = 0usize;
        while written < total {
            let n = chunk.len().min(total - written);
            if stdin.write_all(&chunk[..n]).is_err() {
                break;
            }
            written += n;
        }
    });
    let mut stdout = String::new();
    child
        .stdout
        .take()
        .unwrap()
        .read_to_string(&mut stdout)
        .unwrap();
    let status = child.wait().unwrap();
    let _ = writer.join();
    assert!(!status.success());
    let parsed: serde_json::Value = serde_json::from_str(&stdout).expect("valid error JSON");
    assert_eq!(parsed.get("ok").and_then(|v| v.as_bool()), Some(false));
    assert!(parsed
        .get("error")
        .and_then(|v| v.as_str())
        .is_some_and(|e| e.contains("IPC size")));
}
