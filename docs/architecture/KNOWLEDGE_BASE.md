# Oh My NotepadXX — Architecture & Knowledge Base

> **Note:** Current source code and latest documentation supersede conflicting historical notes.

> **Document Classification:** Engineering Memory & Architectural Reference  
> **Target Audience:** Maintainers, Contributors, and Agentic Systems  
> **Repository:** `oh-my-notepadxx`  
> **Last Updated:** October 6, 2026  

---

## 1. Architectural Overview & Component Topology

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                              App.tsx (Orchestrator)                          │
├────────────────────────────────┬─────────────────────────────────────────────┤
│ • Tab Strip Management         │ • Keyboard Shortcuts Hook (Capture-Phase)   │
│ • IndexedDB Persistence (idb)  │ • Command Bar & Help Modal Dispatchers      │
│ • LayoutState Reducer Bridge   │ • Offline SW Toast & PWA Lifecycle Hooks    │
└────────────────┬───────────────┴─────────────────────────────┬───────────────┘
                 │                                             │
      ┌──────────▼───────────────┐                  ┌──────────▼───────────────┐
      │  Split-Pane Layout Area  │                  │   Modals & Overlays      │
      │ (react-resizable-panels) │                  ├──────────────────────────┤
      └──────┬───────────────┬───┘                  │ • CommandBar (cmdk)      │
             │               │                      │ • NewFileDialog          │
    ┌────────▼───────┐ ┌─────▼──────────┐           │ • HelpDialog (man-pages) │
    │ EditorPane (A) │ │ EditorPane (B) │           │ • AboutDialog            │
    ├────────────────┤ ├────────────────┤           └──────────────────────────┘
    │ Monaco Model   │ │ Monaco Model   │
    │ file:///${idA} │ │ file:///${idB} │
    └────────────────┘ └────────────────┘
```

The application is structured into clearly separated pure modules and React UI orchestration layers:

1. **`src/lib/panes.ts` (Pure Reducer):**
   - Zero React dependencies.
   - Manages state transformations for split orientation, resizing, tab switching, pane swapping, and pane closing.
   - All state updates are strictly immutable and easily tested in isolation.

2. **`src/lib/monaco-setup.ts` (Monaco Engine & Web Workers):**
   - Configures `self.MonacoEnvironment.getWorker` with Vite's worker factory syntax (`?worker`).
   - Hooks `@monaco-editor/react` to use the locally bundled `monaco` instance, ensuring zero external network calls.

3. **`src/lib/hash.ts` (Dirty State Engine):**
   - Non-blocking 32-bit FNV-1a hashing algorithm (`fnv1a`).
   - Compares the active text against the baseline hash captured during file load, disk import, or file download.

4. **`src/lib/shortcuts.ts` & `src/hooks/useShortcuts.ts` (Keyboard Subsystem):**
   - Global shortcut registry declaring key sequences, labels, categories, and conflict prevention.
   - Intercepts keys during the DOM **capture phase** to prevent Monaco from swallowing editor commands.

5. **`src/components/CommandBar.tsx` & `src/lib/commands.ts` (CLI Dispatcher):**
   - `cmdk` command palette parsing both slash commands (`/split`, `/swap`, `/save`) and UNIX-style man page lookups (`man [topic]`, `/help [topic]`).

6. **Storage Layer (IndexedDB):**
   - Managed via the `idb` library with decoupled databases:
     - `notepadxx` (Version 3): Workspace store containing `files` (id, name, content, language, savedContentHash), `settings` (layout, fontSize, theme, activeTabId), and `excalidraw_scenes` (canvas scene graphs keyed by file URI).
     - `notepadxx_excalidraw_library`: Dedicated store for offline starter and imported community stencil items (`excalidraw_library_items`) with bracket and casing normalization.
     - `notepadxx_macros`: Dedicated store for recorded keystroke and script macro records.

---

## 2. Core Architectural Subsystems

### 2.1. Split-Pane State Machine & Reducer (`src/lib/panes.ts`)

The layout is represented by the immutable `LayoutState` interface:
```typescript
export interface LayoutState {
  split: boolean;
  direction: 'horizontal' | 'vertical'; // horizontal = side-by-side; vertical = stacked
  sizes: [number, number];              // percentage split, e.g. [50, 50]
  focused: 'a' | 'b';                   // currently active editor pane
  panes: {
    a: PaneState;
    b?: PaneState;
  };
}

