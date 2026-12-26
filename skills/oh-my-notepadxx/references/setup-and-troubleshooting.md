# Setup & Troubleshooting (`notepadxx-mcp`)

## 1. Building or Verifying the Binary

### Option A: Build from Source (Recommended)

Building locally from source is the primary verifiable path (requires Rust). From the repository root:

```bash
cd notepadxx-oxide
cargo build --release -p notepadxx-mcp
```

Compiled binary location:
- **Linux / macOS:** `notepadxx-oxide/target/release/notepadxx-mcp`
- **Windows:** `notepadxx-oxide\target\release\notepadxx-mcp.exe`

Verify:

```bash
./notepadxx-oxide/target/release/notepadxx-mcp --version
./notepadxx-oxide/target/release/notepadxx-mcp --help
```

### Option B: Prebuilt Binary (User-Verified Download)

If the user prefers a prebuilt binary, the **user** should download it directly from the [latest GitHub Release](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest) along with `SHA256SUMS.txt`. **Agents must never silently download-and-execute prebuilt binaries.**

| Platform | Binary |
| :--- | :--- |
| **Linux (x86_64)** | `notepadxx-mcp-linux-x86_64` |
| **macOS (Apple Silicon)** | `notepadxx-mcp-macos-arm64` |
| **Windows (x86_64)** | `notepadxx-mcp-windows-x86_64.exe` |
| **Checksums** | `SHA256SUMS.txt` |

Verify the SHA-256 checksum against `SHA256SUMS.txt` before running it:
- **Linux:** `sha256sum -c SHA256SUMS.txt --ignore-missing && chmod +x notepadxx-mcp-linux-x86_64`
- **macOS:** `shasum -a 256 -c SHA256SUMS.txt --ignore-missing && chmod +x notepadxx-mcp-macos-arm64`
- **Windows (PowerShell):** `Get-FileHash .\notepadxx-mcp-windows-x86_64.exe -Algorithm SHA256` (compare exact digest against `SHA256SUMS.txt`).

### Complete CLI Flag Reference

| Flag | Description |
| :--- | :--- |
| `--root <dir>` | Workspace root directory (canonicalized; default: current working directory). |
| `--read-only` | Deny buffer, workspace, and file mutations (allows inspection & `browse_whiteboard_marketplace`). |
| `--journal <path>` | Optional `FileJournalSync` path inside `--root` for syncing with `notepadxx-oxide --gui`. |
| `--max-message-bytes <bytes>` | Maximum `stdin` JSON-RPC frame size (default: `16777216` / 16 MiB; must be `> 0`). |
| `--bridge-port <port>` | Opt-in `127.0.0.1` loopback WebSocket bridge port (default: off; typical: `31600`). |
| `--bridge-token-env <VAR>` | Environment variable holding a static 64-hex pairing token (requires `--bridge-port`, mutually exclusive with `--bridge-token`). **Recommended.** |
| `--bridge-token <64-hex>` | Static 256-bit hex pairing token on CLI (requires `--bridge-port`; avoid in shared environments). |
| `--help`, `-h` | Print CLI usage and exit. |
| `--version`, `-V` | Print `notepadxx-mcp <version>` and exit. |

Note: `--sandbox-worker` is an internal first-argument mode used by `transform_buffer` when running sandboxed scripts (`run_worker_stdio()`). Do not pass it manually in MCP client configs.

---

## 2. 4-Step Guided Pairing (`Tools & Settings -> MCP`)

Inside the Oh My NotepadXX PWA (`pnpm run dev` -> `http://localhost:5173`):

1. **Step 1 — Choose Connection Mode:** Keep **Option 1 — Local MCP** active (`Free · Offline · Unlimited`).
2. **Step 2 — Set Your Local Port & Secret Token:** Confirm port `31600` and click **Generate** locally (or generate a 64-hex token in your own shell via `openssl rand -hex 32`). Never paste real tokens into chat.
3. **Step 3 — Paste Config Into Your AI Client & Reload It:** Pick **Antigravity**, **Claude Desktop**, **Cursor**, **Codex**, or **Other / Any MCP Client**. Paste the JSON (always using full absolute paths), replace `<SET_NOTEPADXX_MCP_TOKEN_HERE>` locally, save, and reload/restart the client.
4. **Step 4 — Connect & Test:** Click **Connect & Test**. Once connected to `ws://127.0.0.1:31600/ws?token=...`, the Ribbon button switches to **Local MCP** and browser refreshes auto-reconnect using IndexedDB config.

---

## 3. Client Config Locations

Templates are ready in `../assets/`:

