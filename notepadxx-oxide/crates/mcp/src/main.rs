use notepadxx_desktop::ipc::FileJournalSync;
use notepadxx_mcp::bridge::{
    loopback_addr, validate_static_pairing_token, BridgeConfig, BridgeHandle,
};
use notepadxx_mcp::{McpServer, WorkspacePolicy, DEFAULT_MAX_MESSAGE_BYTES};
use std::env;
use std::io::{self, BufReader, BufWriter, Write};
use std::path::PathBuf;
use std::process;

#[derive(Debug)]
struct CliOptions {
    root: PathBuf,
    read_only: bool,
    journal: Option<String>,
    max_message_bytes: usize,
    bridge_port: Option<u16>,
    bridge_token: Option<String>,
    bridge_token_env: Option<String>,
}

fn write_usage<W: Write>(mut out: W) {
    let _ = writeln!(
        out,
        "Usage: notepadxx-mcp [--root <dir>] [--read-only] [--journal <path>] [--max-message-bytes <bytes>] [--bridge-port <port>] [--bridge-token <64-hex> | --bridge-token-env <VAR>]"
    );
    let _ = writeln!(out);
    let _ = writeln!(out, "Options:");
    let _ = writeln!(
        out,
        "  --root <dir>                 Workspace root directory (default: current directory)"
    );
    let _ = writeln!(
        out,
        "  --read-only                  Deny buffer, workspace, and file mutations"
    );
    let _ = writeln!(
        out,
        "  --journal <path>             Optional FileJournalSync path inside workspace root"
    );
    let _ = writeln!(
        out,
        "  --max-message-bytes <bytes>  Maximum stdin JSON-RPC frame size (default: 16777216)"
    );
    let _ = writeln!(
        out,
        "  --bridge-port <port>         Opt-in 127.0.0.1 loopback WebSocket bridge port (default: off)"
    );
    let _ = writeln!(
        out,
        "  --bridge-token <64-hex>      Static 256-bit hex pairing token (requires --bridge-port)"
    );
    let _ = writeln!(
        out,
        "  --bridge-token-env <VAR>     Env var holding static 64-hex pairing token (requires --bridge-port)"
    );
    let _ = writeln!(out, "  --help, -h                   Show this help text");
    let _ = writeln!(out, "  --version, -V                Show version");
}

