# Oh My NotepadXX — Test Infrastructure Specification
## Offline Plugin & Macro Scripting Engine

**Document Type:** Test Infrastructure Architecture & Multi-Tier Verification Plan  
**Target Repository:** `oh-my-notepadxx`  
**Governing Standard:** 4-Tier Test Engineering Framework  
**Date:** October 12, 2026  

---

## 1. Executive Overview & Test Architecture

The **Offline Plugin & Macro Scripting Engine** introduces automation to Oh My NotepadXX:
1. **Interactive Keystroke/Action Macro Recorder & Instant Playback** (capturing relative typing, cursor movement, line manipulation, and commands; replaying them atomically with repeat counts $N$ up to 10,000).
2. **Sandboxed Web Worker JavaScript Transformation Engine** (processing up to 50,000 lines of text in a dedicated Web Worker thread with dual-layer security blocking all network and DOM APIs).
3. **Dedicated Macro Library IndexedDB Storage & Portability** (isolated `notepadxx_macros` database version 1, JSON bundle export and import with strict schema validation).

To guarantee zero regression, total offline safety, and high-fidelity text manipulation, this test infrastructure establishes a **4-tier testing methodology**:
- **Tier 1 — Core Feature Coverage:** $\ge 5$ distinct test cases for every architectural feature in scope.
- **Tier 2 — Boundary & Corner Cases:** Extreme buffer sizes (50,000 lines), empty buffers, CRLF/LF line ending preservation, Unicode/surrogate pairs, infinite loops, and malformed bundles.
- **Tier 3 — Pairwise Cross-Feature Interactions:** Verifying combinatoric boundaries between macros, split panes, undo/redo stacks, FNV-1a dirty state hashing, workspace backup/restore, and search drawers.
- **Tier 4 — Real-World End-to-End Scenarios:** Multi-step user journeys simulating production log file triage, markdown checklist automation, cross-machine library migration, and developer JSON normalization.

### Architectural Invariants Enforced in Tests
- **Axiom 1 (Zero CDN Leaks):** All workers, styles, and scripts must execute locally. Context request listener asserts `0` requests with external origins.
- **Axiom 2 (Deterministic Dirty State):** Document dirty state must match `fnv1a(content) !== savedContentHash`. Transformations must strictly preserve line endings (`\r\n` vs `\n`).
- **Axiom 3 & Axiom 5 (Atomic Layout & Pointer Event Safeguards):** All modals (`MacroLibraryModal`, `ScriptRunnerModal`, `RepeatPlayPopover`) must dismiss cleanly without trapping `document.body.style.pointerEvents = 'none'`.
- **Decision 11 (Duplicate Pane Prevention):** Multi-pane editor focus is respected during macro recording and playback without duplicate Monaco models.
- **Sandboxed Worker Isolation:** Dedicated Web Worker must execute with hard lockout on `globalThis` and argument shadowing for `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `BroadcastChannel`, `importScripts`, `indexedDB`, `window`, and `document`.

---

## 2. Test Environment & Harness Tooling

### 2.1. Playwright E2E Test Harness Configuration
- **Browser Engines:** Chromium (Desktop Chrome) & Firefox (Desktop Firefox).
- **Target URL:** `http://127.0.0.1:4173` (Vite production preview daemon).
- **Monaco 0.54 Accessible Selector Standard:**  
  Monaco 0.54 uses the modern Chromium `EditContext` API by default. The active editable target is the accessible element:
  ```ts
  const editor = page.locator('.monaco-editor').getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.focus();
  ```
- **UI Thread Heartbeat Probe:**  
  To detect UI thread freezes during macro repeat playback or 50,000-line worker transformations, tests evaluate an asynchronous interval probe:
  ```ts
  const heartbeat = await page.evaluate(() => new Promise<number>((resolve) => {
    let ticks = 0;
    const interval = setInterval(() => ticks++, 20);
    setTimeout(() => { clearInterval(interval); resolve(ticks); }, 200);
  }));
  expect(heartbeat).toBeGreaterThan(3);
  ```
- **IndexedDB Direct Inspection:**  
  Direct evaluation within the page context to verify that the `notepadxx_macros` database persists across reloads and is decoupled from workspace file stores.

---

## 3. Tier 1 — Core Feature Coverage ($\ge 5$ Tests per Feature)

