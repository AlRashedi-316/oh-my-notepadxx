// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

vi.mock('@/lib/monaco-setup', () => ({
  initMonaco: vi.fn().mockResolvedValue({}),
  isMonacoReady: vi.fn().mockReturnValue(true),
  onMonacoReady: vi.fn((cb) => {
    cb({});
    return () => {};
  }),
  monaco: {
    editor: {
      colorizeElement: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

import { MarkdownPreview } from '@/components/MarkdownPreview';
import * as offlineManager from '@/lib/offline-manager';

describe('MarkdownPreview Mermaid offline & diagnostic recovery', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalNavigator = globalThis.navigator;

  const setOnline = (onLine: boolean) => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { ...(originalNavigator || {}), onLine },
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    setOnline(true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
  });

  it('shows accessible recovery alert when offline and diagram-engines is not-installed', async () => {
    setOnline(false);
    const onOpenOfflineCache = vi.fn();
    vi.spyOn(offlineManager, 'inspectAssetGroup').mockResolvedValue({
      id: 'diagram-engines',
      state: 'not-installed',
      installedCount: 0,
      corruptedCount: 0,
      missingUrls: ['/assets/mermaid.js'],
      corruptedUrls: [],
      reason: 'Diagram Engines are not cached for offline use.',
    });

    flushSync(() => {
      root.render(
        <MarkdownPreview
          content={'```mermaid\ngraph TD\n  A-->B\n```'}
          theme="light"
          onOpenOfflineCache={onOpenOfflineCache}
        />
      );
    });

    await vi.waitFor(() => {
      const alert = document.querySelector('[data-testid="mermaid-diagnostic-alert"]');
      expect(alert).not.toBeNull();
      expect(alert?.getAttribute('role')).toBe('alert');
      expect(alert?.textContent).toContain('Diagram Engines unavailable offline');
    });

    const openCacheBtn = document.querySelector('[data-testid="mermaid-open-cache-btn"]') as HTMLButtonElement;
    openCacheBtn.click();
    expect(onOpenOfflineCache).toHaveBeenCalledTimes(1);
  });

  it('shows Repair Cache when diagram-engines is corrupted and repairs on click', async () => {
    vi.spyOn(offlineManager, 'inspectAssetGroup')
      .mockResolvedValueOnce({
        id: 'diagram-engines',
        state: 'corrupted',
        installedCount: 0,
        corruptedCount: 1,
        missingUrls: [],
        corruptedUrls: ['/assets/mermaid.js'],
        reason: 'Cached Mermaid bundle is HTML fallback instead of JS.',
      })
      .mockResolvedValue({
        id: 'diagram-engines',
        state: 'installed',
        installedCount: 1,
        corruptedCount: 0,
        missingUrls: [],
        corruptedUrls: [],
      });
    const repairSpy = vi.spyOn(offlineManager, 'repairOfflineAssets').mockResolvedValue({
      purgedEntries: 1,
      deletedCaches: [],
    });

    flushSync(() => {
      root.render(
        <MarkdownPreview
          content={'```mermaid\ngraph TD\n  A-->B\n```'}
          theme="light"
        />
      );
    });

    await vi.waitFor(() => {
      const alert = document.querySelector('[data-testid="mermaid-diagnostic-alert"]');
      expect(alert?.textContent).toContain('Diagram Engines cache corrupted');
      expect(alert?.textContent).toContain('Cached Mermaid bundle is HTML fallback instead of JS.');
    });

    const repairBtn = document.querySelector('[data-testid="mermaid-repair-btn"]') as HTMLButtonElement;
    expect(repairBtn).not.toBeNull();
    repairBtn.click();

    await vi.waitFor(() => {
      expect(repairSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('records incompatible state when diagram-engines has version mismatch', async () => {
    vi.spyOn(offlineManager, 'inspectAssetGroup').mockResolvedValue({
      id: 'diagram-engines',
      state: 'incompatible',
      installedCount: 1,
      corruptedCount: 0,
      missingUrls: [],
      corruptedUrls: ['/assets/mermaid.js'],
      reason: 'Cached Diagram Engines version mismatch.',
    });

    flushSync(() => {
      root.render(
        <MarkdownPreview
          content={'```mermaid\ngraph TD\n  A-->B\n```'}
          theme="dark"
        />
      );
    });

    await vi.waitFor(() => {
      const alert = document.querySelector('[data-testid="mermaid-diagnostic-alert"]');
      expect(alert?.textContent).toContain('Diagram Engines version mismatch');
    });
  });
});