fn parse_cli(args: &[String]) -> Result<Option<CliOptions>, String> {
    let mut root: Option<PathBuf> = None;
    let mut read_only = false;
    let mut journal: Option<String> = None;
    let mut max_message_bytes = DEFAULT_MAX_MESSAGE_BYTES;
    let mut bridge_port: Option<u16> = None;
    let mut bridge_token: Option<String> = None;
    let mut bridge_token_env: Option<String> = None;

    let mut i = 1usize;
    while i < args.len() {
        match args[i].as_str() {
            "--help" | "-h" => {
                write_usage(io::stdout());
                return Ok(None);
            }
            "--version" | "-V" => {
                println!("notepadxx-mcp {}", env!("CARGO_PKG_VERSION"));
                return Ok(None);
            }
            "--read-only" => {
                read_only = true;
                i += 1;
            }
            "--root" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing directory after --root".to_string());
                };
                root = Some(PathBuf::from(val));
                i += 2;
            }
            "--journal" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing path after --journal".to_string());
                };
                journal = Some(val.clone());
                i += 2;
            }
            "--max-message-bytes" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing integer after --max-message-bytes".to_string());
                };
                let parsed: usize = val
                    .parse()
                    .map_err(|_| format!("Invalid --max-message-bytes value: '{val}'"))?;
                if parsed == 0 {
                    return Err("--max-message-bytes must be greater than zero".to_string());
                }
                max_message_bytes = parsed;
                i += 2;
            }
            "--bridge-port" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing port number after --bridge-port".to_string());
                };
                let port: u16 = val.parse().map_err(|_| {
                    format!("Invalid --bridge-port value: '{val}' (expected 0..=65535)")
                })?;
                bridge_port = Some(port);
                i += 2;
            }
            "--bridge-token" => {
                let Some(val) = args.get(i + 1) else {
                    return Err("Missing 64-hex token after --bridge-token".to_string());
                };
                let normalized = validate_static_pairing_token(val).map_err(|e| e.to_string())?;
                bridge_token = Some(normalized);
                i += 2;
            }
            "--bridge-token-env" => {
                let Some(val) = args.get(i + 1) else {
                    return Err(
                        "Missing environment variable name after --bridge-token-env".to_string()
                    );
                };
                if val.trim().is_empty() {
                    return Err(
                        "Environment variable name after --bridge-token-env must not be empty"
                            .to_string(),
                    );
                }
                bridge_token_env = Some(val.clone());
                i += 2;
            }
            other => {
                return Err(format!("Unknown or unexpected argument: '{other}'"));
            }
        }
    }

    if bridge_token.is_some() && bridge_token_env.is_some() {
        return Err("--bridge-token and --bridge-token-env are mutually exclusive".to_string());
    }
    if bridge_port.is_none() && (bridge_token.is_some() || bridge_token_env.is_some()) {
        return Err("--bridge-token and --bridge-token-env require --bridge-port".to_string());
    }

    let root = match root {
        Some(dir) => dir,
        None => env::current_dir().map_err(|e| format!("Failed to read current directory: {e}"))?,
    };

    Ok(Some(CliOptions {
        root,
        read_only,
        journal,
        max_message_bytes,
        bridge_port,
        bridge_token,
        bridge_token_env,
    }))
}

