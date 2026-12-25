use notepadxx_desktop::assets::StdHttpTransport;
use notepadxx_desktop::bench::run_benchmark;
use notepadxx_desktop::config::{load_config, DesktopConfig, SplitDirection, ThemeMode};
use notepadxx_desktop::git::inspect_repository;
use notepadxx_desktop::gui::{run_native_window, GuiLaunchOptions, SoftwareGuiRenderer};
use notepadxx_desktop::mmap::{
    cmd_inspect_file, cmd_load_file, format_mb, get_memory_rss_kb, get_peak_rss_kb,
};
use notepadxx_desktop::sandbox::run_worker_stdio;
use notepadxx_desktop::shell::DesktopShell;
use notepadxx_desktop::updater::{check_remote_version, CheckUpdateOptions};
use std::io::{self, Write};
use std::path::Path;
use std::time::Instant;
use std::{env, process};

fn print_banner() {
    println!("============================================================");
    println!("  NOTEPADXX-OXIDE (Rust Systems Architecture Prototype)    ");
    println!("  Target: Dual-Target WASM & Ultra-Low-Memory Native (<15MB) ");
    println!("============================================================");
}

fn write_usage<W: Write>(mut out: W) {
    let _ = writeln!(out, "Usage: notepadxx-oxide [OPTIONS]");
    let _ = writeln!(out);
    let _ = writeln!(out, "Options:");
    let _ = writeln!(
        out,
        "  --bench                   Run native performance & memmap2 corpus benchmark"
    );
    let _ = writeln!(
        out,
        "  --bench-gui               Benchmark 1280x800 SoftwareGuiRenderer & probe native window"
    );
    let _ = writeln!(
        out,
        "  --gui [path...]           Launch the native winit + softbuffer desktop window"
    );
    let _ = writeln!(
        out,
        "  --check-update <base_url> Check remote version.json against current package version"
    );
    let _ = writeln!(
        out,
        "  --file <path>             Load a file via memmap2 into OxideBuffer and report stats"
    );
    let _ = writeln!(
        out,
        "  --inspect <path>          Zero-copy mmap inspect (lines/chars/bytes/line-ending/FNV-1a)"
    );
    let _ = writeln!(
        out,
        "  --check-config <path>     Validate and sanitize a desktop config.toml file"
    );
    let _ = writeln!(
        out,
        "  --git-status <dir>        Inspect local Git repository status via git2"
    );
    let _ = writeln!(
        out,
        "  --help, -h                Show this help information"
    );
}

fn print_usage() {
    write_usage(io::stdout());
}

fn eprint_usage() {
    write_usage(io::stderr());
}

fn cmd_check_config(path: &str) {
    match load_config(Path::new(path)) {
        Ok(cfg) => {
            println!(
                "[Config] Valid config.toml (rev={}, theme={:?}, font_size={}, files={})",
                cfg.revision,
                cfg.theme,
                cfg.font_size,
                cfg.files.len()
            );
        }
        Err(err) => {
            eprintln!("Invalid config '{}': {}", path, err);
            process::exit(1);
        }
    }
}

fn cmd_git_status(dir: &str) {
    let status = inspect_repository(Path::new(dir));
    println!(
        "[Git] status={:?}, branch={:?}, head={:?}, changes={}, truncated={}",
        status.status,
        status.branch,
        status.head,
        status.changes.len(),
        status.truncated
    );
}

fn build_gui_demo_shell() -> DesktopShell {
    let cfg = DesktopConfig {
        theme: ThemeMode::Dark,
        font_size: 14,
        ..Default::default()
    };
    let mut shell = DesktopShell::new("win-gui", cfg);
    shell.open_tab(
        "main.rs",
        "main.rs",
        "rust",
        None,
        "fn main() {\n    println!(\"NotepadXX Oxide\");\n}\n",
    );
    shell.open_tab(
        "README.md",
        "README.md",
        "markdown",
        None,
        "# NotepadXX Oxide\nNative pure-Rust shell\n",
    );
    shell.split_pane(SplitDirection::Horizontal);
    shell.set_viewport(1280.0, 800.0, 16.0);
    shell
}

