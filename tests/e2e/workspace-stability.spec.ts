import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Read-only diagnostics: use Monaco's public model API and App's actual current refs,
// not textarea contents (Monaco's textarea is an input/composition buffer, not the document).
async function workspaceProbe(page: Page) {
  return page.evaluate(() => {
    type Hook = { memoizedState?: unknown; next?: Hook };
    type Fiber = { memoizedState?: Hook; return?: Fiber };
    type Editor = { getModel(): { getValue(): string; uri: { toString(): string } } | null };
    let element: HTMLElement | null = document.querySelector('.monaco-editor');
    while (element) {
      const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
      let fiber = key ? Reflect.get(element, key) as Fiber : undefined;
      while (fiber) {
        const refs: unknown[] = [];
        let reactTabs: Array<{ id: number; content: string }> | undefined;
        for (let hook = fiber.memoizedState; hook; hook = hook.next) {
          refs.push((hook.memoizedState as { current?: unknown } | undefined)?.current);
          if (Array.isArray(hook.memoizedState) && hook.memoizedState.some((file) => typeof file?.content === 'string' && typeof file?.id === 'number')) reactTabs = hook.memoizedState;
        }
        const editors = refs.find((ref) => ref && typeof ref === 'object' && typeof (ref as { a?: Editor }).a?.getModel === 'function') as { a: Editor; b?: Editor } | undefined;
        const tabs = refs.find((ref) => Array.isArray(ref) && ref.some((file) => typeof file?.content === 'string' && typeof file?.id === 'number')) as Array<{ id: number; content: string }> | undefined;
        const layout = refs.find((ref) => ref && typeof ref === 'object' && 'panes' in ref) as { focused: 'a' | 'b'; panes: { a: { fileId: number }; b?: { fileId: number } } } | undefined;
        if (editors && tabs && layout) {
          const model = editors[layout.focused]?.getModel();
          const fileId = layout.panes[layout.focused]?.fileId;
          return { fileId, modelUri: model?.uri.toString(), modelContent: model?.getValue(), liveContent: tabs.find((tab) => tab.id === fileId)?.content, reactContent: reactTabs?.find((tab) => tab.id === fileId)?.content, inputKind: (document.activeElement as HTMLElement & { editContext?: unknown })?.editContext ? 'EditContext' : document.activeElement?.tagName, focused: Boolean(document.activeElement?.closest('.monaco-editor')) };
        }
        fiber = fiber.return;
      }
      element = element.parentElement;
    }
    return null;
  });
}

async function typeDocument(page: Page, text: string) {
  await expect.poll(async () => {
    const probe = await workspaceProbe(page);
    return Boolean(probe && probe.modelUri === `file:///${probe.fileId}`);
  }).toBe(true);
  // Chromium uses EditContext by default in Monaco 0.54; its hidden textarea
  // is NOT the active input. Focus the actual accessible textbox on either engine.
  await page.locator('.monaco-editor').getByRole('textbox', { name: 'Editor content', exact: true }).focus();
  await expect.poll(async () => (await workspaceProbe(page))?.focused).toBe(true);
  // Real keystrokes with explicit Enter, not a multi-line insertText/composition buffer mutation.
  for (const [index, line] of text.split('\n').entries()) {
    if (index) await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  const probe = await workspaceProbe(page);
  expect(probe?.modelContent?.replace(/\r\n/g, '\n')).toBe(text);
  expect(probe?.liveContent?.replace(/\r\n/g, '\n')).toBe(text);
}

async function command(page: Page, text: string) {
  await page.getByTestId('command-bar-btn').click();
  await page.getByTestId('command-palette-input').fill(text);
  await page.getByTestId('command-palette-input').press('Enter');
  await expect(page.getByTestId('command-palette-input')).not.toBeVisible();
}

async function backup(page: Page) {
  const downloaded = page.waitForEvent('download', { timeout: 5000 });
  void downloaded.catch(() => undefined);
  await command(page, '/backup');
  const file = await downloaded.catch(async (error) => {
    throw new Error(`Backup produced no download. Warning: ${await page.getByTestId('storage-warning').textContent().catch(() => '')}. Model/live: ${JSON.stringify(await workspaceProbe(page))}`, { cause: error });
  });
  return JSON.parse(await readFile((await file.path())!, 'utf8'));
}

async function stores(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('notepadxx');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(['files', 'settings'], 'readonly');
      const all = (name: string) => new Promise<unknown[]>((resolve, reject) => {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return await Promise.all([all('files'), all('settings')]);
    } finally { db.close(); }
  });
}

