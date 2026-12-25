# MCP architecture and phased roadmap for Oh My NotepadXX

> **Directory:** `docs/MCP_ARCHITECTURE_AND_ROADMAP.md`
> **Target Crate:** `notepadxx-oxide/crates/mcp` (binary: `notepadxx-mcp`)
> **Status:** Shipped (`v1.4.1`: Phase 2A offline `stdio` + Phase 2B opt-in `127.0.0.1` loopback bridge)
> **Baseline:** `notepadxx-oxide` on `main` (`v1.4.1`)

This document defines the Model Context Protocol (MCP) architecture, security model, tool catalog, and phased rollout for Oh My NotepadXX. It reconciles the earlier browser-bridge proposal with the local-first, zero-cost constraints of the `notepadxx-oxide` Rust workspace.

---

## 1. Existing MCP requirements vs. Phase 0 local-first boundary

The earlier Phase 2 browser-bridge proposal described a Node.js package named `@notepadxx/mcp` with dual transport (`stdio` and `Streamable HTTP / SSE`), a loopback WebSocket bridge on `127.0.0.1:31600`, a hosted web gateway at `/tools/notepadxx/bridge`, a browser RPC dispatcher in `src/lib/mcp-client.ts`, and peer-to-peer co-authoring over WebRTC `RTCDataChannel` and Yjs CRDTs. That design targeted 21 tools covering buffer editing, split panes, Excalidraw vector mutations, Mermaid compilation, IndexedDB backups, settings, and Web Worker macros.

The Phase 0 Design Agreement established strict engineering boundaries for the `notepadxx-oxide` workspace:

- **$0 budget and open-source only:** No paid services, commercial licenses, or hosted relay infrastructure.
- **Zero new dependencies:** Zero new external crates in `notepadxx-oxide/Cargo.lock` and zero new packages in `package.json`.
- **Zero internet dependency:** Core workflows execute 100% locally with zero outbound network calls and zero listening TCP/UDP ports.
- **Standalone Rust workspace integration:** Reuse the existing `notepadxx-core` and `notepadxx-desktop` engines rather than maintaining a separate Node.js runtime or WebSocket server.

To satisfy both sets of requirements without violating Phase 0, MCP delivery is split into three phases. **Phase 2A** builds a local-only Rust `stdio` server (`notepadxx-mcp`) directly atop `DesktopShell` and `OxideBuffer` (shipped). **Phase 2B** adds opt-in loopback WebSocket pairing and live Excalidraw whiteboard/marketplace tools (shipped in `v1.4.1`). Hosted Streamable HTTP / WebRTC pairing (**Phase 2C**) remains a future opt-in phase.

| Dimension | Earlier Browser-Bridge Proposal | Phase 2A (`notepadxx-mcp`) |
| :--- | :--- | :--- |
| Runtime | Node.js (`@notepadxx/mcp`) + Browser PWA | Pure Rust workspace crate (`crates/mcp`) |
| Primary transport | `stdio` + `Streamable HTTP / SSE` | `stdio` only (newline-delimited JSON-RPC 2.0) |
| Listening sockets | `ws://127.0.0.1:31600/ws` + remote `wss://` | None (zero listening ports) |
| External crates / packages | `@modelcontextprotocol/sdk`, `zod`, `ws` | Zero new crates (`Cargo.lock` unchanged) |
| State engine | Browser Monaco + Excalidraw + IndexedDB | `DesktopShell`, `OxideBuffer`, `git2`, `preview`, `sandbox` |
| Security boundary | 256-bit CSPRNG token + `Origin` allowlist | `--root` canonical containment, `.git/` write block, `--read-only`, `--sandbox-worker` |

---

## 2. Intended architecture

The Phase 2A MCP server lives in a dedicated workspace crate at `notepadxx-oxide/crates/mcp` and compiles the `notepadxx-mcp` binary.

### Workspace layout and dependency reuse

Adding `crates/mcp` to `[workspace.members]` in `notepadxx-oxide/Cargo.toml` keeps all dependencies inside the existing lockfile:

