# Oh My NotepadXX MCP Tool, Resource & Prompt Reference

Complete reference for `notepadxx-mcp` (derived directly from `notepadxx-oxide/crates/mcp/src/`). Total surface: **27 tools** (**19 offline `stdio`** + **8 opt-in loopback bridge**), **4 static resources**, **2 resource templates**, and **3 prompt templates**.

---

## 1. Offline `stdio` Tools (19)

| # | Tool | `--read-only` | Required Params | Optional Params | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `list_tabs` | Allowed | — | `include_unsaved_diff` (bool, default `false`) | List open editor tabs, active pane layout, dirty status, and OCC revisions. |
| 2 | `open_tab` | Allowed | — | `path`, `name`, `content`, `language`, `pane` (`"a"` \| `"b"`) | Open a workspace file (via `mmap`) or create an in-memory tab in the specified pane. |
| 3 | `close_tab` | Allowed | `tab_id` | `force` (bool, default `false`) | Close an open tab, refusing dirty buffers unless `force` is `true`. |
| 4 | `switch_tab` | Allowed | `tab_id` | `pane` (`"a"` \| `"b"`) | Focus a tab in the active or specified editor pane (pane `"b"` requires `split_pane` first). |
| 5 | `rename_tab` | **Denied** | `tab_id`, `name` | `language`, `expected_revision` (int ≥ 0) | Rename an open tab (`tab_id` stays immutable) and optionally update its language. Rejects empty names or `/`, `\`, `..`, NUL. |
| 6 | `split_pane` | Allowed | `layout` (`"single"` \| `"horizontal"` \| `"vertical"`) | `secondary_tab_id` | Configure single, horizontal, or vertical split pane layout. |
| 7 | `read_buffer` | Allowed | — | `tab_id`, `start_line` (int ≥ 1), `end_line` (int ≥ 1) | Read a 1-based inclusive line slice (or full buffer) without copying the full Rope. |
| 8 | `edit_buffer` | **Denied** | `operations` (array, min 1) | `tab_id`, `expected_revision` (int ≥ 0), `description` | Apply non-overlapping 1-based line/column edits atomically with OCC revision checks. Each item has `text` and optional `range: { start_line, start_column, end_line, end_column }`. |
| 9 | `save_tab` | **Denied** | — | `tab_id`, `path` | Atomically write a tab buffer to disk within `--root` (blocking `.git/` writes). |
| 10 | `undo_redo` | **Denied** | `action` (`"undo"` \| `"redo"`) | `tab_id`, `steps` (int ≥ 1, default `1`), `expected_revision` | Undo or redo one or more transactions in a tab buffer. |
| 11 | `search_replace` | **Conditional** (allowed if no `replacement` or `dry_run: true`; **Denied** when replacing) | `query` | `replacement`, `tab_id`, `is_regex`, `case_sensitive`, `whole_word`, `dry_run`, `max_matches` (1..10000), `timeout_ms`, `expected_revision` | Search or replace across one tab or all tabs. Default timeout: `2000` ms, max matches: `10000`. |
| 12 | `extract_outline` | Allowed | — | `tab_id`, `content`, `language`, `file_name` | Extract structural or Tree-sitter AST symbol outline for a tab or inline content. |
| 13 | `transform_buffer` | **Denied** | `mode` (`"starter"` \| `"script"` \| `"trim_lines"` \| `"uppercase"` \| `"lowercase"` \| `"sort_lines"` \| `"format_json"`) | `starter_id`, `script_code`, `tab_id`, `expected_revision`, `timeout_ms` | Transform a buffer using built-in ops or a sandboxed `--sandbox-worker` script. |
| 14 | `validate_document` | Allowed | — | `tab_id`, `format` (`"html"` \| `"markdown"` \| `"mermaid"` \| `"excalidraw"` \| `"json"`) | Validate HTML, Markdown, Mermaid, Excalidraw, or JSON documents and return diagnostics. |
| 15 | `git_inspect` | Allowed | — | `rel_path`, `include_diff` (bool, default `false`) | Inspect local Git repository status and optional workdir diff (truncated at 256 KiB). |
| 16 | `create_excalidraw_scene` | **Denied** | — | `path`, `name`, `source`, `theme` (`"light"` \| `"dark"`), `view_background_color`, `elements`, `save`, `pretty` (default `true`), `pane` | Create a zero-freeze Excalidraw v2 scene in a new tab and optionally save atomically to disk. **Omit `theme` for Oh My NotepadXX.** |
| 17 | `draw_excalidraw_elements` | **Denied** | — | `tab_id`, `expected_revision`, `mode` (`"append"` \| `"upsert"` \| `"replace"`, default `"append"`), `elements`, `delete_ids`, `group_element_ids`, `group_id`, `path`, `save`, `pretty` | Append, upsert, replace, group, or delete shapes, text, lines, and bound 2-point arrows in an Excalidraw v2 tab with OCC and zero-freeze normalization. |
| 18 | `mermaid_to_excalidraw` | **Denied** | — | `mermaid`, `source_tab_id`, `source_path`, `target_tab_id`, `expected_revision`, `path`, `name`, `save`, `theme`, `font_size` (≥ 6), `vertical_spacing` (≥ 0), `pretty`, `pane` | Convert Mermaid `flowchart`/`graph` or `sequenceDiagram` into a zero-freeze Excalidraw v2 scene. **Omit `theme` for Oh My NotepadXX.** |
| 19 | `inspect_excalidraw_scene` | Allowed | — | `tab_id`, `path`, `content`, `include_elements` (default `true`), `include_deleted` (default `false`) | Inspect and validate an Excalidraw v2 scene returning metrics, bounds, groups, and zero-freeze diagnostics. |

---

## 2. Opt-In Loopback Bridge Tools (8)

Require `--bridge-port <port>` (default `31600`) and a connected Oh My NotepadXX browser session. When the bridge is not active, calling these tools returns `isError: true` with instructions to restart with `--bridge-port 31600`.

| # | Tool | `--read-only` | Required Params | Optional Params | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 20 | `read_whiteboard` | Allowed | — | `includeFiles`, `includeAppState`, `selectedOnly` | Read live browser Excalidraw scene elements, selection, viewport, and `appState` summary. |
| 21 | `insert_whiteboard_stencil` | **Denied** | `stencilId` | `x`, `y`, `scale`, `groupIds`, `label` | Insert a curated stencil or installed library item into the live whiteboard. |
| 22 | `mutate_whiteboard_elements` | **Denied** | `operations` (array) | `expectedVersion`, `replace` | Atomically create, update, delete, or group elements on the live whiteboard. |
| 23 | `control_whiteboard_viewport` | **Denied** | — | `action` (`"pan"` \| `"zoom"` \| `"scroll_to_content"` \| `"scrollToContent"` \| `"reset"`), `zoom`, `scrollX`, `scrollY`, `scrollToContent`, `elementIds` | Pan, zoom, reset, or scroll-to-content on the live whiteboard. |
| 24 | `export_whiteboard` | Allowed | `format` (`"png"` \| `"svg"` \| `"json"` \| `"excalidraw"`) | `scale`, `exportBackground`, `embedScene`, `withBackground`, `darkMode`, `selectedOnly` | Export the live whiteboard scene. |
| 25 | `render_diagram` | **Conditional** (**Denied** if `insertIntoScene: true` or `applyToCanvas: true`; Allowed otherwise) | — | `direction` (`"mermaid_to_excalidraw"` \| `"excalidraw_to_mermaid"`), `source`, `mermaid`, `elements`, `useCurrentScene`, `insertIntoScene`, `applyToCanvas`, `fontSize` | Bi-directional Mermaid ↔ Excalidraw conversion on the live whiteboard. |
| 26 | `browse_whiteboard_marketplace` | **Allowed** | — | `query`, `category`, `source` (`"all"` \| `"local"` \| `"marketplace"`, default `"all"`), `limit` (1..50, default `20`) | Browse local curated starters + IndexedDB packs and the official Excalidraw marketplace catalog (`ready: true` vs `ready: false`). Works even with no whiteboard tab mounted. |
| 27 | `install_whiteboard_library` | **Denied** | `libraryUrl` | `category` | Install an official `.excalidrawlib` pack into IndexedDB and refresh any open whiteboard library. |

---

## 3. Resources (4) & URI Templates (2)

### Static Resources

| URI | MIME Type | Description |
| :--- | :--- | :--- |
| `notepadxx://workspace/info` | `application/json` | Canonical workspace root, `read_only`, `max_message_bytes`, `DesktopConfig`, and server capabilities (tool/resource/prompt counts, `bridge_active`, `bridge_port`). |
| `notepadxx://tabs` | `application/json` | Open tabs, dirty state, OCC revisions, line counts, and active pane layout. |
| `notepadxx://workspace/git` | `application/json` | Local Git repository status from `git2` without network access. |
| `notepadxx://macros/starters` | `application/json` | Built-in starter macro templates from `notepadxx-desktop`. |

