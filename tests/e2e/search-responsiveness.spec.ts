import { expect, test } from '@playwright/test';

test('catastrophic regex times out without freezing controls and subsequent search recovers', async ({ page }) => {
  const pageErrors: string[] = [];
  const searchWorkers: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('worker', (worker) => {
    if (worker.url().includes('search.worker')) searchWorkers.push(worker.url());
  });
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByTestId('hidden-file-input').setInputFiles({
    name: 'regex-large.txt', mimeType: 'text/plain',
    buffer: Buffer.from('a'.repeat(30000) + '!\nrecovery $state c++\n'),
  });
  await expect(page.locator('[data-testid^="tab-item-"]').filter({ hasText: 'regex-large.txt' })).toBeVisible();
  await page.getByTestId('search-in-files-btn').click();
  const query = page.getByTestId('search-query-input');
  const include = page.getByTestId('search-include-input');
  await page.getByTestId('search-toggle-regex').click();
  await query.fill('(a+)+$');
  await expect(page.getByTestId('search-pending-badge')).toBeVisible();

  // Type in another control while exec is still busy. Changing the filter must
  // terminate the obsolete generation, rather than queue behind its regexp.
  await include.fill('*.txt', { timeout: 1000 });
  await expect(include).toHaveValue('*.txt', { timeout: 1000 });
  await expect(page.getByTestId('search-pending-badge')).toBeVisible();
  const heartbeat = await page.evaluate(() => new Promise<number>((resolve) => {
    let ticks = 0;
    const interval = setInterval(() => ticks++, 20);
    setTimeout(() => { clearInterval(interval); resolve(ticks); }, 200);
  }));
  expect(heartbeat).toBeGreaterThan(3);
  await expect(page.getByTestId('search-error-badge')).toContainText('Search timed out after 2000ms', { timeout: 5000 });
  await expect(page.getByTestId('search-count-badge')).not.toBeVisible();
  await expect(page.locator('[data-testid^="search-match-"]')).toHaveCount(0);

  await query.fill('recovery', { timeout: 1000 });
  await expect(page.getByTestId('search-count-badge')).toHaveText('1 match across 1 file');
  await expect(page.getByTestId('search-error-badge')).not.toBeVisible();
  await query.press('F3');
  await expect(page.locator('.monaco-editor .selected-text').first()).toBeVisible();

  // Existing keyboard options and punctuation-aware whole-word matching survive.
  await query.press('Alt+r');
  await query.press('Alt+w');
  await query.fill('c++');
  await expect(page.getByTestId('search-count-badge')).toHaveText('1 match across 1 file');
  await query.fill('$state');
  await expect(page.getByTestId('search-count-badge')).toHaveText('1 match across 1 file');
  await query.press('Escape');
  await expect(page.getByTestId('search-drawer')).not.toBeVisible();
  expect(searchWorkers.length).toBeGreaterThanOrEqual(2);
  // Firefox may report a relative worker URL; resolve it without weakening the origin check.
  expect(searchWorkers.every((url) => new URL(url, page.url()).origin === new URL(page.url()).origin)).toBe(true);
  expect(pageErrors).toEqual([]);
});

test('blocked worker gives an honest error and leaves query/filter controls usable', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('search.worker')) throw new Error('Search workers deliberately unavailable');
        super(url, options);
      }
    };
  });
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByTestId('hidden-file-input').setInputFiles({
    name: 'blocked-worker-large.txt', mimeType: 'text/plain',
    buffer: Buffer.from('a'.repeat(30000) + '!'),
  });
  await expect(page.locator('[data-testid^="tab-item-"]').filter({ hasText: 'blocked-worker-large.txt' })).toBeVisible();
  await page.getByTestId('search-in-files-btn').click();
  await page.getByTestId('search-toggle-regex').click();
  await page.getByTestId('search-query-input').fill('(a+)+$');
  await expect(page.getByTestId('search-error-badge')).toContainText('Search is disabled');
  await expect(page.getByTestId('search-count-badge')).not.toBeVisible();
  await page.getByTestId('search-include-input').fill('*.txt', { timeout: 1000 });
  await page.getByTestId('search-query-input').fill('normal', { timeout: 1000 });
  await expect(page.getByTestId('search-error-badge')).toContainText('no regular expression was run on the main thread');
});