```text
notepadxx-oxide/
├── Cargo.toml                  # Workspace members: core, wasm, desktop, mcp
├── Cargo.lock                  # Zero new external crates added
└── crates/
    ├── core/                   # OxideBuffer, SearchEngine, extract_outline, OxideError
    ├── wasm/                   # Browser WebAssembly bindings
    ├── desktop/                # DesktopShell, git2, ipc, macros, mmap, preview, sandbox
    └── mcp/                    # Phase 2A/2B MCP server (binary: notepadxx-mcp)
        ├── Cargo.toml          # Reuses core, desktop, serde, serde_json, thiserror
        ├── src/
        │   ├── lib.rs          # Crate module exports (McpServer, WorkspacePolicy, bridge, excalidraw)
        │   ├── main.rs         # CLI flags (--root, --read-only, --journal, --bridge-port), stdio entry
        │   ├── bridge.rs       # Opt-in 127.0.0.1 loopback WebSocket bridge (RFC 6455, 256-bit token, Origin)
        │   ├── excalidraw.rs   # Offline .excalidraw v2 builder, normalizer, inspector & Mermaid converter
        │   ├── prompts.rs      # 3 MCP prompt templates
        │   ├── protocol.rs     # JSON-RPC 2.0 framing, 16 MiB cap, error codes
        │   ├── resources.rs    # 6 MCP resources and URI templates
        │   ├── security.rs     # fs::canonicalize containment, .git/ block, read-only guard
        │   ├── server.rs       # McpServer lifecycle, handshake enforcement, stdio loop
        │   └── tools.rs        # 27 MCP tool schemas (19 offline + 8 opt-in bridge) and handlers
        └── tests/
            └── mcp_stdio_integration.rs  # End-to-end stdio JSON-RPC integration tests
```

`crates/mcp/Cargo.toml` depends only on `notepadxx-core`, `notepadxx-desktop`, `serde`, `serde_json`, and `thiserror`. Transport framing uses `std::io::{BufRead, Write}`, path validation uses `std::fs::canonicalize`, and script execution delegates to `notepadxx_desktop::sandbox`. No HTTP server, TLS, or WebSocket crate is linked.

---

## 3. Application and MCP communication

`notepadxx-mcp` communicates with local AI hosts over standard OS pipes using newline-delimited JSON-RPC 2.0:

```text
AI Host (Claude Desktop / Cursor / Antigravity)
   │
   ├── stdout/stdin (newline-delimited JSON-RPC 2.0, <= 16 MiB per frame)
   ▼
notepadxx-mcp (crates/mcp)
   ├── stderr (diagnostics, startup banner, error traces)
   ├── security.rs (--root canonical containment, .git/ write block, --read-only)
   ├── DesktopShell (tabs, panes, cursors, undo/redo, config)
   │     ├── OxideBuffer (Rope text, FNV-1a hashes, SearchEngine, transactions)
   │     ├── extract_outline (tree-sitter AST + Markdown/JSON structural outlines)
   │     ├── git.rs (inspect_repository, diff_workdir_patch via git2)
   │     ├── preview.rs (HTML/Markdown/Mermaid/Excalidraw validation & summary)
   │     └── sandbox.rs + macros.rs (--sandbox-worker isolation + starter macros)
   └── FileJournalSync (--journal <path>, optional local multi-process sync)
```

### In-process engine bindings

Because `notepadxx-mcp` links `notepadxx-core` and `notepadxx-desktop` directly, tool calls execute in memory without socket serialization hops:

- **`DesktopShell` (`crates/desktop/src/shell.rs`):** Owns `TabDocument` instances, `LayoutState` split panes (`PaneId::A`, `PaneId::B`, `SplitDirection`), `SelectionSet` cursors, and atomic `save_active_tab` writes (`0o600` sibling temp file, `sync_all`, and atomic `rename`).
- **`OxideBuffer` (`crates/core/src/buffer.rs`):** Provides Rope-backed inserts, deletes, line slicing, FNV-1a dirty tracking (`compute_hash`, `mark_saved`, `is_dirty`), `format_json`, `trim_lines`, `transform_case`, `sort_lines`, and transaction undo/redo.
- **`SearchEngine` (`crates/core/src/search.rs`):** Executes plain (`aho-corasick`), multi-pattern, and regex searches with `SearchOptions` timeout and cancellation guards.
- **`extract_outline` (`crates/core/src/syntax.rs`):** Returns `OutlineResult` trees with 1-based UTF-16 `OutlinePosition` coordinates for Rust, Python, Go, C++, Java (`tree-sitter`), Markdown, and JSON.
- **`git.rs` (`crates/desktop/src/git.rs`):** Runs local `inspect_repository` (capped at `MAX_GIT_STATUS_ENTRIES = 5_000`) and `diff_workdir_patch`.
- **`preview.rs` (`crates/desktop/src/preview.rs`):** Runs `build_html_preview_document`, `render_markdown_preview`, `prepare_mermaid_source`, and `validate_and_summarize_excalidraw`.
- **`sandbox.rs` and `macros.rs` (`crates/desktop/src/sandbox.rs`, `macros.rs`):** Executes `BUILTIN_STARTER_MACROS` and user scripts via `run_script_sandboxed_with_worker` inside an isolated `--sandbox-worker` subprocess.

