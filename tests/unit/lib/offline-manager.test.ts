import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  checkOfflineReadiness,
  downloadFullOfflinePackage,
  cancelDownload,
  getOfflineStatus,
  subscribeOfflineStatus,
  resetOfflineStatusForTesting,
  fetchOptionalAssetManifest,
  fetchOptionalAssetList,
  fetchOptionalAssetCategory,
  getAssetGroups,
  installAssetGroups,
  uninstallAssetGroups,
  downloadPackage,
  isPackageCached,
  getCachedAssetResponse,
  getStorageQuota,
  requestPersistentStorage,
  isStoragePersisted,
  pruneStaleCategoryCacheEntries,
  verifyCacheIntegrity,
  validateCachedResponse,
  inspectAssetGroup,
  inspectAllAssetGroups,
  markAssetStateError,
  clearAssetStateError,
  getAssetStateError,
  repairOfflineAssets,
  filterInspectableCaches,
  FONTS_CACHE_NAME,
  DIAGRAMS_CACHE_NAME,
  SYNTAX_CACHE_NAME,
  LOCALES_CACHE_NAME,
  AUXILIARY_CACHE_NAME,
} from '@/lib/offline-manager';

describe('offline-manager', () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  const originalOnLine = typeof navigator !== 'undefined' ? navigator.onLine : true;

  beforeEach(() => {
    vi.restoreAllMocks();
    if (typeof navigator !== 'undefined') {
      Object.defineProperty(navigator, 'onLine', {
        value: true,
        writable: true,
        configurable: true,
      });
    }
    resetOfflineStatusForTesting();
  });

  afterEach(() => {
    if (typeof navigator !== 'undefined') {
      Object.defineProperty(navigator, 'onLine', {
        value: originalOnLine,
        writable: true,
        configurable: true,
      });
    }
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      writable: true,
      configurable: true,
    });
    globalThis.fetch = originalFetch;
    resetOfflineStatusForTesting();
  });

  it('fetchOptionalAssetList retrieves asset list from /optional-assets.json', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ assets: mockAssets }),
    } as Response);

    const list = await fetchOptionalAssetList();
    expect(list).toEqual(mockAssets);
    expect(globalThis.fetch).toHaveBeenCalledWith('/optional-assets.json', {
      credentials: 'same-origin',
      redirect: 'manual',
    });
  });

  it('fetchOptionalAssetManifest reads categorized manifest and caches in memory', async () => {
    const mockManifest = {
      version: '2.0.0',
      assets: ['/fonts/font1.woff2'],
      categories: {
        'typography-fonts': ['/fonts/font1.woff2'],
        'diagram-engines': ['/assets/diagram-1.js'],
        'syntax-highlighters': ['/assets/syntax-1.js'],
        'locale-packs': ['/assets/locales-1.js'],
      },
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockManifest,
    } as Response);

    const manifest = await fetchOptionalAssetManifest();
    expect(manifest?.version).toBe('2.0.0');
    expect(manifest?.categories?.['diagram-engines']).toEqual(['/assets/diagram-1.js']);

    // Second call should hit in-memory cache without re-fetching
    const cachedManifest = await fetchOptionalAssetManifest();
    expect(cachedManifest).toBe(manifest);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('fetchOptionalAssetCategory returns category URLs when present in manifest', async () => {
    const mockManifest = {
      version: '2.0.0',
      assets: ['/fonts/f1.woff2'],
      categories: {
        'typography-fonts': ['/fonts/f1.woff2'],
        'diagram-engines': ['/assets/custom-diagram.js'],
      },
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockManifest,
    } as Response);

    const diagramUrls = await fetchOptionalAssetCategory('diagram-engines');
    expect(diagramUrls).toEqual(['/assets/custom-diagram.js']);
  });

  it('fetchOptionalAssetCategory falls back to static defaults when manifest has no categories', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));
    Object.defineProperty(globalThis, 'caches', {
      value: {
        match: vi.fn().mockResolvedValue(null),
      },
      writable: true,
      configurable: true,
    });

    const diagramUrls = await fetchOptionalAssetCategory('diagram-engines');
    expect(diagramUrls.length).toBeGreaterThanOrEqual(2);
    expect(diagramUrls).toContain('/assets/diagram-mermaid.js');
  });

  it('checkOfflineReadiness returns fallback when caches is undefined', async () => {
    Object.defineProperty(globalThis, 'caches', {
      value: undefined,
      writable: true,
      configurable: true,
    });

    const status = await checkOfflineReadiness();
    expect(status.coreReady).toBe(true);
    expect(status.optionalReady).toBe(false);
    expect(status.totalOptionalAssets).toBe(0);
  });

  it('checkOfflineReadiness accurately identifies partially cached assets', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2', '/fonts/Xiaolai/font3.woff2'];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ assets: mockAssets }),
    } as Response);

    const mockCacheMap = new Map<string, Response>();
    mockCacheMap.set('/fonts/Xiaolai/font1.woff2', new Response('wOF2-font1'));

    const mockCache = {
      match: vi.fn(async (url: string) => mockCacheMap.get(url) || null),
      open: vi.fn(),
      keys: vi.fn(),
      put: vi.fn(),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue(['notepadxx-fonts-cache']),
        open: vi.fn().mockResolvedValue(mockCache),
      },
      writable: true,
      configurable: true,
    });

    const status = await checkOfflineReadiness();
    expect(status.cachedOptionalAssets).toBe(1);
    expect(status.totalOptionalAssets).toBe(3);
    expect(status.optionalReady).toBe(false);
  });

  it('checkOfflineReadiness marks optionalReady true when all assets are in cache', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ assets: mockAssets }),
    } as Response);

    const mockCache = {
      match: vi.fn(async () => new Response('wOF2-font-data')),
      put: vi.fn(),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue(['notepadxx-fonts-cache']),
        open: vi.fn().mockResolvedValue(mockCache),
      },
      writable: true,
      configurable: true,
    });

    const status = await checkOfflineReadiness();
    expect(status.cachedOptionalAssets).toBe(2);
    expect(status.totalOptionalAssets).toBe(2);
    expect(status.optionalReady).toBe(true);
  });

  it('checkOfflineReadiness requires all categories to be installed when categorized manifest is loaded', async () => {
    const mockManifest = {
      version: '2.0.0',
      assets: ['/fonts/f1.woff2'],
      categories: {
        'typography-fonts': ['/fonts/f1.woff2'],
        'diagram-engines': ['/assets/d1.js'],
        'syntax-highlighters': ['/assets/s1.js'],
        'locale-packs': ['/assets/l1.js'],
      },
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockManifest,
    } as Response);

    const store = new Map<string, Response>();
    store.set('/fonts/f1.woff2', new Response('wOF2-f1'));
    store.set('/assets/d1.js', new Response('d1'));

    const mockCache = {
      match: vi.fn(async (url: string) => store.get(url) || null),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([FONTS_CACHE_NAME, DIAGRAMS_CACHE_NAME, SYNTAX_CACHE_NAME, LOCALES_CACHE_NAME]),
        open: vi.fn().mockResolvedValue(mockCache),
      },
      writable: true,
      configurable: true,
    });

    const status = await checkOfflineReadiness();
    expect(status.cachedOptionalAssets).toBe(2);
    expect(status.totalOptionalAssets).toBe(4);
    expect(status.optionalReady).toBe(false);

    // Cache remaining 2
    store.set('/assets/s1.js', new Response('s1'));
    store.set('/assets/l1.js', new Response('l1'));

    const updated = await checkOfflineReadiness();
    expect(updated.cachedOptionalAssets).toBe(4);
    expect(updated.totalOptionalAssets).toBe(4);
    expect(updated.optionalReady).toBe(true);
  });

  it('downloadFullOfflinePackage caches uncached assets and fires progress callbacks', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];
    const mockStored = new Map<string, Response>();

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr === '/optional-assets.json') {
        return {
          ok: true,
          json: async () => ({ assets: mockAssets }),
        } as Response;
      }
      return new Response('wOF2 font binary', { status: 200 });
    });

    const mockFontCache = {
      match: vi.fn(async (url: string) => mockStored.get(url) || null),
      put: vi.fn(async (url: string, res: Response) => {
        mockStored.set(url, res);
      }),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([FONTS_CACHE_NAME]),
        open: vi.fn().mockResolvedValue(mockFontCache),
      },
      writable: true,
      configurable: true,
    });

    const progressCalls: Array<{ progress: number; status: string }> = [];
    await downloadFullOfflinePackage((prog, stat) => {
      progressCalls.push({ progress: prog, status: stat });
    });

    expect(progressCalls.length).toBeGreaterThan(0);
    expect(progressCalls[progressCalls.length - 1].progress).toBe(100);
    expect(mockStored.size).toBe(2);

    const status = getOfflineStatus();
    expect(status.optionalReady).toBe(true);
  });

  it('cancelDownload cancels active download package', () => {
    cancelDownload();
    const status = getOfflineStatus();
    expect(status.isDownloading).toBe(false);
  });

  it('downloadFullOfflinePackage handles cancellation gracefully', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];
    const abortController = new AbortController();

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr === '/optional-assets.json') {
        return {
          ok: true,
          json: async () => ({ assets: mockAssets }),
        } as Response;
      }
      abortController.abort();
      throw new DOMException('Offline download cancelled', 'AbortError');
    });

    const mockFontCache = {
      match: vi.fn().mockResolvedValue(null),
      put: vi.fn(),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([FONTS_CACHE_NAME]),
        open: vi.fn().mockResolvedValue(mockFontCache),
      },
      writable: true,
      configurable: true,
    });

    await expect(downloadFullOfflinePackage(undefined, abortController.signal)).rejects.toThrow();

    const status = getOfflineStatus();
    expect(status.isDownloading).toBe(false);
  });

  it('subscribeOfflineStatus notifies subscribers immediately and on updates', () => {
    const callback = vi.fn();
    const unsubscribe = subscribeOfflineStatus(callback);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({
      coreReady: expect.any(Boolean),
    }));

    unsubscribe();
  });

  it('checkOfflineReadiness deduplicates matched asset URLs across multiple caches without overcounting', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ assets: mockAssets }),
    } as Response);

    // Both cache1 and cache2 contain font1, neither contains font2
    const cache1 = {
      match: vi.fn(async (url: string) => (url === mockAssets[0] ? new Response('wOF2-f1') : null)),
    };
    const cache2 = {
      match: vi.fn(async (url: string) => (url === mockAssets[0] ? new Response('wOF2-f1-dup') : null)),
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue(['cache-one', 'cache-two']),
        open: vi.fn(async (name: string) => (name === 'cache-one' ? cache1 : cache2)),
      },
      writable: true,
      configurable: true,
    });

    const status = await checkOfflineReadiness();
    expect(status.cachedOptionalAssets).toBe(1);
    expect(status.totalOptionalAssets).toBe(2);
    expect(status.optionalReady).toBe(false);
  });

  it('downloadFullOfflinePackage tracks download failures, performs atomic rollback, marks optionalReady false, and throws error', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2', '/fonts/Xiaolai/font2.woff2'];

    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr === '/optional-assets.json') {
        return {
          ok: true,
          json: async () => ({ assets: mockAssets }),
        } as Response;
      }
      if (urlStr.includes('font1')) {
        return new Response('wOF2 font binary', { status: 200 });
      }
      return new Response('Server Error', { status: 500 });
    });

    const deleteSpy = vi.fn().mockResolvedValue(true);
    const mockFontCache = {
      match: vi.fn().mockResolvedValue(null),
      put: vi.fn(),
      delete: deleteSpy,
    };

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([FONTS_CACHE_NAME]),
        open: vi.fn().mockResolvedValue(mockFontCache),
      },
      writable: true,
      configurable: true,
    });

    let lastProgress = 0;
    let lastStatus = '';
    await expect(downloadFullOfflinePackage((prog, stat) => {
      lastProgress = prog;
      lastStatus = stat;
    })).rejects.toThrow(/HTTP 500/);

    expect(lastProgress).toBeGreaterThanOrEqual(0);

    // Verify atomic rollback purged partial writes from that cache bucket
    expect(deleteSpy).toHaveBeenCalledWith('/fonts/Xiaolai/font1.woff2');
    const status = getOfflineStatus();
    expect(status.optionalReady).toBe(false);
    expect(status.cachedOptionalAssets).toBe(0);
    expect(status.isDownloading).toBe(false);
    expect(lastStatus).toContain('Download failed: Failed to download');
  });

  it('fetchOptionalAssetList falls back to CacheStorage when offline without calling fetch', async () => {
    const mockAssets = ['/fonts/Xiaolai/font1.woff2'];
    const originalOnLine = globalThis.navigator?.onLine;
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });

    globalThis.fetch = vi.fn();
    Object.defineProperty(globalThis, 'caches', {
      value: {
        match: vi.fn().mockResolvedValue({
          ok: true,
          json: async () => ({ assets: mockAssets }),
        }),
      },
      writable: true,
      configurable: true,
    });

    const list = await fetchOptionalAssetList();
    expect(list).toEqual(mockAssets);
    expect(globalThis.fetch).not.toHaveBeenCalled();

    if (originalOnLine !== undefined) {
      Object.defineProperty(globalThis.navigator, 'onLine', { value: originalOnLine, configurable: true });
    }
  });

  it('fetchOptionalAssetList returns [] when offline and cache miss occurs', async () => {
    const originalOnLine = globalThis.navigator?.onLine;
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });

    globalThis.fetch = vi.fn();
    Object.defineProperty(globalThis, 'caches', {
      value: {
        match: vi.fn().mockResolvedValue(null),
      },
      writable: true,
      configurable: true,
    });

    const list = await fetchOptionalAssetList();
    expect(list).toEqual([]);
    expect(globalThis.fetch).not.toHaveBeenCalled();

    if (originalOnLine !== undefined) {
      Object.defineProperty(globalThis.navigator, 'onLine', { value: originalOnLine, configurable: true });
    }
  });

  it('getAssetGroups returns all 5 categories with appropriate defaults and core-shell locked', async () => {
    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([]),
        open: vi.fn(),
      },
      writable: true,
      configurable: true,
    });

    const groups = await getAssetGroups();
    expect(groups).toHaveLength(5);
    const ids = groups.map((g) => g.id);
    expect(ids).toEqual([
      'core-shell',
      'typography-fonts',
      'diagram-engines',
      'syntax-highlighters',
      'locale-packs',
    ]);

    const core = groups.find((g) => g.id === 'core-shell');
    expect(core?.isLocked).toBe(true);
    expect(core?.priority).toBe('essential');
    expect(core?.status).toBe('installed');

    const diagrams = groups.find((g) => g.id === 'diagram-engines');
    expect(diagrams?.isLocked).toBe(false);
    expect(diagrams?.priority).toBe('recommended');
    expect(diagrams?.status).toBe('available');
  });

  it('installAssetGroups caches selected groups into dedicated cache and fires onProgress', async () => {
    const mockStore = new Map<string, Response>();
    const mockCache = {
      match: vi.fn(async (url: string) => mockStore.get(url) || null),
      put: vi.fn(async (url: string, res: Response) => {
        mockStore.set(url, res);
      }),
    };

    globalThis.fetch = vi.fn(async () => new Response('/* bundle */', { status: 200 }));

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([]),
        open: vi.fn().mockResolvedValue(mockCache),
      },
      writable: true,
      configurable: true,
    });

    const progressReports: Array<{ groupId: string; progress: number; text: string }> = [];
    await installAssetGroups(['diagram-engines'], (groupId, progress, text) => {
      progressReports.push({ groupId, progress, text });
    });

    expect(progressReports.length).toBeGreaterThan(0);
    expect(progressReports[progressReports.length - 1].progress).toBe(100);
    expect(mockStore.size).toBeGreaterThanOrEqual(2);
  });

  it('installAssetGroups throws and does NOT cache synthetic responses on HTTP failure', async () => {
    const mockStore = new Map<string, Response>();
    const mockCache = {
      match: vi.fn(async () => null),
      put: vi.fn(async (url: string, res: Response) => {
        mockStore.set(url, res);
      }),
    };

    globalThis.fetch = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([]),
        open: vi.fn().mockResolvedValue(mockCache),
      },
      writable: true,
      configurable: true,
    });

    await expect(installAssetGroups(['diagram-engines'])).rejects.toThrow(/HTTP 404/);
    expect(mockStore.size).toBe(0);
  });

  it('uninstallAssetGroups deletes caches for selected groups and preserves locked groups', async () => {
    const deleteSpy = vi.fn().mockResolvedValue(true);
    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
        delete: deleteSpy,
      },
      writable: true,
      configurable: true,
    });

    await uninstallAssetGroups(['core-shell', 'diagram-engines']);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith(DIAGRAMS_CACHE_NAME);
  });

  it('uninstallAssetGroups purges uninstalled URLs from auxiliary cache', async () => {
    const auxStore = new Set(['/assets/diagram-1.js', '/assets/other.js']);
    const auxCache = {
      delete: vi.fn(async (url: string) => auxStore.delete(url)),
    };
    const deleteCacheSpy = vi.fn().mockResolvedValue(true);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: '2.0.0',
        assets: [],
        categories: {
          'diagram-engines': ['/assets/diagram-1.js'],
        },
      }),
    } as Response);

    Object.defineProperty(globalThis, 'caches', {
      value: {
        keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME, AUXILIARY_CACHE_NAME]),
        open: vi.fn(async (name: string) => (name === AUXILIARY_CACHE_NAME ? auxCache : null)),
        delete: deleteCacheSpy,
      },
      writable: true,
      configurable: true,
    });

    await uninstallAssetGroups(['diagram-engines']);
    expect(deleteCacheSpy).toHaveBeenCalledWith(DIAGRAMS_CACHE_NAME);
    expect(auxCache.delete).toHaveBeenCalledWith('/assets/diagram-1.js');
    expect(auxStore.has('/assets/diagram-1.js')).toBe(false);
    expect(auxStore.has('/assets/other.js')).toBe(true);
  });

  describe('Chunk 4: Enhanced Downloads, Validation & Atomic Rollback', () => {
    it('downloadPackage streams response and fires progress callbacks with true loadedBytes and totalBytes', async () => {
      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr.includes('optional-assets')) {
          return new Response(
            JSON.stringify({
              categories: {
                'diagram-engines': ['/assets/diagram-mermaid.js', '/assets/diagram-excalidraw.js'],
              },
            }),
            { status: 200 }
          );
        }

        const chunk1 = new TextEncoder().encode('chunk-one-data-');
        const chunk2 = new TextEncoder().encode('chunk-two-data');
        const totalBytes = chunk1.byteLength + chunk2.byteLength;

        let chunkIdx = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (chunkIdx === 0) {
              controller.enqueue(chunk1);
              chunkIdx++;
            } else if (chunkIdx === 1) {
              controller.enqueue(chunk2);
              chunkIdx++;
            } else {
              controller.close();
            }
          },
        });

        return new Response(stream, {
          status: 200,
          headers: {
            'content-length': String(totalBytes),
            'content-type': 'application/javascript',
          },
        });
      });

      const storedMap = new Map<string, Response>();
      const mockCache = {
        match: vi.fn(async (url: string) => storedMap.get(url) || null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: vi.fn(async (url: string) => {
          storedMap.delete(url);
        }),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
        },
        writable: true,
        configurable: true,
      });

      const byteReports: Array<{ loaded: number; total: number; pct: number }> = [];
      await downloadPackage(
        'diagram-engines',
        (pct, _text, loaded, total) => {
          byteReports.push({ loaded, total, pct });
        }
      );

      expect(byteReports.length).toBeGreaterThan(1);
      const lastReport = byteReports[byteReports.length - 1];
      expect(lastReport.loaded).toBeGreaterThan(0);
      expect(lastReport.total).toBeGreaterThan(0);
      expect(lastReport.pct).toBe(100);
      expect(storedMap.size).toBeGreaterThan(0);
    });

    it('offline guard rejects immediately when navigator.onLine is false without calling fetch', async () => {
      Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
      globalThis.fetch = vi.fn();

      await expect(downloadPackage('diagram-engines')).rejects.toThrow(/Device is offline/);
      await expect(installAssetGroups(['diagram-engines'])).rejects.toThrow(/Device is offline/);
      await expect(downloadFullOfflinePackage()).rejects.toThrow(/Device is offline/);

      expect(globalThis.fetch).not.toHaveBeenCalled();
    });

    it('downloadPackage performs atomic rollback when asset returns HTTP 404 or 500', async () => {
      const storedMap = new Map<string, Response>();
      const deleteSpy = vi.fn(async (url: string) => {
        storedMap.delete(url);
      });
      const mockCache = {
        match: vi.fn(async () => null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: deleteSpy,
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
        },
        writable: true,
        configurable: true,
      });

      let assetCount = 0;
      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr.includes('optional-assets')) {
          return new Response(
            JSON.stringify({
              categories: {
                'diagram-engines': ['/assets/diagram-mermaid.js', '/assets/diagram-excalidraw.js'],
              },
            }),
            { status: 200 }
          );
        }
        assetCount++;
        if (assetCount === 1) {
          return new Response('valid script', { status: 200, headers: { 'content-length': '12' } });
        }
        return new Response('Not Found', { status: 404 });
      });

      await expect(downloadPackage('diagram-engines')).rejects.toThrow(/HTTP 404/);

      // Verify atomic rollback was invoked on the first written asset
      expect(deleteSpy).toHaveBeenCalledWith('/assets/diagram-mermaid.js');
      expect(storedMap.size).toBe(0);
    });

    it('downloadPackage rejects and rolls back on empty 0-byte asset responses', async () => {
      const storedMap = new Map<string, Response>();
      const deleteSpy = vi.fn(async (url: string) => {
        storedMap.delete(url);
      });
      const mockCache = {
        match: vi.fn(async () => null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: deleteSpy,
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
        },
        writable: true,
        configurable: true,
      });

      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr.includes('optional-assets')) {
          return new Response(
            JSON.stringify({
              categories: {
                'diagram-engines': ['/assets/diagram-mermaid.js', '/assets/diagram-excalidraw.js'],
              },
            }),
            { status: 200 }
          );
        }
        return new Response('', { status: 200, headers: { 'content-length': '0' } });
      });

      await expect(downloadPackage('diagram-engines')).rejects.toThrow(/Empty content/);
      expect(storedMap.size).toBe(0);
    });

    it('downloadPackage rejects and rolls back on truncated stream', async () => {
      const storedMap = new Map<string, Response>();
      const deleteSpy = vi.fn(async (url: string) => {
        storedMap.delete(url);
      });
      const mockCache = {
        match: vi.fn(async () => null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: deleteSpy,
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
        },
        writable: true,
        configurable: true,
      });

      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr.includes('optional-assets')) {
          return new Response(
            JSON.stringify({
              categories: {
                'diagram-engines': ['/assets/diagram-mermaid.js', '/assets/diagram-excalidraw.js'],
              },
            }),
            { status: 200 }
          );
        }
        // Stream provides only 5 bytes, but content-length expects 100
        const shortStream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('short'));
            controller.close();
          },
        });
        return new Response(shortStream, {
          status: 200,
          headers: { 'content-length': '100' },
        });
      });

      await expect(downloadPackage('diagram-engines')).rejects.toThrow(/Truncated stream/);
      expect(storedMap.size).toBe(0);
    });

    it('verifies offline asset reuse with isPackageCached and getCachedAssetResponse', async () => {
      const storedMap = new Map<string, Response>();
      storedMap.set('/assets/diagram-mermaid.js', new Response('mermaid script'));
      storedMap.set('/assets/diagram-excalidraw.js', new Response('excalidraw script'));

      const mockCache = {
        match: vi.fn(async (url: string) => storedMap.get(url) || null),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
          match: vi.fn(async (url: string) => storedMap.get(url) || null),
        },
        writable: true,
        configurable: true,
      });

      const isCached = await isPackageCached('diagram-engines');
      expect(isCached).toBe(true);

      const cachedAsset = await getCachedAssetResponse('/assets/diagram-mermaid.js', 'diagram-engines');
      expect(cachedAsset).not.toBeNull();
      const text = await cachedAsset?.text();
      expect(text).toBe('mermaid script');
    });

    it('verifies deletion / purge and subsequent re-download cycle', async () => {
      const storedMap = new Map<string, Response>();
      storedMap.set('/assets/diagram-mermaid.js', new Response('mermaid script'));
      storedMap.set('/assets/diagram-excalidraw.js', new Response('excalidraw script'));

      const deleteSpy = vi.fn(async (name: string) => {
        if (name === DIAGRAMS_CACHE_NAME) {
          storedMap.clear();
          return true;
        }
        return false;
      });

      const mockCache = {
        match: vi.fn(async (url: string) => storedMap.get(url) || null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: vi.fn(),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn(async () => (storedMap.size > 0 ? [DIAGRAMS_CACHE_NAME] : [])),
          open: vi.fn().mockResolvedValue(mockCache),
          delete: deleteSpy,
        },
        writable: true,
        configurable: true,
      });

      expect(await isPackageCached('diagram-engines')).toBe(true);

      // Purge/uninstall
      await uninstallAssetGroups(['diagram-engines']);
      expect(deleteSpy).toHaveBeenCalledWith(DIAGRAMS_CACHE_NAME);
      expect(await isPackageCached('diagram-engines')).toBe(false);

      // Re-download
      globalThis.fetch = vi.fn(async () => new Response('fresh bundle', { status: 200 }));
      await downloadPackage('diagram-engines');

      expect(storedMap.size).toBeGreaterThanOrEqual(2);
      expect(await isPackageCached('diagram-engines')).toBe(true);
    });

    it('verifies storage quota and persistent storage utilities', async () => {
      const mockEstimate = vi.fn().mockResolvedValue({
        quota: 1000000000,
        usage: 25000000,
      });
      const mockPersist = vi.fn().mockResolvedValue(true);
      const mockPersisted = vi.fn().mockResolvedValue(true);

      Object.defineProperty(navigator, 'storage', {
        value: {
          estimate: mockEstimate,
          persist: mockPersist,
          persisted: mockPersisted,
        },
        writable: true,
        configurable: true,
      });

      const quota = await getStorageQuota();
      expect(quota.quota).toBe(1000000000);
      expect(quota.usage).toBe(25000000);
      expect(quota.remainingBytes).toBe(975000000);
      expect(quota.percentUsed).toBe(3);

      const persisted = await requestPersistentStorage();
      expect(persisted).toBe(true);
      expect(await isStoragePersisted()).toBe(true);
    });

    it('pruneStaleCategoryCacheEntries deletes stale /assets/* entries while preserving current manifest and non-/assets/ entries', async () => {
      const entries = new Map<string, Response>([
        ['http://localhost:5173/assets/old-chunk-12345.js', new Response('stale')],
        ['http://localhost:5173/assets/diagram-current-abcdef12.js', new Response('current')],
        ['http://localhost:5173/fonts/Virgil/Virgil-Regular.woff2', new Response('font')],
        ['http://localhost:5173/locales/fr-FR.json', new Response('locale')],
      ]);

      const mockCache = {
        keys: vi.fn(async () => Array.from(entries.keys()).map((url) => ({ url }) as Request)),
        delete: vi.fn(async (req: Request | string) => {
          const key = typeof req === 'string' ? req : req.url;
          return entries.delete(key);
        }),
      } as unknown as Cache;

      const pruned = await pruneStaleCategoryCacheEntries(mockCache, [
        '/assets/diagram-current-abcdef12.js',
        '/fonts/Virgil/Virgil-Regular.woff2',
      ]);

      expect(pruned).toBe(1);
      expect(entries.has('http://localhost:5173/assets/old-chunk-12345.js')).toBe(false);
      expect(entries.has('http://localhost:5173/assets/diagram-current-abcdef12.js')).toBe(true);
      expect(entries.has('http://localhost:5173/fonts/Virgil/Virgil-Regular.woff2')).toBe(true);
      expect(entries.has('http://localhost:5173/locales/fr-FR.json')).toBe(true);
    });

    describe.each([
      ['manifest unavailable (404)', null],
      ['legacy manifest without categories', { version: '1.0.0', assets: ['/fonts/Xiaolai/font1.woff2'] }],
      ['manifest with empty category list', { version: '2.0.0', categories: { 'diagram-engines': [], 'syntax-highlighters': [], 'locale-packs': [] } }],
    ])('does not prune hashed assets when %s', (_label, manifest) => {
      it.each([
        ['verifyCacheIntegrity', async () => verifyCacheIntegrity()],
        ['checkOfflineReadiness', async () => checkOfflineReadiness()],
        ['getAssetGroups', async () => getAssetGroups()],
        ['downloadPackage', async () => downloadPackage('diagram-engines')],
      ])('via %s', async (_name, run) => {
        const store = new Map<string, Response>([
          ['/assets/diagram-hashed-aaaaaaaa.js', new Response('valid')],
        ]);
        const cache = {
          match: vi.fn(async (url: string) => store.get(url) || null),
          put: vi.fn(),
          keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
          delete: vi.fn(async (req: Request | string) => store.delete(typeof req === 'string' ? req : req.url)),
        };
        globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
          if (String(url) === '/optional-assets.json') {
            return manifest
              ? new Response(JSON.stringify(manifest), { status: 200 })
              : new Response('', { status: 404 });
          }
          return new Response('asset-data', { status: 200 });
        });
        Object.defineProperty(globalThis, 'caches', {
          value: {
            keys: vi.fn(async () => [DIAGRAMS_CACHE_NAME]),
            open: vi.fn(async () => cache),
          },
          writable: true,
          configurable: true,
        });

        await run();
        expect(cache.delete).not.toHaveBeenCalled();
        expect(store.has('/assets/diagram-hashed-aaaaaaaa.js')).toBe(true);
      });
    });

    it('verifyCacheIntegrity prunes stale hashed /assets/* entries across diagram, syntax, and locale caches and reuses valid entries without re-downloading', async () => {
      const mockManifest = {
        version: '2.0.0',
        assets: ['/fonts/Xiaolai/font1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/Xiaolai/font1.woff2'],
          'diagram-engines': ['/assets/diagram-new-11111111.js', '/fonts/Virgil/Virgil-Regular.woff2'],
          'syntax-highlighters': ['/assets/syntax-new-22222222.js'],
          'locale-packs': ['/assets/fr-FR-new-33333333.js', '/locales/fr-FR.json'],
        },
      };

      const stores: Record<string, Map<string, Response>> = {
        [FONTS_CACHE_NAME]: new Map([
          ['/fonts/Xiaolai/font1.woff2', new Response('wOF2-font1')],
        ]),
        [DIAGRAMS_CACHE_NAME]: new Map([
          ['/assets/old-chunk-12345.js', new Response('stale-diagram')],
          ['/assets/diagram-new-11111111.js', new Response('valid-diagram')],
          ['/fonts/Virgil/Virgil-Regular.woff2', new Response('wOF2-virgil')],
        ]),
        [SYNTAX_CACHE_NAME]: new Map([
          ['/assets/old-syntax-67890.js', new Response('stale-syntax')],
          ['/assets/syntax-new-22222222.js', new Response('valid-syntax')],
        ]),
        [LOCALES_CACHE_NAME]: new Map([
          ['/assets/old-locale-99999.js', new Response('stale-locale')],
          ['/assets/fr-FR-new-33333333.js', new Response('valid-locale')],
          ['/locales/fr-FR.json', new Response('{"locale":"fr-FR"}')],
        ]),
      };

      const makeMockCache = (store: Map<string, Response>) => ({
        match: vi.fn(async (url: string) => store.get(url) || null),
        put: vi.fn(async (url: string, res: Response) => {
          store.set(url, res);
        }),
        keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
        delete: vi.fn(async (req: Request | string) => {
          const url = typeof req === 'string' ? req : req.url;
          return store.delete(url);
        }),
      });

      const cacheInstances = new Map<string, ReturnType<typeof makeMockCache>>();
      for (const [name, store] of Object.entries(stores)) {
        cacheInstances.set(name, makeMockCache(store));
      }

      const assetFetchSpy = vi.fn(async () => new Response('downloaded', { status: 200 }));
      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr === '/optional-assets.json') {
          return new Response(JSON.stringify(mockManifest), { status: 200 });
        }
        return assetFetchSpy();
      });

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn(async () => Array.from(cacheInstances.keys())),
          open: vi.fn(async (name: string) => cacheInstances.get(name)),
        },
        writable: true,
        configurable: true,
      });

      const integrity = await verifyCacheIntegrity();
      expect(integrity.prunedAssets).toBe(3);
      expect(integrity.status.optionalReady).toBe(true);
      expect(integrity.status.cachedOptionalAssets).toBe(6);
      expect(integrity.status.totalOptionalAssets).toBe(6);

      // Stale /assets/* entries removed across all 3 category caches
      expect(stores[DIAGRAMS_CACHE_NAME].has('/assets/old-chunk-12345.js')).toBe(false);
      expect(stores[SYNTAX_CACHE_NAME].has('/assets/old-syntax-67890.js')).toBe(false);
      expect(stores[LOCALES_CACHE_NAME].has('/assets/old-locale-99999.js')).toBe(false);

      // Valid current manifest entries and non-/assets/ entries preserved
      expect(stores[DIAGRAMS_CACHE_NAME].has('/assets/diagram-new-11111111.js')).toBe(true);
      expect(stores[DIAGRAMS_CACHE_NAME].has('/fonts/Virgil/Virgil-Regular.woff2')).toBe(true);
      expect(stores[SYNTAX_CACHE_NAME].has('/assets/syntax-new-22222222.js')).toBe(true);
      expect(stores[LOCALES_CACHE_NAME].has('/assets/fr-FR-new-33333333.js')).toBe(true);
      expect(stores[LOCALES_CACHE_NAME].has('/locales/fr-FR.json')).toBe(true);

      // Subsequent downloadPackage reuses valid cached entries without re-downloading
      await downloadPackage('diagram-engines');
      expect(assetFetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('Chunk 2: Byte/Header Integrity & 6-State Diagnostics', () => {
    it('validateCachedResponse rejects HTML fallback, empty payloads, invalid WASM/WOFF2 headers, and incompatible JSON versions', async () => {
      expect(
        await validateCachedResponse('/assets/diagram.js', new Response('<!DOCTYPE html><html></html>', { status: 200 }))
      ).toMatchObject({ valid: false, state: 'corrupted' });

      expect(
        await validateCachedResponse(
          '/assets/diagram.js',
          new Response('console.log(1)', { status: 200, headers: { 'content-type': 'text/html' } })
        )
      ).toMatchObject({ valid: false, state: 'corrupted' });

      expect(
        await validateCachedResponse('/assets/diagram.js', new Response('', { status: 200 }))
      ).toMatchObject({ valid: false, state: 'corrupted' });

      expect(
        await validateCachedResponse('/assets/tree-sitter.wasm', new Response('not-wasm', { status: 200 }))
      ).toMatchObject({ valid: false, state: 'corrupted' });

      const validWasm = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
      expect(
        await validateCachedResponse('/assets/tree-sitter.wasm', new Response(validWasm, { status: 200 }))
      ).toMatchObject({ valid: true, state: 'installed' });

      expect(
        await validateCachedResponse('/fonts/Virgil.woff2', new Response('bad-font', { status: 200 }))
      ).toMatchObject({ valid: false, state: 'corrupted' });

      const validWoff2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]);
      expect(
        await validateCachedResponse('/fonts/Virgil.woff2', new Response(validWoff2, { status: 200 }))
      ).toMatchObject({ valid: true, state: 'installed' });

      expect(
        await validateCachedResponse('/optional-assets.json', new Response('{broken', { status: 200 }))
      ).toMatchObject({ valid: false, state: 'corrupted' });

      expect(
        await validateCachedResponse(
          '/optional-assets.json',
          new Response(JSON.stringify({ version: '1.2.0' }), { status: 200 }),
          '1.3.0'
        )
      ).toMatchObject({ valid: false, state: 'incompatible' });

      expect(
        await validateCachedResponse(
          '/optional-assets.json',
          new Response(JSON.stringify({ version: '1.3.2' }), { status: 200 }),
          '1.3.0'
        )
      ).toMatchObject({ valid: true, state: 'installed' });
    });

    it('downloadPackage rejects HTML fallback before caching and records download-failed state', async () => {
      const storedMap = new Map<string, Response>();
      const mockCache = {
        match: vi.fn(async () => null),
        put: vi.fn(async (url: string, res: Response) => {
          storedMap.set(url, res);
        }),
        delete: vi.fn(async (url: string) => storedMap.delete(url)),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([DIAGRAMS_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
        },
        writable: true,
        configurable: true,
      });

      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = String(url);
        if (urlStr.includes('optional-assets')) {
          return new Response(
            JSON.stringify({
              version: '1.3.0',
              categories: { 'diagram-engines': ['/assets/diagram-mermaid.js'] },
            }),
            { status: 200 }
          );
        }
        return new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      });

      await expect(downloadPackage('diagram-engines')).rejects.toThrow(/Invalid asset/);
      expect(storedMap.size).toBe(0);
      expect(mockCache.put).not.toHaveBeenCalled();
      expect(getAssetStateError('diagram-engines')?.state).toBe('download-failed');

      const diag = await inspectAssetGroup('diagram-engines');
      expect(diag.state).toBe('download-failed');
    });

    it('getCachedAssetResponse purges corrupted cache entries and returns null', async () => {
      const store = new Map<string, Response>([
        ['/assets/tree-sitter-python.wasm', new Response('<!doctype html><html>404</html>', { status: 200 })],
      ]);
      const deleteSpy = vi.fn(async (url: string) => store.delete(url));
      const mockCache = {
        match: vi.fn(async (url: string) => store.get(url) || null),
        delete: deleteSpy,
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([SYNTAX_CACHE_NAME]),
          open: vi.fn().mockResolvedValue(mockCache),
          match: vi.fn(async (url: string) => store.get(url) || null),
        },
        writable: true,
        configurable: true,
      });

      const res = await getCachedAssetResponse('/assets/tree-sitter-python.wasm', 'syntax-highlighters');
      expect(res).toBeNull();
      expect(deleteSpy).toHaveBeenCalledWith('/assets/tree-sitter-python.wasm');
      expect(getAssetStateError('syntax-highlighters')?.state).toBe('corrupted');
    });

    it('inspectAssetGroup and inspectAllAssetGroups report all 6 diagnostic states accurately', async () => {
      const stores: Record<string, Map<string, Response>> = {
        [DIAGRAMS_CACHE_NAME]: new Map([
          ['/assets/diagram-mermaid.js', new Response('export const ok = 1;')],
        ]),
        [SYNTAX_CACHE_NAME]: new Map([
          ['/assets/tree-sitter.wasm', new Response('corrupted-wasm')],
        ]),
      };

      const makeCache = (store: Map<string, Response>) => ({
        match: vi.fn(async (url: string) => store.get(url) || null),
        delete: vi.fn(async (url: string) => store.delete(url)),
      });

      globalThis.fetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            version: '1.3.0',
            assets: ['/fonts/Xiaolai/font1.woff2'],
            categories: {
              'typography-fonts': ['/fonts/Xiaolai/font1.woff2'],
              'diagram-engines': ['/assets/diagram-mermaid.js'],
              'syntax-highlighters': ['/assets/tree-sitter.wasm'],
              'locale-packs': ['/assets/fr-FR-12345678.js'],
            },
          }),
          { status: 200 }
        )
      );

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(Object.keys(stores)),
          open: vi.fn(async (name: string) => makeCache(stores[name] ?? new Map())),
          match: vi.fn(async (url: string) => (url.includes('index.html') ? new Response('<html></html>') : null)),
        },
        writable: true,
        configurable: true,
      });

      markAssetStateError('locale-packs', 'init-failed', 'Locale parser failed');

      const all = await inspectAllAssetGroups({ expectedVersion: '1.3.0' });
      const byId = Object.fromEntries(all.map((d) => [d.id, d]));

      expect(byId['core-shell'].state).toBe('installed');
      expect(byId['diagram-engines'].state).toBe('installed');
      expect(byId['syntax-highlighters'].state).toBe('corrupted');
      expect(byId['syntax-highlighters'].corruptedUrls).toEqual(['/assets/tree-sitter.wasm']);
      expect(byId['typography-fonts'].state).toBe('not-installed');
      expect(byId['locale-packs'].state).toBe('init-failed');

      clearAssetStateError('locale-packs');
      const incompatible = await inspectAssetGroup('diagram-engines', { expectedVersion: '2.0.0' });
      expect(incompatible.state).toBe('incompatible');
    });

    it('checkOfflineReadiness reports coreReady false when caches.match finds missing or empty index.html', async () => {
      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([]),
          open: vi.fn(),
          match: vi.fn().mockResolvedValue(null),
        },
        writable: true,
        configurable: true,
      });

      const missing = await checkOfflineReadiness();
      expect(missing.coreReady).toBe(false);

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(['notepadxx-precache']),
          open: vi.fn(),
          match: vi.fn().mockResolvedValue(new Response('', { status: 200 })),
        },
        writable: true,
        configurable: true,
      });

      const empty = await checkOfflineReadiness();
      expect(empty.coreReady).toBe(false);
    });

    it('repairOfflineAssets clears corrupted entries and auxiliary runtime caches', async () => {
      const fontsStore = new Map<string, Response>([
        ['/fonts/good.woff2', new Response(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 1]))],
        ['/fonts/bad.woff2', new Response('<!doctype html>')],
      ]);
      const deleteCacheSpy = vi.fn().mockResolvedValue(true);

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([AUXILIARY_CACHE_NAME, FONTS_CACHE_NAME]),
          delete: deleteCacheSpy,
          open: vi.fn(async () => ({
            keys: vi.fn(async () => Array.from(fontsStore.keys()).map((url) => ({ url }) as Request)),
            match: vi.fn(async (req: Request | string) => {
              const key = typeof req === 'string' ? req : req.url;
              return fontsStore.get(key) || null;
            }),
            delete: vi.fn(async (req: Request | string) => {
              const key = typeof req === 'string' ? req : req.url;
              return fontsStore.delete(key);
            }),
          })),
          match: vi.fn().mockResolvedValue(new Response('<html>ok</html>')),
        },
        writable: true,
        configurable: true,
      });

      const result = await repairOfflineAssets();
      expect(result.deletedCaches).toContain(AUXILIARY_CACHE_NAME);
      expect(result.purgedEntries).toBe(1);
      expect(fontsStore.has('/fonts/good.woff2')).toBe(true);
      expect(fontsStore.has('/fonts/bad.woff2')).toBe(false);
    });

    it('rejects corrupt .woff2 and .wasm entries in BOTH checkOfflineReadiness and getAssetGroups with diagnosticState corrupted', async () => {
      const mockManifest = {
        version: '1.3.0',
        assets: ['/fonts/Xiaolai/font1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/Xiaolai/font1.woff2'],
          'diagram-engines': ['/assets/diagram-mermaid.js'],
          'syntax-highlighters': ['/assets/tree-sitter.wasm'],
          'locale-packs': ['/locales/fr-FR.json'],
        },
      };

      const stores: Record<string, Map<string, Response>> = {
        [FONTS_CACHE_NAME]: new Map([
          ['/fonts/Xiaolai/font1.woff2', new Response('bad-woff2-bytes', { status: 200 })],
        ]),
        [DIAGRAMS_CACHE_NAME]: new Map([
          ['/assets/diagram-mermaid.js', new Response('export const ok = true;', { status: 200 })],
        ]),
        [SYNTAX_CACHE_NAME]: new Map([
          ['/assets/tree-sitter.wasm', new Response('bad-wasm-bytes', { status: 200 })],
        ]),
        [LOCALES_CACHE_NAME]: new Map([
          ['/locales/fr-FR.json', new Response('{"hello":"bonjour"}', { status: 200 })],
        ]),
      };

      const makeCache = (store: Map<string, Response>) => ({
        match: vi.fn(async (url: string) => store.get(url) || null),
        keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
        delete: vi.fn(async (req: Request | string) => store.delete(typeof req === 'string' ? req : req.url)),
      });

      globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(mockManifest), { status: 200 }));

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(Object.keys(stores)),
          open: vi.fn(async (name: string) => makeCache(stores[name] ?? new Map())),
          match: vi.fn(async (url: string) => (url.includes('index.html') ? new Response('<html></html>') : null)),
        },
        writable: true,
        configurable: true,
      });

      const readiness = await checkOfflineReadiness();
      expect(readiness.coreReady).toBe(true);
      expect(readiness.optionalReady).toBe(false);
      expect(readiness.cachedOptionalAssets).toBe(2);
      expect(readiness.totalOptionalAssets).toBe(4);

      const groups = await getAssetGroups();
      const byId = Object.fromEntries(groups.map((g) => [g.id, g]));

      expect(byId['typography-fonts'].cachedAssets).toBe(0);
      expect(byId['typography-fonts'].diagnosticState).toBe('corrupted');
      expect(byId['typography-fonts'].diagnosticReason).toContain('WOFF2');

      expect(byId['syntax-highlighters'].cachedAssets).toBe(0);
      expect(byId['syntax-highlighters'].diagnosticState).toBe('corrupted');
      expect(byId['syntax-highlighters'].diagnosticReason).toContain('WASM');

      expect(byId['diagram-engines'].cachedAssets).toBe(1);
      expect(byId['diagram-engines'].diagnosticState).toBe('installed');

      expect(byId['locale-packs'].cachedAssets).toBe(1);
      expect(byId['locale-packs'].diagnosticState).toBe('installed');
    });

    it('inspects core-shell in getAssetGroups and isPackageCached when caches.match is available', async () => {
      let indexResponse: Response | null = new Response('', { status: 200 });

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([]),
          open: vi.fn(),
          match: vi.fn(async (url: string) => (url.includes('index.html') ? indexResponse : null)),
        },
        writable: true,
        configurable: true,
      });

      const emptyGroups = await getAssetGroups();
      const emptyCore = emptyGroups.find((g) => g.id === 'core-shell');
      expect(emptyCore?.status).toBe('available');
      expect(emptyCore?.cachedAssets).toBe(0);
      expect(emptyCore?.diagnosticState).toBe('corrupted');
      expect(await isPackageCached('core-shell')).toBe(false);

      indexResponse = new Response('<!doctype html><html></html>', { status: 200 });
      const validGroups = await getAssetGroups();
      const validCore = validGroups.find((g) => g.id === 'core-shell');
      expect(validCore?.status).toBe('installed');
      expect(validCore?.cachedAssets).toBe(1);
      expect(validCore?.diagnosticState).toBe('installed');
      expect(await isPackageCached('core-shell')).toBe(true);
    });

    it('treats unversioned JSON as installed, falls back to actualVersion when compatibleWith is empty, and rejects non-200 status', async () => {
      expect(
        await validateCachedResponse(
          '/locales/fr-FR.json',
          new Response(JSON.stringify({ greeting: 'Bonjour' }), { status: 200 }),
          '1.3.0'
        )
      ).toMatchObject({ valid: true, state: 'installed' });

      expect(
        await validateCachedResponse(
          '/optional-assets.json',
          new Response(JSON.stringify({ version: '1.3.2', compatibleWith: [] }), { status: 200 }),
          '1.3.0'
        )
      ).toMatchObject({ valid: true, state: 'installed' });

      expect(
        await validateCachedResponse(
          '/optional-assets.json',
          new Response(JSON.stringify({ version: '1.2.0', compatibleWith: [] }), { status: 200 }),
          '1.3.0'
        )
      ).toMatchObject({ valid: false, state: 'incompatible' });

      expect(
        await validateCachedResponse(
          '/assets/diagram.js',
          new Response('partial', { status: 206 })
        )
      ).toMatchObject({ valid: false, state: 'corrupted' });
    });

    it('getCachedAssetResponse purges corrupted matches found via global caches.match fallback', async () => {
      const auxStore = new Map<string, Response>([
        ['/assets/tree-sitter-rust.wasm', new Response('<!doctype html><html>SPA</html>', { status: 200 })],
      ]);
      const auxDeleteSpy = vi.fn(async (url: string) => auxStore.delete(url));
      const emptyCache = {
        match: vi.fn(async () => null),
        delete: vi.fn(),
      };
      const auxCache = {
        match: vi.fn(async (url: string) => auxStore.get(url) || null),
        delete: auxDeleteSpy,
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([SYNTAX_CACHE_NAME, AUXILIARY_CACHE_NAME]),
          open: vi.fn(async (name: string) => (name === AUXILIARY_CACHE_NAME ? auxCache : emptyCache)),
          match: vi.fn(async (url: string) => auxStore.get(url) || null),
        },
        writable: true,
        configurable: true,
      });

      const res = await getCachedAssetResponse('/assets/tree-sitter-rust.wasm', 'syntax-highlighters');
      expect(res).toBeNull();
      expect(auxDeleteSpy).toHaveBeenCalledWith('/assets/tree-sitter-rust.wasm');
      expect(auxStore.has('/assets/tree-sitter-rust.wasm')).toBe(false);
      expect(getAssetStateError('syntax-highlighters')?.state).toBe('corrupted');
    });

    it('installAssetGroups clears isDownloading immediately after package completion before post-download readiness finishes', async () => {
      const mockManifest = {
        version: '2.0.0',
        assets: ['/fonts/f1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/f1.woff2'],
          'diagram-engines': ['/assets/d1.js'],
          'syntax-highlighters': ['/assets/s1.js'],
          'locale-packs': ['/assets/l1.js'],
        },
      };

      globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
        const urlStr = typeof url === 'string' ? url : url.toString();
        if (urlStr === '/optional-assets.json') {
          return new Response(JSON.stringify(mockManifest), { status: 200 });
        }
        return new Response('export default {};', { status: 200, headers: { 'content-type': 'application/javascript' } });
      });

      const store = new Map<string, Response>();
      let blockPostReadiness!: () => void;
      const postReadinessGate = new Promise<void>((resolve) => {
        blockPostReadiness = resolve;
      });
      let keysCallCount = 0;

      const localeCache = {
        match: vi.fn(async (url: string) => store.get(url)?.clone() ?? null),
        put: vi.fn(async (url: string, res: Response) => {
          store.set(url, res.clone());
        }),
        keys: vi.fn(async () => Array.from(store.keys()).map((url) => ({ url }) as Request)),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn(async () => {
            keysCallCount++;
            // Second caches.keys() call is the post-download checkOfflineReadiness() in finally
            if (keysCallCount >= 2) {
              await postReadinessGate;
            }
            return [LOCALES_CACHE_NAME];
          }),
          open: vi.fn(async () => localeCache),
        },
        writable: true,
        configurable: true,
      });

      const isDownloadingTimeline: boolean[] = [];
      const unsubscribe = subscribeOfflineStatus((s) => {
        isDownloadingTimeline.push(s.isDownloading);
      });

      const installPromise = installAssetGroups(['locale-packs']);
      // Wait for downloadPackage to finish and reach post-download checkOfflineReadiness()
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(getOfflineStatus().isDownloading).toBe(false);
      expect(isDownloadingTimeline).toContain(true);
      expect(isDownloadingTimeline[isDownloadingTimeline.length - 1]).toBe(false);

      blockPostReadiness();
      await installPromise;
      unsubscribe();
      expect(getOfflineStatus().isDownloading).toBe(false);
    });

    it('checkOfflineReadiness and getAssetGroups skip cache.match on non-matching caches using cache.keys() snapshots', async () => {
      const mockManifest = {
        version: '2.0.0',
        assets: ['/fonts/f1.woff2', '/fonts/f2.woff2'],
        categories: {
          'typography-fonts': ['/fonts/f1.woff2', '/fonts/f2.woff2'],
          'diagram-engines': ['/assets/d1.js', '/assets/d2.js'],
          'syntax-highlighters': ['/assets/s1.js'],
          'locale-packs': ['/assets/l1.js', '/assets/l2.js'],
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockManifest), { status: 200 }));

      const localeStore = new Map<string, Response>([
        ['/assets/l1.js', new Response('export const l1 = 1;', { status: 200 })],
        ['/assets/l2.js', new Response('export const l2 = 2;', { status: 200 })],
      ]);

      const precacheMatchSpy = vi.fn(async () => null);
      const localeMatchSpy = vi.fn(async (url: string) => localeStore.get(url)?.clone() ?? null);

      const precache = {
        keys: vi.fn(async () => [{ url: 'http://localhost/index.html' }, { url: 'http://localhost/assets/app.js' }] as Request[]),
        match: precacheMatchSpy,
      };
      const localeCache = {
        keys: vi.fn(async () => Array.from(localeStore.keys()).map((u) => ({ url: `http://localhost${u}` }) as Request)),
        match: localeMatchSpy,
      };

      const openSpy = vi.fn(async (name: string) => (name === LOCALES_CACHE_NAME ? localeCache : precache));
      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(['workbox-precache-v2', LOCALES_CACHE_NAME]),
          open: openSpy,
        },
        writable: true,
        configurable: true,
      });

      const status = await checkOfflineReadiness();
      expect(status.cachedOptionalAssets).toBe(2);
      expect(status.totalOptionalAssets).toBe(7);
      // Precache contains none of the optional URLs so cache.match must never be invoked on it
      expect(precacheMatchSpy).not.toHaveBeenCalled();
      // Only the 2 matching locale-pack URLs should invoke cache.match on localeCache
      expect(localeMatchSpy).toHaveBeenCalledTimes(2);
      // Each cache is opened once per scan instead of once per category
      expect(openSpy).toHaveBeenCalledTimes(2);

      openSpy.mockClear();
      precacheMatchSpy.mockClear();
      localeMatchSpy.mockClear();

      const groups = await getAssetGroups();
      expect(groups.find((g) => g.id === 'locale-packs')).toMatchObject({
        status: 'installed',
        cachedAssets: 2,
        totalAssets: 2,
      });
      expect(precacheMatchSpy).not.toHaveBeenCalled();
      expect(localeMatchSpy).toHaveBeenCalledTimes(2);
      expect(openSpy).toHaveBeenCalledTimes(2);
    });

    it('filterInspectableCaches excludes superseded precaches and lifecycle metadata caches across inspection and repair', async () => {
      const scope = 'http://localhost/';
      const oldPrecache = `notepadxx-1-precache-v2-${scope}`;
      const currentPrecache = `notepadxx-2-precache-v2-${scope}`;
      const lifecycleCache = `notepadxx-pwa-lifecycle-${scope}`;

      expect(
        filterInspectableCaches(
          [oldPrecache, currentPrecache, lifecycleCache, FONTS_CACHE_NAME, 'workbox-precache-v2'],
          'notepadxx-2'
        )
      ).toEqual([currentPrecache, FONTS_CACHE_NAME, 'workbox-precache-v2']);

      expect(
        filterInspectableCaches(
          [oldPrecache, currentPrecache, lifecycleCache, AUXILIARY_CACHE_NAME],
          ''
        )
      ).toEqual([currentPrecache, AUXILIARY_CACHE_NAME]);

      const mockManifest = {
        version: '2.0.0',
        assets: ['/fonts/f1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/f1.woff2'],
          'diagram-engines': ['/assets/d1.js'],
          'syntax-highlighters': ['/assets/s1.js'],
          'locale-packs': ['/assets/l1.js'],
        },
      };
      globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockManifest), { status: 200 }));

      const emptyCache = {
        keys: vi.fn(async () => [] as Request[]),
        match: vi.fn(async () => null),
        delete: vi.fn(async () => false),
      };
      const openSpy = vi.fn<(name: string) => Promise<typeof emptyCache>>(async () => emptyCache);
      const allCacheNames = [oldPrecache, currentPrecache, lifecycleCache, FONTS_CACHE_NAME];

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(allCacheNames),
          has: vi.fn(async (name: string) => allCacheNames.includes(name)),
          open: openSpy,
          match: vi.fn(async () => null),
        },
        writable: true,
        configurable: true,
      });

      await checkOfflineReadiness();
      await getAssetGroups();
      await inspectAssetGroup('typography-fonts');
      await repairOfflineAssets();

      const openedNames = openSpy.mock.calls.map(([name]) => name);
      expect(openedNames).not.toContain(oldPrecache);
      expect(openedNames).not.toContain(lifecycleCache);
      expect(openedNames).toContain(currentPrecache);
      expect(openedNames).toContain(FONTS_CACHE_NAME);
    });

    it('openCacheSnapshot checks caches.has and skips caches.open when a cache was deleted concurrently after caches.keys()', async () => {
      const mockManifest = {
        version: '2.0.0',
        assets: ['/fonts/f1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/f1.woff2'],
          'diagram-engines': ['/assets/d1.js'],
          'syntax-highlighters': ['/assets/s1.js'],
          'locale-packs': ['/assets/l1.js'],
        },
      };
      globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockManifest), { status: 200 }));

      const deletedCache = 'notepadxx-99-precache-v2-http://localhost/';
      const fontCache = {
        keys: vi.fn(async () => [{ url: 'http://localhost/fonts/f1.woff2' }] as Request[]),
        match: vi.fn(async () => new Response('wOF2-font', { status: 200 })),
      };
      const hasSpy = vi.fn(async (name: string) => name !== deletedCache);
      const openSpy = vi.fn(async (name: string) => {
        if (name === deletedCache) {
          throw new Error('Should not open deleted cache');
        }
        return fontCache;
      });

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue([deletedCache, FONTS_CACHE_NAME]),
          has: hasSpy,
          open: openSpy,
        },
        writable: true,
        configurable: true,
      });

      const status = await checkOfflineReadiness();
      expect(status.cachedOptionalAssets).toBe(1);
      expect(hasSpy).toHaveBeenCalledWith(deletedCache);
      expect(openSpy).not.toHaveBeenCalledWith(deletedCache);

      openSpy.mockClear();
      hasSpy.mockClear();

      const groups = await getAssetGroups();
      expect(groups.find((g) => g.id === 'typography-fonts')?.status).toBe('installed');
      expect(hasSpy).toHaveBeenCalledWith(deletedCache);
      expect(openSpy).not.toHaveBeenCalledWith(deletedCache);
    });
  });
});