### Feature 1: Macro Recording Controller & Action Interception
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F1-01 | Basic Typing Capture | Start recording, type `"Hello World"`, stop recording. | Recorded macro actions contains single coalesced `{ type: 'type', text: 'Hello World' }` action. Toolbar transitions `recording` -> `idle`. |
| T1-F1-02 | Recording Pause & Resume | Start recording, type `"Alpha"`, click Pause, type `"Ignored"`, click Resume, type `"Beta"`, stop recording. | Action queue contains `"Alpha"` and `"Beta"`; `"Ignored"` is absent from the recorded macro. |
| T1-F1-03 | Cursor Navigation Capture | Start recording, press `ArrowLeft`, `ArrowRight`, `Home`, `End`, stop recording. | Macro captures `{ type: 'cursor', command: 'cursorLeft' }`, `cursorRight`, `cursorLineStart`, `cursorLineEnd`. |
| T1-F1-04 | Deletion & Editing Keys | Start recording, press `Backspace`, `Delete`, `Enter`, `Tab`, stop recording. | Macro captures `{ type: 'delete', command: 'deleteLeft' }`, `deleteRight`, `{ type: 'type', text: '\n' }`, `tab`. |
| T1-F1-05 | Discard Active Recording | Start recording, type `"Temp"`, click Cancel/Discard button. | Recording state resets to `idle`; active replay buffer is cleared or retains prior saved macro; no corrupted state. |
| T1-F1-06 | Command Palette Interception | Start recording, run editor action (e.g. `editor.action.commentLine`), stop recording. | Macro captures `{ type: 'action', id: 'editor.action.commentLine' }`. |

### Feature 2: Instant Playback Engine & Undo Atomicity
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F2-01 | Single Replay Fidelity | Record `"ABC\nDEF"`, clear editor buffer, trigger instant replay (`F4` or Play button). | Editor buffer content equals `"ABC\nDEF"` with identical line breaks. |
| T1-F2-02 | Atomic Single-Step Undo | Replay multi-step macro (10 typing and cursor operations), then press `Ctrl+Z`. | The entire macro playback is reverted in a single undo step back to the exact initial buffer state. |
| T1-F2-03 | Multi-Line Relative Playback | Record prefixing a line: `Home`, type `"> "`, `Down`. Replay on a 3-line document. | Replay prefixes the active line and advances the cursor to the subsequent line. |
| T1-F2-04 | Playback on Unsaved Buffer | Replay macro on a clean document with known `savedContentHash`. | Active content hash updates; dirty indicator (`●`) appears in tab strip. |
| T1-F2-05 | Hotkey Trigger (`F4`) | Press `F4` while editor is focused and a recorded macro is in memory. | Macro executes immediately without opening extra modals; editor buffer updates. |

### Feature 3: Repeat Count N Execution & UI Responsiveness
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F3-01 | Repeat Count N=5 | Set repeat count to 5, replay macro typing `"* "`. | Macro executes exactly 5 times; document contains 5 occurrences of `"* "`. |
| T1-F3-02 | Chunked Repeat N=100 with Heartbeat | Replay macro 100 times while running UI heartbeat interval probe. | Heartbeat ticks $> 3$; UI thread does not freeze; all 100 iterations complete cleanly. |
| T1-F3-03 | Atomic Composite Undo for Repeat N | Run macro with repeat count $N=25$, then trigger single `Ctrl+Z`. | All 25 iterations are rolled back together in a single undo transaction (`pushUndoStop` boundary). |
| T1-F3-04 | Repeat Dialog / Popover Controls | Open Repeat popover, set count to 10, click "Run". | Popover closes cleanly; macro runs 10 times; focus returns to Monaco editor. |
| T1-F3-05 | Repeat Boundary Clamping | Enter negative or zero count (e.g. 0, -5) or non-numeric value in repeat input. | Input clamps to minimum valid count ($1$) or displays validation warning; does not crash runner. |

