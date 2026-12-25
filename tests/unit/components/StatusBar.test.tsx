// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { StatusBar } from '@/components/StatusBar';
import type { OfflineCacheStatus } from '@/lib/offline-manager';

describe('StatusBar component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const baseOfflineStatus: OfflineCacheStatus = {
    coreReady: true,
    optionalReady: false,
    totalOptionalAssets: 209,
    cachedOptionalAssets: 0,
    optionalSizeEstimatedBytes: 14 * 1024 * 1024,
    isDownloading: false,
  };

  beforeEach(() => {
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
  });

  it('renders application status bar container with role="status"', () => {
    const handleOpenModal = vi.fn();
    flushSync(() => {
      root.render(
        <StatusBar
          onOpenOfflineModal={handleOpenModal}
          offlineStatus={baseOfflineStatus}
          line={12}
          column={34}
          language="TypeScript"
        />
      );
    });

    const statusBar = document.querySelector('[data-testid="status-bar"]');
    expect(statusBar).not.toBeNull();
    expect(statusBar?.getAttribute('role')).toBe('status');
  });

  it('displays "Offline: Partial (Cache all)" when optional assets are not ready', () => {
    const handleOpenModal = vi.fn();
    flushSync(() => {
      root.render(
        <StatusBar
          onOpenOfflineModal={handleOpenModal}
          offlineStatus={baseOfflineStatus}
        />
      );
    });

    const button = document.querySelector('[data-testid="status-bar-offline-btn"]') as HTMLButtonElement | null;
    expect(button).not.toBeNull();
    expect(button?.textContent).toContain('Offline: Partial (Cache all)');

    button?.click();
    expect(handleOpenModal).toHaveBeenCalledTimes(1);
  });

  it('displays "Offline: Ready" when all optional assets are cached', () => {
    const handleOpenModal = vi.fn();
    const readyStatus: OfflineCacheStatus = {
      ...baseOfflineStatus,
      optionalReady: true,
      cachedOptionalAssets: 209,
    };

    flushSync(() => {
      root.render(
        <StatusBar
          onOpenOfflineModal={handleOpenModal}
          offlineStatus={readyStatus}
        />
      );
    });

    const button = document.querySelector('[data-testid="status-bar-offline-btn"]');
    expect(button?.textContent).toContain('Offline: Ready');
  });

  it('displays "Offline: Downloading..." when download is in progress', () => {
    const handleOpenModal = vi.fn();
    const downloadingStatus: OfflineCacheStatus = {
      ...baseOfflineStatus,
      isDownloading: true,
    };

    flushSync(() => {
      root.render(
        <StatusBar
          onOpenOfflineModal={handleOpenModal}
          offlineStatus={downloadingStatus}
        />
      );
    });

    const button = document.querySelector('[data-testid="status-bar-offline-btn"]');
    expect(button?.textContent).toContain('Offline: Downloading...');
  });

  it('displays cursor line/column and language info', () => {
    flushSync(() => {
      root.render(
        <StatusBar
          onOpenOfflineModal={vi.fn()}
          offlineStatus={baseOfflineStatus}
          line={42}
          column={8}
          language="Markdown"
        />
      );
    });

    const cursor = document.querySelector('[data-testid="status-bar-cursor"]');
    expect(cursor?.textContent).toContain('Ln 42, Col 8');

    const language = document.querySelector('[data-testid="status-bar-language"]');
    expect(language?.textContent).toBe('Markdown');

    const encoding = document.querySelector('[data-testid="status-bar-encoding"]');
    expect(encoding?.textContent).toBe('UTF-8');

    const lineEnding = document.querySelector('[data-testid="status-bar-line-ending"]');
    expect(lineEnding?.textContent).toBe('LF');
  });
});
