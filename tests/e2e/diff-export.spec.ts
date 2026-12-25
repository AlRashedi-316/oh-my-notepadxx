/** Post-integration acceptance: requires App's planned /diff and /export entry
 * points. Not run during the parallel stability gate; no skipped/mocked renderers.
 * Native print invocation is automated, actual Save-as-PDF output remains manual.
 */
import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const imageUrl = 'http://127.0.0.1:48889/export-image.png';
const externalLink = 'http://127.0.0.1:48889/export-link';
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const markdown = `# Export مرحبا 😀

![remote](${imageUrl})
[remote link](${externalLink})

<script>window.exportPwned = true</script>
<img src="./missing.png" onerror="window.exportPwned = true">

\`\`\`javascript
const greet = (name) => "مرحبا 😀" + 123; // comment
\`\`\`

\`\`\`mermaid
flowchart LR
  Alice["Alice مرحبا"] --> Bob["Bob 😀"]
\`\`\``;

async function importFile(page: Page, name: string, content: string) {
  await page.getByTestId('hidden-file-input').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText(name);
}

async function command(page: Page, text: string) {
  await page.keyboard.press('F1');
  const input = page.getByTestId('command-palette-input');
  await expect(input).toBeVisible();
  await input.fill(text);
  await input.press('Enter');
}

async function savedHash(page: Page, name: string): Promise<string | undefined> {
  return page.evaluate(async (fileName) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('notepadxx');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const files = await new Promise<Array<{ name: string; savedContentHash?: string }>>((resolve, reject) => {
        const request = database.transaction('files').objectStore('files').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return files.find((file) => file.name === fileName)?.savedContentHash;
    } finally { database.close(); }
  }, name);
}

async function downloadHtml(page: Page): Promise<string> {
  const dialog = page.getByRole('dialog', { name: 'Export / Print' });
  const download = dialog.getByRole('button', { name: 'Download HTML', exact: true });
  await expect(download).toBeEnabled({ timeout: 30000 });
  const event = page.waitForEvent('download');
  await download.click();
  const file = await event;
  const path = await file.path();
  if (!path) throw new Error('Export download path unavailable');
  return readFile(path, 'utf8');
}