fn build_gui_shell_for_paths(paths: &[String]) -> Result<DesktopShell, String> {
    if paths.is_empty() {
        return Ok(build_gui_demo_shell());
    }
    let cfg = DesktopConfig {
        theme: ThemeMode::Dark,
        font_size: 14,
        ..Default::default()
    };
    let mut shell = DesktopShell::new("win-gui", cfg);
    for raw_path in paths {
        shell
            .open_file(Path::new(raw_path))
            .map_err(|err| format!("Failed to open '{raw_path}': {err}"))?;
    }
    shell.set_viewport(1280.0, 800.0, 16.0);
    Ok(shell)
}

fn cmd_gui(paths: &[String]) {
    let mut shell = match build_gui_shell_for_paths(paths) {
        Ok(shell) => shell,
        Err(err) => {
            eprintln!("[GUI] {err}");
            process::exit(1);
        }
    };
    match run_native_window(&mut shell, GuiLaunchOptions::default()) {
        Ok(report) => {
            println!(
                "[GUI] Exited cleanly: window_created={}, frames={}, elapsed={:.2}ms",
                report.window_created, report.frames_rendered, report.elapsed_ms
            );
        }
        Err(err) => {
            eprintln!("[GUI] Unavailable: {err}");
            process::exit(1);
        }
    }
}

fn cmd_bench_gui() {
    let mut shell = build_gui_demo_shell();
    let mut renderer = SoftwareGuiRenderer::new(1280, 800);
    let started = Instant::now();
    shell.render_frame(&mut renderer);
    let elapsed = started.elapsed();
    let non_bg = renderer.non_background_pixel_count();

    println!(
        "[Bench-GUI] 1280x800 software frame rendered in {:.2?} (non-bg pixels: {})",
        elapsed, non_bg
    );
    if let (Some(rss), Some(hwm)) = (get_memory_rss_kb(), get_peak_rss_kb()) {
        println!(
            "  Memory: VmRSS={:.2} MB ({rss} KB), Peak VmHWM={:.2} MB ({hwm} KB)",
            format_mb(rss),
            format_mb(hwm)
        );
    }

    match run_native_window(
        &mut shell,
        GuiLaunchOptions {
            max_frames: Some(1),
            ..Default::default()
        },
    ) {
        Ok(report) => {
            println!(
                "  Native window probe: window_created={}, frames={}, elapsed={:.2}ms",
                report.window_created, report.frames_rendered, report.elapsed_ms
            );
        }
        Err(err) => {
            println!("  Native window probe skipped ({err})");
        }
    }
}

fn run_check_update_json(base_url: &str) -> String {
    let transport = StdHttpTransport::default();
    let opts = CheckUpdateOptions {
        base_url: base_url.to_string(),
        ..Default::default()
    };
    let result = check_remote_version(&transport, &opts);
    serde_json::to_string_pretty(&result).unwrap_or_else(|_| format!("{result:?}"))
}

