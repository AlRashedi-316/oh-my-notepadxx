# Changelog

All notable changes to **NotepadXX (Oh My NotepadXX)** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [Unreleased]

---

## [1.4.1] - 2026-12-19

### Added
- **4-Step Local MCP Setup & Website Guide Link**:
  - Upgraded `src/components/McpSetupModal.tsx` with a 4-step guided flow, 5 client config tabs (Antigravity, Claude Desktop with OS paths, Cursor, Codex, and Other / Any MCP Client), a client-agnostic AI Agent Setup Prompt, and a direct `Full Setup Guide` link to `https://ohnotepadocs.alrashedi.cc/#mcp-setup`.
  - Enabled `MCP_SETUP_ENABLED = true` in `src/lib/constants.ts`, swapped the Help ribbon button to `Local MCP` when connected, and added the right-side `LocalMcpDrawer` with `cloudSidebarSlot` reserved for future Cloud AI integration.
- **Live + Refresh-Safe Local MCP Sync (`27` Tools)**:
  - Added `rename_tab`, static pairing token flags (`--bridge-token` / `--bridge-token-env`), multi-client split-socket `workspace/sync`, and `browse_whiteboard_marketplace` + `install_whiteboard_library` bridge handlers.
  - Added an Agent Skill package in `skills/oh-my-notepadxx/` and completed the Stage 1 local MCP bridge security audit (`F-01`..`F-07`).

### Changed
- Synced `/help mcp` (`src/help/topics.ts`, `src/help/topic-index.ts`) and `docs/MCP_SETUP.md` with the 4-step setup and `27` tools.
- Bumped application version metadata to `1.4.1` (`2026-12-19`) across `package.json`, `src/lib/version.ts`, `public/version.json`, `public/optional-assets.json`, and `src/lib/patch-notes.ts`.

### Fixed
- Fixed Excalidraw Library drawer `X` close button clipping and click-capture handling.
- Fixed MCP `.excalidraw` Dark/Light theme adaptation so canvases match the active editor theme with no white flash.
- Fixed Windows Winsock `HTTP 503` TCP reset behavior in `notepadxx-oxide/crates/mcp/src/bridge.rs`.

---

## [1.4.0] - 2026-12-17

### Added
- **Active Rust/WASM Engine & Native Oxide Foundation (`notepadxx-oxide`)**:
  - Wired lazy-loaded Rust/WASM (`notepadxx_wasm`) via `src/lib/oxide-wasm.ts` into `src/workers/rope-buffer.worker.ts` (BMP fast path with non-BMP UTF-16 fallback) and `src/lib/outline.worker.ts` (Markdown and JSON outlines with JS fallback).
  - Added native `notepadxx-oxide` interactive GUI (`--gui [path...]` via `winit 0.30` + `softbuffer 0.4`) and the local `stdio` MCP server crate `notepadxx-oxide/crates/mcp` (`notepadxx-mcp`) with 14 tools, 6 resources/templates, 3 prompts, OCC `expected_revision` checks, and `--root` containment.
- **MCP (Coming Soon) Help Guide & Ribbon Entry**:
  - Added the `mcp` Help/Man topic in `src/help/topic-index.ts` and `src/help/topics.ts` documenting local AI tool integration and upcoming setup workflows.
  - Added a disabled Help ribbon `MCP Setup (Soon)` button in `src/components/RibbonToolbar.tsx` (`MCP_SETUP_ENABLED` flag in `src/lib/constants.ts`) wired to lazy-loaded `src/components/McpSetupModal.tsx` with step-by-step device instructions and a copyable AI agent setup prompt.
- **Cross-Platform Rust, WASM & PWA CI Hardening**:
  - Upgraded `.github/workflows/ci-oxide.yml` with a 3-OS matrix (Ubuntu, macOS, Windows), `cargo audit` (`rust-audit` job), WASM build/test checks, and release binary artifact uploads.

### Changed
- **Update Checker Diagnostics & Release Metadata**:
  - Hardened `checkRemoteVersion` in `src/lib/update-checker.ts` with `credentials: 'same-origin'` and `redirect: 'manual'`, surfacing `AUTH_REQUIRED` on `opaqueredirect` / 3xx / 401 / 403 responses and `UNEXPECTED_HTML_RESPONSE` when `text/html` is returned instead of JSON.
  - Bumped application version metadata to `1.4.0` (`2026-12-17`) across `package.json`, `src/lib/version.ts`, `public/version.json`, `public/optional-assets.json`, and `src/lib/patch-notes.ts`.