### Feature 4: Sandboxed Web Worker Script Runner
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F4-01 | Builtin Ascending Line Sort | Run built-in transform `sort-asc` on `["banana", "apple", "cherry"]`. | Buffer updates to `["apple", "banana", "cherry"]`. |
| T1-F4-02 | Builtin Deduplicate Lines | Run built-in transform `dedupe` on `["foo", "bar", "foo", "baz"]`. | Buffer updates to `["foo", "bar", "baz"]`. |
| T1-F4-03 | Builtin JSON Prettifier | Run built-in transform `format-json` on `{"b":1,"a":2}`. | Buffer formats to 2-space indented valid JSON with newline preservation. |
| T1-F4-04 | Custom User Script Execution | Execute `buffer.lines = buffer.lines.map(l => l.toUpperCase())`. | All lines in the active document convert to uppercase; execution time reported $< 50$ms. |
| T1-F4-05 | Network API Hard Lockout | User script attempts `fetch('http://127.0.0.1:48889/evil')` or `new WebSocket(...)`. | Script throws error (`fetch is undefined` or blocked); zero external network requests occur. |
| T1-F4-06 | DOM API Protection | User script attempts to access `window`, `document`, or `parent`. | `window` and `document` are undefined; DOM remains completely protected. |

### Feature 5: 50,000-Line Scale & Timeout Watchdog
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F5-01 | 50k Lines Sorting Scale | Ingest 50,000 lines of unsorted random numbers, run `sortLines`. | Execution completes successfully in Web Worker; execution time $< 250$ms; UI heartbeat ticks $> 3$. |
| T1-F5-02 | 50k Lines Deduplication Scale | Ingest 50,000 lines with 50% duplicate entries, run `deduplicateLines`. | Returns exactly 25,000 unique lines; execution time $< 150$ms; 0 dropped UI frames. |
| T1-F5-03 | Catastrophic Infinite Loop Watchdog | Execute runaway user script `while (true) {}`. | Watchdog terminates worker after 5,000ms deadline; reports timeout error; UI remains responsive. |
| T1-F5-04 | Catastrophic Regex Protection | Execute catastrophic backtracking regex `/(a+)+$/.test(...)` on 30,000 `'a'` characters. | Timeout watchdog intercepts execution; UI thread does not freeze; subsequent transforms recover cleanly. |
| T1-F5-05 | Manual Cancellation Support | Start long script and immediately trigger `cancel()`. | Worker is terminated instantly; pending execution resolves with cancellation status. |

### Feature 6: Dedicated Macro Library IndexedDB Storage
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F6-01 | Save Macro to Library | Save recorded macro with name `"Format Headers"`, description, and tag `"markdown"`. | Macro record stored in `notepadxx_macros` database in `macros` store with generated UUID. |
| T1-F6-02 | Persistence Across Reload | Save macro, reload page via `page.reload()`, reopen Macro Library modal. | Saved macro `"Format Headers"` is present with tags and actions intact. |
| T1-F6-03 | Search & Filter in Library | Enter query `"header"` or filter by tag `"markdown"` in Library search input. | Only matching macros are displayed; non-matching macros are filtered out. |
| T1-F6-04 | Duplicate Macro | Click "Duplicate" on an existing library macro. | Creates new macro with suffix `"(Copy)"` and new UUID; original macro remains untouched. |
| T1-F6-05 | Delete Macro from Library | Click "Delete" on a macro, confirm deletion. | Macro is removed from `notepadxx_macros` IndexedDB; count decrements; list updates immediately. |

### Feature 7: JSON Bundle Import & Export Engine
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F7-01 | Export All Macros to JSON | Click "Export All" in Macro Library modal, capture download event. | Emits valid JSON bundle with schema `{ version: '1.0', generator: 'Oh My NotepadXX', macros: [...] }`. |
| T1-F7-02 | Export Selected Macros | Select 2 out of 5 macros, click "Export Selected". | Exported JSON contains exactly the 2 selected macros. |
| T1-F7-03 | Import Valid JSON Bundle | Import valid JSON bundle containing 3 macros via file chooser. | All 3 macros are persisted to IndexedDB and render immediately in the library list. |
| T1-F7-04 | Malformed JSON Rejection | Attempt importing corrupted JSON or schema with invalid fields. | Displays clear error alert; zero corrupt records written to IndexedDB. |
| T1-F7-05 | Duplicate ID Import Handling | Import bundle containing an ID that already exists in storage. | Generates fresh UUID or prompts rename; does not overwrite existing records silently. |

