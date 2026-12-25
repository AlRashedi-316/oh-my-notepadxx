// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { OfflineCacheModal } from '@/components/OfflineCacheModal';
import * as offlineManager from '@/lib/offline-manager';

describe('OfflineCacheModal component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.restoreAllMocks();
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
    document.body.style.pointerEvents = '';
  });

  it('renders modal content with accessible dialog attributes when open', () => {
    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    const modal = document.querySelector('[data-testid="offline-cache-modal"]');
    expect(modal).not.toBeNull();
    expect(document.body.textContent).toContain('Offline Cache Manager');
    expect(document.body.textContent).toContain('Core Application Shell');
    expect(document.body.textContent).toContain('Additional Offline Assets');
  });

  it('does not render dialog content when open=false', () => {
    flushSync(() => {
      root.render(<OfflineCacheModal open={false} onOpenChange={vi.fn()} />);
    });

    const modal = document.querySelector('[data-testid="offline-cache-modal"]');
    expect(modal).toBeNull();
  });

  it('displays "Ready" badge for additional assets when optionalReady is true', async () => {
    vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
      coreReady: true,
      optionalReady: true,
      totalOptionalAssets: 209,
      cachedOptionalAssets: 209,
      optionalSizeEstimatedBytes: 14 * 1024 * 1024,
      isDownloading: false,
    });

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement | null;
    expect(downloadBtn).not.toBeNull();
    expect(downloadBtn?.disabled).toBe(true);
    expect(downloadBtn?.textContent).toContain('Offline Ready');
  });

  it('triggers downloadFullOfflinePackage when download button is clicked', async () => {
    const downloadSpy = vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(
      async (onProgress) => {
        onProgress?.(50, 'Caching assets...');
        onProgress?.(100, 'Complete');
      }
    );

    vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
      coreReady: true,
      optionalReady: false,
      totalOptionalAssets: 209,
      cachedOptionalAssets: 0,
      optionalSizeEstimatedBytes: 14 * 1024 * 1024,
      isDownloading: false,
    });

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement | null;
    expect(downloadBtn).not.toBeNull();
    expect(downloadBtn?.disabled).toBe(false);

    downloadBtn?.click();
    expect(downloadSpy).toHaveBeenCalled();
  });

  it('triggers installAssetGroups when "Install Selected" button is clicked', async () => {
    const installSpy = vi.spyOn(offlineManager, 'installAssetGroups').mockResolvedValue();
    vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
      {
        id: 'core-shell',
        name: 'Core Application Shell',
        description: 'Shell',
        priority: 'essential',
        estimatedSizeBytes: 2800000,
        totalAssets: 1,
        cachedAssets: 1,
        status: 'installed',
        progressPercent: 100,
        isLocked: true,
      },
      {
        id: 'diagram-engines',
        name: 'Diagram Engines',
        description: 'Diagrams',
        priority: 'recommended',
        estimatedSizeBytes: 3500000,
        totalAssets: 2,
        cachedAssets: 0,
        status: 'available',
        progressPercent: 0,
      },
    ]);

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    // Select diagram-engines
    const diagramCheckbox = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
      el.textContent?.includes('Diagram Engines')
    ) as HTMLElement | undefined;
    expect(diagramCheckbox).toBeDefined();

    flushSync(() => {
      diagramCheckbox?.click();
    });

    const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement | null;
    expect(installBtn).not.toBeNull();
    expect(installBtn?.disabled).toBe(false);
    expect(installBtn?.textContent).toContain('Install Selected (1)');

    flushSync(() => {
      installBtn?.click();
    });

    expect(installSpy).toHaveBeenCalledWith(['diagram-engines'], expect.any(Function));
  });

  it('disables "Install Selected" button when all selected groups are already installed', async () => {
    vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
      {
        id: 'core-shell',
        name: 'Core Application Shell',
        description: 'Shell',
        priority: 'essential',
        estimatedSizeBytes: 2800000,
        totalAssets: 1,
        cachedAssets: 1,
        status: 'installed',
        progressPercent: 100,
        isLocked: true,
      },
      {
        id: 'diagram-engines',
        name: 'Diagram Engines',
        description: 'Diagrams',
        priority: 'recommended',
        estimatedSizeBytes: 3500000,
        totalAssets: 2,
        cachedAssets: 2,
        status: 'installed',
        progressPercent: 100,
      },
    ]);

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    // Select all
    const selectAllBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Select All')
    );
    flushSync(() => {
      selectAllBtn?.click();
    });

    const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement | null;
    expect(installBtn).not.toBeNull();
    expect(installBtn?.disabled).toBe(true);
    expect(installBtn?.textContent).toContain('Install Selected (0)');
  });

  it('calls cancelDownload when cancel button is clicked during download', async () => {
    const cancelSpy = vi.spyOn(offlineManager, 'cancelDownload').mockImplementation(() => {});

    vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
      cb({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 209,
        cachedOptionalAssets: 45,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: true,
      });
      return () => {};
    });

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    const cancelBtn = document.querySelector('[data-testid="cancel-offline-download-btn"]') as HTMLButtonElement | null;
    expect(cancelBtn).not.toBeNull();

    cancelBtn?.click();
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('displays visible error alert when downloadFullOfflinePackage fails', async () => {
    vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockRejectedValue(
      new Error('Failed to download 3 asset(s) (10/209 cached).')
    );

    vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
      coreReady: true,
      optionalReady: false,
      totalOptionalAssets: 209,
      cachedOptionalAssets: 10,
      optionalSizeEstimatedBytes: 14 * 1024 * 1024,
      isDownloading: false,
    });

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement | null;
    expect(downloadBtn).not.toBeNull();

    downloadBtn?.click();

    await new Promise((resolve) => setTimeout(resolve, 30));

    const errorAlert = document.querySelector('[data-testid="offline-download-error"]');
    expect(errorAlert).not.toBeNull();
    expect(errorAlert?.textContent).toContain('Failed to download 3 asset(s)');
  });

  it('renders all 5 asset categories with priority tags and checkboxes', () => {
    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    expect(document.body.textContent).toContain('Core Application Shell');
    expect(document.body.textContent).toContain('Diagram Engines');
    expect(document.body.textContent).toContain('Syntax Highlighters');
    expect(document.body.textContent).toContain('Locale Packs');
    expect(document.body.textContent).toContain('Essential');
    expect(document.body.textContent).toContain('Recommended');
    expect(document.body.textContent).toContain('Optional');

    const checkboxes = document.querySelectorAll('[role="checkbox"]');
    expect(checkboxes.length).toBe(5);
  });

  it('handles quick selection actions: Select All, Clear Selection, Select Available', () => {
    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    const selectAllBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Select All')
    );
    const clearBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear Selection')
    );

    expect(selectAllBtn).toBeDefined();
    expect(clearBtn).toBeDefined();

    flushSync(() => {
      selectAllBtn?.click();
    });

    const checkedBoxes = Array.from(document.querySelectorAll('[role="checkbox"]')).filter(
      (el) => el.getAttribute('aria-checked') === 'true'
    );
    expect(checkedBoxes.length).toBe(5);

    flushSync(() => {
      clearBtn?.click();
    });

    const checkedAfterClear = Array.from(document.querySelectorAll('[role="checkbox"]')).filter(
      (el) => el.getAttribute('aria-checked') === 'true'
    );
    expect(checkedAfterClear.length).toBe(1);
    expect(checkedAfterClear[0].textContent).toContain('Core Application Shell');
  });

  it('triggers uninstallAssetGroups when uninstall button is clicked for installed groups', async () => {
    const uninstallSpy = vi.spyOn(offlineManager, 'uninstallAssetGroups').mockResolvedValue();
    vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
      {
        id: 'core-shell',
        name: 'Core Application Shell',
        description: 'Shell',
        priority: 'essential',
        estimatedSizeBytes: 2800000,
        totalAssets: 1,
        cachedAssets: 1,
        status: 'installed',
        progressPercent: 100,
        isLocked: true,
      },
      {
        id: 'diagram-engines',
        name: 'Diagram Engines',
        description: 'Diagrams',
        priority: 'recommended',
        estimatedSizeBytes: 3500000,
        totalAssets: 2,
        cachedAssets: 2,
        status: 'installed',
        progressPercent: 100,
      },
    ]);

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    await new Promise((resolve) => setTimeout(resolve, 30));

    // Select all to include diagram-engines
    const selectAllBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Select All')
    );
    flushSync(() => {
      selectAllBtn?.click();
    });

    const uninstallBtn = document.querySelector('[data-testid="uninstall-selected-btn"]') as HTMLButtonElement | null;
    expect(uninstallBtn).not.toBeNull();
    flushSync(() => {
      uninstallBtn?.click();
    });

    expect(uninstallSpy).toHaveBeenCalledWith(expect.arrayContaining(['diagram-engines']));
  });

  it('reactively updates groups and progress when status changes', async () => {
    let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
    vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
      subscriberCallback = cb;
      cb({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 10,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 1000000,
        isDownloading: false,
      });
      return () => {};
    });

    flushSync(() => {
      root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
    });

    expect(subscriberCallback).not.toBeNull();

    vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
      {
        id: 'core-shell',
        name: 'Core Application Shell',
        description: 'Shell',
        priority: 'essential',
        estimatedSizeBytes: 2800000,
        totalAssets: 1,
        cachedAssets: 1,
        status: 'installed',
        progressPercent: 100,
        isLocked: true,
      },
      {
        id: 'diagram-engines',
        name: 'Diagram Engines',
        description: 'Diagrams',
        priority: 'recommended',
        estimatedSizeBytes: 3500000,
        totalAssets: 5,
        cachedAssets: 5,
        status: 'installed',
        progressPercent: 100,
      },
    ]);

    flushSync(() => {
      subscriberCallback!({
        coreReady: true,
        optionalReady: true,
        totalOptionalAssets: 10,
        cachedOptionalAssets: 10,
        optionalSizeEstimatedBytes: 1000000,
        isDownloading: false,
      });
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(document.body.textContent).toContain('Installed');
  });

  describe('Chunk 4: Enhanced Progress Rendering & Storage Quota', () => {
    it('displays genuine byte counts and percentage when progress callback fires', async () => {
      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(
        async (onProgress) => {
          onProgress?.(45, 'Streaming Xiaolai font...', 6 * 1024 * 1024, 14 * 1024 * 1024);
        }
      );

      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 209,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: false,
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });

      await new Promise((resolve) => setTimeout(resolve, 30));

      const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement | null;
      expect(downloadBtn).not.toBeNull();

      flushSync(() => {
        downloadBtn?.click();
      });

      await new Promise((resolve) => setTimeout(resolve, 30));

      const progressBytesEl = document.querySelector('[data-testid="offline-download-progress-bytes"]');
      expect(progressBytesEl).not.toBeNull();
      expect(progressBytesEl?.textContent).toContain('6.0 MB / 14.0 MB (45%)');
    });

    it('renders disk usage and storage quota indicator and handles persistent storage request', async () => {
      vi.spyOn(offlineManager, 'getStorageQuota').mockResolvedValue({
        quota: 2000000000,
        usage: 50000000,
        remainingBytes: 1950000000,
        percentUsed: 3,
      });
      vi.spyOn(offlineManager, 'isStoragePersisted').mockResolvedValue(false);
      const persistSpy = vi.spyOn(offlineManager, 'requestPersistentStorage').mockResolvedValue(true);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });

      await new Promise((resolve) => setTimeout(resolve, 40));

      const quotaEl = document.querySelector('[data-testid="storage-quota-indicator"]');
      expect(quotaEl).not.toBeNull();
      expect(quotaEl?.textContent).toContain('Disk Usage');

      const requestPersistBtn = document.querySelector('[data-testid="request-persistence-btn"]') as HTMLButtonElement | null;
      expect(requestPersistBtn).not.toBeNull();

      flushSync(() => {
        requestPersistBtn?.click();
      });

      expect(persistSpy).toHaveBeenCalled();
    });

    it('shows clear offline error banner when download initiated while offline', async () => {
      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockRejectedValue(
        new Error('Device is offline. Please connect to the internet to download offline packages.')
      );

      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 209,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: false,
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });

      await new Promise((resolve) => setTimeout(resolve, 30));

      const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement | null;
      expect(downloadBtn).not.toBeNull();

      flushSync(() => {
        downloadBtn?.click();
      });

      await new Promise((resolve) => setTimeout(resolve, 30));

      const errorAlert = document.querySelector('[data-testid="offline-download-error"]');
      expect(errorAlert).not.toBeNull();
      expect(errorAlert?.textContent).toContain('Device is offline');
    });
  });

  describe('Per-Group Progress & Poll Race Guards', () => {
    it('renders inline progress inside the downloading card on Install Selected and avoids stray fallback box on completion', async () => {
      let resolveInstall!: () => void;
      const installPromise = new Promise<void>((resolve) => {
        resolveInstall = resolve;
      });
      let capturedProgressCb: offlineManager.OfflineGroupProgressCallback | undefined;

      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation(async (_ids, onProgress) => {
        capturedProgressCb = onProgress;
        await installPromise;
      });

      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const diagramCard = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Diagram Engines')
      ) as HTMLElement;
      flushSync(() => {
        diagramCard.click();
      });

      const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement;
      flushSync(() => {
        installBtn.click();
      });

      expect(capturedProgressCb).toBeDefined();
      flushSync(() => {
        capturedProgressCb?.('diagram-engines', 55, 'Caching mermaid...', 2, 4, 1750000, 3500000);
      });

      const cardProgress = diagramCard.querySelector('[data-testid="offline-group-progress-diagram-engines"]');
      expect(cardProgress).not.toBeNull();
      expect(cardProgress?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('55');
      expect(document.querySelector('[aria-label="Offline package download progress"]')).toBeNull();

      getGroupsSpy.mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 4,
          status: 'installed',
          progressPercent: 100,
        },
      ]);

      flushSync(() => {
        capturedProgressCb?.('diagram-engines', 100, 'Diagram Engines cached.', 4, 4, 3500000, 3500000);
        resolveInstall();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="offline-group-progress-diagram-engines"]')).toBeNull();
      expect(document.querySelector('[aria-label="Offline package download progress"]')).toBeNull();
    });

    it('renders inline progress inside the active card on Cache Everything with onGroupProgress and avoids post-completion fallback banner flash', async () => {
      let resolveAll!: () => void;
      const allPromise = new Promise<void>((resolve) => {
        resolveAll = resolve;
      });
      let capturedGroupCb: offlineManager.OfflineGroupProgressCallback | undefined;
      let capturedOnProgress: offlineManager.OfflineProgressCallback | undefined;

      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(
        async (onProgress, _signal, onGroupProgress) => {
          capturedOnProgress = onProgress;
          capturedGroupCb = onGroupProgress;
          await allPromise;
        }
      );

      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Grammars',
          priority: 'recommended',
          estimatedSizeBytes: 1200000,
          totalAssets: 2,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
      ]);

      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 2,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 1200000,
        isDownloading: false,
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      flushSync(() => {
        downloadBtn.click();
      });

      expect(capturedGroupCb).toBeDefined();
      flushSync(() => {
        capturedGroupCb?.('syntax-highlighters', 70, 'Caching grammars...', 1, 2, 840000, 1200000);
        capturedOnProgress?.(70, 'Caching grammars...', 840000, 1200000);
      });

      const syntaxCard = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Syntax Highlighters')
      ) as HTMLElement;
      const cardProgress = syntaxCard.querySelector('[data-testid="offline-group-progress-syntax-highlighters"]');
      expect(cardProgress).not.toBeNull();
      expect(cardProgress?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('70');

      getGroupsSpy.mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Grammars',
          priority: 'recommended',
          estimatedSizeBytes: 1200000,
          totalAssets: 2,
          cachedAssets: 2,
          status: 'installed',
          progressPercent: 100,
        },
      ]);

      flushSync(() => {
        capturedGroupCb?.('syntax-highlighters', 100, 'Done', 2, 2, 1200000, 1200000);
        capturedOnProgress?.(100, 'Full offline package cached successfully!', 1200000, 1200000);
        resolveAll();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="offline-group-progress-syntax-highlighters"]')).toBeNull();
      expect(document.querySelector('[aria-label="Offline package download progress"]')).toBeNull();
    });

    it('renders offline-group-partial-<id> with matching aria-valuenow for partial status groups', async () => {
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: 'Locales',
          priority: 'optional',
          estimatedSizeBytes: 500000,
          totalAssets: 10,
          cachedAssets: 4,
          status: 'partial',
          progressPercent: 40,
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const partialEl = document.querySelector('[data-testid="offline-group-partial-locale-packs"]');
      expect(partialEl).not.toBeNull();
      expect(partialEl?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');
    });

    it('does not regress active group live progress when subscribeOfflineStatus fires mid-download', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        return () => {};
      });

      let resolveInstall!: () => void;
      const installPromise = new Promise<void>((resolve) => {
        resolveInstall = resolve;
      });
      let capturedProgressCb: offlineManager.OfflineGroupProgressCallback | undefined;
      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation(async (_ids, onProgress) => {
        capturedProgressCb = onProgress;
        await installPromise;
      });

      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: 'Locales',
          priority: 'optional',
          estimatedSizeBytes: 500000,
          totalAssets: 5,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const diagramCard = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Diagram Engines')
      ) as HTMLElement;
      flushSync(() => {
        diagramCard.click();
      });

      const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement;
      flushSync(() => {
        installBtn.click();
      });

      flushSync(() => {
        capturedProgressCb?.('diagram-engines', 75, 'Streaming diagram engine...', 3, 4, 2625000, 3500000);
      });

      // Simulate mid-download poll returning lower progress and marking an unstarted group as downloading
      getGroupsSpy.mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 1,
          status: 'downloading',
          progressPercent: 25,
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: 'Locales',
          priority: 'optional',
          estimatedSizeBytes: 500000,
          totalAssets: 5,
          cachedAssets: 0,
          status: 'downloading',
          progressPercent: 0,
        },
      ]);

      flushSync(() => {
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 9,
          cachedOptionalAssets: 1,
          optionalSizeEstimatedBytes: 4000000,
          isDownloading: true,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const diagramProgress = document.querySelector('[data-testid="offline-group-progress-diagram-engines"]');
      expect(diagramProgress).not.toBeNull();
      expect(diagramProgress?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('75');
      expect(document.querySelector('[data-testid="offline-group-progress-locale-packs"]')).toBeNull();

      resolveInstall();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  });

  describe('6-state AssetDiagnosticState badges, diagnosticReason, and Repair / Verify Assets', () => {
    it('renders all 6 diagnostic badges (Installed, Available, Corrupted, Incompatible, Download Failed, Init Failed) and diagnosticReason', async () => {
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'typography-fonts',
          name: 'Typography Fonts',
          description: 'Fonts',
          priority: 'optional',
          estimatedSizeBytes: 400000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'not-installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Invalid JS bundle MIME type cached.',
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Syntax',
          priority: 'recommended',
          estimatedSizeBytes: 3000000,
          totalAssets: 6,
          cachedAssets: 6,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'incompatible',
          diagnosticReason: 'Manifest version mismatch.',
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: 'Locales',
          priority: 'optional',
          estimatedSizeBytes: 500000,
          totalAssets: 5,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'download-failed',
          diagnosticReason: 'Network request timed out.',
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="group-badge-core-shell"]')?.textContent).toContain('Installed');
      expect(document.querySelector('[data-testid="group-badge-typography-fonts"]')?.textContent).toContain('Available');
      expect(document.querySelector('[data-testid="group-badge-diagram-engines"]')?.textContent).toContain('Corrupted');
      expect(document.querySelector('[data-testid="group-badge-syntax-highlighters"]')?.textContent).toContain('Incompatible');
      expect(document.querySelector('[data-testid="group-badge-locale-packs"]')?.textContent).toContain('Download Failed');

      expect(document.querySelector('[data-testid="offline-group-diagnostic-diagram-engines"]')?.textContent).toContain(
        'Invalid JS bundle MIME type cached.'
      );
      expect(document.querySelector('[data-testid="repair-group-btn-diagram-engines"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="repair-group-btn-syntax-highlighters"]')).not.toBeNull();
    });

    it('renders Init Failed badge and invokes repairAssetGroup and inspectAllAssetGroups on Repair / Verify Assets', async () => {
      const inspectAllSpy = vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockResolvedValue([]);
      const repairSpy = vi.spyOn(offlineManager, 'repairAssetGroup').mockResolvedValue({
        purgedEntries: 1,
        deletedCaches: [],
      });
      const installSpy = vi.spyOn(offlineManager, 'installAssetGroups').mockResolvedValue(undefined);

      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Syntax',
          priority: 'recommended',
          estimatedSizeBytes: 3000000,
          totalAssets: 6,
          cachedAssets: 6,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'init-failed',
          diagnosticReason: 'WebAssembly.compile(): CompileError',
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="group-badge-syntax-highlighters"]')?.textContent).toContain('Init Failed');

      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      verifyBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(inspectAllSpy).toHaveBeenCalledTimes(1);

      const repairBtn = document.querySelector('[data-testid="repair-group-btn-syntax-highlighters"]') as HTMLButtonElement;
      repairBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(repairSpy).toHaveBeenCalledWith('syntax-highlighters');
      expect(installSpy).toHaveBeenCalledWith(['syntax-highlighters'], expect.any(Function));
    });

    it('does not toggle group selection when clicking the Repair button', async () => {
      vi.spyOn(offlineManager, 'repairAssetGroup').mockResolvedValue({
        purgedEntries: 1,
        deletedCaches: [],
      });
      vi.spyOn(offlineManager, 'installAssetGroups').mockResolvedValue(undefined);
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupted cache entry.',
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const diagramCheckbox = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Diagram Engines')
      ) as HTMLElement;
      expect(diagramCheckbox.getAttribute('aria-checked')).toBe('false');

      const repairBtn = document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement;
      expect(diagramCheckbox.contains(repairBtn)).toBe(false);

      flushSync(() => {
        repairBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(diagramCheckbox.getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('Task 12: Business-Friendly Descriptions & Verify Assets Progress', () => {
    it('renders all 5 business-friendly group descriptions matching GROUP_DEFINITIONS', async () => {
      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      for (const def of Object.values(offlineManager.GROUP_DEFINITIONS)) {
        expect(document.body.textContent).toContain(def.name);
        expect(document.body.textContent).toContain(def.description);
      }
    });

    it('updates Verify Assets progress milestones cleanly for partially installed assets (20/50 = 40%) without stale download counters or runaway percentages', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 50,
          cachedOptionalAssets: 20,
          optionalSizeEstimatedBytes: 14 * 1024 * 1024,
          isDownloading: false,
        });
        return () => {};
      });

      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 50,
        cachedOptionalAssets: 20,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: false,
      });

      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'typography-fonts',
          name: 'Typography & Fonts (Additional Offline Assets)',
          description: offlineManager.GROUP_DEFINITIONS['typography-fonts'].description,
          priority: 'recommended',
          estimatedSizeBytes: 14 * 1024 * 1024,
          totalAssets: 50,
          cachedAssets: 20,
          status: 'partial',
          progressPercent: 40,
          diagnosticState: 'not-installed',
        },
      ]);

      // Simulate stale download bytes before verifying
      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(async (onProgress) => {
        onProgress?.(35, 'Downloading fonts...', 5 * 1024 * 1024, 14 * 1024 * 1024);
        throw new Error('Network interrupted');
      });

      let resolveVerify!: (diags: offlineManager.AssetGroupDiagnostic[]) => void;
      let capturedVerifyCb:
        | ((verified: number, total: number, id: offlineManager.AssetGroupId, pct: number) => void)
        | undefined;
      vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockImplementation(async (_opts, onProgress) => {
        capturedVerifyCb = onProgress;
        return new Promise((resolve) => {
          resolveVerify = resolve;
        });
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      // Trigger failed download so stale downloadBytes & error alert exist
      const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      flushSync(() => {
        downloadBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toContain(
        '5.0 MB / 14.0 MB'
      );

      // Even if subscribeOfflineStatus emits an un-reconciled ratio like 45/2, UI clamps to 100%
      flushSync(() => {
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 2,
          cachedOptionalAssets: 45,
          optionalSizeEstimatedBytes: 14 * 1024 * 1024,
          isDownloading: false,
        });
      });
      const clampedBar = document.querySelector('[role="progressbar"][aria-label="Offline package download progress"]');
      expect(Number(clampedBar?.getAttribute('aria-valuenow'))).toBeLessThanOrEqual(100);

      // Click Verify Assets -> clears stale download bytes & error, shows milestone progress
      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      flushSync(() => {
        verifyBtn.click();
      });

      expect(document.querySelector('[data-testid="offline-download-error"]')).toBeNull();
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('0%');
      const verifyBar = document.querySelector('[role="progressbar"][aria-label="Offline asset verification progress"]');
      expect(verifyBar?.getAttribute('aria-valuenow')).toBe('0');

      flushSync(() => {
        capturedVerifyCb?.(1, 5, 'core-shell', 20);
      });
      expect(verifyBar?.getAttribute('aria-valuenow')).toBe('20');

      flushSync(() => {
        capturedVerifyCb?.(2, 5, 'typography-fonts', 40);
      });
      expect(verifyBar?.getAttribute('aria-valuenow')).toBe('40');

      flushSync(() => {
        capturedVerifyCb?.(5, 5, 'locale-packs', 100);
        resolveVerify([
          { id: 'core-shell', state: 'installed', installedCount: 1, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
          { id: 'typography-fonts', state: 'not-installed', installedCount: 20, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
        ]);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const finalVerifyBar = document.querySelector('[role="progressbar"][aria-label="Offline asset verification progress"]');
      expect(finalVerifyBar?.getAttribute('aria-valuenow')).toBe('40');
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('40%');
      expect(document.body.textContent).toContain('Verification complete: 20 of 50 optional assets cached.');

      const partialEl = document.querySelector('[data-testid="offline-group-partial-typography-fonts"]');
      expect(partialEl).not.toBeNull();
      expect(partialEl?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');
      expect(document.querySelector('[data-testid="group-badge-typography-fonts"]')?.textContent).toContain('Partial (40%)');
    });

    it('clamps out-of-range group progressPercent and hides amber partial bar when diagnosticState is an error', async () => {
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: offlineManager.GROUP_DEFINITIONS['locale-packs'].description,
          priority: 'optional',
          estimatedSizeBytes: 1200000,
          totalAssets: 10,
          cachedAssets: 10,
          status: 'partial',
          progressPercent: 2250,
          diagnosticState: 'not-installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: offlineManager.GROUP_DEFINITIONS['diagram-engines'].description,
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupted cache payload.',
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const partialLocales = document.querySelector('[data-testid="offline-group-partial-locale-packs"]');
      expect(partialLocales).not.toBeNull();
      expect(partialLocales?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('100');
      expect(document.querySelector('[data-testid="group-badge-locale-packs"]')?.textContent).toContain('Partial (100%)');

      // Corrupted group should display Corrupted badge + Repair, not amber partial bar
      expect(document.querySelector('[data-testid="group-badge-diagram-engines"]')?.textContent).toContain('Corrupted');
      expect(document.querySelector('[data-testid="offline-group-partial-diagram-engines"]')).toBeNull();
    });

    it('refreshModalState updates groups, status, storageInfo, and statusText even when checkOfflineReadiness triggers subscribeOfflineStatus', async () => {
      const listeners = new Set<(status: offlineManager.OfflineCacheStatus) => void>();
      let currentStatus: offlineManager.OfflineCacheStatus = {
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 50,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: false,
      };

      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        listeners.add(cb);
        cb(currentStatus);
        return () => {
          listeners.delete(cb);
        };
      });

      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockImplementation(async () => {
        // Real offline-manager notifies all subscribers before resolving
        for (const listener of listeners) {
          listener({ ...currentStatus });
        }
        return currentStatus;
      });

      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'typography-fonts',
          name: 'Typography & Fonts',
          description: offlineManager.GROUP_DEFINITIONS['typography-fonts'].description,
          priority: 'recommended',
          estimatedSizeBytes: 14 * 1024 * 1024,
          totalAssets: 50,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'not-installed',
        },
      ]);

      const getQuotaSpy = vi.spyOn(offlineManager, 'getStorageQuota').mockResolvedValue({
        usage: 1 * 1024 * 1024,
        quota: 100 * 1024 * 1024,
        remainingBytes: 99 * 1024 * 1024,
        percentUsed: 1,
      });

      // Return empty diagnostics so handleVerifyAssets relies on refreshModalState() return value
      vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockResolvedValue([]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="group-badge-typography-fonts"]')?.textContent).toContain('Available');
      expect(document.querySelector('[data-testid="storage-quota-indicator"]')?.textContent).toContain('~1.0 MB');
      const fullBtnBefore = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      expect(fullBtnBefore.disabled).toBe(false);
      expect(fullBtnBefore.textContent).toContain('Cache Everything');

      // Update underlying state before running Verify Assets
      currentStatus = {
        coreReady: true,
        optionalReady: true,
        totalOptionalAssets: 50,
        cachedOptionalAssets: 50,
        optionalSizeEstimatedBytes: 14 * 1024 * 1024,
        isDownloading: false,
      };
      getGroupsSpy.mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'typography-fonts',
          name: 'Typography & Fonts',
          description: offlineManager.GROUP_DEFINITIONS['typography-fonts'].description,
          priority: 'recommended',
          estimatedSizeBytes: 14 * 1024 * 1024,
          totalAssets: 50,
          cachedAssets: 50,
          status: 'installed',
          progressPercent: 100,
          diagnosticState: 'installed',
        },
      ]);
      getQuotaSpy.mockResolvedValue({
        usage: 12 * 1024 * 1024,
        quota: 100 * 1024 * 1024,
        remainingBytes: 88 * 1024 * 1024,
        percentUsed: 12,
      });

      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      flushSync(() => {
        verifyBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="group-badge-typography-fonts"]')?.textContent).toContain('Installed');
      expect(document.querySelector('[data-testid="storage-quota-indicator"]')?.textContent).toContain('~12.0 MB');
      const fullBtnAfter = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      expect(fullBtnAfter.disabled).toBe(true);
      expect(fullBtnAfter.textContent).toContain('Offline Ready');
      expect(document.body.textContent).toContain('Verification complete: 50 of 50 optional assets cached.');
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('100%');
    });

    it('clears stale Verification statusText and downloadBytes when starting Install Selected or Cache Everything', async () => {
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 4,
          cachedOptionalAssets: 0,
          optionalSizeEstimatedBytes: 3500000,
          isDownloading: false,
        });
        return () => {};
      });
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 4,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 3500000,
        isDownloading: false,
      });
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: offlineManager.GROUP_DEFINITIONS['diagram-engines'].description,
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'not-installed',
        },
      ]);
      vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockResolvedValue([
        { id: 'core-shell', state: 'installed', installedCount: 1, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
        { id: 'diagram-engines', state: 'not-installed', installedCount: 0, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
      ]);

      let resolveInstall!: () => void;
      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveInstall = resolve;
          })
      );
      let resolveFull!: () => void;
      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            resolveFull = resolve;
          })
      );

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      flushSync(() => {
        verifyBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(document.body.textContent).toContain('Verification complete: 0 of 4 optional assets cached.');

      const diagramCard = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Diagram Engines')
      ) as HTMLElement;
      flushSync(() => {
        diagramCard.click();
      });

      const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement;
      flushSync(() => {
        installBtn.click();
      });

      const cardProgress = document.querySelector('[data-testid="offline-group-progress-diagram-engines"]');
      expect(cardProgress).not.toBeNull();
      expect(cardProgress?.textContent).toContain('Downloading Diagram Engines...');
      expect(cardProgress?.textContent).not.toContain('Verification complete');

      flushSync(() => {
        resolveInstall();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      // Verify again, then click Cache Everything and inspect fallback status before first callback
      flushSync(() => {
        verifyBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(document.body.textContent).toContain('Verification complete: 0 of 4 optional assets cached.');

      const downloadFullBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      flushSync(() => {
        downloadFullBtn.click();
      });

      expect(document.body.textContent).not.toContain('Verification complete');
      expect(document.body.textContent).toContain('Preparing download...');
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('0%');

      flushSync(() => {
        resolveFull();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    it('disables all action buttons while verifying and resets progress to 0 when totalOptionalAssets is 0', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 10,
          cachedOptionalAssets: 5,
          optionalSizeEstimatedBytes: 5000000,
          isDownloading: false,
        });
        return () => {};
      });
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 10,
        cachedOptionalAssets: 5,
        optionalSizeEstimatedBytes: 5000000,
        isDownloading: false,
      });
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: offlineManager.GROUP_DEFINITIONS['core-shell'].description,
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'typography-fonts',
          name: 'Typography & Fonts',
          description: offlineManager.GROUP_DEFINITIONS['typography-fonts'].description,
          priority: 'recommended',
          estimatedSizeBytes: 2000000,
          totalAssets: 6,
          cachedAssets: 6,
          status: 'installed',
          progressPercent: 100,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: offlineManager.GROUP_DEFINITIONS['diagram-engines'].description,
          priority: 'recommended',
          estimatedSizeBytes: 3000000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupted cache payload.',
        },
      ]);

      let resolveVerify!: (diags: offlineManager.AssetGroupDiagnostic[]) => void;
      vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveVerify = resolve;
          })
      );

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const selectAllBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Select All')
      ) as HTMLButtonElement;
      const selectAvailableBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Select Available')
      ) as HTMLButtonElement;
      const clearBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Clear Selection')
      ) as HTMLButtonElement;

      flushSync(() => {
        selectAllBtn.click();
      });

      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      const repairBtn = document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement;
      const uninstallBtn = document.querySelector('[data-testid="uninstall-selected-btn"]') as HTMLButtonElement;
      const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement;
      const downloadAllBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;

      expect(uninstallBtn.disabled).toBe(false);
      expect(installBtn.disabled).toBe(false);
      expect(downloadAllBtn.disabled).toBe(false);
      expect(repairBtn.disabled).toBe(false);

      flushSync(() => {
        verifyBtn.click();
      });

      expect(selectAllBtn.disabled).toBe(true);
      expect(selectAvailableBtn.disabled).toBe(true);
      expect(clearBtn.disabled).toBe(true);
      expect(verifyBtn.disabled).toBe(true);
      expect(repairBtn.disabled).toBe(true);
      expect(uninstallBtn.disabled).toBe(true);
      expect(installBtn.disabled).toBe(true);
      expect(downloadAllBtn.disabled).toBe(true);

      flushSync(() => {
        resolveVerify([
          { id: 'core-shell', state: 'installed', installedCount: 1, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
          { id: 'typography-fonts', state: 'installed', installedCount: 6, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
          { id: 'diagram-engines', state: 'corrupted', installedCount: 2, corruptedCount: 1, missingUrls: [], corruptedUrls: ['/diagram.js'] },
        ]);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(selectAllBtn.disabled).toBe(false);
      expect(selectAvailableBtn.disabled).toBe(false);
      expect(clearBtn.disabled).toBe(false);
      expect(verifyBtn.disabled).toBe(false);
      expect(repairBtn.disabled).toBe(false);
      expect(uninstallBtn.disabled).toBe(false);
      expect(installBtn.disabled).toBe(false);
      expect(downloadAllBtn.disabled).toBe(false);

      // Verification left progress at 80% (8/10); emitting totalOptionalAssets === 0 resets progress to 0
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('80%');
      flushSync(() => {
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 0,
          cachedOptionalAssets: 0,
          optionalSizeEstimatedBytes: 0,
          isDownloading: false,
        });
      });
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toBe('0%');
    });
  });

  describe('Task 16: Repair isolation UI disable, completion notice & stale verify guard', () => {
    it('disables all Repair and action buttons while repairingGroupId is active', async () => {
      let resolveRepair!: (res: { purgedEntries: number; deletedCaches: string[] }) => void;
      const repairSpy = vi.spyOn(offlineManager, 'repairAssetGroup').mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveRepair = resolve;
          })
      );
      vi.spyOn(offlineManager, 'installAssetGroups').mockResolvedValue(undefined);
      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupt cache',
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Syntax',
          priority: 'optional',
          estimatedSizeBytes: 2100000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'download-failed',
          diagnosticReason: 'HTTP 500',
        },
      ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const repairDiagramBtn = document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement;
      const repairSyntaxBtn = document.querySelector('[data-testid="repair-group-btn-syntax-highlighters"]') as HTMLButtonElement;
      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      const downloadAllBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;

      flushSync(() => {
        repairDiagramBtn.click();
      });

      expect(repairSpy).toHaveBeenCalledWith('diagram-engines');
      expect(repairDiagramBtn.disabled).toBe(true);
      expect(repairSyntaxBtn.disabled).toBe(true);
      expect(verifyBtn.disabled).toBe(true);
      expect(downloadAllBtn.disabled).toBe(true);

      flushSync(() => {
        resolveRepair({ purgedEntries: 1, deletedCaches: ['notepadxx-diagrams-cache'] });
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(repairDiagramBtn.disabled).toBe(false);
      expect(repairSyntaxBtn.disabled).toBe(false);
      expect(verifyBtn.disabled).toBe(false);
    });

    it('handleDownloadAll displays completion notice and does not let onGroupProgress clobber aggregate bytes', async () => {
      let resolveAll!: () => void;
      let capturedOnProgress: offlineManager.OfflineProgressCallback | undefined;
      let capturedGroupCb: offlineManager.OfflineGroupProgressCallback | undefined;

      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockImplementation(
        async (onProgress, _signal, onGroupProgress) => {
          capturedOnProgress = onProgress;
          capturedGroupCb = onGroupProgress;
          return new Promise<void>((resolve) => {
            resolveAll = resolve;
          });
        }
      );

      vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Syntax',
          priority: 'optional',
          estimatedSizeBytes: 2100000,
          totalAssets: 2,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
      ]);
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 2,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 2100000,
        isDownloading: false,
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const downloadBtn = document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement;
      flushSync(() => {
        downloadBtn.click();
      });

      flushSync(() => {
        capturedOnProgress?.(40, 'Aggregate progress...', 4000000, 10000000);
        // Group completes at 100% of 2.1 MB; must not overwrite aggregate 40% / 10 MB when completed
        capturedGroupCb?.('syntax-highlighters', 100, 'Syntax cached', 2, 2, 2100000, 2100000);
        capturedOnProgress?.(100, 'Full offline package cached successfully!', 10000000, 10000000);
        resolveAll();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.body.textContent).toContain('All offline assets successfully cached.');
      expect(document.querySelector('[data-testid="offline-download-progress-bytes"]')?.textContent).toContain(
        '9.5 MB / 9.5 MB (100%)'
      );

      // Re-run with AbortError to confirm paused/cancelled notice renders cleanly
      vi.spyOn(offlineManager, 'downloadFullOfflinePackage').mockRejectedValueOnce(
        new DOMException('Offline download cancelled', 'AbortError')
      );
      flushSync(() => {
        downloadBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(document.body.textContent).toContain('Download paused/cancelled.');
    });

    it('handleVerifyAssets superseded on modal close/reopen does not overwrite reopened modal state', async () => {
      let resolveStaleVerify!: (diags: offlineManager.AssetGroupDiagnostic[]) => void;
      let capturedVerifyCb:
        | ((verified: number, total: number, id: offlineManager.AssetGroupId, pct: number) => void)
        | undefined;
      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 4,
          status: 'installed',
          progressPercent: 100,
        },
      ]);
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: true,
        totalOptionalAssets: 4,
        cachedOptionalAssets: 4,
        optionalSizeEstimatedBytes: 3500000,
        isDownloading: false,
      });
      vi.spyOn(offlineManager, 'inspectAllAssetGroups').mockImplementation(async (_opts, onProgress) => {
        capturedVerifyCb = onProgress;
        return new Promise((resolve) => {
          resolveStaleVerify = resolve;
        });
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const verifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      flushSync(() => {
        verifyBtn.click();
      });
      expect(verifyBtn.disabled).toBe(true);

      // Close and reopen mid-verify
      flushSync(() => {
        root.render(<OfflineCacheModal open={false} onOpenChange={vi.fn()} />);
      });
      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const callsAfterReopen = getGroupsSpy.mock.calls.length;
      const reopenedVerifyBtn = document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement;
      expect(reopenedVerifyBtn.disabled).toBe(false);
      expect(document.body.textContent).not.toContain('Verifying cached asset groups');

      // Stale verify fires late progress & resolves: must be completely ignored
      flushSync(() => {
        capturedVerifyCb?.(2, 5, 'typography-fonts', 40);
        resolveStaleVerify([
          { id: 'core-shell', state: 'installed', installedCount: 1, corruptedCount: 0, missingUrls: [], corruptedUrls: [] },
        ]);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(getGroupsSpy.mock.calls.length).toBe(callsAfterReopen);
      expect(document.body.textContent).not.toContain('Verification complete');
      expect(document.body.textContent).not.toContain('Verifying typography-fonts');
    });

    it('cancelling handleRepairGroup (AbortError) clears activeGroupId, hides Cancel Download without red error box, refreshes groups, and re-enables controls', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 8,
          cachedOptionalAssets: 2,
          optionalSizeEstimatedBytes: 5600000,
          isDownloading: false,
        });
        return () => {};
      });
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 8,
        cachedOptionalAssets: 2,
        optionalSizeEstimatedBytes: 5600000,
        isDownloading: false,
      });

      const initialGroups: offlineManager.AssetGroup[] = [
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupted cache payload.',
        },
        {
          id: 'syntax-highlighters',
          name: 'Syntax Highlighters',
          description: 'Syntax',
          priority: 'optional',
          estimatedSizeBytes: 2100000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'download-failed',
          diagnosticReason: 'Previous network error.',
        },
      ];
      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue(initialGroups);
      vi.spyOn(offlineManager, 'repairAssetGroup').mockResolvedValue({
        purgedEntries: 1,
        deletedCaches: ['notepadxx-diagrams-cache'],
      });

      let rejectInstall!: (reason?: unknown) => void;
      let capturedProgressCb: offlineManager.OfflineGroupProgressCallback | undefined;
      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation((_ids, onProgress) => {
        capturedProgressCb = onProgress;
        return new Promise<void>((_resolve, reject) => {
          rejectInstall = reject;
        });
      });
      const cancelSpy = vi.spyOn(offlineManager, 'cancelDownload').mockImplementation(() => {
        rejectInstall(new DOMException('Offline download cancelled', 'AbortError'));
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const repairDiagramBtn = document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement;
      flushSync(() => {
        repairDiagramBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 20));

      flushSync(() => {
        capturedProgressCb?.('diagram-engines', 45, 'Re-downloading diagram engines...', 2, 4, 1575000, 3500000);
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 8,
          cachedOptionalAssets: 2,
          optionalSizeEstimatedBytes: 5600000,
          isDownloading: true,
        });
      });

      expect(document.querySelector('[data-testid="offline-group-progress-diagram-engines"]')).not.toBeNull();
      const cancelBtn = document.querySelector('[data-testid="cancel-offline-download-btn"]') as HTMLButtonElement | null;
      expect(cancelBtn).not.toBeNull();
      expect((document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement).disabled).toBe(true);

      const refreshedGroups: offlineManager.AssetGroup[] = [
        initialGroups[0],
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'not-installed',
        },
        initialGroups[2],
      ];
      getGroupsSpy.mockResolvedValue(refreshedGroups);
      const callsBeforeCancel = getGroupsSpy.mock.calls.length;

      flushSync(() => {
        cancelBtn?.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).toBeNull();
      expect(document.querySelector('[data-testid="offline-group-progress-diagram-engines"]')).toBeNull();
      expect(document.querySelector('[data-testid="offline-download-error"]')).toBeNull();
      expect(document.body.textContent).toContain('Download paused/cancelled.');
      expect(getGroupsSpy.mock.calls.length).toBeGreaterThan(callsBeforeCancel);
      expect(document.querySelector('[data-testid="group-badge-diagram-engines"]')?.textContent).toContain('Available');
      expect((document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement).disabled).toBe(false);
      expect((document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement).disabled).toBe(false);
      expect((document.querySelector('[data-testid="repair-group-btn-syntax-highlighters"]') as HTMLButtonElement).disabled).toBe(false);

      // Late subscribeOfflineStatus emission must not freeze diagram-engines back into downloading
      flushSync(() => {
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 8,
          cachedOptionalAssets: 0,
          optionalSizeEstimatedBytes: 5600000,
          isDownloading: false,
        });
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.querySelector('[data-testid="group-badge-diagram-engines"]')?.textContent).toContain('Available');
      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).toBeNull();
    });

    it('failing handleRepairGroup clears activeGroupId, hides Cancel Download, renders error alert, refreshes groups, and re-enables controls', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 4,
          cachedOptionalAssets: 2,
          optionalSizeEstimatedBytes: 3500000,
          isDownloading: false,
        });
        return () => {};
      });
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 4,
        cachedOptionalAssets: 2,
        optionalSizeEstimatedBytes: 3500000,
        isDownloading: false,
      });

      const initialGroups: offlineManager.AssetGroup[] = [
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
          diagnosticState: 'installed',
        },
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 2,
          status: 'partial',
          progressPercent: 50,
          diagnosticState: 'corrupted',
          diagnosticReason: 'Corrupted cache payload.',
        },
      ];
      const getGroupsSpy = vi.spyOn(offlineManager, 'getAssetGroups').mockResolvedValue(initialGroups);
      vi.spyOn(offlineManager, 'repairAssetGroup').mockResolvedValue({
        purgedEntries: 1,
        deletedCaches: ['notepadxx-diagrams-cache'],
      });

      let rejectInstall!: (reason?: unknown) => void;
      let capturedProgressCb: offlineManager.OfflineGroupProgressCallback | undefined;
      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation((_ids, onProgress) => {
        capturedProgressCb = onProgress;
        return new Promise<void>((_resolve, reject) => {
          rejectInstall = reject;
        });
      });

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const repairBtn = document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement;
      flushSync(() => {
        repairBtn.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 20));

      flushSync(() => {
        capturedProgressCb?.('diagram-engines', 50, 'Re-downloading diagram engines...', 2, 4, 1750000, 3500000);
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 4,
          cachedOptionalAssets: 2,
          optionalSizeEstimatedBytes: 3500000,
          isDownloading: true,
        });
      });

      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="offline-group-progress-diagram-engines"]')).not.toBeNull();

      getGroupsSpy.mockResolvedValue([
        initialGroups[0],
        {
          id: 'diagram-engines',
          name: 'Diagram Engines',
          description: 'Diagrams',
          priority: 'recommended',
          estimatedSizeBytes: 3500000,
          totalAssets: 4,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
          diagnosticState: 'download-failed',
          diagnosticReason: 'HTTP 503 during repair',
        },
      ]);

      rejectInstall(new Error('HTTP 503 during repair'));
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).toBeNull();
      expect(document.querySelector('[data-testid="offline-group-progress-diagram-engines"]')).toBeNull();
      const errorAlert = document.querySelector('[data-testid="offline-download-error"]');
      expect(errorAlert).not.toBeNull();
      expect(errorAlert?.textContent).toContain('HTTP 503 during repair');
      expect(document.body.textContent).not.toContain('Download paused/cancelled.');
      expect(document.querySelector('[data-testid="group-badge-diagram-engines"]')?.textContent).toContain('Download Failed');
      expect((document.querySelector('[data-testid="repair-group-btn-diagram-engines"]') as HTMLButtonElement).disabled).toBe(false);
      expect((document.querySelector('[data-testid="verify-assets-btn"]') as HTMLButtonElement).disabled).toBe(false);
      expect((document.querySelector('[data-testid="download-full-offline-btn"]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('avoids spawning per-asset getAssetGroups storms during Install Selected and updates totalAssets from progress callbacks', async () => {
      let subscriberCallback: ((status: offlineManager.OfflineCacheStatus) => void) | null = null;
      vi.spyOn(offlineManager, 'subscribeOfflineStatus').mockImplementation((cb) => {
        subscriberCallback = cb;
        cb({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 51,
          cachedOptionalAssets: 0,
          optionalSizeEstimatedBytes: 1200000,
          isDownloading: false,
        });
        return () => {};
      });
      vi.spyOn(offlineManager, 'checkOfflineReadiness').mockResolvedValue({
        coreReady: true,
        optionalReady: false,
        totalOptionalAssets: 51,
        cachedOptionalAssets: 0,
        optionalSizeEstimatedBytes: 1200000,
        isDownloading: false,
      });

      let resolveInstall!: () => void;
      const installPromise = new Promise<void>((resolve) => {
        resolveInstall = resolve;
      });
      let capturedProgressCb: offlineManager.OfflineGroupProgressCallback | undefined;
      vi.spyOn(offlineManager, 'installAssetGroups').mockImplementation(async (_ids, onProgress) => {
        capturedProgressCb = onProgress;
        await installPromise;
      });

      let resolveInitialPoll!: (groups: offlineManager.AssetGroup[]) => void;
      const getGroupsSpy = vi
        .spyOn(offlineManager, 'getAssetGroups')
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveInitialPoll = resolve;
            })
        )
        .mockResolvedValue([
          {
            id: 'core-shell',
            name: 'Core Application Shell',
            description: 'Shell',
            priority: 'essential',
            estimatedSizeBytes: 2800000,
            totalAssets: 1,
            cachedAssets: 1,
            status: 'installed',
            progressPercent: 100,
            isLocked: true,
          },
          {
            id: 'locale-packs',
            name: 'Locale Packs',
            description: 'Locales',
            priority: 'optional',
            estimatedSizeBytes: 1200000,
            totalAssets: 51,
            cachedAssets: 51,
            status: 'installed',
            progressPercent: 100,
          },
        ]);

      flushSync(() => {
        root.render(<OfflineCacheModal open={true} onOpenChange={vi.fn()} />);
      });

      // Only 1 initial poll should be in flight on open (coalesced across subscribe + open effect)
      expect(getGroupsSpy).toHaveBeenCalledTimes(1);

      // User clicks Locale Packs & Install Selected immediately before initial poll resolves
      const localeCard = Array.from(document.querySelectorAll('[role="checkbox"]')).find((el) =>
        el.textContent?.includes('Locale Packs')
      ) as HTMLElement;
      flushSync(() => {
        localeCard.click();
      });

      const installBtn = document.querySelector('[data-testid="install-selected-btn"]') as HTMLButtonElement;
      flushSync(() => {
        installBtn.click();
      });

      // Resolve initial poll late, then emit 20 mid-download status notifications (simulating per-asset notifyStatus)
      resolveInitialPoll([
        {
          id: 'core-shell',
          name: 'Core Application Shell',
          description: 'Shell',
          priority: 'essential',
          estimatedSizeBytes: 2800000,
          totalAssets: 1,
          cachedAssets: 1,
          status: 'installed',
          progressPercent: 100,
          isLocked: true,
        },
        {
          id: 'locale-packs',
          name: 'Locale Packs',
          description: 'Locales',
          priority: 'optional',
          estimatedSizeBytes: 1200000,
          totalAssets: 51,
          cachedAssets: 0,
          status: 'available',
          progressPercent: 0,
        },
      ]);
      await new Promise((resolve) => setTimeout(resolve, 20));

      for (let i = 1; i <= 20; i++) {
        flushSync(() => {
          subscriberCallback?.({
            coreReady: true,
            optionalReady: false,
            totalOptionalAssets: 51,
            cachedOptionalAssets: i,
            optionalSizeEstimatedBytes: 1200000,
            isDownloading: true,
          });
          capturedProgressCb?.('locale-packs', Math.round((i / 51) * 100), `Caching locale ${i}/51...`, i, 51, i * 20000, 1200000);
        });
      }

      // Zero extra getAssetGroups calls should have been spawned during the local download
      expect(getGroupsSpy).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).not.toBeNull();
      expect(localeCard.textContent).toContain('20 of 51 cached');

      // Complete download & clear isDownloading
      flushSync(() => {
        capturedProgressCb?.('locale-packs', 100, 'Locale Packs cached successfully.', 51, 51, 1020000, 1200000);
        subscriberCallback?.({
          coreReady: true,
          optionalReady: false,
          totalOptionalAssets: 51,
          cachedOptionalAssets: 51,
          optionalSizeEstimatedBytes: 1200000,
          isDownloading: false,
        });
        resolveInstall();
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      // Post-download refresh runs exactly once; cancel button disappears and footer actions return
      expect(getGroupsSpy).toHaveBeenCalledTimes(2);
      expect(document.querySelector('[data-testid="cancel-offline-download-btn"]')).toBeNull();
      expect(document.querySelector('[data-testid="install-selected-btn"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="download-full-offline-btn"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="group-badge-locale-packs"]')?.textContent).toContain('Installed');
    });
  });
});
