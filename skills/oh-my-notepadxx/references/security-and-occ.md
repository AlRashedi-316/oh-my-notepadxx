# Security Model & Optimistic Concurrency Control (OCC)

All security invariants below are enforced in Rust inside `notepadxx-oxide/crates/mcp/src/` (`security.rs`, `bridge.rs`, `server.rs`, and `main.rs`).

## 1. `--root` Filesystem Containment Jail

- `WorkspacePolicy::new` canonicalizes `--root` with `fs::canonicalize` and verifies it is a directory.
- Every read (`resolve_read_path`) and write (`resolve_write_path`) walks path segments logically, canonicalizing each existing prefix via `fs::canonicalize`.
- **Blocked:**
  - Parent traversal (`..`) escaping `canonical_root`
  - Dot/parent segments after nonexistent directories
  - Symlinks targeting files or directories outside `canonical_root`
  - Empty paths, whitespace-only paths, and paths containing NUL bytes (`\0`)
  - Partial/malformed root prefixes
- Violation returns `SecurityError::OutsideWorkspace` (`Path escapes workspace root: ...`) or `InvalidPath`.

## 2. `.git/` Write Ban

- Any write path containing a segment matching `.git` (case-insensitive, with trailing spaces/dots trimmed) is rejected before touching disk (`SecurityError::GitDirectoryBlocked`: `Writes into '.git' are prohibited: ...`).
- Applies to both logical path segments and canonicalized symlink targets.
- Read-only Git inspection remains available through `git_inspect` and `notepadxx://workspace/git` (via local `git2`, zero network calls).

## 3. `--read-only` Mode

When `--read-only` is passed:
- All disk write resolutions fail with `SecurityError::ReadOnlyMode` (`Operation denied in --read-only mode`).
- Denied tools:
  - Offline mutations: `rename_tab`, `edit_buffer`, `save_tab`, `undo_redo`, `transform_buffer`, `create_excalidraw_scene`, `draw_excalidraw_elements`, `mermaid_to_excalidraw`, and `search_replace` when performing replacements (`dry_run: false`).
  - Bridge mutations: `insert_whiteboard_stencil`, `mutate_whiteboard_elements`, `control_whiteboard_viewport`, `install_whiteboard_library`, and `render_diagram` when `insertIntoScene: true` or `applyToCanvas: true`.
- Allowed tools include `list_tabs`, `open_tab`, `close_tab`, `switch_tab`, `split_pane`, `read_buffer`, `extract_outline`, `validate_document`, `git_inspect`, `inspect_excalidraw_scene`, `search_replace` (read-only / `dry_run: true`), `read_whiteboard`, `export_whiteboard`, and **`browse_whiteboard_marketplace`**.

## 4. `expected_revision` OCC Loop

Every open tab has a monotonically increasing integer `revision` tracked by `McpServer`:

```text
list_tabs / open_tab / read_buffer   ──►  capture current `revision`
                                                 │
edit_buffer / rename_tab / undo_redo /           │
transform_buffer / search_replace /              ▼
draw_excalidraw_elements /             pass `expected_revision`
mermaid_to_excalidraw                            │
                                                 ├── match  ──► apply atomically & bump revision
                                                 └── stale  ──► error: "Revision conflict for tab '<id>': expected <exp>, current <cur>"
                                                                (no mutation performed; re-read & retry)
```

Using `expected_revision` on every mutation prevents silent clobbering across parallel agents or concurrent human edits.

## 5. Loopback WebSocket Bridge Hardening (`bridge.rs`)

When `--bridge-port <port>` is enabled:
- **Strictly `127.0.0.1`:** `validate_loopback_addr` rejects `0.0.0.0`, `::`, `::1`, and any non-loopback IPv4/IPv6 address.
- **256-bit Pairing Token:** Either generated via OS CSPRNG (`/dev/urandom` on Unix, `BCryptGenRandom` on Windows) or supplied as an exact 64-character ASCII hex string (`--bridge-token-env <VAR>` recommended). Verified using **constant-time comparison** (`constant_time_eq` with `std::hint::black_box`) via `?token=`, `Authorization: Bearer`, or `X-MCP-Token`.
- **Strict `Origin` & `Host` Checks:**
  - Missing, invalid, or duplicate `Origin` headers → HTTP `403 Forbidden`.
  - Default allowlist: `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173`, `http://127.0.0.1:4173`, `https://ohnotepadxx.alrashedi.cc`, `https://ohnotepad.alrashedi.cc`.
  - Duplicate `Host` headers → HTTP `403 Forbidden`.
- **Slowloris & Resource Limits:**
  - `DEFAULT_HANDSHAKE_DEADLINE`: 5 seconds total wall-clock per upgrade handshake (250 ms poll slices).
  - `MAX_HTTP_HEADER_BYTES`: 16 KiB.
  - `MAX_CONCURRENT_UPGRADES`: 8; `MAX_BRIDGE_CLIENTS`: 8.
  - `BRIDGE_PUSH_WRITE_TIMEOUT`: 2 seconds so a slow browser tab never blocks `stdio`.
  - `DEFAULT_MAX_WS_FRAME_BYTES` / `DEFAULT_MAX_MESSAGE_BYTES`: 16 MiB (`16777216` bytes).
  - RFC 6455 client frame masking required; binary frames rejected; fragmented UTF-8 text messages supported within size cap.

## 6. `--sandbox-worker` Script Isolation

When `transform_buffer` is called with `mode: "script"`, `notepadxx-mcp` re-executes itself with `--sandbox-worker` as its first argument (`notepadxx_desktop::sandbox::run_worker_stdio()`). Script execution runs in that isolated subprocess with a bounded timeout (`DEFAULT_SCRIPT_TIMEOUT_MS`, overridable via `timeout_ms`) rather than in the main MCP server process.
