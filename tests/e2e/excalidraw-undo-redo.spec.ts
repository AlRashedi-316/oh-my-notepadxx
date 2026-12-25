import { test, expect, type Locator, type Page } from '@playwright/test';

async function openStandaloneWhiteboard(page: Page) {
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });
  await page.getByTestId('command-bar-btn').click();
  await page.getByTestId('command-palette-input').fill('/whiteboard');
  await page.getByTestId('command-palette-input').press('Enter');
  await expect(page.getByTestId('whiteboard-library-btn')).toBeVisible({ timeout: 20000 });
}

async function getStaticCanvasDataUrl(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-testid="excalidraw-whiteboard-container"] canvas.excalidraw__canvas:not(.interactive)'
    );
    if (!canvas) throw new Error('Static Excalidraw canvas not found');
    return canvas.toDataURL();
  });
}

async function drawRectangle(page: Page, interactiveCanvas: Locator, useTouch: boolean) {
  // Click/tap the wrapping <label> because <div class="ToolIcon__icon"> overlays the radio <input>.
  const rectangleToolLabel = page.locator('label:has([data-testid="toolbar-rectangle"])');
  if (useTouch) {
    await rectangleToolLabel.tap();
  } else {
    await rectangleToolLabel.click();
  }
  await expect(page.locator('[data-testid="toolbar-rectangle"]')).toBeChecked();

  const box = await interactiveCanvas.boundingBox();
  expect(box).not.toBeNull();

  const startX = box!.x + box!.width * 0.3;
  const startY = box!.y + box!.height * 0.45;
  const endX = box!.x + box!.width * 0.7;
  const endY = box!.y + box!.height * 0.65;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(endX, endY, { steps: 10 });
  await page.mouse.up();
}