fn cmd_check_update(base_url: &str) {
    println!("{}", run_check_update_json(base_url));
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum CliAction {
    DefaultBench,
    Bench,
    BenchGui,
    Gui(Vec<String>),
    File(String),
    Inspect(String),
    CheckConfig(String),
    GitStatus(String),
    Help,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct CliParseError {
    message: String,
    exit_code: i32,
    show_usage: bool,
}

fn parse_cli_action(args: &[String]) -> Result<CliAction, CliParseError> {
    if args.len() <= 1 {
        return Ok(CliAction::DefaultBench);
    }
    match args[1].as_str() {
        "--bench" => Ok(CliAction::Bench),
        "--bench-gui" => Ok(CliAction::BenchGui),
        "--gui" => Ok(CliAction::Gui(args[2..].to_vec())),
        "--file" => args
            .get(2)
            .cloned()
            .map(CliAction::File)
            .ok_or_else(|| CliParseError {
                message: "Missing file path for --file <path>".to_string(),
                exit_code: 1,
                show_usage: false,
            }),
        "--inspect" => args
            .get(2)
            .cloned()
            .map(CliAction::Inspect)
            .ok_or_else(|| CliParseError {
                message: "Missing file path for --inspect <path>".to_string(),
                exit_code: 1,
                show_usage: false,
            }),
        "--check-config" => args
            .get(2)
            .cloned()
            .map(CliAction::CheckConfig)
            .ok_or_else(|| CliParseError {
                message: "Missing file path for --check-config <path>".to_string(),
                exit_code: 1,
                show_usage: false,
            }),
        "--git-status" => args
            .get(2)
            .cloned()
            .map(CliAction::GitStatus)
            .ok_or_else(|| CliParseError {
                message: "Missing directory path for --git-status <dir>".to_string(),
                exit_code: 1,
                show_usage: false,
            }),
        "--help" | "-h" => Ok(CliAction::Help),
        other => Err(CliParseError {
            message: format!("Unknown argument: '{other}'"),
            exit_code: 2,
            show_usage: true,
        }),
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--sandbox-worker") => {
            process::exit(run_worker_stdio());
        }
        Some("--check-update") => {
            if let Some(url) = args.get(2) {
                cmd_check_update(url);
                return;
            }
            eprintln!("Missing base URL for --check-update <base_url>");
            process::exit(1);
        }
        _ => {}
    }

    let action = match parse_cli_action(&args) {
        Ok(action) => action,
        Err(err) => {
            eprintln!("{}", err.message);
            if err.show_usage {
                eprint_usage();
            }
            process::exit(err.exit_code);
        }
    };

    print_banner();

    match action {
        CliAction::DefaultBench => {
            println!("No arguments provided. Running default benchmark showcase...\n");
            run_benchmark();
        }
        CliAction::Bench => run_benchmark(),
        CliAction::BenchGui => cmd_bench_gui(),
        CliAction::Gui(paths) => cmd_gui(&paths),
        CliAction::File(path) => cmd_load_file(&path),
        CliAction::Inspect(path) => cmd_inspect_file(&path),
        CliAction::CheckConfig(path) => cmd_check_config(&path),
        CliAction::GitStatus(dir) => cmd_git_status(&dir),
        CliAction::Help => print_usage(),
    }
}

#[cfg(test)]
mod tests {
    use notepadxx_core::buffer::LineEnding;
    #[cfg(target_os = "linux")]
    use notepadxx_desktop::mmap::parse_proc_status_kb;
    use notepadxx_desktop::mmap::{inspect_file, load_file, TempFileGuard, MMAP_CHUNK_BYTES};
    use std::io;
    use std::path::Path;

    fn assert_parity(path: &Path) {
        let inspected = inspect_file(path).expect("inspect_file failed");
        let buffer = load_file(path).expect("load_file failed");

        assert_eq!(inspected.lines, buffer.len_lines());
        assert_eq!(inspected.chars, buffer.len_chars());
        assert_eq!(inspected.bytes, buffer.len_bytes());
        assert_eq!(inspected.line_ending, buffer.line_ending());
        assert_eq!(inspected.fnv1a_hash, buffer.compute_hash());
    }

    #[test]
    fn test_memmap_empty_file_parity() {
        let guard = TempFileGuard::create_with_bytes("oxide-empty", b"").unwrap();
        let inspected = inspect_file(guard.path()).unwrap();
        let buffer = load_file(guard.path()).unwrap();

        assert_eq!(inspected.lines, 1);
        assert_eq!(inspected.chars, 0);
        assert_eq!(inspected.bytes, 0);
        assert_eq!(inspected.line_ending, LineEnding::Lf);
        assert_eq!(inspected.fnv1a_hash, buffer.compute_hash());
        assert_eq!(buffer.len_chars(), 0);
    }

    #[test]
    fn test_memmap_multiline_crlf_unicode_parity() {
        let content = "İx\r\n🦀\r\nalpha\nomega";
        let guard = TempFileGuard::create_with_bytes("oxide-unicode", content.as_bytes()).unwrap();
        assert_parity(guard.path());

        let inspected = inspect_file(guard.path()).unwrap();
        assert_eq!(inspected.lines, 4);
        assert_eq!(inspected.chars, content.chars().count());
        assert_eq!(inspected.bytes, content.len());
        assert_eq!(inspected.line_ending, LineEnding::Crlf);
    }

    #[test]
    fn test_memmap_multichunk_and_boundary_splitting() {
        // Exceed both 128 KB and MMAP_CHUNK_BYTES (512 KB), splitting multi-byte UTF-8
        // and a CRLF pair right across the 512 KB boundary.
        let mut bytes = Vec::with_capacity(MMAP_CHUNK_BYTES + 4096);
        let pad_len = MMAP_CHUNK_BYTES - 2;
        bytes.resize(pad_len, b'a');
        // 4-byte emoji spans [MMAP_CHUNK_BYTES - 2 .. MMAP_CHUNK_BYTES + 2].
        bytes.extend_from_slice("🦀".as_bytes());
        bytes.extend_from_slice(b"\r\nsecond-line\r\n");
        let guard = TempFileGuard::create_with_bytes("oxide-boundary", &bytes).unwrap();
        assert!(bytes.len() > 128 * 1024);
        assert_parity(guard.path());

        // Also test a CRLF split right on the 512 KB chunk boundary.
        let mut crlf_split = vec![b'b'; MMAP_CHUNK_BYTES - 1];
        crlf_split.extend_from_slice(b"\r\nafter-split");
        let crlf_guard = TempFileGuard::create_with_bytes("oxide-crlf-split", &crlf_split).unwrap();
        let inspected = inspect_file(crlf_guard.path()).unwrap();
        assert_eq!(inspected.lines, 2);
        assert_eq!(inspected.line_ending, LineEnding::Crlf);
        assert_parity(crlf_guard.path());
    }

    #[test]
    fn test_memmap_large_multichunk_parity() {
        // > 2.5 MB file exercising both multi-chunk streaming and unix DontNeed page release.
        let pattern = "Line: İx 🦀 café\r\n".as_bytes();
        let guard =
            TempFileGuard::create_repeated_pattern("oxide-large", pattern, 2_600_000).unwrap();
        assert_parity(guard.path());
    }

    #[test]
    fn test_memmap_invalid_utf8_rejected() {
        let invalid_mid = TempFileGuard::create_with_bytes("oxide-bad-utf8", b"ok\xffbad").unwrap();
        let err_inspect = inspect_file(invalid_mid.path()).unwrap_err();
        assert_eq!(err_inspect.kind(), io::ErrorKind::InvalidData);
        let err_load = load_file(invalid_mid.path()).unwrap_err();
        assert_eq!(err_load.kind(), io::ErrorKind::InvalidData);

        // Truncated 4-byte UTF-8 sequence at EOF.
        let truncated_eof =
            TempFileGuard::create_with_bytes("oxide-trunc-utf8", &[b'a', 0xF0, 0x9F]).unwrap();
        assert_eq!(
            inspect_file(truncated_eof.path()).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
        assert_eq!(
            load_file(truncated_eof.path()).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn test_parse_proc_status_kb() {
        let sample = "Name:\tnotepadxx-oxide\nVmPeak:\t   12340 kB\nVmRSS:\t    4096 kB\nVmHWM:\t    8192 kB\n";
        #[cfg(target_os = "linux")]
        {
            assert_eq!(parse_proc_status_kb(sample, "VmRSS:"), Some(4096));
            assert_eq!(parse_proc_status_kb(sample, "VmHWM:"), Some(8192));
            assert_eq!(parse_proc_status_kb(sample, "Missing:"), None);
        }
        #[cfg(not(target_os = "linux"))]
        let _ = sample;
    }

    #[test]
    fn test_cli_gui_demo_shell_and_check_update_json() {
        let mut shell = super::build_gui_demo_shell();
        let mut renderer = super::SoftwareGuiRenderer::new(1280, 800);
        shell.render_frame(&mut renderer);
        assert_eq!(renderer.rendered_frames(), 1);
        assert!(renderer.non_background_pixel_count() > 5_000);

        let json = super::run_check_update_json("https://blocked.example.invalid");
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.get("status").and_then(|v| v.as_str()), Some("error"));
    }

    #[test]
    fn test_cli_gui_paths_and_unknown_flag_exit_code() {
        let guard = TempFileGuard::create_with_bytes("oxide-cli-gui", b"fn cli() {}\n").unwrap();
        let path_str = guard.path().to_string_lossy().into_owned();

        let action = super::parse_cli_action(&[
            "notepadxx-oxide".to_string(),
            "--gui".to_string(),
            path_str.clone(),
        ])
        .expect("valid --gui args");
        assert_eq!(action, super::CliAction::Gui(vec![path_str.clone()]));

        let shell = super::build_gui_shell_for_paths(&[path_str]).expect("open gui file");
        assert_eq!(shell.tabs().len(), 1);
        assert_eq!(
            shell.active_tab().unwrap().buffer.to_string(),
            "fn cli() {}\n"
        );

        let missing = super::build_gui_shell_for_paths(&["/nonexistent/oxide_missing.rs".into()]);
        assert!(missing.is_err());

        let demo_shell = super::build_gui_shell_for_paths(&[]).expect("demo shell");
        assert_eq!(demo_shell.tabs().len(), 2);

        let err = super::parse_cli_action(&["notepadxx-oxide".to_string(), "--bogus".to_string()])
            .expect_err("unknown flag must fail");
        assert_eq!(err.exit_code, 2);
        assert!(err.show_usage);
    }
}