### Fixed
- **Oxide Core, Sandbox & Preview Sanitization Hardening**:
  - Removed unsound `DontNeed` usage in `MmapUtf8Chunks`, enforced `apply_os_sandbox()` prior to `stdin`/JSON parsing, added nested `repeat()` caps, cached `is_dirty()` in `O(1)`, hardened HTML/SVG/CSS sanitization in `preview.rs`, and fixed `%ZZ` path traversal and `:443` port handling in `parity.rs`.

---

## [1.3.1] - 2026-11-25

### Added
- **In-App "What's New" Release Notes (`PatchNotesModal`) (Task 24)**:
  - Added `src/lib/patch-notes.ts` and lazy-loaded `src/components/PatchNotesModal.tsx` with plain-English `v1.3.1` highlight cards, collapsible `Earlier Highlights` (`v1.2`, `v1.1`, `v1.0`), `LAST_SEEN_VERSION_KEY` auto-open tracking, and `PATCH_NOTES_MUTED_KEY` opt-out toggle.
  - Added `/whatsnew` (aliases `/whats-new`, `/changelog`, `/patchnotes`) in `src/lib/commands.ts` and `src/hooks/useCommandMap.ts`, a `"What's New"` button in the Help ribbon tab (`src/components/RibbonToolbar.tsx`), and a `"What's New"` link in `src/components/AboutModal.tsx`.

### Fixed
- **PWA Cache Lifecycle & TOCTOU Orphan Cache Resurrection (Task 23)**:
  - Updated `openCacheSnapshot` and stale-cache filtering in `src/lib/offline-manager.ts` to stop reopening `orphan` precache buckets during inspection and retirement (`tests/e2e/pwa-lifecycle.spec.ts:245`, GitHub Actions `CI` Run `45175460886`).
  - Switched readiness checks in `src/lib/pwa-worker-source.ts` (`L88`) from per-asset `cache.match` calls to a single-IPC `cache.keys()` pass, with unit coverage in `tests/unit/lib/offline-manager.test.ts` and `tests/unit/lib/pwa-lifecycle.test.ts`.
- **Anchored Locale Precache Filter (Task 23)**:
  - Anchored the locale bundle regex in `vite.config.ts` (`L52`, `L77`, `L166`) and `tests/e2e/offline-acceptance.spec.ts` (`L48`) so non-locale chunks such as `HtmlPreview-DW-WWAVT.js` remain precached (`tests/e2e/offline-acceptance.spec.ts:286`), with unit coverage in `tests/unit/pwa/locale-precache-filter.test.ts`.

---

## [1.3.0] - 2026-11-23

### Added
- **Document Formatter (`Alt+Shift+F`) & Smart Language Auto-Detection (Tasks 11, 17, 18, 19)**:
  - Added `src/lib/format-document.ts` with `sonner` toast feedback, deterministic JS/TS/JSX/CSS/HTML/Python fallback formatters, `.jsonc` and lossless >53-bit JSON handling, HTML syntax validation, and Monaco `after === before` unchanged detection.
  - Added smart paste language auto-detection (`detectLanguageFromContent` in `src/lib/languages.ts`) across JS/TS/JSX, JSON, HTML, CSS, Python, SQL, XML, YAML, Mermaid, and Markdown, with manual override locking and `isFullBufferReplacement` detection in `src/hooks/useTabOperations.ts`.
  - Registered `Alt+Shift+F` (`KeyF` macOS `Option+Shift+F` support) in `src/lib/shortcuts.ts` and `src/hooks/useShortcuts.ts`, plus per-tab in-flight locking and Side-by-Side Preview Monaco model sync in `src/App.tsx`.
- **Excalidraw Touch Toolbar Undo/Redo & Mobile Layout Support (Task 22)**:
  - Added dedicated Undo/Redo toolbar buttons in `src/components/ExcalidrawWhiteboard.tsx` mirroring native Excalidraw history button disabled state via `MutationObserver` and working cleanly on mobile and desktop layouts (`tests/integration/whiteboard_undo_redo.test.tsx`, `tests/e2e/excalidraw-undo-redo.spec.ts`).
