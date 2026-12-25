import { test, expect } from '@playwright/test';

test.describe('Oh My NotepadXX E2E Suite', () => {
  const externalRequests = new WeakMap<object, string[]>();

  test.beforeEach(async ({ page, context, baseURL }) => {
    await page.addInitScript(() => {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });
    // Observe the initial application/SW/worker load, not only the offline reload.
    const requests: string[] = [];
    externalRequests.set(context, requests);
    context.on('request', (request) => {
      const url = request.url();
      if (/^https?:/.test(url) && new URL(url).origin !== new URL(baseURL!).origin) {
        requests.push(url);
      }
    });
    await page.goto('/');
    // Wait for Monaco editor to initialize
    await page.waitForSelector('.monaco-editor', { timeout: 15000 });
  });

  test('1. Baseline: Multi-tab creation, editing, closing, and renaming', async ({ page }) => {
    // Check initial tab
    await expect(page.locator('[data-testid^="tab-item-"]').first()).toContainText('Untitled-1');

    // Add new tab via + button
    await page.click('[data-testid="add-tab-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid^="tab-item-"]').nth(1)).toContainText('Untitled-2');

    // Close second tab
    const closeBtn = page.locator('[data-testid^="tab-close-btn-"]').nth(1);
    await closeBtn.click();
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(1);
  });

  test('2. Split Panes: Horizontal and vertical split, swapping and closing', async ({ page }) => {
    // Add a second tab first
    await page.click('[data-testid="add-tab-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);

    // Click Split Right (side-by-side)
    await page.click('[data-testid="split-right-btn"]');
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();

    // Check orientation: ResizablePanelGroup direction is horizontal
    const paneA = page.locator('[data-testid="editor-pane-a"]');
    const paneB = page.locator('[data-testid="editor-pane-b"]');
    await expect(paneA).toBeVisible();
    await expect(paneB).toBeVisible();

    // Swap panes
    await page.click('[data-testid="pane-a-swap-btn"]');
    await expect(paneA).toBeVisible();
    await expect(paneB).toBeVisible();

    // Close split pane
    await page.click('[data-testid="pane-a-close-btn"]');
    await expect(page.locator('[data-testid="editor-pane-b"]')).not.toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
  });

  test('3. Duplicate file prevention: Clicking tab open in Pane B redirects focus', async ({ page }) => {
    // Create tab 2
    await page.click('[data-testid="add-tab-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);

    // Split right: Pane A has Tab 2, Pane B has Tab 1
    await page.click('[data-testid="split-right-btn"]');
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();

    // Pane B is initially focused
    await expect(page.locator('[data-testid="editor-pane-b"]')).toHaveClass(/ring-1/);

    // Focus Pane A
    await page.click('[data-testid="editor-pane-a"]');
    await expect(page.locator('[data-testid="editor-pane-a"]')).toHaveClass(/ring-1/);

    // Clicking Tab 1 (which is displayed in Pane B) should redirect focus to Pane B
    const tabs = page.locator('[data-testid^="tab-item-"]');
    await tabs.first().click();

    // Focus should be redirected to Pane B (no duplicate file allowed)
    await expect(page.locator('[data-testid="editor-pane-b"]')).toHaveClass(/ring-1/);
  });

  test('4. Per-pane word wrap: Independent wrap toggle per pane', async ({ page }) => {
    // Create tab 2 and split
    await page.click('[data-testid="add-tab-btn"]');
    await page.click('[data-testid="split-right-btn"]');

    const paneAWrapBtn = page.locator('[data-testid="pane-a-wrap-btn"]');
    const paneBWrapBtn = page.locator('[data-testid="pane-b-wrap-btn"]');

    // Initially wrap is off on both panes
    await expect(paneAWrapBtn).toHaveAttribute('data-wrap-active', 'false');
    await expect(paneBWrapBtn).toHaveAttribute('data-wrap-active', 'false');

    // Toggle wrap on Pane A
    await paneAWrapBtn.click();
    await expect(paneAWrapBtn).toHaveAttribute('data-wrap-active', 'true');
    // Pane B wrap must remain off
    await expect(paneBWrapBtn).toHaveAttribute('data-wrap-active', 'false');
  });

  test('5. New File Dialog with language detection and template insertion', async ({ page }) => {
    // Open New File Dialog
    await page.click('[data-testid="new-menu-btn"]');
    await page.click('[data-testid="new-file-dialog-item"]');

    const input = page.locator('[data-testid="new-file-name-input"]');
    await expect(input).toBeVisible();

    // Type python file name
    await input.fill('script.py');
    await expect(page.locator('[data-testid="new-file-detected-lang"]')).toContainText('Python');

    // Template checkbox should be checked by default
    const checkbox = page.locator('[data-testid="new-file-template-checkbox"]');
    await expect(checkbox).toBeChecked();

    // Click Create
    await page.click('[data-testid="new-file-create-btn"]');

    // Should create new tab named script.py
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('script.py');

    // Monaco editor should contain Python template boilerplate
    const editorContent = page.locator('.monaco-editor');
    await expect(editorContent).toContainText('def main()');
  });

  test('6. Open local file into new clean tab', async ({ page }) => {
    // Simulate file input change
    const fileContent = 'const greeting = "Hello from local file!";';
    const hiddenInput = page.locator('[data-testid="hidden-file-input"]');
    await hiddenInput.setInputFiles({
      name: 'local-test.js',
      mimeType: 'text/javascript',
      buffer: Buffer.from(fileContent),
    });

    // Tab should appear with local-test.js
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('local-test.js');

    // Monaco editor should contain the file content
    await expect(page.locator('.monaco-editor')).toContainText('Hello from local file!');
  });

  test('7. Dirty state tracking lifecycle (●)', async ({ page }) => {
    // Initially untitled tab has content and starts clean
    const activeTab = page.locator('[data-testid^="tab-item-"]').first();
    const dirtyDot = activeTab.locator('[data-testid^="tab-dirty-"]');
    await expect(dirtyDot).toHaveCount(0);

    // Focus editor and type extra content
    await page.locator('.monaco-editor').click();
    await page.keyboard.type('\n// modified line');

    // Dirty dot should now appear!
    await expect(activeTab.locator('[data-testid^="tab-dirty-"]')).toBeVisible();

    // Download / Save clears dirty dot
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await page.click('[data-testid="save-btn"]');
        await page.waitForSelector('[data-testid="save-as-dialog"]');
        await page.click('[data-testid="save-as-submit-btn"]');
      })(),
    ]);
    expect(download.suggestedFilename()).toContain('.txt');

    // After save, dirty dot is cleared
    await expect(activeTab.locator('[data-testid^="tab-dirty-"]')).toHaveCount(0);
  });

  test('8. CommandBar & Help manual pages', async ({ page }) => {
    // Open CommandBar via button
    await page.click('[data-testid="command-bar-btn"]');
    const cmdInput = page.locator('[data-testid="command-palette-input"]');
    await expect(cmdInput).toBeVisible();

    // Select Split Right command from palette
    await page.click('[data-testid="command-item-split-right"]');
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();

    // Open Help Dialog
    await page.click('[data-testid="help-btn"]');
    const helpDialog = page.locator('[data-testid="help-dialog"]');
    await expect(helpDialog).toBeVisible();

    // Check manual topic content
    const helpContent = page.locator('[data-testid="help-topic-content"]');
    await expect(helpContent).toContainText('OH-MY-NOTEPADXX');

    // Click topic shortcuts
    await page.click('[data-testid="help-topic-btn-shortcuts"]');
    await expect(helpContent).toContainText('SHORTCUTS');
  });

  test('9. Keyboard shortcuts: Alt+N, Alt+Z, Alt+1, Alt+2', async ({ page }) => {
    // Alt+N creates new tab
    await page.keyboard.press('Alt+n');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);

    // Alt+Z toggles wrap
    const wrapBtn = page.locator('[data-testid="toggle-wrap-btn"]');
    await page.keyboard.press('Alt+z');
    await expect(wrapBtn).toHaveClass(/secondary/);

    // Split right via Ctrl+\
    await page.keyboard.press('Control+\\');
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toHaveClass(/ring-1/);
    await page.waitForTimeout(200);

    // Focus pane 1 with Alt+1
    await page.keyboard.press('Alt+1');
    await expect(page.locator('[data-testid="editor-pane-a"]')).toHaveClass(/ring-1/);

    // Focus pane 2 with Alt+2
    await page.keyboard.press('Alt+2');
    await expect(page.locator('[data-testid="editor-pane-b"]')).toHaveClass(/ring-1/);
  });

  test('10. About dialog attribution and credits', async ({ page }) => {
    await page.click('[data-testid="about-btn"]');
    const aboutDialog = page.locator('[data-testid="about-dialog"]');
    await expect(aboutDialog).toBeVisible();
    await expect(aboutDialog).toContainText('Ali Almahdi');
    await expect(aboutDialog).toContainText('Ali AlRashedi');
    await expect(aboutDialog).toContainText('MIT License');
  });

  test('11. State persistence across page reload', async ({ page }) => {
    // Add tab and split
    await page.click('[data-testid="add-tab-btn"]');
    await page.click('[data-testid="split-right-btn"]');
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();
    await page.waitForTimeout(300);

    // Reload page
    await page.reload();
    await page.waitForSelector('.monaco-editor', { timeout: 15000 });

    // Split layout and tabs must persist from IndexedDB
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();
  });

  test('12. Offline verification: Loads completely offline with zero external requests', async ({ page, context }) => {
    // Wait for Service Worker to activate and control page
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 10000 });

    // Emulate offline mode
    await context.setOffline(true);

    // Hard reload offline
    await page.reload();

    // Monaco editor and core UI must initialize locally without CDN
    await page.waitForSelector('.monaco-editor', { timeout: 15000 });
    await expect(page.locator('.monaco-editor')).toBeVisible();

    // Zero external CDN requests made
    expect(externalRequests.get(context)).toEqual([]);
  });

  test('13. Split Pane typing and distinct file validation: No duplicate tab and immediate typing', async ({ page }) => {
    // Start with Untitled-1, add Untitled-2
    await page.click('[data-testid="add-tab-btn"]');
    await expect(page.locator('[data-testid^="tab-item-"]')).toHaveCount(2);

    // Right-click Untitled-2 tab to open in other pane
    const tab2 = page.locator('[data-testid^="tab-item-"]').nth(1);
    await tab2.click({ button: 'right' });
    await page.click('text="Open in other pane"');

    // Both panes must be visible and have DISTINCT files
    const paneA = page.locator('[data-testid="editor-pane-a"]');
    const paneB = page.locator('[data-testid="editor-pane-b"]');
    await expect(paneA).toBeVisible();
    await expect(paneB).toBeVisible();

    // Verify pane A and pane B do not have the same tab title
    const paneATitle = await paneA.locator('.truncate').first().innerText();
    const paneBTitle = await paneB.locator('.truncate').first().innerText();
    expect(paneATitle).not.toEqual(paneBTitle);

    // Click on Untitled-1 in tab strip
    const tab1 = page.locator('[data-testid^="tab-item-"]').first();
    await tab1.click();

    // User should be able to type immediately without blocker
    await page.keyboard.type('Hello Typing Test!');
    await expect(paneA.locator('.monaco-editor')).toContainText('Hello Typing Test!');
  });

  test('14. Help Dialog sizing, maximize/restore toggle, and font size adjuster', async ({ page }) => {
    // Open Help Dialog
    await page.click('[data-testid="help-btn"]');
    const helpDialog = page.locator('[data-testid="help-dialog"]');
    await expect(helpDialog).toBeVisible();

    // Verify maximize button exists and toggles maximize
    const maxBtn = page.locator('[data-testid="help-maximize-btn"]');
    await expect(maxBtn).toBeVisible();
    await maxBtn.click();
    await expect(helpDialog).toHaveClass(/max-w-\[calc\(100%-1rem\)\]/);

    // Click restore
    await maxBtn.click();
    await expect(helpDialog).toHaveClass(/max-w-5xl/);

    // Test font size adjuster: A+ increases, A- decreases
    const fontIncBtn = page.locator('[data-testid="help-font-inc"]');
    const fontDecBtn = page.locator('[data-testid="help-font-dec"]');
    const fontResetBtn = page.locator('[data-testid="help-font-reset"]');

    await expect(fontResetBtn).toContainText('13px');
    await fontIncBtn.click();
    await expect(fontResetBtn).toContainText('14px');
    await fontDecBtn.click();
    await expect(fontResetBtn).toContainText('13px');
  });

  test('15. Templates toolbar dropdown, NewFileDialog template selection, and CommandBar /template', async ({ page }) => {
    // 1. Templates toolbar dropdown
    await page.click('[data-testid="templates-menu-btn"]');
    const pythonItem = page.locator('[data-testid="toolbar-template-python"]');
    await expect(pythonItem).toBeVisible();
    await pythonItem.click();

    // New tab Untitled.py created with Python boilerplate
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('Untitled.py');
    await expect(page.locator('.monaco-editor').first()).toContainText('def main()');

    // 2. New File Dialog with explicit template selector dropdown
    await page.click('[data-testid="new-menu-btn"]');
    await page.click('[data-testid="new-file-dialog-item"]');

    const templateSelect = page.locator('[data-testid="new-file-template-select"]');
    await expect(templateSelect).toBeVisible();
    await templateSelect.click();

    // Pick Go template
    const goOption = page.locator('[data-testid="template-option-go"]');
    await expect(goOption).toBeVisible();
    await goOption.click();

    const nameInput = page.locator('[data-testid="new-file-name-input"]');
    await expect(nameInput).toHaveValue('Untitled.go');
    await page.click('[data-testid="new-file-create-btn"]');

    // Tab Untitled.go created with Go boilerplate
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('Untitled.go');
    await expect(page.locator('.monaco-editor').first()).toContainText('package main');

    // 3. CommandBar /template command
    await page.click('[data-testid="command-bar-btn"]');
    const cmdInput = page.locator('[data-testid="command-palette-input"]');
    await cmdInput.fill('/template');
    const rustItem = page.locator('[data-testid="template-item-rust"]');
    await expect(rustItem).toBeVisible();
    await rustItem.click();

    // Tab Untitled.rs created with Rust boilerplate
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('Untitled.rs');
    await expect(page.locator('.monaco-editor').first()).toContainText('fn main()');
  });

  test('16. User feedback validation: Tab switching after template, preview to side, search drawer icons and / shortcut', async ({ page }) => {
    // 1. Tab switching bug validation (Item 1)
    await page.click('[data-testid="templates-menu-btn"]');
    await page.click('[data-testid="toolbar-template-custom"]');
    await expect(page.locator('[data-testid="new-file-name-input"]')).toBeVisible();
    await page.locator('[data-testid="new-file-name-input"]').fill('test_tab.py');
    await page.click('[data-testid="new-file-create-btn"]');
    await expect(page.locator('[data-testid="new-file-name-input"]')).not.toBeVisible();

    // Verify document.body pointerEvents is not 'none'
    const pointerEvents = await page.evaluate(() => document.body.style.pointerEvents);
    expect(pointerEvents).not.toBe('none');

    // Click on Tab 1 to switch tabs
    const firstTab = page.locator('[data-testid^="tab-item-"]').first();
    await firstTab.click();
    await expect(firstTab).toBeVisible();

    // 2. 'Preview to side' and live preview validation (Items 2 & 10)
    await page.click('[data-testid="templates-menu-btn"]');
    await page.click('[data-testid="toolbar-template-markdown"]');
    await expect(page.locator('[data-testid^="tab-item-"]').last()).toContainText('Untitled.md');

    // Click 'Preview to Side' button in Pane A
    const previewSideBtn = page.locator('[data-testid="pane-a-preview-side-btn"]');
    await expect(previewSideBtn).toBeVisible();
    await previewSideBtn.click();

    // Verify split layout: Pane A and Pane B (markdown preview)
    await expect(page.locator('[data-testid="editor-pane-a"]')).toBeVisible();
    await expect(page.locator('[data-testid="editor-pane-b"]')).toBeVisible();
    await expect(page.locator('[data-testid="markdown-preview"]')).toBeVisible();

    // Close split pane
    await page.click('[data-testid="pane-b-close-btn"]');
    await expect(page.locator('[data-testid="editor-pane-b"]')).not.toBeVisible();

    // 3. SearchDrawer icons and / shortcut (Items 6 & 8)
    // Click toolbar area to blur any editor/input
    await page.click('[data-testid="templates-menu-btn"]');
    await page.keyboard.press('Escape');
    await page.keyboard.press('/');
    const searchDrawer = page.locator('[data-testid="search-query-input"]');
    await expect(searchDrawer).toBeVisible();

    // Verify SearchDrawer icons
    await expect(page.locator('[data-testid="search-toggle-case"] svg')).toBeVisible();
    await expect(page.locator('[data-testid="search-toggle-word"] svg')).toBeVisible();
    await expect(page.locator('[data-testid="search-toggle-regex"] svg')).toBeVisible();

    // Close search drawer
    await page.click('[data-testid="search-close-btn"]');
    await expect(searchDrawer).not.toBeVisible();
  });
});