export interface PaneState {
  fileId: number;
  wrap: boolean;
}
```

Key invariant rules handled by the reducer:
- **Single Pane Fallback:** When `split === false`, `sizes` is always `[100, 0]`, `focused` is always `'a'`, and `panes.b` is undefined.
- **Closing Pane A Promotion:** If the user closes Pane A while split, Pane B's file and wrap states are promoted to become Pane A, ensuring uninterrupted editing without dangling pointers.
- **Sanitization (`sanitizeLayout`):** When tabs are closed or files are deleted, any pane referencing a deleted `fileId` is automatically reassigned to an available tab or collapsed if fewer than two tabs exist.

---

### 2.2. Monaco URI Model Isolation & Lifecycle

Monaco's multi-file editing capabilities rely on internal `ITextModel` instances. In **Oh My NotepadXX**:
1. **URI Formulation:** Every file is assigned a unique Monaco URI:
   ```typescript
   const uri = monaco.Uri.parse(`file:///${fileId}`);
   ```
2. **Model Persistence Across Tab Switches:**
   - Rather than creating and destroying models on every tab switch, models remain instantiated in memory.
   - When a pane changes files, `editor.setModel(targetModel)` swaps the active model.
   - This preserves cursor positions, text selection ranges, and the full undo/redo stack (`Ctrl+Z` / `Ctrl+Y`) for every file independently.
3. **Explicit Disposal:**
   - Models are only destroyed when a tab is explicitly closed or deleted.
   - Closing a file triggers `detachAndDisposeModel(fileId)`.

---

### 2.3. Fast 32-bit FNV-1a Dirty State Hashing

Instead of comparing multimegabyte file content strings on every keystroke, **Oh My NotepadXX** uses the Fowler–Noll–Vo 1a (FNV-1a) hash function:
```typescript
const FNV1A_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;

