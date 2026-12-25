# MCP local development & testing guide (`notepadxx-mcp`)

> **Directory:** `docs/MCP_SETUP.md`
> **Target Binary:** `notepadxx-oxide/target/release/notepadxx-mcp`
> **Crate:** `notepadxx-oxide/crates/mcp`
> **Audience:** Developers and contributors testing Oh My NotepadXX MCP tools locally

This step-by-step guide shows how to download (or optionally build) the local Rust MCP server (`notepadxx-mcp`), wire it into **Antigravity**, **Claude Desktop**, **Cursor**, **Codex**, or **Other / Any MCP Client** (VS Code, Windsurf, Cline, Zed, or custom stdio client), verify the JSON-RPC `stdio` handshake, and run real prompts—including creating `.excalidraw` diagrams, converting Mermaid to `.excalidraw`, and inspecting the result inside the Oh My NotepadXX whiteboard.

---

## 1. Quick Start: Download a Prebuilt Binary

Most users do not need to install Rust. Download `notepadxx-mcp` from the [latest GitHub Release](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest):

| Platform | Binary |
| :--- | :--- |
| **Linux (x86_64)** | `notepadxx-mcp-linux-x86_64` |
| **macOS (Apple Silicon)** | `notepadxx-mcp-macos-arm64` |
| **Windows (x86_64)** | `notepadxx-mcp-windows-x86_64.exe` |
| **Checksums** | `SHA256SUMS.txt` |

Verify your download against `SHA256SUMS.txt`:

```bash
# Linux
sha256sum -c SHA256SUMS.txt --ignore-missing
chmod +x notepadxx-mcp-linux-x86_64

# macOS
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
chmod +x notepadxx-mcp-macos-arm64
```

On Windows (PowerShell):

```powershell
Get-FileHash .\notepadxx-mcp-windows-x86_64.exe -Algorithm SHA256
```

Compare the printed hash with the line in `SHA256SUMS.txt`.

Expected CLI flags:
- `--root <dir>`: Confines all file reads/writes to `<dir>` (canonicalized; symlinks or `../` escaping `--root` are blocked). Defaults to the current working directory if omitted.
- `--read-only`: Blocks all buffer, workspace, and disk mutations (`edit_buffer`, `save_tab`, `undo_redo`, `transform_buffer`, Excalidraw file writes, and non-`dry_run` `search_replace`).
- `--journal <path>`: Optional `FileJournalSync` path inside `--root` for synchronizing state with a local `notepadxx-oxide --gui` instance.
- `--max-message-bytes <bytes>`: Maximum `stdin` JSON-RPC frame size (defaults to `16777216` / 16 MiB).
- `--bridge-port <port>`: Opt-in `127.0.0.1` loopback WebSocket bridge port for live browser sync and whiteboard control (e.g., `--bridge-port 31600`; disabled by default).
- `--bridge-token-env <VAR>`: Environment variable holding a static 64-character hex pairing token (e.g., `NOTEPADXX_MCP_TOKEN`; requires `--bridge-port`, mutually exclusive with `--bridge-token`).
- `--bridge-token <64-hex>`: Static 256-bit hex pairing token passed directly on the CLI (requires `--bridge-port`; prefer `--bridge-token-env` so the token stays out of process listings).

> [!TIP]
> Most desktop AI hosts do not inherit your shell `PATH` or current working directory. Always copy the **full absolute path** to your downloaded `notepadxx-mcp` binary (or built `notepadxx-oxide/target/release/notepadxx-mcp`) and your `--root` workspace directory into your client JSON configuration.

<details>
<summary><strong>Build from Source (Optional — requires Rust toolchain)</strong></summary>