async function chooseRestore(page: Page, data: unknown) {
  const chosen = page.waitForEvent('filechooser');
  await command(page, '/restore');
  await (await chosen).setFiles({ name: 'restore.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
}

test.describe('Workspace data/model/focus stability', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    await page.goto('/');
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });
    await expect.poll(async () => {
      const probe = await workspaceProbe(page);
      return Boolean(probe && probe.modelUri === `file:///${probe.fileId}`);
    }).toBe(true);
  });

  test('typed Enter dispatches once and dialog transitions release focus/pointer isolation', async ({ page }) => {
    await command(page, '/new');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);
    await command(page, '/newfile');
    await page.getByTestId('new-file-name-input').fill('focus.md');
    await page.getByTestId('new-file-create-btn').click();
    await expect(page.getByTestId('new-file-name-input')).not.toBeVisible();
    await command(page, '/template rust');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(4);
    await expect(page.locator('.monaco-editor')).toContainText('fn main()');
    await page.getByTestId('command-bar-btn').click();
    await page.getByTestId('command-palette-input').fill('/template');
    await page.getByTestId('template-item-python').click();
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(5);
    await expect(page.locator('.monaco-editor')).toContainText('def main()');
    expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
  });

  test('focused Monaco shortcuts work, slash stays text, immediate backup contains exact last bytes', async ({ page }) => {
    await page.getByTestId('add-tab-btn').click();
    const sentinel = 'last-key 😀\n/ stays text';
    await typeDocument(page, sentinel);
    await page.keyboard.press('Alt+Z');
    await expect(page.getByTestId('pane-a-wrap-btn')).toHaveAttribute('data-wrap-active', 'true');
    await expect(page.getByTestId('search-query-input')).not.toBeVisible();
    const result = await backup(page);
    expect(result.backup.database.stores.files.at(-1).content?.replace(/\r\n/g, '\n')).toBe(sentinel);
    expect(result.backup.database.stores.settings.find((s: { key: string }) => s.key === 'layout').value.panes.a.wrap).toBe(true);
    await page.locator('.monaco-editor').getByRole('textbox', { name: 'Editor content', exact: true }).focus();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await page.keyboard.press('Control+s');
        await page.waitForSelector('[data-testid="save-as-dialog"]');
        await page.click('[data-testid="save-as-submit-btn"]');
      })(),
    ]);
    expect((await readFile((await download.path())!, 'utf8')).replace(/\r\n/g, '\n')).toBe(sentinel);
  });

  test('source+preview survives backup/reload/restore and never creates a second editable model', async ({ page }) => {
    await command(page, '/template markdown');
    await page.locator('[data-testid^="tab-item-"]').last().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close other tabs', exact: true }).click();
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(1);
    await command(page, '/preview side');
    await expect(page.getByTestId('markdown-preview')).toBeVisible();
    await expect(page.locator('.monaco-editor')).toHaveCount(1);
    const result = await backup(page);
    await page.reload();
    await expect(page.getByTestId('markdown-preview')).toBeVisible();
    await page.getByTestId('pane-b-preview-btn').click();
    await expect(page.locator('.monaco-editor')).toHaveCount(1);
    await chooseRestore(page, result);
    await page.getByRole('button', { name: 'Yes, Restore', exact: true }).click();
    await expect(page.getByText('Restore completed successfully!')).toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(page.getByTestId('markdown-preview')).toBeVisible();
    await expect(page.locator('.monaco-editor')).toHaveCount(1);
  });

  test('invalid backup never confirms, mid-transaction failure rolls back BOTH real IDB stores and retains live editor', async ({ page }) => {
    const result = await backup(page);
    result.backup.database.stores.files.push({ ...result.backup.database.stores.files[0] });
    await chooseRestore(page, result);
    await expect(page.getByText(/Invalid backup:/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Yes, Restore', exact: true })).not.toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    result.backup.database.stores.files.pop();
    result.backup.database.stores.files[0].content = '__restore_injected_failure__';
    const before = await stores(page);
    const beforeModel = await workspaceProbe(page);
    await page.evaluate(async () => {
      // App closes its writer connection before the abort event is delivered. Keep a
      // separate observer connection, and publish the promise BEFORE starting restore.
      const observer = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('notepadxx');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      type Probe = { written: boolean; cleared: string[]; stores: unknown[][] };
      let resolveProbe!: (value: Probe) => void;
      let rejectProbe!: (error: unknown) => void;
      (window as unknown as { restoreRollback: Promise<Probe> }).restoreRollback = new Promise((resolve, reject) => { resolveProbe = resolve; rejectProbe = reject; });
      const cleared: string[] = [];
      const originalClear = IDBObjectStore.prototype.clear;
      IDBObjectStore.prototype.clear = function () {
        const request = originalClear.call(this);
        request.addEventListener('success', () => cleared.push(this.name), { once: true });
        return request;
      };
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, key) {
        if (this.name === 'files' && value.content === '__restore_injected_failure__') {
          const transaction = this.transaction;
          let written = false;
          transaction.addEventListener('abort', () => {
            try {
              const tx = observer.transaction(['files', 'settings'], 'readonly');
              const all = (name: string) => new Promise<unknown[]>((resolve, reject) => {
                const request = tx.objectStore(name).getAll();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
              void Promise.all([all('files'), all('settings')]).then((values) => resolveProbe({ written, cleared, stores: values }), rejectProbe).finally(() => observer.close());
            } catch (error) { observer.close(); rejectProbe(error); }
          }, { once: true });
          const request = key === undefined ? original.call(this, value) : original.call(this, value, key);
          request.addEventListener('success', () => { written = true; transaction.abort(); }, { once: true });
          return request;
        }
        return key === undefined ? original.call(this, value) : original.call(this, value, key);
      };
    });
    await chooseRestore(page, result);
    await page.getByRole('button', { name: 'Yes, Restore', exact: true }).click();
    await expect(page.getByText(/Restore failed; previous live workspace/)).toBeVisible();
    // Capture at the real abort event, before a legitimate background retry can start.
    const after = await page.evaluate(() => (window as unknown as { restoreRollback: Promise<{ written: boolean; cleared: string[]; stores: unknown[][] }> }).restoreRollback);
    expect(after.written).toBe(true);
    expect(after.cleared).toEqual(['files', 'settings', 'excalidraw_scenes']);
    expect(after.stores[0]).toEqual(before[0]);
    expect(after.stores[1]).toEqual(before[1]);
    expect(await workspaceProbe(page)).toMatchObject({ modelUri: beforeModel!.modelUri, modelContent: beforeModel!.modelContent, liveContent: beforeModel!.liveContent });
    await expect(page.locator('.monaco-editor')).toContainText('Welcome to Oh My NotepadXX');
  });

  test('denied storage retains usable live notes and explicitly labelled emergency bytes', async ({ browser, baseURL }) => {
    const context = await browser.newContext();
    try {
      await context.addInitScript(() => { indexedDB.open = () => { throw new DOMException('Storage denied', 'SecurityError'); }; });
      const page = await context.newPage();
      await page.goto(baseURL!);
      await expect(page.getByTestId('storage-warning')).toContainText(/Storage (unavailable|failed):.*Storage denied/);
      await expect(page.getByRole('button', { name: 'Download note', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Emergency backup (live workspace)', exact: true })).toBeVisible();
      await page.getByTestId('add-tab-btn').click();
      await typeDocument(page, 'emergency 😀');
      const downloaded = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Emergency backup (live workspace)', exact: true }).click();
      const file = await downloaded;
      expect(file.suggestedFilename()).toContain('emergency-live-workspace');
      const result = JSON.parse(await readFile((await file.path())!, 'utf8'));
      expect(result.backup.database.stores.files.at(-1).content).toBe('emergency 😀');
    } finally { await context.close(); }
  });

  test('a clean second window live-syncs another window\'s writes without a conflict banner', async ({ page, context }) => {
    await backup(page);
    const second = await context.newPage();
    await second.goto('/');
    await expect(second.locator('.monaco-editor')).toBeVisible();
    await page.getByTestId('add-tab-btn').click();
    await backup(page);
    await expect(second.locator('[data-testid^="tab-item-"]')).toHaveCount(2, { timeout: 10000 });
    await second.getByTestId('add-tab-btn').click();
    await command(second, '/backup');
    await expect(second.getByTestId('storage-warning')).toHaveCount(0);
    await expect(second.locator('[data-testid^="tab-item-"]')).toHaveCount(3);
    await second.close();
  });

  test('another window cannot silently overwrite newer persisted workspace', async ({ page, context }) => {
    await backup(page);
    const second = await context.newPage();
    // Simulate a window that cannot receive sync messages: the optimistic lock must still protect data.
    await second.addInitScript(() => { Object.defineProperty(window, 'BroadcastChannel', { value: undefined, configurable: true }); });
    await second.goto('/');
    await expect(second.locator('.monaco-editor')).toBeVisible();
    await page.getByTestId('add-tab-btn').click();
    await backup(page);
    const expected = await stores(page);
    await second.getByTestId('add-tab-btn').click();
    await command(second, '/backup');
    await expect(second.getByTestId('storage-warning')).toContainText('another window');
    expect((await stores(page))[0]).toEqual(expected[0]);
    await second.close();
  });

  test('closing before debounce cannot resurrect the deleted file after reload', async ({ page }) => {
    await page.getByTestId('add-tab-btn').click();
    const closedId = await page.locator('[data-testid^="tab-item-"]').last().getAttribute('data-testid');
    await typeDocument(page, 'pending file that must not resurrect');
    await expect(page.getByTestId(closedId!).getByTitle('Unsaved changes since last download')).toBeVisible();
    await page.getByTestId('close-btn').click();
    await page.getByTestId('confirm-close-tab-btn').click();
    const result = await backup(page);
    expect(result.backup.database.stores.files).toHaveLength(1);
    expect(result.backup.database.stores.files[0].content).toBe('Welcome to Oh My NotepadXX');
    await page.reload();
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(1);
    await expect(page.getByTestId(closedId!)).not.toBeVisible();
  });

  test('completed native reads merge with latest tabs, and pre-restore readers cannot enter the restored generation', async ({ page }) => {
    await page.evaluate(() => {
      const original = FileReader.prototype.readAsText;
      FileReader.prototype.readAsText = function (blob, encoding) {
        const callback = this.onload;
        delete (window as unknown as { finishSlowRead?: () => void }).finishSlowRead;
        this.onload = (event) => {
          (window as unknown as { finishSlowRead: () => void }).finishSlowRead = () => callback?.call(this, event);
        };
        original.call(this, blob, encoding);
      };
    });
    await page.getByTestId('hidden-file-input').setInputFiles({ name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from('native delayed read') });
    await page.waitForFunction(() => Boolean((window as unknown as { finishSlowRead?: () => void }).finishSlowRead));
    await page.getByTestId('add-tab-btn').click();
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);
    await page.evaluate(() => (window as unknown as { finishSlowRead: () => void }).finishSlowRead());
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(3);
    const saved = await backup(page);
    await page.getByTestId('hidden-file-input').setInputFiles({ name: 'obsolete.txt', mimeType: 'text/plain', buffer: Buffer.from('must not enter restored workspace') });
    await page.waitForFunction(() => Boolean((window as unknown as { finishSlowRead?: () => void }).finishSlowRead));
    await chooseRestore(page, saved);
    await page.getByRole('button', { name: 'Yes, Restore', exact: true }).click();
    await expect(page.getByText('Restore completed successfully!')).toBeVisible();
    await page.getByRole('button', { name: 'OK', exact: true }).click();
    await page.evaluate(() => (window as unknown as { finishSlowRead: () => void }).finishSlowRead());
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(3);
    await expect(page.locator('[data-testid^="tab-item-"]').filter({ hasText: 'obsolete.txt' })).toHaveCount(0);
  });
});
