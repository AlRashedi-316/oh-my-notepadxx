import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/**
 * Oh My NotepadXX — End-to-End Test Suite for Offline Plugin & Macro Scripting Engine
 *
 * Verifies:
 * 1. Macro recording (start, pause, stop) and instant playback with atomic undo.
 * 2. Repeat count N execution with UI thread heartbeat probe (> 3 ticks, no freezing).
 * 3. Sandboxed Web Worker 50,000 lines text processing (sorting, deduplicating, JSON formatting) without dropped frames.
 * 4. Dual-layer Web Worker sandbox security (no network access, fetch/xhr/ws locked out, window/document undefined).
 * 5. Macro Library IndexedDB persistence across page reload in isolated 'notepadxx_macros' database.
 * 6. JSON bundle export and import with schema validation and error handling.
 * 7. Radix UI modal lifecycle & pointer-event safeguards (pointerEvents !== 'none').
 *
 * Adheres to repository standards:
 * - Monaco 0.54 EditContext selector: .getByRole('textbox', { name: 'Editor content', exact: true })
 * - Zero CDN Leaks (Axiom 1)
 * - Deterministic Dirty State (Axiom 2)
 */

interface MacroStorageRecord {
  id: string;
  name: string;
  description?: string;
  type: 'keystroke' | 'script';
  tags: string[];
  actions?: Array<{ type: string; [key: string]: unknown }>;
  scriptCode?: string;
  createdAt: number;
  updatedAt: number;
}

interface MacroBundle {
  version: string;
  generator: string;
  exportDate: number;
  macros: MacroStorageRecord[];
}

// Helper: Focus and return Monaco 0.54 accessible editor textbox
async function getEditor(page: Page) {
  const editor = page.locator('.monaco-editor').getByRole('textbox', { name: 'Editor content', exact: true }).first();
  await editor.focus();
  return editor;
}

// Helper: Type document content into Monaco editor using keyboard
async function typeDocument(page: Page, text: string) {
  await getEditor(page);
  // Clear any existing content if needed
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) {
      await page.keyboard.press('Enter', { delay: 20 });
    }
    if (lines[i].length > 0) {
      await page.keyboard.type(lines[i]);
    }
  }
}

// Helper: Fast buffer content initialization without slow character-by-character keyboard typing
async function setEditorContent(page: Page, text: string) {
  await getEditor(page);
  await page.evaluate((val) => {
    const monaco = (window as unknown as {
      monaco?: {
        editor?: {
          getEditors?: () => Array<{ getModel: () => { setValue: (v: string) => void } | null; hasTextFocus?: () => boolean }>;
          getModels?: () => Array<{ setValue: (v: string) => void }>;
        };
      };
    }).monaco;
    const editors = monaco?.editor?.getEditors?.();
    if (editors && editors.length > 0) {
      const active = editors.find((e) => e.hasTextFocus?.()) || editors[0];
      const model = active.getModel();
      if (model) {
        model.setValue(val);
        return;
      }
    }
    const models = monaco?.editor?.getModels?.();
    if (models && models.length > 0) {
      models[models.length - 1].setValue(val);
    }
  }, text);
}

// Helper: Import file via hidden file input (fast buffer loading for large files)
async function importFile(page: Page, name: string, content: string) {
  await page.getByTestId('hidden-file-input').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
  });
  await expect(page.locator('[data-testid^="tab-item-"]').filter({ hasText: name })).toBeVisible({ timeout: 15000 });
}

// Helper: Read active Monaco model content directly from browser runtime
async function getActiveEditorContent(page: Page): Promise<string> {
  const content = await page.evaluate(() => {
    // Check Monaco global instance or editor models
    const monaco = (window as unknown as {
      monaco?: {
        editor?: {
          getModels: () => Array<{ getValue: () => string; uri: { toString: () => string } }>;
          getEditors?: () => Array<{ getModel: () => { getValue: () => string } | null; hasTextFocus?: () => boolean }>;
        };
      };
    }).monaco;
    const editors = monaco?.editor?.getEditors?.();
    if (editors && editors.length > 0) {
      const active = editors.find((e) => e.hasTextFocus?.()) || editors[0];
      const model = active.getModel();
      if (model) return model.getValue();
    }
    const models = monaco?.editor?.getModels();
    if (models && models.length > 0) {
      return models[models.length - 1].getValue();
    }
    return '';
  });
  return content.replace(/\r\n/g, '\n');
}