Prerequisites:
- **Rust toolchain** (`cargo` and `rustc`, edition 2021+) installed via [rustup](https://rustup.rs/).
- **Local repository checkout** of Oh My NotepadXX.
- *(Optional, for Section 3 Prompt 5)* **Node.js + `pnpm`** to launch the web app locally (`pnpm run dev`).

Run the release build from the repository root:

```bash
cd notepadxx-oxide
cargo build --release -p notepadxx-mcp
```

Locate the compiled binary:

| Platform | Binary path (relative to repo root) |
| :--- | :--- |
| **Linux / macOS** | `notepadxx-oxide/target/release/notepadxx-mcp` |
| **Windows** | `notepadxx-oxide\target\release\notepadxx-mcp.exe` |

Verify the binary executes:

```bash
./notepadxx-oxide/target/release/notepadxx-mcp --version
./notepadxx-oxide/target/release/notepadxx-mcp --help
```

</details>

---

## 2. Configure Your MCP Client

Choose your MCP client below and paste the JSON block into its configuration file. Replace `/ABS/PATH/TO/NOTEPADXXX` with the absolute path to your repository checkout and `/ABS/PATH/TO/WORKSPACE` with the folder you want `notepadxx-mcp` to access.

For each client, both **Read-Write (`--root`)** and **Read-Only (`--root` + `--read-only`)** configurations are provided. Start with `--read-only` if you only want to inspect files and tabs, or use **Read-Write** when testing diagram creation and file edits.

### A. Antigravity (`~/.gemini/config/mcp_config.json`)

> **Config location:** Managed via Antigravity's MCP configuration (`~/.gemini/config/mcp_config.json` on Linux/macOS or `%USERPROFILE%\.gemini\config\mcp_config.json` on Windows, or through the **Manage MCP Servers** UI).

**Read-Write mode (`--root`) with live browser bridge (`--bridge-port 31600`):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--bridge-port",
        "31600",
        "--bridge-token-env",
        "NOTEPADXX_MCP_TOKEN"
      ],
      "env": {
        "NOTEPADXX_MCP_TOKEN": "<your-64-hex-pairing-token>"
      }
    }
  }
}
```

**Read-Only mode (`--root` + `--read-only`, offline `stdio` only):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--read-only"
      ]
    }
  }
}
```

### B. Claude Desktop (`claude_desktop_config.json`)

> **Config location:**
> - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
> - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
> - **Linux:** `~/.config/Claude/claude_desktop_config.json`

**Read-Write mode (`--root`) with live browser bridge (`--bridge-port 31600`):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--bridge-port",
        "31600",
        "--bridge-token-env",
        "NOTEPADXX_MCP_TOKEN"
      ],
      "env": {
        "NOTEPADXX_MCP_TOKEN": "<your-64-hex-pairing-token>"
      }
    }
  }
}
```

**Read-Only mode (`--root` + `--read-only`, offline `stdio` only):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--read-only"
      ]
    }
  }
}
```

### C. Cursor (`.cursor/mcp.json`)

> **Config location:** `.cursor/mcp.json` inside your project folder (or `~/.cursor/mcp.json` globally). Cursor expands `${workspaceFolder}` automatically for project-scoped configs.

**Read-Write mode (`--root`) with live browser bridge (`--bridge-port 31600`):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "${workspaceFolder}",
        "--bridge-port",
        "31600",
        "--bridge-token-env",
        "NOTEPADXX_MCP_TOKEN"
      ],
      "env": {
        "NOTEPADXX_MCP_TOKEN": "<your-64-hex-pairing-token>"
      }
    }
  }
}
```

**Read-Only mode (`--root` + `--read-only`, offline `stdio` only):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "${workspaceFolder}",
        "--read-only"
      ]
    }
  }
}
```

### D. Codex (`~/.codex/mcp.json`) & Other / Any MCP Client (VS Code, Windsurf, Cline, Zed, or custom client)

> **Config location:** Use `~/.codex/mcp.json` for Codex, or your client's standard `stdio` MCP JSON config file (VS Code, Windsurf, Cline, Zed, or custom MCP host). You can also open **Help → MCP Setup** inside Oh My NotepadXX, select the **Other / Any MCP Client** tab in **Step 3**, or copy the client-agnostic **AI Agent Shortcut** prompt at the bottom of the modal so your assistant detects your OS and client automatically.

**Read-Write mode (`--root`) with live browser bridge (`--bridge-port 31600`):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--bridge-port",
        "31600",
        "--bridge-token-env",
        "NOTEPADXX_MCP_TOKEN"
      ],
      "env": {
        "NOTEPADXX_MCP_TOKEN": "<your-64-hex-pairing-token>"
      }
    }
  }
}
```

**Read-Only mode (`--root` + `--read-only`, offline `stdio` only):**

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/notepadxx-mcp",
      "args": [
        "--root",
        "/ABS/PATH/TO/WORKSPACE",
        "--read-only"
      ]
    }
  }
}
```

> [!NOTE]
> After saving any config file, restart or reload the MCP client so it spawns `notepadxx-mcp` and discovers the server's tools, resources, and prompts. On Windows, use `notepadxx-mcp.exe` and escape backslashes (`C:\\path\\to\\...`) or use forward slashes in JSON.

---

## 3. Five Ready-to-Paste Test Prompts

Once `notepadxx` appears as connected in your AI client, paste these five prompts in order to test inspection, file reading, Excalidraw scene authoring, Mermaid conversion, and visual whiteboard verification.

> [!IMPORTANT]
> Prompts 3 and 4 write `.excalidraw` files inside `--root`, so make sure your MCP config is in **Read-Write** mode (without `--read-only`) before running them.

### Prompt 1 — List open tabs and workspace state

