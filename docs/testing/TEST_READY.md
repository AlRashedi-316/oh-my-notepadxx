# Oh My NotepadXX — Test Suite Ready: Offline Plugin & Macro Scripting Engine

**Document Type:** Test Suite Execution Guide & Coverage Traceability Matrix  
**Status:** READY FOR VERIFICATION  
**Date:** October 12, 2026  
**Governing Documents:** [`TEST_INFRA.md`](TEST_INFRA.md)  

---

## 1. Overview

The E2E test suite for the **Offline Plugin & Macro Scripting Engine** is located at `tests/e2e/macro-scripting.spec.ts`.

It verifies:
- Keystroke & action macro recording (`start`, `pause`, `stop`) and instant playback.
- Configurable repeat count $N$ execution with microtask yielding to protect the browser UI thread from freezing.
- Sandboxed Web Worker batch text transformation (line sorting, deduplicating, JSON formatting) handling up to 50,000 lines without dropped UI frames.
- Web Worker dual-layer sandbox security (hard lockout of `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `BroadcastChannel`, `importScripts`, `indexedDB`, `window`, and `document`).
- Isolated `notepadxx_macros` IndexedDB storage (version 1) persisting across cold page reloads.
- JSON bundle export and import functionality with strict schema validation and error recovery.
- Monaco 0.54 accessible `EditContext` textbox interaction (`.getByRole('textbox', { name: 'Editor content', exact: true })`).
- Adherence to the 5 Repository Axioms (Zero CDN Leaks, Deterministic Dirty State via FNV-1a, Atomic Layout & Pointer Event Safeguards, Decision 11, Sandboxed Previews).

---

## 2. Test Runner Instructions

### 2.1. Prerequisites
Ensure application dependencies and Playwright browsers are installed:
```bash
pnpm install --frozen-lockfile
pnpm exec playwright install chromium firefox
```

Playwright launches the Vite preview server automatically:
```bash
# Playwright launches the preview daemon at http://127.0.0.1:4173
# via webServer in tests/playwright.config.ts
```

### 2.2. Executing the Test Suite

#### Run the Full Macro Scripting E2E Suite (Both Chromium & Firefox)
```bash
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts
```

#### Run on Chromium Only (Fast Interactive Feedback)
```bash
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts --project=chromium
```

#### Run on Firefox Only
```bash
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts --project=firefox
```

#### Run a Specific Test Case by Title
```bash
# Run only Test 1 (Macro recording and instant playback)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "1. Macro recording"

# Run only Test 2 (Repeat count N execution with heartbeat probe)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "2. Repeat count N"

# Run only Test 3 (50,000 lines Web Worker transformation)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "3. Sandboxed Web Worker text transformation"

# Run only Test 4 (Worker sandbox security & lockout)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "4. Web Worker sandbox security"

# Run only Test 5 (Macro Library IndexedDB persistence across reload)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "5. Macro Library IndexedDB persistence"

# Run only Test 6 (JSON bundle export and import)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "6. JSON bundle export and import"

# Run only Test 7 (Watchdog timeout & graceful recovery)
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts -g "7. Catastrophic infinite loop"
```

#### Run with UI Inspector / Headed Mode
```bash
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts --headed
```

#### Run with Debug Trace
```bash
pnpm exec playwright test -c tests/playwright.config.ts tests/e2e/macro-scripting.spec.ts --trace on
```

---

## 3. Coverage Traceability Matrix

| Original Req. | Project Feature | Spec File & Test Name | Verification Objective & Assertion | Quality Gate |
|---|---|---|---|---|
| **R1** (Recording & Replay) | **F1, F2, F3** | `tests/e2e/macro-scripting.spec.ts`<br>`1. Macro recording (start, pause, stop) and instant playback with atomic undo` | • Starts recording, types text, pauses recording, types unrecorded text, resumes, stops.<br>• Replays recorded sequence via Play button and `F4` hotkey.<br>• Verifies single `Ctrl+Z` undo reverts entire playback atomically. | Zero CDN leaks, 100% text fidelity, atomic undo |
| **R1** (Repeat Count N) | **F4** | `tests/e2e/macro-scripting.spec.ts`<br>`2. Repeat count N execution without UI thread freezing (heartbeat interval probe)` | • Sets repeat count $N=25$.<br>• Executes parallel UI heartbeat probe (`setInterval(ticks++, 20)` for 200ms).<br>• Asserts `ticks > 3` (proves zero UI thread freezing).<br>• Verifies all 25 iterations execute and undo atomically. | UI responsiveness maintained; no frame drops |
| **R2** (Worker Scripting) | **F5, F7** | `tests/e2e/macro-scripting.spec.ts`<br>`3. Sandboxed Web Worker text transformation: 50,000 lines processing without dropped frames` | • Loads 50,000-line dataset (3 MB buffer).<br>• Runs built-in transform (`sort-asc`).<br>• Measures heartbeat probe ticks $> 3$ during processing.<br>• Verifies sorted buffer in Monaco and execution $< 500$ms. | 50k lines processed offline $< 500$ms without UI lag |
| **R2** (Sandbox Security) | **F6** | `tests/e2e/macro-scripting.spec.ts`<br>`4. Web Worker sandbox security: hard lockout of network and DOM APIs` | • Executes user script attempting `fetch`, `XMLHttpRequest`, `WebSocket`, `window`, and `document`.<br>• Asserts external request listener captures 0 requests.<br>• Asserts `window` and `document` are undefined; DOM state protected. | 0 network leaks; complete sandbox containment |
| **R3** (Macro Library IDB) | **F8, F10, F11** | `tests/e2e/macro-scripting.spec.ts`<br>`5. Macro Library IndexedDB persistence across page reload` | • Opens Macro Library modal, saves macro with tags.<br>• Directly verifies record in `notepadxx_macros` IndexedDB.<br>• Reloads page (`page.reload()`), verifies macro persists.<br>• Tests library search and filter controls. | Isolated DB; persistent across cold restarts |
| **R3** (JSON Import/Export)| **F9, F11** | `tests/e2e/macro-scripting.spec.ts`<br>`6. JSON bundle export and import functionality with schema validation` | • Exports macro bundle to JSON file via download.<br>• Validates JSON structure (`version`, `macros`).<br>• Imports valid custom JSON bundle, verifies records persisted.<br>• Imports corrupted JSON, asserts validation alert is displayed. | Portable valid JSON; schema rejection on error |
| **R2 / Axiom 5** (Watchdog Recovery) | **F7, F12** | `tests/e2e/macro-scripting.spec.ts`<br>`7. Catastrophic infinite loop watchdog timeout and graceful recovery` | • Executes runaway script `while(true) {}`.<br>• Heartbeat probe confirms UI thread does not freeze.<br>• Watchdog terminates worker at 5,000ms deadline.<br>• Subsequent script executes and recovers buffer safely. | Infallible watchdog; non-blocking recovery |

---

## 4. Key Environmental Characteristics

1. **Monaco 0.54 Accessible EditContext:**  
   Chromium uses `EditContext` by default in Monaco 0.54. Tests target `.getByRole('textbox', { name: 'Editor content', exact: true })` and use native keyboard events (`page.keyboard.type()`, `page.keyboard.press()`) rather than hidden `<textarea>` element value manipulations.
2. **Deterministic Dirty State Tracking:**  
   Modifications compute the 32-bit FNV-1a hash (`fnv1a`). Transformations preserve line endings (`\r\n` vs `\n`) to prevent false dirty triggers.
3. **Modal Pointer-Events Safety:**  
   After opening and closing modals (`MacroLibraryModal`, `ScriptRunnerModal`, `RepeatPlayPopover`), every test validates:
   ```ts
   expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
   ```
4. **Isolated Storage Namespace:**  
   Macro storage operates exclusively in `notepadxx_macros` IndexedDB (version 1), ensuring workspace note backups and restores never clear or collide with user macros.