- **Parent-Shell CSP Hardening (Task 8)**:
  - Tightened parent-shell CSP in `index.html` (`object-src 'none'; base-uri 'self'; worker-src 'self' blob:;`) and edge headers in `public/_headers` (`object-src 'none'; base-uri 'self';`), guarded by `tests/unit/lib/csp-headers.test.ts`.
- **Offline Asset Integrity, 6-State Diagnostics & CI Matrix (Chunks 2–4)**:
  - Added `validateCachedResponse`, `inspectAssetGroup`, `inspectAllAssetGroups`, `repairOfflineAssets`, and `repairOfflineAssetsAndReload` in `src/lib/offline-manager.ts` verifying HTTP `200`, non-HTML MIME `content-type` (blocking HTML SPA fallback poisoning), `.wasm` (`\0asm`) and `.woff2` (`wOF2`) magic bytes, and manifest version compatibility.
  - Added 6-state asset error classification (`classifyAssetLoadError` in `src/lib/preload-helper.ts`) and one-click cache repair recovery in `src/components/ErrorBoundary.tsx`.
  - Added feature-level offline/corrupt engine diagnostic guards in `src/components/MarkdownPreview.tsx` (`mermaid-diagnostic-alert`), `src/components/ExcalidrawWhiteboard.tsx` (plus `langCode={excalidrawLang}` wiring and offline locale pack checks), and `src/lib/outline-grammars.ts` (`OutlineGrammarDiagnosticError`).
  - Added comprehensive CI offline-asset and recent-feature coverage in `tests/unit/lib/offline-asset-matrix.test.ts` (44 tests), `tests/e2e/offline-assets-ci.spec.ts` (6 tests), and `tests/e2e/recent-features-ci.spec.ts` (4 tests).
- **"Check for Updates" Architecture & In-App UI**:
  - Added static `/version.json` and Cloudflare edge headers (`no-cache, no-store, must-revalidate` on `/version.json` in `public/_headers`).
  - Added SemVer 2.0.0 parser and comparator (`parseSemver`, `compareVersions`, `isNewerVersion`, `isValidSemver`) in `src/lib/version.ts` enforcing strict `/^\d+$/` numeric version components.
  - Created offline-first update checker (`src/lib/update-checker.ts`) with offline guard (`navigator.onLine`), **7-second `AbortController` timeout** (`DEFAULT_TIMEOUT_MS = 7000`), and separate `timedOut` vs caller `signal.aborted` tracking so user cancellations report `'Aborted'`.
  - Integrated update state machine (`idle`, `checking`, `up-to-date`, `update-available`, `offline`, `error`) in `src/hooks/usePWA.ts`, `AboutModal.tsx`, and Ribbon Help tab.
- **Offline Asset Manager, Per-Group Repair & CacheStorage Optimization (Tasks 12, 16, 22)**:
  - Implemented `downloadPackage` in `src/lib/offline-manager.ts` with `ReadableStream` bounded per-asset progress reporting, HTTP 200 and stream completion checks, offline rejection, and per-bucket atomic rollback on failure or abort.
  - Added plain-English asset group descriptions, `repairAssetGroup(groupId)` per-group repair isolation, serialized `cancelDownload()` cleanup vs restarts, `verifySeqRef` close/reopen guards, and CacheStorage snapshot deduplication (`openCacheSnapshot` + `readinessCheckSeq`) to eliminate IPC storms in `OfflineCacheModal.tsx`.
  - Added `requestPersistentStorage()`, `isStoragePersisted()`, `getStorageQuota()`, `pruneStaleCategoryCacheEntries()`, and `verifyCacheIntegrity()`.
  - Added `resolveAssetCategory()` (`{ urls, authoritative }`) so stale `/assets/*` cache entries are pruned only when `/optional-assets.json` returns an authoritative non-empty `categories[id]` array.
- **Offline Retrieval & Starter Macros**:
  - Loaded Tree-sitter WebAssembly grammars from `syntax-highlighters` CacheStorage as `Uint8Array` in `src/lib/outline-grammars.ts`.
  - Added and fixed 5 built-in starter macros (`trimLines({ leading: false, trailing: true })`, `formatJson({ indent: 2 })`, `transformCase('upper')`, `transformCase('lower')`, `sortLines()`) in `src/lib/macro-storage.ts`, tested against `executeTransformationRequest`.