### Optional multi-process workspace sync (`--journal <path>`)

When invoked with `--journal <path>`, `notepadxx-mcp` attaches `FileJournalSync` and `WorkspaceSyncEngine` (`crates/desktop/src/ipc.rs`) to synchronize workspace layout and file metadata with a concurrently running `notepadxx-oxide --gui` window on the same machine. `FileJournalSync` appends and polls newline-delimited `WorkspaceSyncMessage` entries on disk without opening a socket. When an incoming sync message arrives while local MCP buffers contain unsaved edits, `WorkspaceSyncEngine::apply_incoming` returns `WorkspaceSyncOutcome::ConflictDirtyPreserved` and leaves dirty buffers untouched.

---

## 4. Tool exposure and execution

`notepadxx-mcp` exposes **27 tools** total via `tools/list` and `tools/call`: **19 offline `stdio` tools** (15 core buffer/workspace/git tools + 4 offline Excalidraw v2 / Mermaid tools) and **8 opt-in Phase 2B live browser whiteboard bridge tools** (active only when `--bridge-port <port>` is supplied). Every mutating buffer or scene tool supports an `expected_revision` integer for Optimistic Concurrency Control (OCC). Whenever a buffer changes via `rename_tab`, `edit_buffer`, `search_replace`, `undo_redo`, `transform_buffer`, `create_excalidraw_scene`, `draw_excalidraw_elements`, or `mermaid_to_excalidraw`, its monotonic revision increments. Passing a stale `expected_revision` aborts the operation with `isError: true` and returns the current revision so the client can re-read before retrying.

### Tool catalog (27 tools: 19 offline + 8 opt-in Phase 2B bridge)