### Parameterized URI Templates

| URI Template | MIME Type | Description |
| :--- | :--- | :--- |
| `notepadxx://buffer/{tabId}` | `text/plain` | Full UTF-8 text contents of an open editor buffer. |
| `notepadxx://outline/{tabId}` | `application/json` | Structural or Tree-sitter AST symbol outline for an open tab. |

Missing resources or unknown tab IDs return JSON-RPC error code `-32002` (`RESOURCE_NOT_FOUND`).

---

## 4. Prompt Templates (3)

| Name | Required Arguments | Optional Arguments | Description |
| :--- | :--- | :--- | :--- |
| `summarize_buffer` | `tab_id` | `focus` | Summarize an open buffer grounded in exact symbol names and 1-based line ranges. |
| `refactor_buffer` | `tab_id`, `goal` | `preserve_api` (bool, default `true`) | Guided atomic refactoring workflow: `extract_outline` → `read_buffer` → `edit_buffer` with `expected_revision` → verify. |
| `explain_diagram` | `tab_id` | `audience` (default `"engineering"`) | Explain a Mermaid, Markdown, or Excalidraw diagram alongside `validate_document` diagnostics. |

---

## 5. Concise JSON Call Examples

**Atomic OCC edit (`edit_buffer`):**

```json
{
  "name": "edit_buffer",
  "arguments": {
    "tab_id": "tab-1",
    "expected_revision": 3,
    "description": "Update greeting",
    "operations": [
      {
        "range": { "start_line": 2, "start_column": 1, "end_line": 2, "end_column": 18 },
        "text": "println!(\"hello\");"
      }
    ]
  }
}
```

**Mermaid → `.excalidraw` (omitting `theme` for automatic Dark/Light adaptation):**

```json
{
  "name": "mermaid_to_excalidraw",
  "arguments": {
    "mermaid": "flowchart LR\n  A[\"Client\"] --> B[\"Worker\"] --> C[(\"D1\")]",
    "path": "scratch/arch.excalidraw",
    "save": true
  }
}
```

**Marketplace browse & install:**

```json
{
  "name": "browse_whiteboard_marketplace",
  "arguments": { "query": "aws", "source": "all", "limit": 10 }
}
```

```json
{
  "name": "install_whiteboard_library",
  "arguments": {
    "libraryUrl": "https://libraries.excalidraw.com/libraries/your-org/pack.excalidrawlib",
    "category": "cloud"
  }
}
```