fn resolve_bridge_token(opts: &CliOptions) -> Result<Option<String>, String> {
    if let Some(tok) = opts.bridge_token.as_ref() {
        return Ok(Some(tok.clone()));
    }
    if let Some(var_name) = opts.bridge_token_env.as_deref() {
        let raw = env::var(var_name).map_err(|err| {
            format!("Failed to read bridge pairing token from env var '{var_name}': {err}")
        })?;
        let normalized = validate_static_pairing_token(&raw).map_err(|err| {
            format!("Invalid bridge pairing token in env var '{var_name}': {err}")
        })?;
        return Ok(Some(normalized));
    }
    Ok(None)
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.get(1).map(String::as_str) == Some("--sandbox-worker") {
        process::exit(notepadxx_desktop::sandbox::run_worker_stdio());
    }

    let opts = match parse_cli(&args) {
        Ok(Some(opts)) => opts,
        Ok(None) => return,
        Err(msg) => {
            eprintln!("Error: {msg}");
            write_usage(io::stderr());
            process::exit(2);
        }
    };

    let policy = match WorkspacePolicy::new(&opts.root, opts.read_only, opts.max_message_bytes) {
        Ok(p) => p,
        Err(err) => {
            eprintln!("Error: {err}");
            write_usage(io::stderr());
            process::exit(2);
        }
    };

    let journal = match opts.journal.as_deref() {
        Some(raw) => match policy.resolve_write_path(raw) {
            Ok(path) => Some(FileJournalSync::new(path)),
            Err(err) => {
                eprintln!("Error: invalid --journal path: {err}");
                write_usage(io::stderr());
                process::exit(2);
            }
        },
        None => None,
    };

    let worker_exe = env::current_exe().ok();
    let mut server = McpServer::new(policy, journal, worker_exe);

    if let Some(port) = opts.bridge_port {
        let static_token = match resolve_bridge_token(&opts) {
            Ok(tok) => tok,
            Err(msg) => {
                eprintln!("Error: {msg}");
                write_usage(io::stderr());
                process::exit(2);
            }
        };
        let is_static = static_token.is_some();
        let config_res = match static_token {
            Some(tok) => BridgeConfig::with_token(loopback_addr(port), tok),
            None => BridgeConfig::new(port),
        };
        match config_res.and_then(BridgeHandle::start_with_config) {
            Ok(handle) => {
                eprintln!(
                    "notepadxx-mcp loopback whiteboard bridge listening on {}",
                    handle.ws_url()
                );
                if is_static {
                    eprintln!("Bridge pairing token (static 256-bit): [configured]");
                } else {
                    eprintln!("Bridge pairing token (256-bit): {}", handle.pairing_token());
                    eprintln!(
                        "Pair NotepadXX browser client with {}?token={}",
                        handle.ws_url(),
                        handle.pairing_token()
                    );
                }
                server.set_bridge(Some(handle));
            }
            Err(err) => {
                eprintln!("Error: failed to bind --bridge-port on 127.0.0.1:{port}: {err}");
                process::exit(2);
            }
        }
    }

    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());

    if let Err(err) = server.run_stdio(&mut reader, &mut writer) {
        eprintln!("MCP server I/O error: {err}");
        process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::parse_cli;

    fn args(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_string()).collect()
    }

    #[test]
    fn test_cli_bridge_port_default_none() {
        let parsed = parse_cli(&args(&["notepadxx-mcp", "--read-only"]))
            .unwrap()
            .unwrap();
        assert_eq!(parsed.bridge_port, None);
        assert!(parsed.read_only);
    }

    #[test]
    fn test_cli_bridge_port_valid_values() {
        let p1 = parse_cli(&args(&["notepadxx-mcp", "--bridge-port", "31600"]))
            .unwrap()
            .unwrap();
        assert_eq!(p1.bridge_port, Some(31600));

        let p2 = parse_cli(&args(&["notepadxx-mcp", "--bridge-port", "0"]))
            .unwrap()
            .unwrap();
        assert_eq!(p2.bridge_port, Some(0));
    }

    #[test]
    fn test_cli_bridge_port_invalid_and_missing_values() {
        assert!(parse_cli(&args(&["notepadxx-mcp", "--bridge-port"])).is_err());
        assert!(parse_cli(&args(&["notepadxx-mcp", "--bridge-port", "abc"])).is_err());
        assert!(parse_cli(&args(&["notepadxx-mcp", "--bridge-port", "70000"])).is_err());
        assert!(parse_cli(&args(&["notepadxx-mcp", "--bridge-port", "-1"])).is_err());
    }

    #[test]
    fn test_cli_bridge_token_and_env_validation() {
        let upper = "A1B2C3D4".repeat(8);
        let lower = "a1b2c3d4".repeat(8);

        let p_tok = parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token",
            &upper,
        ]))
        .unwrap()
        .unwrap();
        assert_eq!(p_tok.bridge_token.as_deref(), Some(lower.as_str()));
        assert_eq!(p_tok.bridge_token_env, None);

        let p_env = parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token-env",
            "NOTEPADXX_MCP_TOKEN",
        ]))
        .unwrap()
        .unwrap();
        assert_eq!(p_env.bridge_token, None);
        assert_eq!(
            p_env.bridge_token_env.as_deref(),
            Some("NOTEPADXX_MCP_TOKEN")
        );

        // Mutually exclusive.
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token",
            &lower,
            "--bridge-token-env",
            "NOTEPADXX_MCP_TOKEN",
        ]))
        .is_err());

        // Require --bridge-port.
        assert!(parse_cli(&args(&["notepadxx-mcp", "--bridge-token", &lower])).is_err());
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-token-env",
            "NOTEPADXX_MCP_TOKEN",
        ]))
        .is_err());

        // Reject non-64-hex or missing value.
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token",
            "short",
        ]))
        .is_err());
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token",
            &"g".repeat(64),
        ]))
        .is_err());
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token",
        ]))
        .is_err());
        assert!(parse_cli(&args(&[
            "notepadxx-mcp",
            "--bridge-port",
            "31600",
            "--bridge-token-env",
            "   ",
        ]))
        .is_err());
    }
}
