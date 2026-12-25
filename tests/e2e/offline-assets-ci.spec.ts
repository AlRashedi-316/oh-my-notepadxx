import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

const PACKAGE_VERSION = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

interface OptionalAssetManifest {
  version: string;
  assets: string[];
  categories: {
    'typography-fonts': string[];
    'diagram-engines': string[];
    'syntax-highlighters': string[];
    'locale-packs': string[];
  };
}

async function waitForServiceWorkerReady(page: Page) {
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const registration = await navigator.serviceWorker.getRegistration();
          return registration?.active?.state === 'activated' && !!navigator.serviceWorker.controller;
        }),
      { timeout: 30000 }
    )
    .toBe(true);
}

async function fetchManifest(page: Page): Promise<OptionalAssetManifest> {
  const res = await page.request.get('/optional-assets.json');
  expect(res.ok()).toBe(true);
  return (await res.json()) as OptionalAssetManifest;
}

async function openOfflineCacheModal(page: Page) {
  await page.click('[data-testid="ribbon-tab-help"]');
  await page.click('[data-testid="ribbon-offline-cache-btn"]');
  await expect(page.locator('[data-testid="offline-cache-modal"]')).toBeVisible();
}

test.describe('Offline Asset Matrix CI E2E', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForServiceWorkerReady(page);
  });

  test('1. /optional-assets.json manifest contains package version and populated asset categories', async ({ page }) => {
    const manifest = await fetchManifest(page);
    expect(manifest.version).toBe(PACKAGE_VERSION);
    expect(manifest.categories['typography-fonts'].length).toBeGreaterThan(0);
    expect(manifest.categories['diagram-engines'].length).toBeGreaterThan(0);
    expect(manifest.categories['syntax-highlighters'].length).toBeGreaterThan(0);
    expect(manifest.categories['locale-packs'].length).toBeGreaterThan(0);

    expect(
      manifest.categories['diagram-engines'].some((u) => u.includes('ExcalidrawWhiteboard'))
    ).toBe(true);
    expect(
      manifest.categories['diagram-engines'].some((u) => u.includes('mermaid.core'))
    ).toBe(true);
  });

  test('2. Offline Cache Manager UI Scenarios A-F: failure, HTML fallback, Verify Assets, Repair, & offline reload persistence', async ({
    page,
    context,
  }) => {
    test.setTimeout(120000);
    const manifest = await fetchManifest(page);
    const firstLocaleUrl = manifest.categories['locale-packs'][0];
    expect(firstLocaleUrl).toBeTruthy();

    await openOfflineCacheModal(page);

    // Initial status badges present for all 5 groups
    for (const groupId of [
      'core-shell',
      'typography-fonts',
      'diagram-engines',
      'syntax-highlighters',
      'locale-packs',
    ]) {
      await expect(page.locator(`[data-testid="group-badge-${groupId}"]`)).toBeVisible();
    }
    await expect(page.locator('[data-testid="group-badge-core-shell"]')).toContainText('Installed');

    // Select Locale Packs checkbox
    const localeCheckbox = page.locator('[role="checkbox"]', { hasText: 'Locale Packs' });
    await localeCheckbox.click();
    await expect(localeCheckbox).toHaveAttribute('aria-checked', 'true');

    // Scenario: HTTP 500 failure -> shows error & Download Failed (never Installed)
    await context.route(`**${firstLocaleUrl}*`, (route) =>
      route.fulfill({ status: 500, contentType: 'text/plain', body: 'Server Error' })
    );
    await page.click('[data-testid="install-selected-btn"]');
    await expect(page.locator('[data-testid="offline-download-error"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).toContainText('Download Failed');
    await context.unroute(`**${firstLocaleUrl}*`);

    // Scenario: Corrupted HTML SPA fallback during download -> rejected pre-cache (never Installed)
    await context.route(`**${firstLocaleUrl}*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><body>SPA Fallback</body></html>',
      })
    );
    await page.click('[data-testid="install-selected-btn"]');
    await expect(page.locator('[data-testid="offline-download-error"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).not.toContainText('Installed');
    await context.unroute(`**${firstLocaleUrl}*`);

    // Uncheck Locale Packs so we can verify Repair does not toggle selection
    await localeCheckbox.click();
    await expect(localeCheckbox).toHaveAttribute('aria-checked', 'false');

    // Poison CacheStorage directly with a corrupt HTML entry for locale-packs
    await page.evaluate(async (url) => {
      const cache = await caches.open('notepadxx-locales-cache');
      await cache.put(
        url,
        new Response('<!doctype html><html><body>Poisoned</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      );
    }, firstLocaleUrl);

    // Click Verify Assets -> asserts Corrupted badge + Repair button without toggling selection
    await page.click('[data-testid="verify-assets-btn"]');
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).toContainText('Corrupted');
    const repairBtn = page.locator('[data-testid="repair-group-btn-locale-packs"]');
    await expect(repairBtn).toBeVisible();
    await expect(localeCheckbox).toHaveAttribute('aria-checked', 'false');

    // Click Repair -> recovers and downloads Locale Packs cleanly without changing checkbox selection
    await repairBtn.click();
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).toContainText('Installed', {
      timeout: 60000,
    });
    await expect(page.locator('[data-testid="cancel-offline-download-btn"]')).not.toBeVisible({ timeout: 30000 });
    await expect(localeCheckbox).toHaveAttribute('aria-checked', 'false');

    // Reload page while offline -> verify persistence!
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="offline-cache-modal"]')).not.toBeVisible();

    await context.setOffline(true);
    await page.reload();
    await waitForServiceWorkerReady(page);

    await openOfflineCacheModal(page);
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).toContainText('Installed', {
      timeout: 15000,
    });
    await context.setOffline(false);
  });

  test('3. Mermaid (MarkdownPreview) renders online and surfaces offline/corrupt diagnostic guard', async ({
    page,
    context,
  }) => {
    test.setTimeout(60000);
    const manifest = await fetchManifest(page);
    const mermaidCoreUrl = manifest.categories['diagram-engines'].find((u) => u.includes('mermaid.core'));
    expect(mermaidCoreUrl).toBeTruthy();

    // Create a markdown file with a Mermaid diagram
    await page.click('[data-testid="ribbon-tab-home"]');
    await page.click('[data-testid="new-menu-btn"]');
    await page.click('[data-testid="new-file-dialog-item"]');
    await page.locator('[data-testid="new-file-name-input"]').fill('diagram.md');
    await page.click('[data-testid="new-file-create-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('diagram.md');

    // Replace editor contents with a Mermaid block
    const editor = page.locator('.monaco-editor').first();
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type('# Diagram\n\n```mermaid\ngraph TD\n  A-->B\n```');

    // Open Markdown Preview
    await page.click('[data-testid="pane-a-preview-btn"]');
    await expect(page.locator('[data-testid="markdown-preview"]')).toBeVisible();
    await expect(page.locator('[data-testid="mermaid-diagram"] svg[id^="mermaid-svg-"]')).toBeVisible({
      timeout: 20000,
    });

    // Poison diagram-engines cache with corrupt HTML payload
    await page.evaluate(async (url) => {
      const cache = await caches.open('notepadxx-diagrams-cache');
      await cache.put(
        url,
        new Response('<!doctype html><html><body>Corrupted chunk</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      );
    }, mermaidCoreUrl!);

    // Toggle preview off and back on to re-run Mermaid inspection & guard
    await page.click('[data-testid="pane-a-preview-btn"]');
    await page.click('[data-testid="pane-a-preview-btn"]');

    const alert = page.locator('[data-testid="mermaid-diagnostic-alert"]');
    await expect(alert).toBeVisible({ timeout: 15000 });
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).toContainText(/corrupted/i);
    await expect(page.locator('[data-testid="mermaid-retry-btn"]')).toBeVisible();
    await expect(page.locator('[data-testid="mermaid-repair-btn"]')).toBeVisible();
    await expect(page.locator('[data-testid="mermaid-open-cache-btn"]')).toBeVisible();

    // Repair recovers Mermaid rendering
    await page.click('[data-testid="mermaid-repair-btn"]');
    await expect(page.locator('[data-testid="mermaid-diagram"] svg[id^="mermaid-svg-"]')).toBeVisible({
      timeout: 20000,
    });

    // Also verify missing offline guard (not-installed) when diagram-engines chunks are removed from CacheStorage
    await page.evaluate(async (urls) => {
      const targetSet = new Set(urls);
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) {
          const pathname = new URL(req.url).pathname;
          if (targetSet.has(pathname)) {
            await cache.delete(req);
          }
        }
      }
    }, manifest.categories['diagram-engines']);

    await context.setOffline(true);
    await page.click('[data-testid="pane-a-preview-btn"]');
    await page.click('[data-testid="pane-a-preview-btn"]');

    await expect(alert).toBeVisible({ timeout: 15000 });
    await expect(alert).toContainText(/unavailable offline/i);
    await expect(page.locator('[data-testid="mermaid-open-cache-btn"]')).toBeVisible();
    await context.setOffline(false);
  });

  test('4. Excalidraw (ExcalidrawWhiteboard) locale-packs persistence & offline/corrupt guard', async ({
    page,
    context,
  }) => {
    test.setTimeout(60000);
    const manifest = await fetchManifest(page);
    const frUrl = manifest.categories['locale-packs'].find((u) => u.includes('/fr-FR-'));
    expect(frUrl).toBeTruthy();

    // Open a new Whiteboard tab
    await page.click('[data-testid="ribbon-tab-tools"]');
    await page.click('[data-testid="ribbon-new-whiteboard-btn"]');

    const localeSelect = page.locator('select[aria-label="Canvas language"]');
    await expect(localeSelect).toBeVisible({ timeout: 20000 });

    // Online switch to fr-FR persists in localStorage
    await localeSelect.selectOption('fr-FR');
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('notepadxx-excalidraw-lang')))
      .toBe('fr-FR');

    // Reset to English, then go offline and attempt uncached de-DE
    await localeSelect.selectOption('en');
    await context.setOffline(true);
    await localeSelect.selectOption('de-DE');

    const localeAlert = page.locator('[data-testid="whiteboard-locale-alert"]');
    await expect(localeAlert).toBeVisible({ timeout: 10000 });
    await expect(localeAlert).toHaveAttribute('role', 'alert');
    await expect(localeAlert).toContainText(/unavailable offline/i);
    await expect(localeSelect).toHaveValue('en');

    // Poison fr-FR in locale cache -> shows cache error + Repair button
    await page.evaluate(async (url) => {
      const cache = await caches.open('notepadxx-locales-cache');
      await cache.put(
        url,
        new Response('<!doctype html><html>corrupt locale</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      );
    }, frUrl!);

    await localeSelect.selectOption('fr-FR');
    await expect(localeAlert).toBeVisible({ timeout: 10000 });
    await expect(localeAlert).toContainText(/cache error/i);
    await expect(page.locator('[data-testid="whiteboard-diagnostic-repair-btn"]')).toBeVisible();
    await context.setOffline(false);
  });

  test('5. Tree-sitter (OutlinePanel) distinguishes corrupted WASM offline from not-installed', async ({
    page,
    context,
  }) => {
    const manifest = await fetchManifest(page);
    const pythonWasmUrl = manifest.categories['syntax-highlighters'].find((u) =>
      u.includes('tree-sitter-python')
    );
    expect(pythonWasmUrl).toBeTruthy();

    // Create Python file via New File Dialog (includes Python template with def main)
    await page.click('[data-testid="ribbon-tab-home"]');
    await page.click('[data-testid="new-menu-btn"]');
    await page.click('[data-testid="new-file-dialog-item"]');
    await page.locator('[data-testid="new-file-name-input"]').fill('outline_test.py');
    await page.click('[data-testid="new-file-create-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('outline_test.py');

    // Open Outline panel and confirm Tree-sitter parses cleanly
    await page.click('[data-testid="ribbon-tab-view"]');
    await page.click('[data-testid="outline-btn"]');
    const outlinePanel = page.locator('[data-testid="outline-panel"]');
    await expect(outlinePanel).toBeVisible();
    await expect(outlinePanel).toContainText('main', { timeout: 15000 });

    // Poison Python WASM in syntax cache with bad magic bytes and go offline
    await page.evaluate(async (url) => {
      const cache = await caches.open('notepadxx-syntax-cache');
      await cache.put(
        url,
        new Response('<!doctype html><html>corrupt wasm</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })
      );
    }, pythonWasmUrl!);

    await context.setOffline(true);

    // Toggle Outline off & on to re-run inspection + parse guard
    await page.click('[data-testid="outline-btn"]');
    await page.click('[data-testid="outline-btn"]');

    const outlineAlert = page.locator('[data-testid="outline-diagnostic-alert"]');
    await expect(outlineAlert).toBeVisible({ timeout: 15000 });
    await expect(outlineAlert).toHaveAttribute('role', 'alert');
    await expect(outlineAlert).toContainText(/corrupted/i);
    await expect(outlineAlert).not.toContainText(/unavailable offline/i);
    await expect(page.locator('[data-testid="outline-repair-retry-btn"]')).toBeVisible();
    await expect(page.locator('[data-testid="outline-open-cache-btn"]')).toBeVisible();

    await context.setOffline(false);
  });

  test('6. On-demand /version.json update checker handles up-to-date, corrupt response, and offline state in About modal', async ({
    page,
    context,
  }) => {
    await page.click('[data-testid="about-btn"]');
    await expect(page.locator('[data-testid="about-dialog"]')).toBeVisible();

    // Up-to-date check online
    await page.click('[data-testid="about-check-for-update-btn"]');
    const statusBanner = page.locator('[data-testid="about-update-status"]');
    await expect(statusBanner).toBeVisible({ timeout: 10000 });
    await expect(statusBanner).toContainText(/up to date/i);

    // Corrupt /version.json payload -> error feedback & Retry Check
    await page.route('**/version.json*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html>Not JSON</html>',
      })
    );
    await page.click('[data-testid="about-check-for-update-btn"]');
    await expect(statusBanner).toContainText(/unexpected html|invalid version|unable to contact/i, { timeout: 10000 });
    await expect(page.locator('[data-testid="about-check-for-update-btn"]')).toContainText('Retry Check');
    await page.unroute('**/version.json*');

    // Offline state
    await context.setOffline(true);
    await page.click('[data-testid="about-check-for-update-btn"]');
    await expect(statusBanner).toContainText(/currently offline/i);
    await context.setOffline(false);
  });
});
