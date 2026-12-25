import { test, expect, type Page } from '@playwright/test';

async function waitForEditorReady(page: Page) {
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 15000 });
}

test.describe('Recent Features & Fixes CI E2E', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await waitForEditorReady(page);
  });

  test('1. AboutModal omits removed header pills & Website Repo link, and renders official site & Check for Updates', async ({
    page,
  }) => {
    await page.click('[data-testid="about-btn"]');
    const dialog = page.locator('[data-testid="about-dialog"]');
    await expect(dialog).toBeVisible();

    // Removed pills & links must NOT be rendered
    await expect(page.locator('[data-testid="badge-zero-telemetry"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="badge-mit-license"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="badge-mit-license-link"]')).toHaveCount(0);
    await expect(dialog).not.toContainText('Zero Telemetry · 100% Local');
    await expect(dialog).not.toContainText('Website Repo');
    await expect(dialog.locator('a[href*="notepadxx-website"]')).toHaveCount(0);

    // Official website & Check for Updates MUST be present
    await expect(dialog.locator('a[href="https://ohnotepadocs.alrashedi.cc"]')).toBeVisible();
    await expect(dialog).toContainText('ohnotepadocs.alrashedi.cc');
    await expect(page.locator('[data-testid="about-check-for-update-btn"]')).toBeVisible();
    await expect(page.locator('[data-testid="about-check-for-update-btn"]')).toContainText('Check for Updates');
  });

  test('2. OfflineCacheModal renders inline per-group progress bar inside downloading card with unwrapped visible footer', async ({
    page,
    context,
  }) => {
    test.setTimeout(60000);
    const manifestRes = await page.request.get('/optional-assets.json');
    expect(manifestRes.ok()).toBe(true);
    const manifest = (await manifestRes.json()) as {
      categories: { 'locale-packs': string[] };
    };
    const delayedUrls = new Set(manifest.categories['locale-packs'].slice(0, 3));

    // Briefly delay a few locale-pack fetches so inline downloading state is reliably observable
    await context.route('**/assets/*', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (delayedUrls.has(pathname)) {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      await route.continue();
    });

    await page.click('[data-testid="ribbon-tab-help"]');
    await page.click('[data-testid="ribbon-offline-cache-btn"]');

    const modal = page.locator('[data-testid="offline-cache-modal"]');
    await expect(modal).toBeVisible();

    const localeCheckbox = page.locator('[role="checkbox"]', { hasText: 'Locale Packs' });
    await localeCheckbox.click();
    await expect(localeCheckbox).toHaveAttribute('aria-checked', 'true');

    await page.click('[data-testid="install-selected-btn"]');

    // Inline progress bar renders INSIDE the downloading Locale Packs card
    const inlineProgress = localeCheckbox.locator('[data-testid="offline-group-progress-locale-packs"]');
    await expect(inlineProgress).toBeVisible({ timeout: 5000 });
    await expect(inlineProgress.locator('[role="progressbar"]')).toBeVisible();

    // Footer remains visible and bounded inside modal during active download
    const cancelBtn = page.locator('[data-testid="cancel-offline-download-btn"]');
    await expect(cancelBtn).toBeVisible();
    const modalBox = await modal.boundingBox();
    const cancelBox = await cancelBtn.boundingBox();
    expect(modalBox).not.toBeNull();
    expect(cancelBox).not.toBeNull();
    expect(cancelBox!.y + cancelBox!.height).toBeLessThanOrEqual(modalBox!.y + modalBox!.height + 2);

    // Wait for completion and post-download readiness inspection to finish
    await expect(page.locator('[data-testid="group-badge-locale-packs"]')).toContainText('Installed', {
      timeout: 25000,
    });
    const installBtn = page.locator('[data-testid="install-selected-btn"]');
    const cacheAllBtn = page.locator('[data-testid="download-full-offline-btn"]');
    await expect(cancelBtn).not.toBeVisible({ timeout: 25000 });
    await expect(installBtn).toBeVisible({ timeout: 10000 });
    await expect(cacheAllBtn).toBeVisible({ timeout: 10000 });

    const installBox = await installBtn.boundingBox();
    const cacheAllBox = await cacheAllBtn.boundingBox();
    expect(installBox).not.toBeNull();
    expect(cacheAllBox).not.toBeNull();
    expect(cacheAllBox!.y + cacheAllBox!.height).toBeLessThanOrEqual(modalBox!.y + modalBox!.height + 2);
    expect(cacheAllBox!.x + cacheAllBox!.width).toBeLessThanOrEqual(modalBox!.x + modalBox!.width + 2);

    await context.unroute('**/assets/*');
  });

  test('3. Responsive Ribbon stays unclipped with zero horizontal overflow across viewports and all 6 tabs', async ({
    page,
  }) => {
    const viewports = [
      { width: 375, height: 667 },
      { width: 768, height: 1024 },
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
    ] as const;
    const tabs = ['home', 'edit', 'view', 'macro', 'tools', 'help'] as const;

    for (const vp of viewports) {
      await page.setViewportSize(vp);

      for (const tabId of tabs) {
        const tabBtn = page.locator(`[data-testid="ribbon-tab-${tabId}"]`);
        await tabBtn.click();
        await expect(tabBtn).toHaveAttribute('aria-selected', 'true');

        const tabBox = await tabBtn.boundingBox();
        expect(tabBox, `Tab ${tabId} bounding box at ${vp.width}x${vp.height}`).not.toBeNull();
        expect(tabBox!.x).toBeGreaterThanOrEqual(-1);
        expect(tabBox!.x + tabBox!.width).toBeLessThanOrEqual(vp.width + 2);

        const metrics = await page.evaluate(() => {
          const docEl = document.documentElement;
          const bodyScroll = document.querySelector<HTMLElement>('[data-testid="ribbon-body-scroll-container"]');
          const toolbar = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="Editor Ribbon Toolbar"]');
          return {
            docScrollWidth: docEl.scrollWidth,
            docClientWidth: docEl.clientWidth,
            ribbonScrollWidth: bodyScroll?.scrollWidth ?? 0,
            ribbonClientWidth: bodyScroll?.clientWidth ?? 0,
            toolbarRight: toolbar ? toolbar.getBoundingClientRect().right : 0,
          };
        });

        expect(
          metrics.docScrollWidth,
          `Page horizontal overflow at ${vp.width}x${vp.height} tab=${tabId}`
        ).toBeLessThanOrEqual(metrics.docClientWidth + 2);

        expect(
          metrics.ribbonScrollWidth,
          `Ribbon body overflow at ${vp.width}x${vp.height} tab=${tabId}`
        ).toBeLessThanOrEqual(metrics.ribbonClientWidth + 2);

        expect(
          metrics.toolbarRight,
          `Toolbar right edge clipped at ${vp.width}x${vp.height} tab=${tabId}`
        ).toBeLessThanOrEqual(vp.width + 2);
      }
    }
  });

  test('4. Smoke: MacroLibraryModal persistence across reload, Split View, Save As, Tell Me (Alt+Q), & Command Bar', async ({
    page,
  }) => {
    // 1. Macro Library create & persist across reload
    await page.click('[data-testid="ribbon-tab-macro"]');
    await page.click('[data-testid="macro-tab-library-btn"]');
    await expect(page.getByRole('dialog')).toContainText('Macro Library');

    await page.click('[data-testid="macro-create-new-btn"]');
    await page.locator('[data-testid="macro-name-input"]').fill('CI Smoke Macro');
    await page.locator('[data-testid="macro-tags-input"]').fill('ci, smoke');
    await page.click('[data-testid="macro-save-btn"]');
    await expect(page.getByRole('dialog')).toContainText('CI Smoke Macro');
    await page.click('[data-testid="macro-library-close-btn"]');

    await page.reload();
    await waitForEditorReady(page);

    await page.click('[data-testid="ribbon-tab-macro"]');
    await page.click('[data-testid="macro-tab-library-btn"]');
    await expect(page.getByRole('dialog')).toContainText('CI Smoke Macro');
    await page.click('[data-testid="macro-library-close-btn"]');

    // 2. Split View & Save As smoke
    await page.click('[data-testid="ribbon-tab-home"]');
    await page.click('[data-testid="add-tab-btn"]');
    await page.click('[data-testid="split-right-btn"]');
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();

    await page.click('[data-testid="save-as-btn"]');
    await expect(page.locator('[data-testid="save-as-dialog"]')).toBeVisible();
    await expect(page.locator('[data-testid="save-as-filename-input"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="save-as-dialog"]')).not.toBeVisible();

    // 3. Tell Me (Alt+Q) & Help / Command Bar smoke
    await page.locator('.monaco-editor').first().click();
    await page.keyboard.press('Alt+q');
    const tellMeInput = page.locator('[data-testid="global-tell-me-input"]');
    await expect(tellMeInput).toBeFocused();
    await tellMeInput.fill('split');
    await expect(page.locator('[data-testid="global-tell-me-results"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    await page.click('[data-testid="command-bar-btn"]');
    const cmdInput = page.locator('[data-testid="command-palette-input"]');
    await expect(cmdInput).toBeVisible();
    await cmdInput.fill('/help');
    await expect(page.locator('[data-testid="command-palette-list"]')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('5. Auto-detects pasted JSON/JS in untitled tab and formats with bottom-right toast feedback', async ({
    page,
  }) => {
    await page.click('[data-testid="add-tab-btn"]');
    const statusLang = page.locator('[data-testid="status-bar-language"]');
    await expect(statusLang).toHaveText('Plain Text');

    const editor = page.locator('.monaco-editor').first();
    await editor.getByRole('textbox', { name: 'Editor content', exact: true }).focus();
    await page.keyboard.insertText('{"app":"notepadxx","features":["format","detect"]}');

    await expect(statusLang).toHaveText('JSON');

    await page.click('[data-testid="ribbon-tab-edit"]');
    await page.click('[data-testid="format-document-btn"]');

    const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'Document formatted (JSON)' }).first();
    await expect(toast).toBeVisible({ timeout: 5000 });
    await expect(editor).toContainText('"app": "notepadxx"');

    // Verify JS auto-detection & formatting in a fresh untitled tab
    await page.click('[data-testid="add-tab-btn"]');
    await expect(statusLang).toHaveText('Plain Text');

    await editor.getByRole('textbox', { name: 'Editor content', exact: true }).focus();
    await page.keyboard.insertText('function greet(name){const msg="hi "+name;return msg;}');

    await expect(statusLang).toHaveText('JavaScript');

    await page.click('[data-testid="ribbon-tab-edit"]');
    await page.click('[data-testid="format-document-btn"]');

    const jsToast = page.locator('[data-sonner-toast]').filter({ hasText: 'Document formatted (JavaScript)' }).first();
    await expect(jsToast).toBeVisible({ timeout: 15000 });
    await expect(editor).toContainText('function greet(name) {');
  });

  test('6. Preserves JSX markup when formatting TSX in an untitled tab via Alt+Shift+F', async ({
    page,
  }) => {
    await page.click('[data-testid="add-tab-btn"]');
    const statusLang = page.locator('[data-testid="status-bar-language"]');
    await expect(statusLang).toHaveText('Plain Text');

    const editor = page.locator('.monaco-editor').first();
    await editor.getByRole('textbox', { name: 'Editor content', exact: true }).focus();
    await page.keyboard.insertText(
      'const SaveBtn=({onSave}:{onSave:()=>void})=><button data-testid="save-btn" onClick={onSave}>Save</button>;'
    );

    await expect(statusLang).toHaveText('TypeScript');

    await page.keyboard.press('Alt+Shift+F');

    const tsToast = page.locator('[data-sonner-toast]').filter({ hasText: 'Document formatted (TypeScript)' }).first();
    await expect(tsToast).toBeVisible({ timeout: 15000 });
    await expect(editor).toContainText('<button data-testid="save-btn"');
    await expect(editor).toContainText('>Save</button>');
    await expect(editor).not.toContainText('data - testid');
    await expect(editor).not.toContainText('< /button>');
  });

  test('7. Help -> What\'s New opens PatchNotesModal with v1.4.1 and closes cleanly', async ({
    page,
  }) => {
    await page.click('[data-testid="ribbon-tab-help"]');
    await page.click('[data-testid="whats-new-btn"]');

    const modal = page.locator('[data-testid="patch-notes-modal"]');
    await expect(modal).toBeVisible();
    await expect(page.locator('[data-testid="patch-notes-version-badge"]')).toContainText('v1.4.1');

    await page.click('[data-testid="patch-notes-close-btn"]');
    await expect(modal).not.toBeVisible();
  });
});