export function fnv1a(str: string): string {
  let hash = FNV1A_OFFSET_BASIS;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, FNV1A_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
```
- **Performance:** Computes a 32-bit hash in sub-millisecond time.
- **Baseline Capture:** When a file is created, opened from disk, or downloaded via `Ctrl+S`, `savedContentHash` is set to `fnv1a(content)`.
- **Dirty Evaluation:** `isDirty = (savedContentHash !== undefined && fnv1a(currentContent) !== savedContentHash)`.
- Visual indicators (`●`) are updated reactively on tabs and pane headers without DOM thrashing.

---

### 2.4. True Offline Bundling & Workbox Precaching

Upstream editors typically rely on CDNs (`cdn.jsdelivr.net` or `cdnjs`) to fetch Monaco language workers and themes on demand. In air-gapped environments or spotty connections, this causes editor crashes.

**Oh My NotepadXX** achieves true offline autonomy:
1. **Worker Bundling (`src/lib/monaco-setup.ts`):**
   ```typescript
   import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
   import JsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
   import CssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
   import HtmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
   import TsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';

   self.MonacoEnvironment = {
     getWorker(_, label) {
       if (label === 'json') return new JsonWorker();
       if (label === 'css' || label === 'scss' || label === 'less') return new CssWorker();
       if (label === 'html' || label === 'handlebars' || label === 'razor') return new HtmlWorker();
       if (label === 'typescript' || label === 'javascript') return new TsWorker();
       return new EditorWorker();
     },
   };
   ```
2. **Workbox Configuration (`vite.config.ts`):**
   - The default 2 MiB precache ceiling is raised to 15 MiB (`maximumFileSizeToCacheInBytes: 15 * 1024 * 1024`) to accommodate Monaco's compiled TypeScript and language workers.
   - `globPatterns` includes all `.js`, `.css`, `.ttf`, `.woff2`, `.svg`, and `.webp` assets.

---

## 3. Postmortems of Critical Bugs Resolved

### 3.1. The Split-Pane Monaco Model Disposal Race
- **Symptom:** When a user closed a tab that was actively visible in either Pane A or Pane B, Monaco threw an unhandled runtime error:
  `Assertion failed: cannot dispose model bound to editor`.
  In some cases, the adjacent pane would render a blank canvas or freeze editor keystrokes.
- **Root Cause:** Monaco models cannot be disposed while an `IStandaloneCodeEditor` instance is attached to them. If `model.dispose()` was called immediately upon tab deletion, the React re-render cycle had not yet unmounted or swapped the editor's model.
- **Resolution (`detachAndDisposeModel` in `src/App.tsx`):**
  ```typescript
  const detachAndDisposeModel = (id: number) => {
    try {
      const uri = monaco.Uri.parse(`file:///${id}`);
      (['a', 'b'] as PaneId[]).forEach((paneId) => {
        const ed = editorsRef.current[paneId];
        if (ed && ed.getModel()?.uri.toString() === uri.toString()) {
          ed.setModel(null); // Detach model before disposal
        }
      });
      const model = monaco.editor.getModel(uri);
      if (model) {
        model.dispose(); // Safe to dispose now
      }
    } catch (err) {
      console.warn('Failed to dispose model for tab:', id, err);
    }
  };
  ```
  Additionally, in `EditorPane.tsx`, defensive model initialization checks whether an existing model was marked as disposed before attaching:
  ```typescript
  if (!model || model.isDisposed()) {
    model = monaco.editor.createModel(contentRef.current, language, uri);
  }
  ```

---

### 3.2. Radix Dropdown vs. Modal Dialog Dismiss Race
- **Symptom:** Clicking "New File..." or "From Template..." from the toolbar dropdown menu resulted in the modal dialog appearing for a split-second and then instantly closing.
- **Root Cause:** Radix UI's `DropdownMenuContent` performs focus-restoration upon unmounting: when an item is clicked, the dropdown closes and attempts to restore focus to the triggering button. This focus transition triggered Radix `Dialog`'s "dismiss on focus outside" or "dismiss on escape/blur" event handlers, closing the dialog immediately.
- **Resolution:**
  In `App.tsx` (and `NewFileDialog.tsx`), all dropdown item selections that trigger a modal dialog now invoke `e.preventDefault()` inside `onSelect`:
  ```tsx
  <DropdownMenuItem
    onSelect={(e) => {
      e.preventDefault(); // Prevents Radix menu from hijacking focus restoration
      setShowNewFileDialog(true);
    }}
  >
    New File... (Alt+Shift+N)
  </DropdownMenuItem>
  ```

---

### 3.3. The 300ms Resize Debounce Race
- **Symptom:** Dragging the resize handle between Pane A and Pane B caused visible editor stuttering and intermittent IndexedDB transaction abort errors in the browser console.
- **Root Cause:** `react-resizable-panels` emits `onLayout` callbacks continuously during mouse drag events (often 60+ times per second). Saving the layout state to IndexedDB synchronously on every frame created concurrent open transactions on the `settings` object store, resulting in write collisions and high frame drops.
- **Resolution (`debounceSaveLayoutSetting` in `src/App.tsx`):**
  ```typescript
  const layoutSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const debounceSaveLayoutSetting = useCallback((updatedLayout: LayoutState) => {
    if (layoutSaveTimerRef.current) clearTimeout(layoutSaveTimerRef.current);
    layoutSaveTimerRef.current = setTimeout(async () => {
      const db = await getDB();
      await db.put('settings', { key: 'layout', value: updatedLayout, updatedAt: Date.now() });
    }, 300);
  }, []);
  ```
  Dragging updates React state immediately for smooth 60fps rendering, while persistent disk writes are debounced until the user releases the divider.

---

### 3.4. Monotonic Tab ID Counter
- **Symptom:** Rapidly opening multiple files (e.g. multi-file drag & drop or rapid template generation) caused duplicate tab IDs. Duplicate IDs broke IndexedDB key lookups and resulted in two tabs mutating the same Monaco text model.
- **Root Cause:** Standard `Date.now()` timestamp generation has millisecond resolution. Synchronous loop iterations produce identical timestamps.
- **Resolution (`getNextTabId` in `src/App.tsx`):**
  A persistent `idCounterRef` counter is combined with the highest existing ID:
  ```typescript
  const idCounterRef = useRef<number>(0);

  const getNextTabId = useCallback((existingTabs: Tab[]) => {
    idCounterRef.current += 1;
    const maxExisting = existingTabs.length > 0 ? Math.max(...existingTabs.map((t) => t.id)) : 0;
    return Math.max(Date.now() + idCounterRef.current, maxExisting + 1);
  }, []);
  ```
  This guarantees that every tab ID is strictly greater than all past and present IDs, even in tight synchronous execution loops.

---

## 4. Key Design Decisions & Invariants

### Decision 11: No Duplicate Files Across Panes
- **Rationale:** Allowing Pane A and Pane B to simultaneously display the same file leads to confusing split views, competing cursor positions, and split undo-stacks on a single Monaco text model.
- **Implementation:**
  In `src/lib/panes.ts`, `switchTabInLayout`:
  ```typescript
  export function switchTabInLayout(layout: LayoutState, fileId: number) {
    if (layout.split) {
      const otherPaneId = layout.focused === 'a' ? 'b' : 'a';
      if (layout.panes[otherPaneId]?.fileId === fileId) {
        // Redirect focus rather than displaying duplicate file
        return {
          layout: { ...layout, focused: otherPaneId },
          redirected: true,
        };
      }
      // ...
    }
  }
  ```
  If a user clicks Tab X in the tab strip, and Tab X is already visible in Pane B, Pane B gains focus immediately without re-rendering Pane A.

---

### Capture-Phase Shortcut Interception
- **Rationale:** Monaco Editor attaches its own `keydown` listeners to internal DOM elements and calls `event.stopPropagation()` to handle typing and editor hotkeys. If application shortcuts are registered via standard bubbling listeners on `window` or `document`, Monaco swallows keys such as `Ctrl+S`, `Alt+W`, `Ctrl+O`, and `Ctrl+\`.
- **Implementation:**
  In `src/hooks/useShortcuts.ts`:
  ```typescript
  window.addEventListener('keydown', handleKeyDown, { capture: true });
  ```
  The listener intercepts the event during the **capture phase** (top of DOM tree propagating downward) before Monaco can swallow it.
- **Input Field Guard:**
  To ensure typing in dialog text fields (e.g., filename input, search boxes) is not hijacked by single-letter or Alt shortcuts:
  ```typescript
  const isInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
  if (isInput && shortcut.id !== 'commandBar') {
    continue; // Let input handle typing
  }
  ```

---

## 5. Maintenance Checklist for Future Extensions

1. **Adding a New Language:**
   - Register language in `src/lib/languages.ts` (`LANGUAGES` array, `extensionMap`, `defaultExtensions`).
   - If a starter template is desired, add template in `src/templates/<lang>.ts` and export it in `src/templates/index.ts`.
   - Update `comprehensive_suite.test.ts` to assert extension mapping, detection, and template integrity.
2. **Adding a New Shortcut:**
   - Define shortcut in `src/lib/shortcuts.ts` (`SHORTCUTS` array).
   - Run `findShortcutConflicts()` to ensure no overlap with existing registered shortcuts.
   - Add handler to `ShortcutHandlers` in `src/hooks/useShortcuts.ts` and dispatch in `App.tsx`.
3. **Updating Offline Workers:**
   - If adding Monaco language features (e.g., python LSP worker), ensure worker is imported in `src/lib/monaco-setup.ts` and verify `maximumFileSizeToCacheInBytes` in `vite.config.ts` covers the resulting build size.

---

## 6. Phase 2 & 3 Advanced Subsystems & User Feedback Hardening

### 6.1. Multi-File Search Engine (`src/lib/search.ts`, `SearchDrawer.tsx`)
- **In-Memory Pattern Matching:** Evaluates search queries across all open tabs and files with options for Case Sensitivity (`matchCase`), Whole Word boundary isolation (`matchWholeWord`), Regular Expressions (`useRegex`), and file inclusion globbing (`includePattern`).
- **Punctuation Isolation:** Regular expressions and custom symbol word boundary handling prevent false matches for language tokens such as `$state` or `c++`.
- **Coordinate Navigation:** Returns 1-based line and column coordinates, firing `handleSelectSearchMatch` in `App.tsx` to automatically focus the correct pane, create a selection range, and reveal the cursor in the center of Monaco editor.

### 6.2. Dual Live Preview Subsystem & Offline Mermaid Diagrams
- **Offline Mermaid Engine (`MarkdownPreview.tsx`):** Detects ````mermaid` blocks and renders clean SVG diagrams locally using the bundled `mermaid` package without any external network calls. Includes an error boundary displaying descriptive syntax diagnostics if diagram markup is malformed.
- **Sandboxed HTML Live Preview (`HtmlPreview.tsx`):** Employs an isolated `<iframe sandbox="allow-scripts allow-modals allow-popups" referrerPolicy="no-referrer" srcDoc={previewDoc} />` to render live HTML documents with complete isolation from the application host shell. Omits `allow-same-origin` so user markup runs under an opaque `null` origin, preventing access to parent cookies, `localStorage`, `indexedDB`, or the parent DOM. Enforces runtime CSP policies and postMessage bounds validation.
- **Preview to Side:** The `<Columns2 />` header button in `EditorPane.tsx` invokes `handleSideBySidePreview` in `App.tsx`, immediately establishing a horizontal split with source editor in Pane A and live preview in Pane B.

### 6.3. Directional-Locked Debounced Scroll Synchronization
- **Reciprocal Echo Elimination:** Both `App.tsx` and `EditorPane.tsx` implement active scroll source refs (`activeSource: 'editor' | 'preview' | null`) with 100–120ms lock timers. Programmatic scroll adjustments from the companion container ignore back-propagating scroll events, eliminating jitter and feedback loops.

### 6.4. Image Rendering & Base64 Support (`src/lib/markdown.ts`)
- DOMPurify is configured with `ADD_DATA_URI_TAGS: ['img']`, `ADD_TAGS: ['img']`, and complete attribute whitelisting (`src`, `alt`, `title`, `width`, `height`, `loading`, `class`). Fallback test regex permits `data:image/` Base64 URIs, styled responsively in `src/index.css` via `.markdown-body img`.

### 6.5. Specific File Open Types & File System Access API
- `src/lib/languages.ts` exports `SUPPORTED_EXTENSIONS` and `FILE_PICKER_ACCEPT_ATTRIBUTE`.
- In `App.tsx`, `handleOpenClick` prefers the modern `window.showOpenFilePicker` API with strict file type filters, falling back gracefully to the hidden `<input type="file" accept={FILE_PICKER_ACCEPT_ATTRIBUTE}>` element.

### 6.6. Offline PWA Hardening & Update Lifecycle
- `vite.config.ts` configures Workbox `navigateFallback: '/index.html'` and eliminates synthetic manifest transform duplicates, ensuring seamless offline PWA reloading.
- `vite.config.ts` maintains `useCredentials: true` in `VitePWA` configuration so Cloudflare Access and corporate authenticated proxies preserve authorization tokens and cookies during manifest fetches and service worker update checks.

### 6.7. PWA Update Lifecycle & Synchronization Engine
- **Ribbon Toolbar & Modal Entrypoints:** The "Help" ribbon tab (`src/components/RibbonToolbar.tsx`) and the About modal (`src/App.tsx`) feature a "Check for Update" button that displays a spinning `RefreshCw` icon during active background checks (`isCheckingUpdate`).
- **Offline Guard (`navigator.onLine`):** If the client device is offline, update checks terminate immediately with informative Sonner toast feedback (*"You are currently offline. Connect to the internet to check for updates."*), avoiding spurious network rejections.
- **Dual-Phase Update Detection:**
  1. **Native Service Worker Registration Check:** Queries `registration.update()` and watches for `installing` workers transitioning to `installed` (waiting).
  2. **Remote Version Query (`/version.json`):** Directly fetches `${BASE_URL}version.json` with cache-busting timestamps (`?_t=...`) and `no-store` headers. Semver comparison via `isNewerVersion()` determines whether a newer build is released even before the service worker finish caching assets.
- **State Feedback & Notifications:**
  - **Up-to-Date:** Surfaces `toast.success` confirming *"Oh My NotepadXX is up to date (v1.2.0)"*.
  - **Update Available:** Displays Sonner toast prompting the user with an **"Update Now"** action button.
  - **Error Resilience:** Surfaces detailed, non-disruptive failure messages when update endpoints cannot be reached.
- **Pre-Update Atomic Persistence Barrier (`beforeUpdate` in `App.tsx`):**
  - Acquires exclusive workspace mutation lock (`persistence.lockWorkspace('update', true)`).
  - Stops background git/repository polling (`repoStatusRef.current?.stop()`).
  - Atomically flushes all open tabs, dirty editor buffers, split-pane layout states, and Excalidraw whiteboard scenes to IndexedDB.
- **Safe Activation Protocol:** Communicates with the waiting worker via `pwa-lifecycle.ts` (`askWorker`, `PWA_MESSAGES.apply`), ensuring other open tabs/windows do not corrupt state. Once the waiting worker skips waiting and becomes controller, `window.location.reload()` reloads the application into the latest version.

### 6.8. Offline Excalidraw Whiteboard & Bidirectional Mermaid Engine
- **Pure Client-Side Integration:** Excalidraw vector canvas engine bundled completely offline with zero CDN dependencies. Authentic handwritten typography is powered by locally hosted Excalifont, Nunito, and Xiaolai fonts in `public/fonts/`.
- **Standalone `.excalidraw` Tabs:** Independent whiteboard tabs created via `/whiteboard`, ribbon button, or opening `.excalidraw` files. Scene data (elements, appState, files) is persisted deterministically in IndexedDB under workspace layout and file stores.
- **In-Document Inline Diagram Editing:** Rendered Mermaid blocks in `MarkdownPreview.tsx` provide an inline "Whiteboard" / "Edit Whiteboard" action. Launching the editor mounts an in-place interactive Excalidraw whiteboard (`h-[30rem] min-h-[25rem]`) replacing the static SVG while preserving document scroll and surrounding text.
- **Bidirectional Mermaid-to-Excalidraw Conversion (`src/lib/mermaid-excalidraw.ts`):** Parses Mermaid flowcharts and sequence diagrams into native vector rectangles, ellipses, text annotations, and connecting arrows. Connected shapes are dynamically analyzed and translated back into clean Mermaid flowchart code (`flowchart TD` / `flowchart LR`) or downloadable `.mmd` files.
- **Dynamic 2-Point Arrow & Shape Binding:** Connectors between converted nodes register reciprocal `startBinding` and `endBinding` handles. Dragging or repositioning node shapes stretches and pivots connected arrows without line disconnection or geometric corruption.
- **Isolated Canvas Viewport & Zoom Trap:** Attached `{ passive: false }` wheel event listener on the whiteboard wrapper traps `Ctrl/Cmd + wheel` gestures with `e.preventDefault()`, ensuring canvas zoom and pan operations remain completely isolated without zooming the outer document or Monaco editor.
- **4 Offline Export Formats:** Direct client-side export to PNG (raster image), SVG (scalable vector graphic), JSON (`.excalidraw`), and Mermaid code (`.mmd`).

---

## 7. Quality Gates & Testing Standards

The repository enforces strict verification standards across all core subsystems:
- **Unit & Integration Tests:** Vitest suites test pure logic, layout transitions, FNV-1a hashing, templates, and PWA lifecycle events (`pnpm test`).
- **End-to-End Tests:** Playwright tests run against production builds in real browsers (`pnpm run test:e2e`).
- **Static Analysis & Build:** Code must pass ESLint (`pnpm run lint`) and TypeScript compilation (`pnpm run build`) before release.