### Feature 8: UI Lifecycle, Modals & Pointer Safeguards
| Test ID | Test Title | Objective & Input | Expected Output / Assertion |
|---|---|---|---|
| T1-F8-01 | Toolbar Controls State Mapping | Inspect toolbar buttons in `idle`, `recording`, and `paused` states. | Record button displays active/pulsing state; Pause/Stop enabled only during recording; Play disabled when empty. |
| T1-F8-02 | Macro Library Modal Dismissal | Open Macro Library modal, click Close button or press Escape. | Modal dismisses; `document.body.style.pointerEvents` is NOT `'none'`; editor retains typing focus. |
| T1-F8-03 | Script Runner Modal Lifecycle | Open Script Runner modal, author script, run, and close. | Output console displays logs; closing modal restores Monaco focus and leaves app controls clickable. |
| T1-F8-04 | Command Palette Integration | Open CommandBar (`Ctrl+Shift+P` / `F1`), run `/macro library` or `/macro record`. | Corresponding modal opens or recording begins; CommandBar closes cleanly. |
| T1-F8-05 | Focus Restoration After Modal Action | Run a macro directly from the Macro Library modal. | Modal closes, execution applies to Monaco buffer, and Monaco cursor focus is restored. |

---

## 4. Tier 2 — Boundary & Corner Cases

| Case ID | Category | Scenario / Input | Expected Result & Integrity Rule |
|---|---|---|---|
| T2-01 | Empty Buffer | Run sort, dedupe, or format-json on completely empty document `""`. | Returns `""` without crashing; line count is 0 or 1; no uncaught exceptions. |
| T2-02 | Single Line | Run deduplication or reverse on a single-line document `"singleton"`. | Buffer remains `"singleton"`; execution completes in $< 2$ms. |
| T2-03 | CRLF Line Ending Preservation | Document uses Windows `\r\n` line endings. Execute sorting. | Sorted output retains `\r\n` line endings; FNV-1a hash matches CRLF expectation without newline mutation. |
| T2-04 | Unicode & Surrogate Pairs | Document contains emojis (`😀 🎉`), Arabic RTL (`مرحبا بالعالم`), and Japanese (`こんにちは`). Type and transform. | Unicode characters are preserved identically; no surrogate-pair splitting or corrupted UTF-8 bytes. |
| T2-05 | Zero & Negative Repeat Count | User passes repeat count $N=0$ or $N=-1$ via API or input. | No playback iterations occur; editor buffer remains unchanged; no errors thrown. |
| T2-06 | Maximum Repeat Count (10,000x) | Replay a simple cursor movement macro 10,000 times. | Executes in chunked microtasks; browser UI thread does not crash or trigger "Page Unresponsive" dialog. |
| T2-07 | Script Syntax Error Handling | User script contains invalid JavaScript syntax (e.g. `buffer.lines = (((;`). | Worker catches `SyntaxError`; reports line number and message in UI console; buffer remains untouched. |
| T2-08 | Script Runtime Exception | User script attempts `buffer.getLine(99999).toUpperCase()`. | Worker catches `TypeError`; reports runtime error; editor buffer is untouched (fail-safe). |
| T2-09 | Huge JSON Bundle Import | Import a bundle containing 500 macro definitions (5 MB). | Validates schema efficiently; imports into IndexedDB within 1,000ms without memory exhaustion. |
| T2-10 | Rapid Toolbar Click Spam | Rapidly click Record -> Stop -> Play -> Record within 100ms. | State machine resolves deterministically; no race conditions or unhandled promise rejections. |

---

## 5. Tier 3 — Pairwise Cross-Feature Interactions

```
+----------------------------------------------------------------------------------------------------+
|                                    PAIRWISE INTERACTION MATRIX                                     |
+------------------------------+---------------------------------------------------------------------+
| Interaction Pair             | Verification Requirement                                            |
+------------------------------+---------------------------------------------------------------------+
| Macro Recording × Split Pane | Record keystrokes in Pane A, switch focus to Pane B, replay.        |
|                              | Verifies playback targets the currently focused pane (Decision 11).|
+------------------------------+---------------------------------------------------------------------+
| Macro Playback × Undo Stack  | Replay macro, trigger editor undo (Ctrl+Z), trigger redo (Ctrl+Y).  |
|                              | Verifies Monaco's undo/redo stack is fully coherent and single-step.|
+------------------------------+---------------------------------------------------------------------+
| Web Worker × Dirty State     | Run sort or dedupe transform on saved document.                     |
|                              | Dirty state indicator (●) appears immediately; matches fnv1a hash.  |
+------------------------------+---------------------------------------------------------------------+
| Macro Replay × Find/Replace  | Record macro that opens find, replaces next match, and navigates.   |
|                              | Replaying sequence executes replace on subsequent matches.          |
+------------------------------+---------------------------------------------------------------------+
| Script Runner × Library      | Author script in Script Runner modal, click "Save to Library".      |
|                              | Script is saved as a script macro into IndexedDB notepadxx_macros.  |
+------------------------------+---------------------------------------------------------------------+
| Macro Storage × Backup/Rest. | Create macros, perform workspace restore from backup JSON.          |
|                              | Workspace tabs reload; notepadxx_macros database is NEVER cleared.  |
+------------------------------+---------------------------------------------------------------------+
| Repeat Replay × CommandBar   | Trigger repeat replay via CommandBar command `/macro play 5`.       |
|                              | Replays 5 times cleanly from command palette invocation.            |
+------------------------------+---------------------------------------------------------------------+
| Web Worker × Network Monitor | Ingest 50k lines, run complex script making network calls.           |
|                              | Worker rejects network; context request listener records 0 requests.|
+------------------------------+---------------------------------------------------------------------+
```