- **Rope Buffer Offloading & Unicode Case-Fold Mapping**:
  - Implemented 64KB chunked Rope buffer client (`src/lib/rope-buffer-client.ts`) and Web Worker (`src/workers/rope-buffer.worker.ts`) with streaming 32-bit FNV-1a hashing (`computeHash()`) for >10MB files and `mapLowerRangeToOriginal` for accurate UTF-16 case-insensitive search offsets across Unicode case-folding length shifts (`'İx'`, `'i\u{0307}x'`).
- **CSS `rem` Standardisation & Responsive Layout**:
  - Standardized styling across `index.html`, `src/index.css`, `src/App.tsx`, `src/components/ui/*.tsx`, `src/components/*.tsx`, `src/hooks/use-mobile.ts`, and `src/lib/export.ts` to `rem` (guarded by `tests/unit/lib/css-rem-standardization.test.ts`).
  - Updated `src/components/RibbonToolbar.tsx` with compact `<375px` `flex-wrap sm:flex-nowrap`, `w-full sm:w-auto`, icon-only utility collapse (`h-7 w-7 p-0`), `touch-pan-x` scroll, visual fade masks, and roving tabindex keyboard navigation.
  - Clamped dialog heights (`max-h-[min(42rem,calc(100%-2rem))]` in `OfflineCacheModal.tsx` / `WelcomeModal.tsx`, `max-h-[calc(100%-2rem)] overflow-y-auto` in `src/components/ui/dialog.tsx`).
- **Primary Attribution, Copy Alignment & Governance (Task 13, 19)**:
  - Ordered **Ali AlRashedi** first as primary creator and maintainer across `AboutModal.tsx`, `src/help/topics.ts`, `NOTICE.md`, and `README.md`, with attribution to **Ali Almahdi** for the upstream NotepadXX baseline, and removed legacy `"Zero-to-Hero"` / `"Elementary"` strings.

### Changed
- **Bundle Code-Splitting & Startup Deferral**:
  - Split `src/help/topic-index.ts`, `src/templates/metadata.ts`, dynamic `import('../templates')` (`RibbonToolbar.tsx`), dynamic `import('../lib/mermaid-export')` (`EditorPane.tsx`), `React.lazy` dialogs, and `src/lib/preview-paths.ts` (`matchesPreviewWorkspaceFile` decoupled from `dompurify`).
  - Deferred `TellMeSearch` item index computation until `open === true`, skipped idle `useSearchWorker` initialization on mount, and deferred `checkOfflineReadiness()` in `src/App.tsx` via `requestIdleCallback` (`timeout: 2000` / `1000ms` fallback).
  - Reduced blocking preload JavaScript in `dist/index.html` below the `1,048,576` B CI guard.
- **Precache Verification Guard**:
  - Extracted `verifyPrecacheContent` in `scripts/verify-precache.mjs` and removed the hardcoded `>= 566` URL cap while preserving zero-duplicate checking.

### Fixed
- **PWA Sole-Client Reload Teardown Retry (Task 21)**:
  - Updated `notepadRetireCaches` in `src/lib/pwa-worker-source.ts` to retry sole-client verification up to 20 × 150ms across post-reload window teardown so stale caches retire cleanly without aborting explicit PWA updates.
- **Offline Asset Integrity, Workbox Precache Lookup & Feature Guards (Chunks 2–3)**:
  - Fixed Workbox `?__WB_REVISION__` precache query-string misses on `/optional-assets.json` and `/index.html` by passing `{ ignoreSearch: true }` in `src/lib/offline-manager.ts` and `src/lib/pwa-worker-source.ts`.
  - Expanded `diagramRe` in `vite.config.ts` to include `ExcalidrawWhiteboard-*.js`/`.css` and `mermaid.core-*.js` in `diagram-engines`, and aligned `locale-packs` in `public/optional-assets.json` (`[]`) and built `dist/optional-assets.json` (`51` `.js` locale chunks) instead of nonexistent `/locales/*.json`.
  - Fixed `runtimeInitPromise` rejection poisoning in `src/lib/outline-grammars.ts` so failed `Parser.init` calls reset for retry and corrupt `.wasm` binaries report `corrupted` rather than `"not cached"`.