test('source-only Markdown export waits for real local diagrams/highlighting, preserves consent and saved baseline', async ({ page, context, baseURL }, testInfo) => {
  test.setTimeout(60000);
  const remoteRequests: string[] = [];
  const pageErrors: string[] = [];
  context.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== new URL(baseURL!).origin) remoteRequests.push(request.url());
  });
  context.on('page', (popup) => popup.on('pageerror', (error) => pageErrors.push(error.message)));
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await context.route(imageUrl, (route) => route.fulfill({ contentType: 'image/png', body: Buffer.from(pixel, 'base64') }));
  await context.addInitScript(() => {
    window.print = () => { document.documentElement.setAttribute('data-native-print-called', 'true'); };
  });
  await page.goto('/');
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });
  await importFile(page, 'export.md', markdown);
  await expect.poll(() => savedHash(page, 'export.md')).toMatch(/^[\da-f]{8}$/i);
  const baseline = await savedHash(page, 'export.md');
  // Do not open an App preview: the export dialog must prepare its own render.
  await expect(page.getByTestId('markdown-preview')).toHaveCount(0);
  await command(page, '/export');
  const dialog = page.getByRole('dialog', { name: 'Export / Print' });
  await expect(dialog).toBeVisible();
  const html = await downloadHtml(page);
  await testInfo.attach('export-default.html', { body: Buffer.from(html), contentType: 'text/html' });
  expect(html).not.toMatch(/<script|<link|@import|@font-face/);
  expect(html).not.toContain(`src="${imageUrl}"`);
  expect(html).not.toContain(`href="${externalLink}"`);
  expect(remoteRequests).toEqual([]);
  const exported = await context.newPage();
  await exported.setContent(html);
  await expect(exported.locator('svg')).toHaveCount(1);
  await expect(exported.locator('svg')).toContainText('Alice مرحبا');
  await expect(exported.locator('svg')).toContainText('Bob 😀');
  await expect(exported.locator('[onerror], script, iframe')).toHaveCount(0);
  expect(await exported.evaluate(() => 'exportPwned' in window)).toBe(false);
  const fidelity = await exported.evaluate(() => {
    const markers = Array.from(document.querySelectorAll('[marker-end]')).map((node) => node.getAttribute('marker-end') || '');
    return {
      markers,
      resolved: markers.every((value) => { const id = value.match(/^url\(#([^)]*)\)$/)?.[1]; return !!id && !!document.getElementById(id); }),
      colors: [...new Set(Array.from(document.querySelectorAll('pre code span[style]'), (span) => getComputedStyle(span).color))],
    };
  });
  expect(fidelity.markers.length).toBeGreaterThan(0);
  expect(fidelity.resolved).toBe(true);
  expect(fidelity.colors.length).toBeGreaterThan(1);
  expect(remoteRequests).toEqual([]);
  await exported.close();

  const consent = dialog.getByRole('checkbox', { name: /Allow external document images and links/ });
  await consent.check();
  const allowed = await downloadHtml(page);
  expect(allowed).toContain(`src="${imageUrl}"`);
  expect(allowed).toContain(`href="${externalLink}"`);
  expect(allowed).toContain('<svg');
  const popupEvent = page.waitForEvent('popup');
  await dialog.getByRole('button', { name: 'Print / Save as PDF', exact: true }).click();
  const popup = await popupEvent;
  await expect(popup.locator('html')).toHaveAttribute('data-native-print-called', 'true');
  await expect(popup.locator('svg')).toHaveCount(1);
  await expect.poll(() => remoteRequests.includes(imageUrl)).toBe(true);
  await popup.close();
  expect(await savedHash(page, 'export.md')).toBe(baseline);

  await dialog.locator('[data-slot="dialog-footer"]').getByRole('button', { name: 'Close', exact: true }).click();
  await importFile(page, 'second.md', '# Second\n\n```mermaid\nflowchart LR\nNew --> Only\n```');
  await command(page, '/export');
  await expect(dialog.getByRole('checkbox', { name: /Allow external document images and links/ })).not.toBeChecked();
  const second = await downloadHtml(page);
  expect(second).not.toContain('Alice');
  expect(second).toContain('New');
  await dialog.locator('[data-slot="dialog-footer"]').getByRole('button', { name: 'Close', exact: true }).click();
  expect(pageErrors).toEqual([]);
});

test('repeated diff open/select/close leaves the real editable file and undo binding usable', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });
  await importFile(page, 'first.txt', 'First مرحبا 😀');
  await importFile(page, 'second.txt', 'Second 😀');
  await expect.poll(() => savedHash(page, 'second.txt')).toMatch(/^[\da-f]{8}$/i);
  const baseline = await savedHash(page, 'second.txt');
  for (let attempt = 0; attempt < 10; attempt++) {
    await command(page, '/diff');
    const dialog = page.getByRole('dialog', { name: 'Compare files' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Compare against', { exact: true }).selectOption({ label: 'first.txt' });
    await expect(dialog.getByTestId('diff-editor').locator('.monaco-diff-editor')).toBeVisible();
    await dialog.getByRole('checkbox', { name: 'Inline diff', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'Inline diff', exact: true }).uncheck();
    await dialog.getByLabel('Compare against', { exact: true }).selectOption('saved');
    await dialog.locator('[data-slot="dialog-footer"]').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByTestId('diff-editor')).toHaveCount(0);
    await expect(page.getByTestId('editor-pane-a')).toContainText('Second 😀');
  }
  const editor = page.getByTestId('editor-pane-a').getByRole('textbox', { name: 'Editor content', exact: true });
  await editor.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' SENTINEL');
  await expect(page.getByTestId('editor-pane-a')).toContainText('SENTINEL');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('editor-pane-a')).not.toContainText('SENTINEL');
  expect(await savedHash(page, 'second.txt')).toBe(baseline);
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.body.style.pointerEvents)).not.toBe('none');
});

test('completed Mermaid errors are visible in the dialog and exported bytes, not a false diagram success', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await importFile(page, 'invalid.md', '# Invalid\n\n```mermaid\nnot-a-diagram !!!\n```');
  await command(page, '/export');
  const html = await downloadHtml(page);
  const dialog = page.getByRole('dialog', { name: 'Export / Print' });
  await expect(dialog.getByRole('alert')).toContainText('Some rendering failed');
  expect(html).toContain('Rendering warnings');
  expect(html).toContain('not-a-diagram');
  expect(html).not.toContain('<svg');
});