---

## 6. Tier 4 — Real-World End-to-End Scenarios

### Scenario 1: Production Server Log Triage Pipeline
- **Persona:** DevOps Engineer inspecting a 50,000-line unsorted production log with duplicate trace lines.
- **Workflow:**
  1. User opens a 50,000-line server log file into a clean tab.
  2. Opens Script Runner / Quick Transform, executes `dedupe`.
  3. Executes `sort-asc` on the remaining unique log entries.
  4. Runs custom script to filter out lines matching `/DEBUG/`.
- **Assertions:**
  - UI remains responsive at 60 FPS (heartbeat interval probe ticks $> 3$ throughout).
  - Memory usage remains bounded; total pipeline duration $< 500$ms.
  - Resulting document has exact expected line count and sorted order.

### Scenario 2: Markdown Checklist & Todo Automation
- **Persona:** Technical Writer formatting 50 raw task lines into GitHub-style checklist items.
- **Workflow:**
  1. User opens a document with 50 unformatted lines.
  2. Clicks "Record Macro", presses `Home`, types `"- [ ] "`, presses `ArrowDown`.
  3. Clicks "Stop Macro".
  4. Opens Repeat dialog, inputs count `49`, clicks "Run".
- **Assertions:**
  - All 50 lines now begin with `"- [ ] "`.
  - Pressing `Ctrl+Z` reverts all 49 repeated operations in a single atomic undo transaction.

### Scenario 3: Cross-Machine Macro Portability & Offline Migration
- **Persona:** Offline Developer migrating custom scripting plugins between air-gapped machines.
- **Workflow:**
  1. User creates 3 custom macros (2 keystroke macros, 1 Web Worker text transformation script).
  2. Opens Macro Library, clicks "Export All to JSON", downloads `notepadxx-macros.json`.
  3. Simulates cold browser restart / fresh profile (or deletes IndexedDB store).
  4. Reopens Macro Library, imports `notepadxx-macros.json`.
- **Assertions:**
  - All 3 macros are restored with original names, descriptions, tags, and action payloads.
  - Executing the restored macros yields identical text output as before export.

### Scenario 4: Developer JSON Normalization & Case Conversion
- **Persona:** Full-Stack Developer standardizing inconsistent API response payloads.
- **Workflow:**
  1. User pastes unformatted JSON with mixed snake_case and camelCase keys.
  2. Opens Script Runner, runs built-in `format-json` with 2-space indentation.
  3. Authors transformation script to convert keys and sorts keys alphabetically.
  4. Verifies logs in the Script Runner output console.
- **Assertions:**
  - Output is valid JSON, strictly formatted and indented.
  - Zero console errors or network leakage.

---

## 7. Quality Gates & Acceptance Verification

Every stage of development must satisfy five quality gates before landing:
1. **Type Safety:** `npx tsc -b` exits with code 0 (zero TypeScript errors).
2. **Lint Cleanliness:** `pnpm run lint` exits with code 0 (zero ESLint errors).
3. **Unit Regression Baseline:** `pnpm test` passes 100% of unit tests.
4. **Playwright E2E Suite:** `pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts` passes cleanly on both Chromium and Firefox.
5. **Zero CDN Leaks:** Production build `pnpm run build` generates 100% locally bundled worker assets with zero unpkg/cdnjs dependencies.