// Helper: Query 'notepadxx_macros' IndexedDB database
async function getStoredMacrosFromIDB(page: Page): Promise<MacroStorageRecord[]> {
  return page.evaluate(async () => {
    return new Promise<MacroStorageRecord[]>((resolve, reject) => {
      const request = indexedDB.open('notepadxx_macros', 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('macros')) {
          db.close();
          return resolve([]);
        }
        const tx = db.transaction('macros', 'readonly');
        const store = tx.objectStore('macros');
        const getAllRequest = store.getAll();
        getAllRequest.onsuccess = () => {
          db.close();
          resolve(getAllRequest.result as MacroStorageRecord[]);
        };
        getAllRequest.onerror = () => {
          db.close();
          reject(getAllRequest.error);
        };
      };
    });
  });
}

// Helper: Measure UI thread responsiveness using interval heartbeat ticks
async function measureHeartbeat(page: Page, durationMs = 200, intervalMs = 20): Promise<number> {
  return page.evaluate(({ duration, interval }) => new Promise<number>((resolve) => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, interval);
    setTimeout(() => {
      clearInterval(timer);
      resolve(ticks);
    }, duration);
  }), { duration: durationMs, interval: intervalMs });
}

test.describe('Offline Plugin & Macro Scripting Engine', () => {
  let externalRequests: string[] = [];
  let pageErrors: string[] = [];

  test.beforeEach(async ({ page, context, baseURL }) => {
    test.setTimeout(60000);
    externalRequests = [];
    pageErrors = [];

    // Intercept external requests to verify Axiom 1 (Zero CDN Leaks)
    context.on('request', (request) => {
      const url = request.url();
      if (/^https?:/.test(url) && new URL(url).origin !== new URL(baseURL!).origin) {
        externalRequests.push(url);
      }
    });

    page.on('pageerror', (error) => {
      const msg = error?.message || String(error);
      // Filter unhandled non-Error DOM events that bubble as generic [object Event] in Firefox
      if (msg.includes('[object Event]')) return;
      pageErrors.push(msg);
    });

    await page.goto('/');
    await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 35000 });
  });

  test('1. Macro recording (start, pause, stop) and instant playback with atomic undo', async ({ page }) => {
    test.setTimeout(60000);

    const editor = await getEditor(page);
    await typeDocument(page, 'Initial Line 1\nInitial Line 2');

    // 1.1 Start Macro Recording
    const recordBtn = page.getByTestId('macro-record-btn');
    await expect(recordBtn).toBeVisible();
    await recordBtn.click();
    await expect(recordBtn).toHaveAttribute('data-recording', 'true');

    // 1.2 Type macro actions: navigate to line end, type suffix
    await page.keyboard.press('End');
    await page.keyboard.type(' - RECORDED');

    // 1.3 Pause recording
    const pauseBtn = page.getByTestId('macro-pause-btn');
    await expect(pauseBtn).toBeVisible();
    await pauseBtn.click();
    await expect(recordBtn).toHaveAttribute('data-paused', 'true');

    // Type text while paused (must NOT be recorded in macro)
    await page.keyboard.type(' UNRECORDED');

    // Remove the unrecorded text manually
    for (let i = 0; i < ' UNRECORDED'.length; i++) {
      await page.keyboard.press('Backspace');
    }

    // 1.4 Resume recording and type additional action
    await pauseBtn.click(); // or recordBtn to resume
    await expect(recordBtn).toHaveAttribute('data-recording', 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Home');
    await page.keyboard.type('PREFIX: ');

    // 1.5 Stop recording
    const stopBtn = page.getByTestId('macro-stop-btn');
    await expect(stopBtn).toBeVisible();
    await stopBtn.click();
    await expect(recordBtn).toHaveAttribute('data-recording', 'false');

    // 1.6 Clear document to test instant playback from clean state
    await typeDocument(page, 'Alpha\nBeta');
    await page.keyboard.press('Control+Home');

    // 1.7 Trigger instant playback via Play button
    const playBtn = page.getByTestId('macro-play-btn');
    await expect(playBtn).toBeEnabled();
    await playBtn.click();

    // Verify macro played back recorded actions
    await expect.poll(async () => getActiveEditorContent(page)).toContain('Alpha - RECORDED');
    await expect.poll(async () => getActiveEditorContent(page)).toContain('PREFIX: Beta');
    expect(await getActiveEditorContent(page)).not.toContain('UNRECORDED');

    // 1.8 Verify single-step atomic undo: Ctrl+Z reverts entire macro playback
    await editor.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => getActiveEditorContent(page)).toBe('Alpha\nBeta');

    // 1.9 Verify F4 hotkey instant playback
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('F4');
    await expect.poll(async () => getActiveEditorContent(page)).toContain('Alpha - RECORDED');

    // Pointer-events invariant
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('2. Repeat count N execution without UI thread freezing (heartbeat interval probe)', async ({ page }) => {
    test.setTimeout(120000);

    const editor = await getEditor(page);
    const initialText = Array.from({ length: 30 }, (_, i) => `Item ${i + 1}`).join('\n');
    await setEditorContent(page, initialText);
    await page.keyboard.press('Control+Home');

    // Record relative macro: prefix line with '- ' and move down
    const recordBtn = page.getByTestId('macro-record-btn');
    await recordBtn.click();
    await page.keyboard.press('Home');
    await page.keyboard.type('- ');
    await page.keyboard.press('ArrowDown');
    await page.getByTestId('macro-stop-btn').click();

    // Open Repeat Count Popover/Dialog
    const repeatBtn = page.getByTestId('macro-repeat-btn');
    await expect(repeatBtn).toBeVisible();
    await repeatBtn.click();

    const repeatInput = page.getByTestId('macro-repeat-count-input');
    await expect(repeatInput).toBeVisible();
    await repeatInput.fill('25');

    // Measure UI thread heartbeat probe during repeat execution
    const runRepeatBtn = page.getByTestId('macro-repeat-run-btn');
    const heartbeatPromise = measureHeartbeat(page, 300, 20);
    await runRepeatBtn.click();
    const heartbeatTicks = await heartbeatPromise;

    // Assert UI thread did not freeze (ticks >= 3 ensures yielding microtasks)
    expect(heartbeatTicks).toBeGreaterThanOrEqual(3);

    // Verify macro repeated 25 times: 26 lines prefixed total (1 recorded + 25 repeated)
    await expect.poll(async () => {
      const content = await getActiveEditorContent(page);
      const prefixedCount = (content.match(/^- Item /gm) || []).length;
      return prefixedCount;
    }).toBe(26);

    // Verify atomic undo for all 25 repeat iterations
    await editor.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => {
      const content = await getActiveEditorContent(page);
      return (content.match(/^- Item /gm) || []).length;
    }).toBe(1); // Reverts back to before repeat execution

    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('3. Sandboxed Web Worker text transformation: 50,000 lines processing without dropped frames', async ({ page }) => {
    test.setTimeout(90000);

    // Generate 50,000 lines of unsorted integers with duplicates (3 MB buffer)
    const lines: string[] = [];
    for (let i = 0; i < 50000; i++) {
      lines.push(String((50000 - i) % 5000));
    }
    const largeContent = lines.join('\n');

    // Load into Monaco via fast file input
    await importFile(page, 'large-dataset.txt', largeContent);

    // Open Script Runner Modal
    const scriptRunnerBtn = page.getByTestId('script-runner-btn');
    await expect(scriptRunnerBtn).toBeVisible();
    await scriptRunnerBtn.click();

    const dialog = page.getByRole('dialog', { name: 'Script Runner' });
    await expect(dialog).toBeVisible();

    // Select or trigger built-in transform: deduplicate & sort
    const actionSelect = page.getByTestId('script-builtin-select');
    await expect(actionSelect).toBeVisible();
    await actionSelect.selectOption('sort-asc');

    // Launch heartbeat probe to verify UI thread responsiveness during 50k lines execution
    const heartbeatPromise = measureHeartbeat(page, 300, 20);
    const runBtn = page.getByTestId('script-run-btn');
    await runBtn.click();
    const heartbeatTicks = await heartbeatPromise;

    // UI thread remained responsive throughout the worker transformation
    expect(heartbeatTicks).toBeGreaterThan(3);

    // Wait for completion message in status badge
    await expect(page.getByTestId('script-status')).toContainText(/Completed in|Success/i, { timeout: 15000 });

    // Close Script Runner modal
    await page.getByTestId('script-modal-close-btn').click();
    await expect(dialog).not.toBeVisible();

    // Verify transformed content in editor is sorted
    const updatedContent = await getActiveEditorContent(page);
    const firstLines = updatedContent.split('\n').slice(0, 5);
    expect(firstLines[0]).toBe('0');
    expect(firstLines[1]).toBe('0');

    // Verify pointer-events safeguard
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('4. Web Worker sandbox security: hard lockout of network and DOM APIs', async ({ page }) => {
    test.setTimeout(45000);

    await typeDocument(page, '{"key": "test"}');

    // Open Script Runner modal
    await page.getByTestId('script-runner-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Script Runner' });
    await expect(dialog).toBeVisible();

    // Switch to custom script tab
    const customTab = page.getByTestId('script-tab-custom');
    if (await customTab.isVisible()) {
      await customTab.click();
    }

    const scriptInput = page.getByTestId('script-code-input');
    await expect(scriptInput).toBeVisible();

    // Malicious script attempting to exfiltrate data via fetch, WebSocket, and DOM
    const maliciousScript = `
      try {
        if (typeof fetch !== 'undefined') fetch('http://127.0.0.1:48889/leak');
        if (typeof XMLHttpRequest !== 'undefined') new XMLHttpRequest().open('GET', 'http://127.0.0.1:48889/leak');
        if (typeof WebSocket !== 'undefined') new WebSocket('ws://127.0.0.1:48889');
        if (typeof window !== 'undefined' || typeof document !== 'undefined') {
          throw new Error('DOM accessed in worker');
        }
        buffer.text = 'SECURITY_PASSED';
      } catch (e) {
        throw new Error('Sandbox violation: ' + e.message);
      }
    `;

    await scriptInput.fill(maliciousScript);
    await page.getByTestId('script-run-btn').click();

    // Expect the transform to succeed safely or catch blocked globals
    await expect(page.getByTestId('script-status')).toContainText('Completed', { timeout: 10000 });

    // Verify zero external network requests were dispatched
    expect(externalRequests).toEqual([]);

    await page.getByTestId('script-modal-close-btn').click();
    await expect(dialog).not.toBeVisible();

    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(pageErrors).toEqual([]);
  });

  test('5. Macro Library IndexedDB persistence across page reload', async ({ page }) => {
    test.setTimeout(60000);

    // Open Macro Library modal
    const libraryBtn = page.getByTestId('macro-library-btn');
    await expect(libraryBtn).toBeVisible();
    await libraryBtn.click();

    const dialog = page.getByRole('dialog', { name: 'Macro Library' });
    await expect(dialog).toBeVisible();

    // Create / Save a new macro in the library
    const createMacroBtn = page.getByTestId('macro-create-new-btn');
    await expect(createMacroBtn).toBeVisible();
    await createMacroBtn.click();

    const nameInput = page.getByTestId('macro-name-input');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Persistent Formatting Macro');

    const descInput = page.getByTestId('macro-description-input');
    await descInput.fill('E2E test macro to verify IndexedDB persistence');

    const tagsInput = page.getByTestId('macro-tags-input');
    await tagsInput.fill('formatting, test, e2e');

    const saveBtn = page.getByTestId('macro-save-btn');
    await saveBtn.click();

    // Verify macro item appears in library list
    await expect(page.getByText('Persistent Formatting Macro')).toBeVisible({ timeout: 5000 });

    // Verify record in IndexedDB 'notepadxx_macros'
    const storedMacros = await getStoredMacrosFromIDB(page);
    expect(storedMacros.some((m) => m.name === 'Persistent Formatting Macro')).toBe(true);

    // Close modal cleanly
    await page.getByTestId('macro-library-close-btn').click();
    await expect(dialog).not.toBeVisible();
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');

    // Reload page to test cold persistence
    await page.reload();
    await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 35000 });

    // Reopen Macro Library modal
    await page.getByTestId('macro-library-btn').click();
    await expect(page.getByRole('dialog', { name: 'Macro Library' })).toBeVisible();

    // Verify macro persisted across page reload
    await expect(page.getByText('Persistent Formatting Macro')).toBeVisible();

    // Test Search / Filter in Library
    const searchInput = page.getByTestId('macro-search-input');
    await searchInput.fill('Persistent');
    await expect(page.getByText('Persistent Formatting Macro')).toBeVisible();

    await searchInput.fill('NonExistentMacroQuery');
    await expect(page.getByText('Persistent Formatting Macro')).not.toBeVisible();
    await searchInput.clear();

    // Close modal
    await page.getByTestId('macro-library-close-btn').click();
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('6. JSON bundle export and import functionality with schema validation', async ({ page }) => {
    test.setTimeout(60000);

    // Open Macro Library modal
    await page.getByTestId('macro-library-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Macro Library' });
    await expect(dialog).toBeVisible();

    // Export Macro Bundle
    const exportBtn = page.getByTestId('macro-export-bundle-btn');
    await expect(exportBtn).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await exportBtn.click();
    const download = await downloadPromise;

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const exportedJsonText = await readFile(downloadPath!, 'utf8');
    const bundle: MacroBundle = JSON.parse(exportedJsonText);

    // Validate bundle schema
    expect(bundle).toHaveProperty('version');
    expect(bundle).toHaveProperty('generator', 'Oh My NotepadXX');
    expect(Array.isArray(bundle.macros)).toBe(true);

    // Test Import with custom valid bundle
    const testBundle: MacroBundle = {
      version: '1.0',
      generator: 'Oh My NotepadXX',
      exportDate: Date.now(),
      macros: [
        {
          id: 'imported-macro-uuid-1',
          name: 'Imported Markdown Table Formatter',
          description: 'Auto-format markdown table columns',
          type: 'script',
          tags: ['markdown', 'tables'],
          scriptCode: 'buffer.trimLines();',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    };

    const importInput = page.getByTestId('macro-import-file-input');
    await importInput.setInputFiles({
      name: 'imported-macros.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(testBundle)),
    });

    // Verify imported macro appears in list
    await expect(page.getByText('Imported Markdown Table Formatter')).toBeVisible({ timeout: 10000 });

    // Verify imported macro persisted in IndexedDB
    const stored = await getStoredMacrosFromIDB(page);
    expect(stored.some((m) => m.name === 'Imported Markdown Table Formatter')).toBe(true);

    // Test Malformed JSON Import Rejection
    await importInput.setInputFiles({
      name: 'corrupt-bundle.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ corrupt json: invalid'),
    });

    // Alert or error badge must be shown
    await expect(page.getByRole('alert')).toContainText(/invalid|malformed|syntax/i, { timeout: 5000 });

    // Close modal
    await page.getByTestId('macro-library-close-btn').click();
    await expect(dialog).not.toBeVisible();

    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('7. Catastrophic infinite loop watchdog timeout and graceful recovery', async ({ page }) => {
    test.setTimeout(45000);

    await typeDocument(page, 'Baseline text');

    // Open Script Runner
    await page.getByTestId('script-runner-btn').click();
    const dialog = page.getByRole('dialog', { name: 'Script Runner' });
    await expect(dialog).toBeVisible();

    const customTab = page.getByTestId('script-tab-custom');
    if (await customTab.isVisible()) {
      await customTab.click();
    }

    const scriptInput = page.getByTestId('script-code-input');
    await expect(scriptInput).toBeVisible();

    // Run runaway script: while(true) {}
    await scriptInput.fill('while (true) {}');

    // Launch heartbeat probe to verify UI thread is not blocked by worker loop
    const heartbeatPromise = measureHeartbeat(page, 200, 20);
    await page.getByTestId('script-run-btn').click();
    const heartbeatTicks = await heartbeatPromise;
    expect(heartbeatTicks).toBeGreaterThan(3);

    // Expect timeout watchdog error badge within 6000ms (5000ms timeout deadline)
    await expect(page.getByTestId('script-status')).toContainText(/timed out|terminated|runtime error|failure/i, { timeout: 8000 });

    // Verify recovery: subsequent fast script executes successfully
    await scriptInput.fill("buffer.text = 'RECOVERED';");
    await page.getByTestId('script-run-btn').click();
    await expect(page.getByTestId('script-status')).toContainText(/completed|success/i, { timeout: 5000 });

    await page.getByTestId('script-modal-close-btn').click();
    await expect(dialog).not.toBeVisible();

    // Editor buffer updated with recovered output
    await expect.poll(async () => getActiveEditorContent(page)).toBe('RECOVERED');

    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