| Tool name | Mutates state | Key parameters | Backing implementation |
| :--- | :--- | :--- | :--- |
| `list_tabs` | No | `include_unsaved_diff?: bool` | `DesktopShell::tabs`, `DesktopShell::layout` |
| `open_tab` | Yes (workspace state) | `path?: string`, `name?: string`, `content?: string`, `language?: string`, `pane?: "a" \| "b"` | `DesktopShell::open_file` (mmap) or `open_tab` |
| `close_tab` | Yes (workspace state) | `tab_id: string`, `force?: bool` | `DesktopShell::close_tab` (checks `is_dirty()`) |
| `switch_tab` | Yes (focus state) | `tab_id: string`, `pane?: "a" \| "b"` | `DesktopShell::switch_tab`, `focus_pane` |
| `rename_tab` | Yes (workspace state) | `tab_id: string`, `name: string`, `language?: string`, `expected_revision?: int` | `DesktopShell::rename_tab` (immutable `tab_id`, rejects `/`, `\`, `..`, NUL) |
| `split_pane` | Yes (layout state) | `layout: "single" \| "horizontal" \| "vertical"`, `secondary_tab_id?: string` | `DesktopShell::split_pane`, `close_pane`, `open_in_other_pane` |
| `read_buffer` | No | `tab_id?: string`, `start_line?: int`, `end_line?: int` | `OxideBuffer::line`, `len_lines`, `compute_hash`, `line_ending` |
| `edit_buffer` | Yes (buffer) | `tab_id?: string`, `expected_revision?: int`, `operations: [{ range?, text }]`, `description?: string` | `OxideBuffer::insert`, `delete`, `line_to_char` inside an undo transaction |
| `save_tab` | Yes (disk) | `tab_id?: string`, `path?: string` | Contained atomic sibling temp write + `DesktopShell::save_active_tab` |
| `undo_redo` | Yes (buffer) | `action: "undo" \| "redo"`, `tab_id?: string`, `steps?: int` | `OxideBuffer::undo`, `OxideBuffer::redo` |
| `search_replace` | Conditional | `query: string`, `replacement?: string`, `tab_id?: string \| "all"`, `is_regex?: bool`, `case_sensitive?: bool`, `whole_word?: bool`, `dry_run?: bool`, `expected_revision?: int` | `SearchEngine::search_plain_with_options`, `search_regex_with_options` |
| `extract_outline` | No | `tab_id?: string`, `content?: string`, `language?: string`, `file_name?: string` | `notepadxx_core::syntax::extract_outline` |
| `transform_buffer` | Yes (buffer) | `mode: "starter" \| "script" \| "trim_lines" \| "uppercase" \| "lowercase" \| "sort_lines" \| "format_json"`, `starter_id?: string`, `script_code?: string`, `tab_id?: string`, `expected_revision?: int`, `timeout_ms?: int` | `BUILTIN_STARTER_MACROS`, `OxideBuffer` built-ins, `sandbox::run_script_sandboxed_with_worker` |
| `validate_document` | No | `tab_id?: string`, `format?: "html" \| "markdown" \| "mermaid" \| "excalidraw" \| "json"` | `preview.rs` validators + `serde_json` / `format_json` check |
| `git_inspect` | No | `rel_path?: string`, `include_diff?: bool` | `git::inspect_repository`, `git::diff_workdir_patch` |
| `create_excalidraw_scene` | Yes (buffer/disk) | `path?: string`, `name?: string`, `theme?: "light" \| "dark"`, `elements?: [...]` | `excalidraw.rs` v2 scene builder + zero-freeze normalizer |
| `draw_excalidraw_elements` | Yes (buffer/disk) | `tab_id?: string`, `expected_revision?: int`, `elements: [...]`, `save?: bool` | `excalidraw.rs` shape/2-point bound arrow/group editor |
| `mermaid_to_excalidraw` | Yes (buffer/disk) | `mermaid: string`, `path?: string`, `theme?: "light" \| "dark"` | `excalidraw.rs` pure-Rust converter + `prepare_mermaid_source` |
| `inspect_excalidraw_scene` | No | `tab_id?: string`, `path?: string`, `content?: string`, `include_elements?: bool` | `excalidraw.rs` structural & zero-freeze diagnostics |
| `read_whiteboard` | No (bridge opt-in) | `includeFiles?: bool`, `includeAppState?: bool`, `selectedOnly?: bool` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `insert_whiteboard_stencil` | Yes (live canvas) | `stencilId: string`, `x?: number`, `y?: number`, `scale?: number` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `mutate_whiteboard_elements` | Yes (live canvas) | `operations: [...]`, `expectedVersion?: number`, `replace?: bool` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `control_whiteboard_viewport` | Yes (live canvas) | `action?: string`, `scrollX?: number`, `scrollY?: number`, `zoom?: number` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `export_whiteboard` | No (bridge opt-in) | `format: "png" \| "svg" \| "json" \| "excalidraw"`, `scale?: number` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `render_diagram` | Conditional (bridge opt-in) | `direction?: string`, `mermaid?: string`, `source?: string`, `applyToCanvas?: bool` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `browse_whiteboard_marketplace` | No (bridge opt-in, read-only safe) | `query?: string`, `category?: string`, `source?: "all" \| "local" \| "marketplace"`, `limit?: int` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |
| `install_whiteboard_library` | Yes (IndexedDB library) | `libraryUrl: string`, `category?: string` | `bridge.rs` -> `src/lib/mcp-client.ts` (`--bridge-port`) |

### Domain errors (`isError: true`) vs. JSON-RPC errors

Tool execution separates protocol failures from domain failures:

- **Protocol-level failures** return a JSON-RPC `error` object. Examples include invalid JSON (`-32700`), malformed request envelopes (`-32600`), unknown RPC methods (`-32601`), missing or mistyped JSON Schema parameters (`-32602`), and missing resource URIs (`-32002`).
- **Domain-level failures** return a JSON-RPC `result` containing `isError: true` and a human-readable diagnostic message in `content[0].text`. Examples include OCC `expected_revision` mismatches, `--root` escape attempts, `.git/` write blocks, `--read-only` denials, unknown `tab_id`, closing a dirty buffer without `force: true`, invalid regex syntax, and `--sandbox-worker` script timeouts. Returning `isError: true` lets the calling AI model read the reason and recover without tearing down the session.

---

## 5. Resource handling

`notepadxx-mcp` implements `resources/list`, `resources/templates/list`, and `resources/read` across four static resources and two URI templates:

| URI or template | Kind | MIME type | Contents returned |
| :--- | :--- | :--- | :--- |
| `notepadxx://workspace/info` | Static resource | `application/json` | Canonical `--root` path, `--read-only` flag, `DesktopConfig` theme, font size, layout, and supported capabilities |
| `notepadxx://tabs` | Static resource | `application/json` | Array of open `TabDocument` records (`id`, `name`, `language`, `path`, `dirty`, `revision`, `line_count`) plus active pane focus |
| `notepadxx://workspace/git` | Static resource | `application/json` | `LocalRepositoryStatus` from `git::inspect_repository` (`status`, `branch`, `head`, `changes`, `truncated`, `diagnostics`) |
| `notepadxx://macros/starters` | Static resource | `application/json` | The 5 `BUILTIN_STARTER_MACROS` templates from `macros.rs` (`id`, `name`, `description`, `tags`, `script_code`) |
| `notepadxx://buffer/{tabId}` | Resource template | `text/plain` | Full UTF-8 contents of the open buffer identified by `{tabId}` |
| `notepadxx://outline/{tabId}` | Resource template | `application/json` | Serialized `OutlineResult` tree for `{tabId}` from `extract_outline` |

When `--journal <path>` is active or a tool mutates an open buffer, the server emits `notifications/resources/updated` for the affected `notepadxx://buffer/{tabId}` and `notepadxx://tabs` URIs if the client subscribed via `resources/subscribe`.

---

## 6. Prompts

`notepadxx-mcp` exposes three reusable workflow templates through `prompts/list` and `prompts/get`:

1. **`summarize_buffer`**
   - **Arguments:** `tab_id` (required string), `focus` (optional string, e.g., `"security"`, `"api"`, `"todos"`).
   - **Behavior:** Reads `notepadxx://buffer/{tabId}` and `notepadxx://outline/{tabId}` and returns a user message instructing the model to produce a concise summary grounded in exact symbol names and line ranges.
2. **`refactor_buffer`**
   - **Arguments:** `tab_id` (required string), `goal` (required string), `preserve_api` (optional boolean, defaults to `true`).
   - **Behavior:** Returns a step-by-step prompt guiding the model to inspect `extract_outline`, read target line ranges via `read_buffer`, verify line endings, and apply changes atomically with `edit_buffer` using `expected_revision`.
3. **`explain_diagram`**
   - **Arguments:** `tab_id` (required string), `audience` (optional string, e.g., `"engineering"` or `"executive"`).
   - **Behavior:** Embeds the diagram buffer (`.mmd`, `.mermaid`, `.md`, or `.excalidraw`) alongside `validate_document` diagnostics so the model can explain nodes, edges, and validation warnings accurately.

---

## 7. Permissions and security threat model

Because an AI host invokes MCP tools programmatically, `notepadxx-mcp` enforces five mandatory security controls before touching disk or executing transformations.

| Control | Threat mitigated | Enforcement mechanism |
| :--- | :--- | :--- |
| Canonical `--root <dir>` containment | Arbitrary filesystem read/write via `../` or symlinks escaping workspace | Canonicalize `--root` once with `fs::canonicalize`; canonicalize every target path (or its nearest existing ancestor for new files) and require `starts_with(&canonical_root)` |
| `.git/` write prohibition | Remote code execution via `.git/hooks/*` or `.git/config` tampering | Inspect every path component on `save_tab` and reject any path containing `.git` (case-insensitive on Windows and macOS) |
| `--read-only` mode | Unintended buffer, workspace, or file mutations during review sessions | Reject `edit_buffer`, `save_tab`, `undo_redo`, `transform_buffer`, and non-`dry_run` `search_replace` mutations with `isError: true` |
| `16 MiB` message framing cap | Memory exhaustion (OOM DoS) from malformed or oversized `stdin` frames | Bound single-line JSON-RPC reads to `16 * 1024 * 1024` bytes (`16 MiB`) and return `-32600` (`Invalid Request`) without buffering unbounded input when a frame exceeds the limit |
| `--sandbox-worker` script isolation | Untrusted macro scripts reading host files, spawning shells, or hanging CPU | Run scripts via `sandbox::run_script_sandboxed_with_worker` with OS confinement and strict resource ceilings |

### Subprocess sandbox guarantees (`crates/desktop/src/sandbox.rs`)

When `transform_buffer` executes a script, `sandbox.rs` spawns the sibling binary with `--sandbox-worker` and applies OS-level confinement before reading the script payload:

- **Linux:** Calls `prctl(PR_SET_NO_NEW_PRIVS, 1)` followed by a `seccomp-bpf` syscall filter (`PR_SET_SECCOMP`, `SECCOMP_MODE_FILTER`) that permits only memory, futex, signal, clock, and pipe I/O syscalls and fails all other syscalls with `EPERM`.
- **OpenBSD:** Calls `pledge("stdio", NULL)` to block filesystem, network, and `exec` syscalls.
- **macOS and Windows:** Runs inside an isolated child process with no inherited workspace file handles and explicit execution caps.
- **Resource bounds:** Enforces `DEFAULT_SCRIPT_TIMEOUT_MS = 5_000` ms watchdog termination, `MAX_REPEAT_COUNT = 10_000`, `MAX_SCRIPT_NESTING_DEPTH = 16`, `MAX_TOTAL_SCRIPT_OPS = 50_000`, `MAX_SCRIPT_OUTPUT_BYTES = 64 MiB`, and `MAX_WORKER_IPC_BYTES = 128 MiB`.

---

## 8. Local vs. remote communication and offline-first guarantee

Phase 2A preserves the offline-first guarantee of `notepadxx-oxide` and the browser PWA:

- **Zero listening sockets by default:** Unless `--bridge-port <port>` is explicitly passed, `notepadxx-mcp` never calls `TcpListener::bind` or `UdpSocket::bind`. Only the parent AI host that spawned the subprocess can talk to its `stdin` and `stdout` pipes. When `--bridge-port <port>` is opted in, the listener binds strictly to `127.0.0.1:<port>`, requires a 256-bit OS CSPRNG pairing token and allowlisted `Origin` header, and prints connection info only to `stderr`.
- **Zero remote dependencies:** All outline parsing (`tree-sitter`), JSON/Markdown/Mermaid validation (`preview.rs`), text search (`SearchEngine`), and repository inspection (`git2`) execute offline against local files and memory.
- **No git network remotes:** `git_inspect` uses `inspect_repository` and `diff_workdir_patch` only. Fetch, push, pull, and credential helpers are never exposed.
- **Zero telemetry:** No usage analytics, crash uploads, or external update checks occur during an MCP session.

---

## 9. Error handling and testing strategy

### JSON-RPC 2.0 and MCP error mapping

| Code | Constant | Trigger condition |
| :--- | :--- | :--- |
| `-32700` | Parse error | Invalid UTF-8 or malformed JSON line |
| `-32600` | Invalid request | Missing `jsonrpc: "2.0"`, missing `method`, non-object request payload, or `stdin` frame exceeding `16 MiB` |
| `-32601` | Method not found | Unsupported JSON-RPC method name |
| `-32602` | Invalid params | Malformed `initialize`, `tools/call`, `resources/read`, or `prompts/get` parameters, or unknown tool/prompt name |
| `-32603` | Internal error | Unexpected panic recovery or internal I/O serialization failure |
| `-32002` | Resource not found | Unrecognized `notepadxx://` URI or missing `tabId` in `resources/read` |

### Verification and test matrix

Testing for `notepadxx-oxide/crates/mcp` covers three layers:

1. **Crate unit tests (`cargo test -p notepadxx-mcp`):**
   - JSON-RPC framing parser tests verifying valid requests, malformed JSON (`-32700`), and rejection of lines larger than `16 MiB`.
   - Path containment tests covering `../` traversal, symlink targets pointing outside `--root`, missing parent creation inside `--root`, and `.git/hooks/pre-commit` / `.GIT/config` write rejection.
   - OCC revision conflict tests that verify stale `expected_revision` values reject edits without modifying `OxideBuffer`.
   - `--read-only` tests confirming all mutating tools return `isError: true` while inspection tools succeed.
2. **Subprocess `stdio` integration tests:**
   - Spawn `target/debug/notepadxx-mcp --root <temp_dir>` via `std::process::Command` with piped `stdin`, `stdout`, and `stderr`.
   - Verify the full lifecycle: `initialize`, `notifications/initialized`, `tools/list` (asserting all 27 tools: 19 offline + 8 opt-in bridge), `resources/list`, `prompts/list`, `open_tab`, `read_buffer`, `rename_tab`, `edit_buffer`, `save_tab`, `git_inspect`, `transform_buffer`, Excalidraw scene/Mermaid round-trips, `--bridge-port` opt-in / `--read-only` / inactive-bridge checks, and clean exit on `stdin` EOF.
   - Assert zero bytes of diagnostic logging leak onto `stdout`.
3. **Cross-platform CI matrix (`ci-oxide.yml`):**
   - Run unit and `stdio` integration tests on `ubuntu-latest`, `macos-latest`, and `windows-latest` to catch OS differences in `fs::canonicalize` (such as Windows `\\?\` extended paths and case-insensitive `.git` checks), line endings (`CRLF` vs. `LF`), and `--sandbox-worker` subprocess resolution.

---

## 10. Phased MCP roadmap

The MCP ecosystem expands across three strictly ordered phases so each phase delivers usable functionality without blocking on later network layers:

```text
Phase 2A (Shipped + Excalidraw)     Phase 2B (Shipped in v1.4.1)        Phase 2C (Scoped / Approval Gate)
notepadxx-mcp (Rust stdio)  ─────▶  Loopback PWA Bridge         ─────▶  Hosted Cloudflare MCP & P2P
• Local stdin/stdout JSON-RPC       • --bridge-port 31600 (127.0.0.1)   • Streamable HTTP / createMcpHandler
• 19 offline tools (incl. .excalidraw) • 8 live whiteboard tools (27 total) • SQLite Durable Objects ($0 Free tier)
• 6 resources, 3 prompts            • 256-bit CSPRNG + Origin allowlist • Polar.sh MoR / quota gate (pending approval)
• Zero listening sockets by default • src/lib/mcp-client.ts pairing     • Zero-retention document policy
```

> **Related Specifications & Guides:**
> - Local setup & prompt walkthrough: [`MCP_SETUP.md`](MCP_SETUP.md)

### Phase 2A: Local `stdio` Rust server (shipped)

- Implemented `notepadxx-oxide/crates/mcp` (`notepadxx-mcp`) reusing `notepadxx-core` and `notepadxx-desktop` with zero new crates in `Cargo.lock`.
- Shipped 15 core buffer, tab (`rename_tab`), search, outline, transform, validation, and local `git2` tools plus 4 offline Excalidraw v2 / Mermaid tools (19 offline tools), 6 resources/templates, and 3 prompts.
- Enforces `--root` canonical containment, `.git/` write prohibition, `--read-only` mode, `16 MiB` frame limits, and `--sandbox-worker` script confinement.
- Supports optional local multi-process sync via `--journal <path>` and `FileJournalSync`.

### Phase 2B: Authenticated `127.0.0.1` loopback bridge (shipped in `v1.4.1`)

- Ships an opt-in `--bridge-port 31600` mode (bound strictly to `127.0.0.1`) so `notepadxx-mcp` pairs with a live browser PWA tab running `src/lib/mcp-client.ts`.
- Requires a `256-bit` CSPRNG authentication token stored in IndexedDB (`--bridge-token-env NOTEPADXX_MCP_TOKEN`) and strict `Origin` header validation (`http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`, and installed PWA origin).
- Unlocks 8 browser-native canvas and marketplace tools: `read_whiteboard`, `insert_whiteboard_stencil`, `mutate_whiteboard_elements`, `control_whiteboard_viewport`, `export_whiteboard`, `render_diagram`, `browse_whiteboard_marketplace`, and `install_whiteboard_library`.

#### Excalidraw drawing and generation TDL (Task 32)

Excalidraw diagram authoring splits into an offline `stdio` track inside `notepadxx-mcp` and an opt-in live canvas track over the `127.0.0.1` loopback bridge:

1. **Headless `.excalidraw` v2 scene generation and drawing (offline `stdio`, zero listening ports):**
   - Create and edit `.excalidraw` v2 JSON scenes directly inside `--root`, obeying `--read-only`, `.git/` write blocks, and `expected_revision` OCC.
   - Author primitive shapes (`rectangle`, `ellipse`, `diamond`, `text`, `line`), bind 2-point dynamic arrows via `startBinding` / `endBinding` and `boundElements`, and assign groups and styles (`strokeColor`, `backgroundColor`, `fillStyle`, `strokeWidth`, `roughness`, `opacity`).
   - Run zero-freeze normalization before write: enforce `locked: false`, finite numeric coordinates/dimensions/angles (`angle`), unique valid element IDs, and consistent arrow binding references.
   - Convert Mermaid source into `.excalidraw` v2 element graphs and persist scenes atomically via `save_tab` followed by `validate_document` (`preview.rs` Excalidraw validator).
2. **Live canvas mutation and export (opt-in `ws://127.0.0.1:31600/ws` bridge):**
   - Authenticate browser pairing with the 256-bit CSPRNG token and strict `Origin` header check before dispatching canvas RPCs to `src/lib/mcp-client.ts`.
   - Expose `read_whiteboard` (scene elements, selection, viewport, and `appState` summary), `insert_whiteboard_stencil` (curated library items), `mutate_whiteboard_elements` (atomic create/update/delete/group mutations), `control_whiteboard_viewport` (pan, zoom, scroll-to-content), `export_whiteboard` (`PNG`, `SVG`, or `.excalidraw` JSON), `render_diagram` (bi-directional Mermaid and Excalidraw conversion), `browse_whiteboard_marketplace` (local + official marketplace catalog search, read-only safe), and `install_whiteboard_library` (validated `.excalidrawlib` install into IndexedDB).

### Phase 2C: Hosted Streamable HTTP and WebRTC pairing (future opt-in)

- Support `Streamable HTTP / SSE` (`GET /mcp/sse`, `POST /mcp/messages`) for remote CLI agents connecting to a hosted web instance (`/tools/notepadxx`), using ephemeral session pairing keys with zero server-side document retention.
- Pair with zero-server WebRTC `RTCDataChannel` and Yjs CRDT synchronization (`Y.Doc`, `Y.Text`, `Y.Map`, `y-indexeddb`) so local and browser peers can co-author using air-gapped QR/Base64 SDP exchange or optional local LAN discovery.

#### Hosted Cloudflare MCP and usage limits TDL (Task 33)

The hosted remote MCP track runs on Cloudflare MCP services (Cloudflare Workers and Agents SDK MCP Server) starting on the Cloudflare Free standard tier, with the Cloudflare deployment owner managing all Cloudflare architecture, Durable Objects/KV state, and deployments:

1. **Per-user call metering and paid quota upgrade:** Enforce per-user MCP tool-call counters and rolling window caps (modeled on ChatGPT / Claude MCP usage limits). Free-tier users receive a capped number of hosted MCP calls per window and receive a clear rate-limit and upgrade response at the cap; paid-plan users unlock extended or full hosted quota.
2. **Strict isolation from the local free app:** Keep the core Oh My NotepadXX web app, native `notepadxx-oxide` desktop app, and local `stdio` `notepadxx-mcp` binary 100% free, open-source, offline-first, and unlimited locally. Auth, billing, and quota checks live exclusively on the opt-in hosted Cloudflare MCP endpoint.
3. **Approval gate:** Obtain explicit operator approval for the billing provider, quota thresholds, and scoped exception to the `$0 / Free Tier only` invariant before implementing paid billing integration.

---

## 11. Client configuration examples

Each configuration below launches `notepadxx-mcp` confined to a specific workspace directory via `--root` (replace `notepadxx-mcp` with the full absolute binary path for GUI clients). Add `--bridge-port 31600 --bridge-token-env NOTEPADXX_MCP_TOKEN` and `env` for live browser whiteboard pairing (see [`MCP_SETUP.md`](MCP_SETUP.md)), or append `--read-only` for inspection-only sessions.

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "notepadxx-mcp",
      "args": [
        "--root",
        "/path/to/your/workspace"
      ]
    }
  }
}
```

### Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "notepadxx-mcp",
      "args": [
        "--root",
        "${workspaceFolder}"
      ]
    }
  }
}
```

### Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "notepadxx": {
      "command": "notepadxx-mcp",
      "args": [
        "--root",
        "/path/to/your/workspace",
        "--read-only"
      ]
    }
  }
}
```
