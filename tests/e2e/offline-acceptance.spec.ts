import { test, expect, type BrowserContext, type Download, type Page, type TestInfo } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';

const sentinel = 'Offline bytes: العربية Ελληνικά 中文 🚀\nline two\tspaces  \n' + '0123456789🙂\n'.repeat(4096);
const firefoxUserPrefs = { 'browser.cache.disk.enable': false, 'browser.cache.memory.enable': false };

// Observe actual browser traffic/errors before navigation. Preview-egress exploits
// and update/restore fault injection belong to the separately owned specialist suites.
function observe(context: BrowserContext, origin: string) {
  const evidence = { external: [] as string[], failed: [] as string[], errors: [] as string[], workers: [] as string[], responses: [] as string[] };
  context.on('request', (request) => {
    if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== origin) {
      evidence.external.push(request.url());
    }
  });
  context.on('requestfailed', (request) => evidence.failed.push(`${request.url()}: ${request.failure()?.errorText}`));
  context.on('response', (response) => {
    if (response.ok()) {
      if (!response.request().serviceWorker()) evidence.responses.push(response.url());
    } else evidence.errors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  context.on('console', (message) => {
    if (message.type() === 'error') evidence.errors.push(message.text());
  });
  context.on('weberror', (error) => evidence.errors.push(error.error().message));
  const watchWorker = (worker: import('@playwright/test').Worker) => {
    evidence.workers.push(worker.url());
    void worker.evaluate(() => {
      self.addEventListener('error', (event) => console.error(`Worker error: ${event.message}`));
      self.addEventListener('unhandledrejection', (event) => console.error(`Worker rejection: ${String(event.reason)}`));
    }).catch((error: Error) => evidence.errors.push(`Worker observer: ${error.message}`));
  };
  context.on('serviceworker', watchWorker);
  context.on('page', (page) => page.on('worker', watchWorker));
  for (const page of context.pages()) page.on('worker', watchWorker);
  return evidence;
}

async function installed(page: Page) {
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 30000 });
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration?.active?.state === 'activated' && !!navigator.serviceWorker.controller;
  }), { timeout: 30000 }).toBe(true);
  // Control alone does not prove that the full emitted asset set is cached.
  const assets = (await readdir('dist/assets')).filter((name) =>
    /\.(js|css|ttf|woff2?|wasm)$/.test(name) &&
    !(/^[a-z]{2}-[A-Z]{2}-.*\.js$/.test(name) && !name.startsWith('en-US-')) &&
    !name.includes('Xiaolai')
  );
  const requiredPaths = ['/index.html', ...assets.map((name) => `/assets/${name}`)];
  await expect.poll(() => page.evaluate(async (required) => {
    const cached = new Set<string>();
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) cached.add(new URL(request.url).pathname);
    }
    return required.every((path) => cached.has(path));
  }, requiredPaths), { timeout: 30000 }).toBe(true);
}

async function downloadBytes(download: Download) {
  const path = await download.path();
  expect(path, await download.failure() || 'download has no local path').not.toBeNull();
  return readFile(path!);
}

async function save(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByTestId('save-btn').click();
  return downloadBytes(await pending);
}

async function backup(page: Page) {
  await page.getByRole('button', { name: 'Data & Backup', exact: true }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: 'Backup to File', exact: true }).click();
  return JSON.parse((await downloadBytes(await pending)).toString('utf8'));
}

async function importFile(page: Page, name: string, content: string) {
  await page.getByTestId('hidden-file-input').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText(name);
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await expect(page.locator('.monaco-editor')).toContainText(content.split('\n')[0].slice(0, 32));
}

async function storedFiles(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('notepadxx');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<Array<{ name: string; content: string; savedContentHash: string }>>((resolve, reject) => {
        const request = db.transaction('files', 'readonly').objectStore('files').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  });
}

async function noHttpCache(context: BrowserContext, page: Page, browserName: string, info: TestInfo) {
  const cacheEntries = () => page.evaluate(async () => {
    const entries = [] as string[];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) entries.push(`${name}: ${request.url}`);
    }
    return entries.sort();
  });
  const before = await cacheEntries();
  expect(before.length, 'installed SW must have provisioned CacheStorage').toBeGreaterThan(0);
  if (browserName === 'chromium') {
    // Chromium-specific: remove HTTP cache without deleting SW CacheStorage or IDB.
    const session = await context.newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.clearBrowserCache');
    await session.send('Network.setBypassServiceWorker', { bypass: false });
  }
  await info.attach('cache-mechanism', {
    body: browserName === 'chromium'
      ? 'Chromium CDP: clear ordinary HTTP cache; preserve every SW CacheStorage entry.'
      : 'Firefox launch preferences disable HTTP disk/memory caches. Not a CDP cache-clear equivalence claim; Service Worker event/error observability is also Chromium-specific.',
    contentType: 'text/plain',
  });
  expect(await cacheEntries(), 'HTTP cache removal must preserve every SW cache entry').toEqual(expect.arrayContaining(before));
}