```text
Use the notepadxx MCP server to check my workspace info and list all currently open tabs (including their tab_id, language, dirty state, and revision). Tell me how many tools and resources the server exposes.
```

*What this exercises:* `list_tabs`, `notepadxx://workspace/info`, and `notepadxx://tabs`.

### Prompt 2 — Open and read a workspace file

```text
Use the notepadxx MCP server to open `docs/README.md` in a tab, extract its structural outline, and read lines 1 through 40. Summarize the sections you find using exact line numbers.
```

*What this exercises:* `open_tab`, `extract_outline`, and `read_buffer` (works in both `--read-only` and read-write modes).

### Prompt 3 — Create a `.excalidraw` architecture diagram from scratch

```text
Use the notepadxx MCP server to create a new Excalidraw v2 architecture diagram saved at `scratch/api-architecture.excalidraw`. Include three labeled boxes ("Browser PWA", "Cloudflare Worker", "SQLite Durable Object") connected left-to-right with bound arrows, validate the generated scene, and report the element count and any validation diagnostics.
```

*What this exercises:* `create_excalidraw_scene`, `draw_excalidraw_elements` (or Excalidraw v2 authoring + `save_tab`), and `validate_document` / `inspect_excalidraw_scene`.

### Prompt 4 — Convert Mermaid into `.excalidraw`

```text
Use the notepadxx MCP server to convert the following Mermaid flowchart into an Excalidraw v2 file saved at `scratch/mcp-flow.excalidraw`, then inspect and validate the saved scene:

flowchart LR
  Host["AI Host (Cursor / Claude)"] -->|"stdio JSON-RPC"| Server["notepadxx-mcp"]
  Server -->|"--root policy"| Disk[("Workspace Files")]
  Server -->|"validate"| Scene[".excalidraw v2"]
```

*What this exercises:* `mermaid_to_excalidraw`, `save_tab` (atomic write inside `--root`), `inspect_excalidraw_scene`, and `validate_document` (`format: "excalidraw"`).

### Prompt 5 — Open and inspect the generated `.excalidraw` file in Oh My NotepadXX whiteboard

```text
Inspect `scratch/mcp-flow.excalidraw` with `inspect_excalidraw_scene` and `validate_document` to confirm there are zero dangling arrow bindings, `locked: false` on every element, and finite coordinates. Then give me the exact file path so I can open it in the Oh My NotepadXX whiteboard.
```

To inspect the generated file visually in the **Oh My NotepadXX** whiteboard UI:

1. Start the local web app from the repository root (if not already running):
   ```bash
   pnpm run dev
   ```
2. Open `http://localhost:5173` in your browser.
3. For **live + refresh-safe browser sync** (recommended when `--bridge-port 31600` and `--bridge-token-env NOTEPADXX_MCP_TOKEN` are configured):
   - Open **Help → MCP Setup** in the Ribbon Toolbar to walk through the **4-step guided flow** (or copy the client-agnostic **Or Skip Manual Setup: Let Your AI Agent Configure It** prompt at the bottom of the modal):
     - **Step 1 (Choose Connection Mode):** Keep **Option 1 — Local MCP** (`Free · Offline · Unlimited`) active (**Option 2 — Cloud AI / Hosted MCP** stays disabled as a Stage 2 Preview).
     - **Step 2 (Set Your Local Port & Secret Token):** Confirm port `31600` and click **Generate** (or paste your 64-hex `NOTEPADXX_MCP_TOKEN`).
     - **Step 3 (Paste Config Into Your AI Client & Reload It):** Choose **Antigravity**, **Claude Desktop**, **Cursor**, **Codex**, or **Other / Any MCP Client**, paste the dynamically updated JSON into your client's config file (replacing `/path/to/your/workspace` and using the full `notepadxx-mcp` path if needed), save, and reload/restart your AI client.
     - **Step 4 (Connect & Test):** Click **Connect & Test**.
   - Once connected to `ws://127.0.0.1:31600/ws?token=...`, the Ribbon button swaps to **Local MCP**, the **Local MCP** right-side drawer opens automatically, and any tabs created, edited, or renamed (`open_tab`, `edit_buffer`, `rename_tab`, `create_excalidraw_scene`, `mermaid_to_excalidraw`, `draw_excalidraw_elements`) stream into Monaco and the live Excalidraw whiteboard immediately via `workspace/sync`.
   - **Automatic Dark/Light Theme Adaptation:** MCP-pushed `.excalidraw` scenes automatically strip any embedded `theme` field and adapt to Oh My NotepadXX's active Dark or Light mode immediately (including normalizing `#1e1e1e` dark-exported backgrounds so canvases never flash white or revert on click).
   - **Live Whiteboard Bridge Tools (`8` opt-in `--bridge-port` methods):** In addition to the `19` offline `stdio` tools, the browser bridge exposes `read_whiteboard`, `insert_whiteboard_stencil`, `mutate_whiteboard_elements`, `control_whiteboard_viewport`, `export_whiteboard`, `render_diagram`, `browse_whiteboard_marketplace` (searches local curated starters + IndexedDB items and the official Excalidraw marketplace catalog), and `install_whiteboard_library` (validates official `libraries.excalidraw.com` / `raw.githubusercontent.com/excalidraw/excalidraw-libraries` packs, persists to IndexedDB, and refreshes any open whiteboard library). Both marketplace tools work even when no whiteboard tab is mounted, and the whiteboard **Library** drawer includes an unclipped `X` close button inside the drawer header.
   - Refreshing the browser automatically reconnects using the saved IndexedDB bridge config and catches up via `workspace/sync` unless you explicitly click **Disconnect**.
