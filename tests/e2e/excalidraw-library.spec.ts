import { test, expect, type Page } from '@playwright/test';

async function openWhiteboard(page: Page) {
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByTestId('command-bar-btn').click();
  await page.getByTestId('command-palette-input').fill('/whiteboard');
  await page.getByTestId('command-palette-input').press('Enter');
  await expect(page.getByTestId('whiteboard-library-btn')).toBeVisible({ timeout: 20000 });
}

test.describe('Excalidraw libraries (offline-first)', () => {
  test('offline stencils install without network and persist across reload', async ({ page, context }) => {
    await openWhiteboard(page);
    await context.setOffline(true); // no network needed for the bundled stencils
    await page.getByTestId('whiteboard-library-btn').click();
    await expect(page.getByTestId('whiteboard-categorized-library-drawer')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('whiteboard-stencil-item').first()).toBeVisible({ timeout: 10000 });
    expect(await page.getByTestId('whiteboard-stencil-item').count()).toBeGreaterThanOrEqual(10);
    await page.waitForTimeout(800); // allow the IndexedDB adapter to flush
    await context.setOffline(false);
    await page.reload();
    await expect(page.getByTestId('whiteboard-library-btn')).toBeVisible({ timeout: 20000 });
    await page.getByTestId('whiteboard-library-btn').click();
    await expect(page.getByTestId('whiteboard-categorized-library-drawer')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('whiteboard-stencil-item').first()).toBeVisible({ timeout: 10000 });
    expect(await page.getByTestId('whiteboard-stencil-item').count()).toBeGreaterThanOrEqual(10);
  });

  test('browsing the marketplace while offline shows the offline notice instead of leaving the app', async ({ page, context }) => {
    await openWhiteboard(page);
    await page.getByTestId('whiteboard-library-btn').click(); // opens the library drawer
    const browse = page.getByTestId('whiteboard-browse-libraries-btn');
    await expect(browse).toBeVisible({ timeout: 10000 });
    const appUrl = page.url();
    await context.setOffline(true);
    await browse.click();
    await expect(page.getByTestId('whiteboard-library-offline-notice')).toBeVisible();
    await expect(page.getByTestId('whiteboard-library-offline-notice')).toContainText('needs internet access');
    expect(page.url()).toBe(appUrl);
  });
});