async function evidenceAttachment(info: TestInfo, evidence: ReturnType<typeof observe>) {
  await info.attach('offline-network-and-errors', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
}

test('cold profile restart recovers exact edited/download/backup bytes offline', async ({ baseURL, playwright, browserName }, info) => {
  test.setTimeout(120000);
  const profile = info.outputPath('persistent-profile');
  const origin = new URL(baseURL!).origin;
  const browserType = playwright[browserName];
  const launchOptions = { baseURL, acceptDownloads: true, serviceWorkers: 'allow' as const, ...(browserName === 'firefox' ? { firefoxUserPrefs } : {}) };
  let context = await browserType.launchPersistentContext(profile, launchOptions);
  let evidence = observe(context, origin);
  try {
    // Firefox loses its persistent browser window if its final blank page is
    // closed. Reuse that page; monitoring is already attached before app goto.
    let page = context.pages()[0] || await context.newPage();
    await page.goto('/');
    await installed(page);
    await importFile(page, 'offline-sentinel.txt', sentinel);
    await page.locator('.monaco-editor').click();
    await page.keyboard.press('Control+End');
    const suffix = 'final edit Ω🚀';
    await page.keyboard.insertText(suffix);
    const expected = Buffer.from(sentinel + suffix);
    const downloaded = await save(page);
    expect(downloaded).toEqual(expected);
    const exported = await backup(page);
    expect(Buffer.from(exported.backup.database.stores.files.find((file: { name: string }) => file.name === 'offline-sentinel.txt').content)).toEqual(expected);
    await expect.poll(async () => (await storedFiles(page)).find((file) => file.name === 'offline-sentinel.txt')?.content).toBe(expected.toString('utf8'));
    const beforeRestart = await storedFiles(page);
    await info.attach('expected-sentinel.txt', { body: expected, contentType: 'text/plain; charset=utf-8' });
    await info.attach('actual-download.txt', { body: downloaded, contentType: 'text/plain; charset=utf-8' });
    await info.attach('persisted-files-before-restart.json', { body: JSON.stringify(beforeRestart), contentType: 'application/json' });
    await noHttpCache(context, page, browserName, info);
    await evidenceAttachment(info, evidence);
    expect(evidence.external).toEqual([]);
    expect(evidence.errors).toEqual([]);
    await context.close();

    // New browser process, same profile, offline from BEFORE its first app goto.
    context = await browserType.launchPersistentContext(profile, { ...launchOptions, offline: true });
    evidence = observe(context, origin);
    page = context.pages()[0] || await context.newPage();
    // The old process cleared its HTTP cache before closing. On this blank page
    // CacheStorage is not accessible yet. Offline starts at browser launch, so
    // ordinary HTTP cache cannot be repopulated from the preview server.
    if (browserName === 'chromium') {
      const session = await context.newCDPSession(page);
      await session.send('Network.enable');
      await session.send('Network.setBypassServiceWorker', { bypass: false });
    }
    await page.goto('/');
    await installed(page);
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('offline-sentinel.txt');
    expect(await storedFiles(page)).toEqual(beforeRestart);
    expect(await save(page)).toEqual(expected);
    const recovered = await backup(page);
    expect(Buffer.from(recovered.backup.database.stores.files.find((file: { name: string }) => file.name === 'offline-sentinel.txt').content)).toEqual(expected);
    expect(evidence.external).toEqual([]);
    expect(evidence.errors).toEqual([]);
    // Registration/update checks may fail offline; actual application asset failures may not.
    expect(evidence.failed.filter((failure) => /\/assets\//.test(failure))).toEqual([]);
  } finally {
    await evidenceAttachment(info, evidence);
    await context.close();
  }
});

test('previously unused Monaco worker languages and Codicon font work offline', async ({ context, baseURL, browserName }, info) => {
  test.setTimeout(120000);
  const evidence = observe(context, new URL(baseURL!).origin);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await installed(page);
    // These language workers must not have been warmed by online editor use.
    expect(evidence.workers.filter((url) => /\/(json|css|html|ts)\.worker-/.test(url))).toEqual([]);
    await noHttpCache(context, page, browserName, info);
    await context.setOffline(true);
    const offlineWorkersStart = evidence.workers.length;
    const offlineResponsesStart = evidence.responses.length;
    await page.reload();
    await installed(page);
    for (const [name, content, worker] of [
      ['first.json', '{"offline":true,"count":42}', 'json'],
      ['first.css', 'body{color:red;background:blue}', 'css'],
      ['first.html', '<!doctype html><html><body><h1>Offline</h1></body></html>', 'html'],
      ['first.ts', 'const answer:number=42;\nconsole.log(answer);', 'ts'],
    ]) {
      await importFile(page, name, content);
      await page.locator('.monaco-editor').click();
      await page.keyboard.press('Shift+Alt+f');
      await expect.poll(() => evidence.workers.slice(offlineWorkersStart).some((url) => url.includes(`/${worker}.worker-`))).toBe(true);
      // Native formatter must actually change the model; worker visibility alone is insufficient.
      await expect.poll(async () => (await save(page)).toString('utf8'), { timeout: 15000 }).not.toBe(content);
      expect((await save(page)).toString('utf8')).toContain(worker === 'ts' ? 'answer' : worker === 'json' ? '"offline"' : worker === 'css' ? 'color' : 'Offline');
    }
    await expect.poll(() => evidence.workers.slice(offlineWorkersStart).some((url) => url.includes('/editor.worker-'))).toBe(true);
    await page.locator('.monaco-editor').click();
    await page.keyboard.press('Control+f');
    const icon = page.locator('.monaco-editor .find-widget .codicon').first();
    await expect(icon).toBeVisible();
    expect(await icon.evaluate((element) => getComputedStyle(element, '::before').fontFamily)).toMatch(/codicon/i);
    expect(await page.evaluate(async () => {
      await document.fonts.load('16px codicon');
      return Array.from(document.fonts).some((font) => /codicon/i.test(font.family) && font.status === 'loaded');
    })).toBe(true);
    expect(evidence.responses.slice(offlineResponsesStart).some((url) => /\/codicon-.*\.ttf/.test(url))).toBe(true);
    expect(evidence.external).toEqual([]);
    expect(evidence.failed.filter((failure) => /\/assets\//.test(failure))).toEqual([]);
    expect(evidence.errors).toEqual([]);
  } finally {
    await evidenceAttachment(info, evidence);
    await page.close();
  }
});

test('unused Mermaid families, embedded image, highlighting and opted-in HTML scripts/modals execute offline', async ({ context, baseURL, browserName }, info) => {
  test.setTimeout(120000);
  const evidence = observe(context, new URL(baseURL!).origin);
  const page = await context.newPage();
  try {
    await page.goto('/');
    await installed(page);
    expect(evidence.responses.filter((url) => /(?:flowDiagram|sequenceDiagram|classDiagram|pieDiagram)-/.test(url))).toEqual([]);
    await noHttpCache(context, page, browserName, info);
    await context.setOffline(true);
    await page.reload();
    await installed(page);
    const markdown = [
      '# Offline local rendering',
      '![pixel](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=)',
      '```python\ndef offline_answer():\n    return 42\n```',
      '```mermaid\nflowchart TD\n  Local-->Offline\n```',
      '```mermaid\nsequenceDiagram\n  Alice->>Bob: Cached hello\n```',
      '```mermaid\nclassDiagram\n  class OfflineNote\n```',
      '```mermaid\npie title Offline slices\n  "Local": 42\n  "Cached": 58\n```',
    ].join('\n\n');
    await importFile(page, 'first-preview.md', markdown);
    await page.getByTestId('pane-a-preview-btn').click();
    const preview = page.getByTestId('markdown-preview');
    await expect(preview.getByRole('heading', { name: 'Offline local rendering' })).toBeVisible({ timeout: 15000 });
    await expect(preview.getByTestId('mermaid-diagram')).toHaveCount(4, { timeout: 20000 });
    await expect(preview.getByTestId('mermaid-diagram').nth(0)).toContainText('Offline');
    await expect(preview.getByTestId('mermaid-diagram').nth(1)).toContainText('Cached hello');
    await expect(preview.getByTestId('mermaid-diagram').nth(2)).toContainText('OfflineNote');
    await expect(preview.getByTestId('mermaid-diagram').nth(3)).toContainText('Offline slices');
    await expect.poll(() => preview.getByRole('img', { name: 'pixel' }).evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBe(1);
    await expect(preview.locator('code.language-python .mtk1, code.language-python [class^="mtk"]')).not.toHaveCount(0, { timeout: 15000 });
    await page.getByTestId('pane-a-preview-btn').click();
    await importFile(page, 'first-preview.html', '<h1 id="result">waiting</h1><button id="modal">Show offline modal</button><script>document.getElementById("result").textContent="Inline offline script ran";document.getElementById("modal").onclick=()=>alert("Offline modal works")</script>');
    await page.getByTestId('pane-a-preview-btn').click();
    const frame = page.locator('iframe');
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-modals allow-popups');
    const trust = page.getByTestId('html-preview').getByRole('checkbox', { name: 'Trust this HTML: enable scripts and external resources', exact: true });
    await expect(trust).not.toBeChecked();
    // Default stays static: no user script runs and no external traffic is allowed.
    await expect(page.frameLocator('iframe').getByRole('heading', { name: 'waiting', exact: true })).toBeVisible({ timeout: 15000 });
    expect(evidence.external).toEqual([]);
    await trust.check();
    await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Inline offline script ran' })).toBeVisible();
    const modal = page.waitForEvent('dialog').then(async (dialog) => {
      expect(dialog.type()).toBe('alert');
      expect(dialog.message()).toBe('Offline modal works');
      await dialog.accept();
    });
    await Promise.all([modal, page.frameLocator('iframe').getByRole('button', { name: 'Show offline modal', exact: true }).click()]);
    expect(evidence.external).toEqual([]);
    expect(evidence.failed.filter((failure) => /\/assets\//.test(failure))).toEqual([]);
    expect(evidence.errors).toEqual([]);
  } finally {
    await evidenceAttachment(info, evidence);
    await page.close();
  }
});