test.describe('Excalidraw toolbar Undo & Redo buttons', () => {
  test('undoes and redoes a drawn shape while syncing disabled state', async ({ page }) => {
    await openStandaloneWhiteboard(page);

    const undoBtn = page.getByTestId('whiteboard-undo-btn');
    const redoBtn = page.getByTestId('whiteboard-redo-btn');

    await expect(undoBtn).toBeVisible();
    await expect(redoBtn).toBeVisible();
    await expect(undoBtn).toBeDisabled();
    await expect(redoBtn).toBeDisabled();

    const interactiveCanvas = page
      .locator('[data-testid="excalidraw-whiteboard-container"] canvas.excalidraw__canvas.interactive')
      .first();
    await expect(interactiveCanvas).toBeVisible();

    const emptyCanvasSnapshot = await getStaticCanvasDataUrl(page);

    await drawRectangle(page, interactiveCanvas, false);

    // Undo becomes enabled and canvas reflects the drawn rectangle
    await expect(undoBtn).toBeEnabled({ timeout: 10000 });
    await expect(redoBtn).toBeDisabled();
    await expect.poll(() => getStaticCanvasDataUrl(page)).not.toBe(emptyCanvasSnapshot);

    // Click Undo: shape disappears, Redo becomes enabled
    await undoBtn.click();
    await expect(redoBtn).toBeEnabled({ timeout: 10000 });
    await expect(undoBtn).toBeDisabled();
    await expect.poll(() => getStaticCanvasDataUrl(page)).toBe(emptyCanvasSnapshot);

    // Click Redo: shape returns, Undo becomes enabled again
    await redoBtn.click();
    await expect(undoBtn).toBeEnabled({ timeout: 10000 });
    await expect(redoBtn).toBeDisabled();
    await expect.poll(() => getStaticCanvasDataUrl(page)).not.toBe(emptyCanvasSnapshot);
  });

  test.describe('mobile touch viewport (375x667)', () => {
    test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

    test('renders 44x44 touch targets without overflow and supports tapping Undo/Redo', async ({ page }) => {
      const pageErrors: string[] = [];
      const cspErrors: string[] = [];

      await page.addInitScript(() => {
        const w = window as unknown as { __cspViolations?: string[] };
        w.__cspViolations = [];
        document.addEventListener('securitypolicyviolation', (event) => {
          w.__cspViolations?.push(`${event.violatedDirective}: ${event.blockedURI}`);
        });
      });

      page.on('pageerror', (error) => pageErrors.push(error.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error' && /content security policy|csp/i.test(msg.text())) {
          cspErrors.push(msg.text());
        }
      });

      await openStandaloneWhiteboard(page);

      const undoBtn = page.getByTestId('whiteboard-undo-btn');
      const redoBtn = page.getByTestId('whiteboard-redo-btn');
      const libraryBtn = page.getByTestId('whiteboard-library-btn');
      const localeSelect = page.getByTestId('whiteboard-locale-select');
      const rectangleToolLabel = page.locator('label:has([data-testid="toolbar-rectangle"])');

      await expect(undoBtn).toBeVisible();
      await expect(redoBtn).toBeVisible();
      await expect(libraryBtn).toBeVisible();
      await expect(localeSelect).toBeVisible();
      await expect(rectangleToolLabel).toBeVisible();
      await expect(undoBtn).toBeDisabled();
      await expect(redoBtn).toBeDisabled();

      // Verify minimum 44x44px (2.75rem) touch targets on mobile
      const undoBox = await undoBtn.boundingBox();
      const redoBox = await redoBtn.boundingBox();
      const libraryBox = await libraryBtn.boundingBox();
      const localeBox = await localeSelect.boundingBox();
      const rectToolBox = await rectangleToolLabel.boundingBox();
      expect(undoBox).not.toBeNull();
      expect(redoBox).not.toBeNull();
      expect(libraryBox).not.toBeNull();
      expect(localeBox).not.toBeNull();
      expect(rectToolBox).not.toBeNull();
      expect(undoBox!.width).toBeGreaterThanOrEqual(44);
      expect(undoBox!.height).toBeGreaterThanOrEqual(44);
      expect(redoBox!.width).toBeGreaterThanOrEqual(44);
      expect(redoBox!.height).toBeGreaterThanOrEqual(44);

      // Verify top-bar controls stay fully within the 375px viewport horizontally without clipping
      for (const [label, box] of [
        ['toolbar-rectangle', rectToolBox!],
        ['whiteboard-undo-btn', undoBox!],
        ['whiteboard-redo-btn', redoBox!],
        ['whiteboard-library-btn', libraryBox!],
        ['whiteboard-locale-select', localeBox!],
      ] as const) {
        expect(box.x, `${label} left edge should be inside viewport`).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, `${label} right edge should be inside viewport`).toBeLessThanOrEqual(375);
      }

      // Verify zero horizontal overflow
      const viewportMetrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(viewportMetrics.scrollWidth).toBeLessThanOrEqual(viewportMetrics.innerWidth);

      const interactiveCanvas = page
        .locator('[data-testid="excalidraw-whiteboard-container"] canvas.excalidraw__canvas.interactive')
        .first();
      await expect(interactiveCanvas).toBeVisible();

      const emptyCanvasSnapshot = await getStaticCanvasDataUrl(page);

      await drawRectangle(page, interactiveCanvas, true);

      await expect(undoBtn).toBeEnabled({ timeout: 10000 });
      await expect(redoBtn).toBeDisabled();
      await expect.poll(() => getStaticCanvasDataUrl(page)).not.toBe(emptyCanvasSnapshot);

      await undoBtn.tap();
      await expect(redoBtn).toBeEnabled({ timeout: 10000 });
      await expect(undoBtn).toBeDisabled();
      await expect.poll(() => getStaticCanvasDataUrl(page)).toBe(emptyCanvasSnapshot);

      await redoBtn.tap();
      await expect(undoBtn).toBeEnabled({ timeout: 10000 });
      await expect(redoBtn).toBeDisabled();
      await expect.poll(() => getStaticCanvasDataUrl(page)).not.toBe(emptyCanvasSnapshot);

      const cspViolations = await page.evaluate(
        () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []
      );
      expect(pageErrors).toEqual([]);
      expect(cspErrors).toEqual([]);
      expect(cspViolations).toEqual([]);
    });
  });
});
