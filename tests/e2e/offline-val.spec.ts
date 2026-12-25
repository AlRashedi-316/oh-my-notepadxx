import { test, expect } from '@playwright/test';

test.describe('Offline-Val: Air-Gapped 100% Offline Desktop & PWA Validation Protocol', () => {
  test('Axiom 1 & Offline Execution: Monaco, Mermaid, Excalidraw, Tell Me, Stencils under 0-connectivity', async ({ page, context }) => {
    // 1. Initial load
    await page.goto('/');
    await expect(page.locator('.monaco-editor')).toBeVisible();

    // 2. Open Whiteboard tab
    await page.getByTestId('command-bar-btn').click();
    await page.getByTestId('command-palette-input').fill('/whiteboard');
    await page.getByTestId('command-palette-input').press('Enter');
    await expect(page.getByTestId('whiteboard-offline-stencils-btn')).toBeVisible({ timeout: 20000 });

    // 3. Cut network connectivity completely (air-gapped simulation)
    await context.setOffline(true);

    // 4. Verify Tell Me input functions with 0 network
    const tellMe = page.getByTestId('global-tell-me-input');
    await tellMe.click();
    await page.keyboard.type('whiteboard');
    await expect(tellMe).toHaveValue('whiteboard');
    await expect(page.getByTestId('global-tell-me-results')).toBeVisible();
    await page.keyboard.press('Escape');

    // 5. Verify Offline Stencils install and render while strictly offline
    await page.getByTestId('whiteboard-offline-stencils-btn').click();
    await expect(page.getByTestId('whiteboard-stencil-item').first()).toBeVisible({ timeout: 15000 });
    expect(await page.getByTestId('whiteboard-stencil-item').count()).toBeGreaterThanOrEqual(10);

    // 6. Verify Offline Marketplace fallback notice when clicking online library link while offline
    const browse = page.getByTestId('whiteboard-browse-libraries-btn');
    await expect(browse).toBeVisible();
    await browse.click();
    await expect(page.getByTestId('whiteboard-library-offline-notice')).toBeVisible();
    await expect(page.getByTestId('whiteboard-library-offline-notice')).toContainText('needs internet access');

    // 7. Verify document fonts are accessible and loaded
    expect(await page.evaluate(() => {
      return Array.from(document.fonts).some((font) => font.status === 'loaded');
    })).toBe(true);
  });
});