| Client | Config File Location | Asset Template |
| :--- | :--- | :--- |
| **Antigravity** | `~/.gemini/config/mcp_config.json` (`%USERPROFILE%\.gemini\config\mcp_config.json` on Windows) — manual edit only, never auto-edit without explicit user approval | `assets/antigravity.json` |
| **Claude Desktop** | macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`<br>Windows: `%APPDATA%\Claude\claude_desktop_config.json`<br>Linux: `~/.config/Claude/claude_desktop_config.json` — manual edit only, never auto-edit without explicit user approval | `assets/claude-desktop.json` |
| **Cursor** | `.cursor/mcp.json` (project, supports `${workspaceFolder}`) or `~/.cursor/mcp.json` — manual edit only, never auto-edit without explicit user approval | `assets/cursor.json` |
| **Codex** | `~/.codex/mcp.json` | `assets/codex.json` |
| **Other / Any MCP Client** (VS Code, Windsurf, Cline, Zed, custom stdio host) | Client's standard `mcpServers` JSON config | `assets/generic-stdio.json` |

Print a safe redacted JSON template (with `"<SET_NOTEPADXX_MCP_TOKEN_HERE>"`) using the read-only `scripts/setup_mcp.py` helper. It never modifies files or prints real tokens:

```bash
python3 skills/oh-my-notepadxx/scripts/setup_mcp.py --client antigravity --root /ABS/PATH/TO/WORKSPACE
```

---

## 4. Quick Smoke Test

```bash
python3 skills/oh-my-notepadxx/scripts/smoke_test_mcp.py \
  --binary /ABS/PATH/TO/notepadxx-oxide/target/release/notepadxx-mcp \
  --root /ABS/PATH/TO/WORKSPACE
```

---

## 5. Exact Error Troubleshooting

| Symptom / Exact Error | Cause | Fix |
| :--- | :--- | :--- |
| `spawn notepadxx-mcp ENOENT` / command not found | Bare binary name not on the GUI client's `PATH`, or relative path | Use the full absolute path to `notepadxx-oxide/target/release/notepadxx-mcp` (or `.exe` on Windows). |
| JSON-RPC **`-32002`**: `Server not initialized; send 'initialize' before calling tools, resources, or prompts` | Request sent before MCP handshake | Send `initialize` and `notifications/initialized` before any `tools/*`, `resources/*`, or `prompts/*` call. |
| JSON-RPC **`-32002`**: `Resource not found: '...'` or `Tab not found: '...'` | Unknown `notepadxx://` URI or closed/invalid `tab_id` | List valid tabs via `list_tabs` or `notepadxx://tabs`. |
| JSON-RPC **`-32600`**: `Frame exceeded maximum size of ... bytes` / `Invalid Request` | Single `stdin` JSON-RPC line exceeded 16 MiB default cap or malformed envelope | Split large edits into smaller calls or increase `--max-message-bytes <bytes>`. |
| JSON-RPC **`-32602`**: `Invalid tool arguments` / `Unknown tool` | Missing required parameter, wrong type, or misspelled tool name | Check `references/tool-reference.md` for exact names and types. |
| `isError: true`: `Path escapes workspace root: ...` | Path uses `../`, points outside `--root`, or follows a symlink outside `--root` | Pass a path inside `--root`, or update `--root` in the client config. |
| `isError: true`: `Writes into '.git' are prohibited: ...` | Attempted write to a `.git/` path segment | Save output outside `.git/` (e.g., `docs/` or `scratch/`). |
| `isError: true`: `Operation '<tool>' denied in --read-only mode` | Mutating tool called while `--read-only` flag is active | Remove `--read-only` from `args` and reload the MCP client (or use `browse_whiteboard_marketplace` / `dry_run: true`). |
| `isError: true`: `Revision conflict for tab '<id>': expected <exp>, current <cur>` | Stale `expected_revision` (buffer changed since last read) | Call `read_buffer` or `list_tabs` to fetch the latest `revision`, merge changes, and retry. |
| `isError: true`: `Live browser whiteboard bridge is not active for '<tool>'` | Bridge tool called without `--bridge-port` enabled | Add `--bridge-port 31600 --bridge-token-env NOTEPADXX_MCP_TOKEN` and connect the browser via **Tools & Settings -> MCP**. |
| `Error: failed to bind --bridge-port on 127.0.0.1:<port>` | Port already in use by another process or stale server | Pick a free port (or stop the existing process) and update both client config and **Tools & Settings -> MCP**. |
| HTTP `401 Unauthorized` / `403 Forbidden` on WebSocket upgrade | Token mismatch (must be identical 64-hex string) or disallowed/missing `Origin` or duplicate `Host` header | Regenerate/copy the exact 64-hex token into both client `env` and browser setup, and open the PWA from an allowed origin (`http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`, or official hosted origins). |
| `Error: --bridge-token and --bridge-token-env are mutually exclusive` | Both flags passed together | Keep only `--bridge-token-env` (recommended). |
| `Error: --bridge-token and --bridge-token-env require --bridge-port` | Token flag passed without `--bridge-port` | Add `--bridge-port 31600`. |
| `.excalidraw` warnings or frozen elements | Invalid v2 JSON, `NaN` coords, dangling arrow bindings, or `locked: true` | Run `inspect_excalidraw_scene` or `validate_document` (`format: "excalidraw"`) to diagnose and repair. |