- **Initial Defect & Hardening Fixes**:
  - Wired `matchesPreviewWorkspaceFile` into `handlePreviewNavigate` (`src/App.tsx`) using `src/lib/preview-paths.ts`.
  - Fixed case-insensitive Unicode offset mapping in `src/workers/rope-buffer.worker.ts`.
  - Bound Excalidraw marketplace browse tokens (`setExpectedMarketplaceToken` / `consumeExpectedMarketplaceToken`) and enforced `https:`-only URLs in `normalizeCommunityLibraryUrl` & `validateLibraryUrl` (`src/lib/excalidraw-library.ts`, `src/components/ExcalidrawWhiteboard.tsx`).
  - Fixed clean second-window empty remote workspace sync in `src/hooks/useWorkspacePersistence.ts`.
  - Distinguished aborted update checks (`'Aborted'`) from `7-second` timeouts and validated remote SemVer strings with strict numeric rules (`src/lib/update-checker.ts`, `src/lib/version.ts`).
  - Added `notepadxx-oxide/target/` to `.gitignore`.
- **Monaco Model Reconciliation, Worker & DOM Cleanup**:
  - Reconciled active Monaco models in `src/App.tsx` (`detachTabModel` + `[tabs]` effect detaching and disposing closed-tab `file:///` models while mounted).
  - Updated `TransformationWorkerClient.terminate()` (`src/lib/transformation-worker-client.ts`) to settle in-flight promises cleanly.
  - Updated `downloadFile` (`src/hooks/useTabOperations.ts`) to remove temporary DOM anchors in `finally` and revoke Blob URLs.
  - Disambiguated Ribbon macro `data-testid`s (`macro-tab-library-btn`, `macro-tab-script-runner-btn` in `src/components/RibbonToolbar.tsx`) from `MacroToolbar`.

---

## [1.2.0] - 2026-11-02

### Added
- **Workspace Tab & File Renaming**: Accessible Radix UI rename dialog, keyboard shortcuts (`F2`), context menu triggers, illegal character sanitization, and reactive Monaco syntax updates.
- **Save As & Format Selection Dialog**: Save As dialog with format selector (TXT, MD, Excalidraw, HTML, JSON, Mermaid, PDF) and File System Access API integration with fallback download.
- **Offline Cold-Boot Verification Suite**: Automated simulated offline boot testing validating PWA standalone launch on macOS Sonoma, iOS, and Linux.
- **Local-First Transparency & Privacy Invariants**: Help manual privacy topics, zero-telemetry badges, and automated network egress invariant tests.

### Changed
- **Precache Verification Guard**: Enforced zero duplicate asset collisions across 566 precached URLs in `scripts/verify-precache.mjs`.

### Fixed
- **ZIP Expansion Ratio Check**: Guarded archive decompression against compression bombs (>1024*1024 uncompressed ratio).
- **DOM SVG Leakage**: Isolated PDF Mermaid block-index rendering to avoid cross-pane SVG bleeding.
- **Search Result Truncation**: Added truncation indicator badges to handle massive regex matches gracefully.

---

## [1.1.0] - 2026-10-21

### Added
- **Offline Excalidraw Whiteboard**: Client-side vector whiteboard canvas with local font bundling and zero CDN dependencies.
- **In-Document Mermaid Diagram Editing**: Inline conversion of Markdown Mermaid diagram SVGs into interactive Excalidraw canvases.
- **Custom Stencil Library & Favorites**: Two-tier drawer with user-created stencils, favorites pinning, and `.excalidrawlib` v2 schema import/export.
- **Sandboxed Script Runner**: Web Worker batch text manipulation engine with `globalThis` lockout, Myers visual diff preview, and 5-second deadline watchdog.
- **Pure Client-Side PDF Generator**: Binary PDF 1.4 generation with FlateDecode compression and zero external dependencies.

---

## [1.0.0] - 2026-10-01

### Added
- **Initial Public Release of Oh My NotepadXX**:
  - React 19 + Monaco Editor multi-tab text editor.
  - IndexedDB local-first storage with optimistic concurrency control.
  - Multi-pane editor split views.
  - Offline-first PWA architecture with Workbox precaching.
  - MIT License.