4. Or open the saved file offline via **File → Open** (or `/open` in the Command Bar, or drag-and-drop `scratch/mcp-flow.excalidraw`). Because the filename ends in `.excalidraw`, Oh My NotepadXX opens it in the interactive **Excalidraw Whiteboard** pane so you can zoom, pan, move connected nodes, and export PNG/SVG.

---

## 4. Quick Smoke Command (`printf` JSON-RPC Handshake)

Before debugging an AI client, confirm `notepadxx-mcp` speaks valid newline-delimited JSON-RPC 2.0 directly from your terminal using `printf`.

Run this from the repository root:

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"smoke-test","version":"0.1.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | ./notepadxx-oxide/target/release/notepadxx-mcp --root . --read-only
```

### What success looks like

You should see **two** JSON lines on `stdout` (one for `id: 1` and one for `id: 2`, while `notifications/initialized` emits no response):

1. `{"jsonrpc":"2.0","id":1,"result":{"capabilities":{"prompts":{"listChanged":false},"resources":{"listChanged":false,"subscribe":true},"tools":{"listChanged":false}},"protocolVersion":"2024-11-05","serverInfo":{"name":"notepadxx-mcp","version":"0.1.0"}}}`
   *(Note: `serverInfo.version` reports the `notepadxx-mcp` Rust crate version `0.1.0`, which is tracked separately from the Oh My NotepadXX app release `1.4.1`.)*
2. `{"jsonrpc":"2.0","id":2,"result":{"tools":[...]}}` listing all registered tools (27 tools total: 19 offline `stdio` tools including `list_tabs`, `open_tab`, `read_buffer`, `rename_tab`, `create_excalidraw_scene`, `mermaid_to_excalidraw`, plus 8 opt-in `--bridge-port` live whiteboard tools including `browse_whiteboard_marketplace` and `install_whiteboard_library`).

To format the output cleanly if `jq` is installed, pipe the command into `| jq .`.

---

## 5. Troubleshooting

| Symptom | Likely cause | Fix |
| :--- | :--- | :--- |
| **`spawn notepadxx-mcp ENOENT` / command not found** | Client config uses a bare binary name not on the GUI app's `PATH`, or relative path | Use the full absolute path to `notepadxx-oxide/target/release/notepadxx-mcp` (or `.exe` on Windows). |
| **JSON-RPC `-32002`: `Server not initialized`** | `tools/*`, `resources/*`, or `prompts/*` was sent before `initialize` | Always send `initialize` (and `notifications/initialized`) first in manual `stdio` tests. |
| **`isError: true`: path escapes `--root`** | Requested file uses `../`, is outside `--root`, or resolves via symlink outside `--root` | Pass paths inside the configured `--root` directory, or update `--root` in your MCP client config. |
| **`isError: true`: server is in `--read-only` mode** | Mutating tool (`edit_buffer`, `save_tab`, Excalidraw write) called while `--read-only` is set | Remove `--read-only` from `args` in your client config and reload the MCP server. |
| **`isError: true`: `.git` writes are forbidden** | Attempted to save a file inside `.git/` | Save outputs outside `.git/` (such as `docs/` or `scratch/`). |
| **`isError: true`: Revision conflict (`expected_revision`)** | Buffer was modified since your last `read_buffer` / `list_tabs` | Call `read_buffer` or `list_tabs` to read the latest `revision` before retrying the mutation. |
| **JSON-RPC `-32600`: Frame exceeded `max_message_bytes`** | Single `stdin` JSON-RPC line exceeded the 16 MiB default cap | Split large edits into smaller operations or pass `--max-message-bytes <bytes>`. |
| **`.excalidraw` file shows warnings or won't render smoothly** | Invalid v2 JSON, missing `boundElements`, `NaN` coordinates, or `locked: true` | Run `validate_document` with `format: "excalidraw"` (or `inspect_excalidraw_scene`) to pinpoint and repair malformed elements. |
