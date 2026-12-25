/// <reference types="node" />
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@excalidraw/excalidraw', () => ({
  convertToExcalidrawElements: (skeletons: unknown[]) => skeletons,
}));

// Mock ?url WASM imports so outline-grammars resolves real local WASM files in Node.
vi.mock('web-tree-sitter/web-tree-sitter.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('web-tree-sitter/web-tree-sitter.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm') };
});

import { Parser } from 'web-tree-sitter';
import * as offlineManager from '@/lib/offline-manager';
import {
  cancelDownload,
  checkOfflineReadiness,
  clearAssetStateError,
  clearManifestCache,
  downloadFullOfflinePackage,
  downloadPackage,
  getAssetGroups,
  getAssetStateError,
  getCachedAssetResponse,
  getOfflineStatus,
  inspectAllAssetGroups,
  inspectAssetGroup,
  installAssetGroups,
  isPackageCached,
  markAssetStateError,
  repairAssetGroup,
  repairOfflineAssets,
  resetOfflineStatusForTesting,
  subscribeOfflineStatus,
  validateCachedResponse,
  AUXILIARY_CACHE_NAME,
  DIAGRAMS_CACHE_NAME,
  FONTS_CACHE_NAME,
  GROUP_DEFINITIONS,
  LOCALES_CACHE_NAME,
  SYNTAX_CACHE_NAME,
  type AssetDiagnosticState,
  type AssetGroupId,
  type OfflineCacheStatus,
} from '@/lib/offline-manager';
import { classifyAssetLoadError } from '@/lib/preload-helper';
import {
  getParser,
  OutlineGrammarDiagnosticError,
  resetOutlineGrammarsForTesting,
} from '@/lib/outline-grammars';
import {
  addUserLibraryItem,
  createUserLibraryItem,
  deleteLibraryItem,
  excalidrawLibraryAdapter,
  loadExcalidrawLibrary,
  parseExcalidrawLibraryJson,
  setLibraryStoreForTesting,
  type LibraryStore,
} from '@/lib/excalidraw-library';
import { APP_VERSION, checkRemoteVersion } from '@/lib/update-checker';
import type { LibraryItems } from '@excalidraw/excalidraw/types';

interface MockCacheEntry {
  response: Response;
}

function createInMemoryCacheStorage() {
  const buckets = new Map<string, Map<string, MockCacheEntry>>();

  const getBucket = (name: string) => {
    let bucket = buckets.get(name);
    if (!bucket) {
      bucket = new Map();
      buckets.set(name, bucket);
    }
    return bucket;
  };

  const toKey = (req: RequestInfo | URL) => {
    const raw = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
    try {
      return new URL(raw, 'http://localhost').pathname;
    } catch {
      return raw.split(/[?#]/)[0];
    }
  };

  const makeCache = (name: string): Cache => {
    const bucket = getBucket(name);
    return {
      match: async (req: RequestInfo | URL) => {
        const hit = bucket.get(toKey(req));
        return hit ? hit.response.clone() : undefined;
      },
      put: async (req: RequestInfo | URL, res: Response) => {
        bucket.set(toKey(req), { response: res.clone() });
      },
      delete: async (req: RequestInfo | URL) => bucket.delete(toKey(req)),
      keys: async () => Array.from(bucket.keys()).map((url) => new Request(`http://localhost${url.startsWith('/') ? url : `/${url}`}`)),
      add: async () => {},
      addAll: async () => {},
      matchAll: async () => [],
    } as unknown as Cache;
  };

  const storage = {
    open: async (name: string) => makeCache(name),
    keys: async () => Array.from(buckets.keys()),
    delete: async (name: string) => buckets.delete(name),
    has: async (name: string) => buckets.has(name),
    match: async (req: RequestInfo | URL) => {
      const key = toKey(req);
      for (const bucket of buckets.values()) {
        const hit = bucket.get(key);
        if (hit) return hit.response.clone();
      }
      return undefined;
    },
  } as unknown as CacheStorage;

  return { storage, buckets };
}

function makeValidPayload(url: string): { body: BodyInit; contentType: string } {
  const lower = url.toLowerCase();
  if (lower.endsWith('.wasm')) {
    return {
      body: new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
      contentType: 'application/wasm',
    };
  }
  if (lower.endsWith('.woff2')) {
    return {
      body: new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00]),
      contentType: 'font/woff2',
    };
  }
  if (lower.endsWith('.css')) {
    return { body: 'body { color: inherit; }', contentType: 'text/css' };
  }
  if (lower.endsWith('.json')) {
    return { body: JSON.stringify({ version: '1.3.0', ok: true }), contentType: 'application/json' };
  }
  if (lower.endsWith('.html')) {
    return { body: '<!doctype html><html><body>OK</body></html>', contentType: 'text/html' };
  }
  return { body: 'export const ok = true;', contentType: 'application/javascript' };
}

function makeValidResponse(url: string): Response {
  const { body, contentType } = makeValidPayload(url);
  return new Response(body, { status: 200, headers: { 'Content-Type': contentType } });
}

interface GroupMatrixCase {
  groupId: AssetGroupId;
  cacheName: string;
  sampleUrls: string[];
  primaryAssetUrl: string;
}

const GROUP_CASES: GroupMatrixCase[] = [
  {
    groupId: 'core-shell',
    cacheName: 'notepadxx-precache-v1',
    sampleUrls: ['/index.html'],
    primaryAssetUrl: '/index.html',
  },
  {
    groupId: 'typography-fonts',
    cacheName: FONTS_CACHE_NAME,
    sampleUrls: ['/fonts/Xiaolai/Xiaolai-Regular-test.woff2'],
    primaryAssetUrl: '/fonts/Xiaolai/Xiaolai-Regular-test.woff2',
  },
  {
    groupId: 'diagram-engines',
    cacheName: DIAGRAMS_CACHE_NAME,
    sampleUrls: ['/assets/mermaid.core-test1234.js', '/assets/ExcalidrawWhiteboard-test1234.css', '/assets/Assistant-Regular-test1234.woff2'],
    primaryAssetUrl: '/assets/mermaid.core-test1234.js',
  },
  {
    groupId: 'syntax-highlighters',
    cacheName: SYNTAX_CACHE_NAME,
    sampleUrls: ['/assets/web-tree-sitter-test1234.wasm', '/assets/python-test1234.js'],
    primaryAssetUrl: '/assets/web-tree-sitter-test1234.wasm',
  },
  {
    groupId: 'locale-packs',
    cacheName: LOCALES_CACHE_NAME,
    sampleUrls: ['/assets/fr-FR-test1234.js', '/assets/locale-meta-test1234.json'],
    primaryAssetUrl: '/assets/fr-FR-test1234.js',
  },
];

const TEST_MANIFEST = {
  version: '1.3.0',
  assets: ['/fonts/Xiaolai/Xiaolai-Regular-test.woff2'],
  categories: {
    'typography-fonts': ['/fonts/Xiaolai/Xiaolai-Regular-test.woff2'],
    'diagram-engines': [
      '/assets/mermaid.core-test1234.js',
      '/assets/ExcalidrawWhiteboard-test1234.css',
      '/assets/Assistant-Regular-test1234.woff2',
    ],
    'syntax-highlighters': ['/assets/web-tree-sitter-test1234.wasm', '/assets/python-test1234.js'],
    'locale-packs': ['/assets/fr-FR-test1234.js', '/assets/locale-meta-test1234.json'],
  },
};

describe('Offline Asset Matrix (All 5 Groups + On-Demand Assets × Scenarios A-F × 6 States)', () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;
  const originalNavigator = globalThis.navigator;

  function setOnline(onLine: boolean) {
    Object.defineProperty(globalThis, 'navigator', {
      value: { ...(originalNavigator || {}), onLine },
      writable: true,
      configurable: true,
    });
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    resetOfflineStatusForTesting();
    resetOutlineGrammarsForTesting();
    setLibraryStoreForTesting(null);
    setOnline(true);
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      writable: true,
      configurable: true,
    });
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, 'navigator', {
      value: originalNavigator,
      writable: true,
      configurable: true,
    });
    resetOfflineStatusForTesting();
    resetOutlineGrammarsForTesting();
    setLibraryStoreForTesting(null);
  });

  describe.each(GROUP_CASES)('Group matrix: $groupId', ({ groupId, cacheName, sampleUrls, primaryAssetUrl }) => {
    it('State 1 (not-installed): missing offline reports not-installed cleanly', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      // Put manifest in cache so offline manifest lookup works cleanly
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      setOnline(false);

      const diag = await inspectAssetGroup(groupId);
      expect(diag.id).toBe(groupId);
      expect(diag.state).toBe('not-installed');
      expect(diag.installedCount).toBe(0);
      expect(diag.missingUrls).toContain(primaryAssetUrl);

      const groups = await getAssetGroups();
      const entry = groups.find((g) => g.id === groupId);
      expect(entry?.diagnosticState).toBe('not-installed');
      expect(await isPackageCached(groupId)).toBe(false);
    });

    it('State 2 (installed): valid bytes report installed, persist across simulated restart, and load offline', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(TEST_MANIFEST), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return makeValidResponse(url);
      }) as typeof fetch;

      if (groupId === 'core-shell') {
        const cache = await storage.open(cacheName);
        await cache.put('/index.html', makeValidResponse('/index.html'));
        await cache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));
      } else {
        const metaCache = await storage.open('notepadxx-precache-v1');
        await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));
        await downloadPackage(groupId);
      }

      // Simulated restart: clear in-memory manifest & status, switch offline, re-inspect
      resetOfflineStatusForTesting();
      clearManifestCache();
      setOnline(false);

      const diag = await inspectAssetGroup(groupId);
      expect(diag.state).toBe('installed');
      expect(diag.installedCount).toBe(sampleUrls.length);
      expect(diag.corruptedCount).toBe(0);

      expect(await isPackageCached(groupId)).toBe(true);
      const cachedRes = await getCachedAssetResponse(primaryAssetUrl, groupId === 'core-shell' ? undefined : groupId);
      expect(cachedRes).not.toBeNull();
      expect(cachedRes?.ok).toBe(true);
    });

    it('State 3 (corrupted): detects corruption, refuses to poison CacheStorage on download, and purges via repairOfflineAssets()', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      // 3a. Download pre-cache validation rejects corrupt payload without leaving partial entries
      if (groupId !== 'core-shell') {
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url === '/optional-assets.json') {
            return new Response(JSON.stringify(TEST_MANIFEST), { status: 200 });
          }
          // Return HTML fallback for non-HTML assets
          return new Response('<!doctype html><html><body>SPA Fallback</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }) as typeof fetch;

        await expect(downloadPackage(groupId)).rejects.toThrow();
        const targetCache = await storage.open(cacheName);
        expect(await targetCache.match(primaryAssetUrl)).toBeUndefined();
      }

      // 3b. Direct CacheStorage poisoning is detected by inspectAssetGroup & repaired by repairOfflineAssets()
      const poisonCache = await storage.open(cacheName);
      const corruptRes =
        groupId === 'core-shell'
          ? new Response('', { status: 200, headers: { 'Content-Type': 'text/html' } }) // 0-byte shell
          : new Response('<!doctype html><html><body>Corrupt</body></html>', {
              status: 200,
              headers: { 'Content-Type': 'text/html' },
            });
      await poisonCache.put(primaryAssetUrl, corruptRes);

      clearAssetStateError(groupId);
      setOnline(false);
      const diag = await inspectAssetGroup(groupId);
      expect(diag.state).toBe('corrupted');
      expect(diag.corruptedUrls).toContain(primaryAssetUrl);

      const repairResult = await repairOfflineAssets();
      expect(repairResult.purgedEntries + repairResult.deletedCaches.length).toBeGreaterThan(0);
      expect(await poisonCache.match(primaryAssetUrl)).toBeUndefined();
    });

    it('State 4 (incompatible): version mismatch classifies incompatible and does not falsely claim healthy', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const oldManifest = { ...TEST_MANIFEST, version: '1.1.0' };
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(oldManifest), { status: 200 }));
      if (groupId === 'core-shell') {
        await metaCache.put('/index.html', makeValidResponse('/index.html'));
        markAssetStateError('core-shell', 'incompatible', 'Core shell build mismatch (1.1.0 vs 1.3.0)');
      }

      const diag = await inspectAssetGroup(groupId, { expectedVersion: '1.3.0' });
      expect(diag.state).toBe('incompatible');
      expect(diag.reason).toBeTruthy();

      const groups = await getAssetGroups();
      if (groupId === 'core-shell') {
        expect(groups.find((g) => g.id === groupId)?.diagnosticState).toBe('incompatible');
      }
    });

    it('State 5 (download-failed): HTTP 500 / network failure online records download-failed and clears on retry', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      if (groupId === 'core-shell') {
        await metaCache.put('/index.html', makeValidResponse('/index.html'));
        markAssetStateError('core-shell', 'download-failed', 'HTTP 500 while updating core shell');
        const groups = await getAssetGroups();
        expect(groups.find((g) => g.id === 'core-shell')?.diagnosticState).toBe('download-failed');
        clearAssetStateError('core-shell');
        const recovered = await getAssetGroups();
        expect(recovered.find((g) => g.id === 'core-shell')?.diagnosticState).toBe('installed');
        return;
      }

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(TEST_MANIFEST), { status: 200 });
        }
        return new Response('Internal Server Error', { status: 500 });
      }) as typeof fetch;

      await expect(downloadPackage(groupId)).rejects.toThrow(/HTTP 500/);
      expect(getAssetStateError(groupId)?.state).toBe('download-failed');

      const failedDiag = await inspectAssetGroup(groupId);
      expect(failedDiag.state).toBe('download-failed');

      // Retry with valid responses clears download-failed and marks installed
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(TEST_MANIFEST), { status: 200 });
        }
        return makeValidResponse(url);
      }) as typeof fetch;

      await downloadPackage(groupId);
      expect(getAssetStateError(groupId)).toBeUndefined();
      const recoveredDiag = await inspectAssetGroup(groupId);
      expect(recoveredDiag.state).toBe('installed');
    });

    it('State 6 (init-failed): runtime init failure classifies init-failed and clears cleanly', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      markAssetStateError(groupId, 'init-failed', `${groupId} runtime failed to initialize`);
      const diag = await inspectAssetGroup(groupId);
      expect(diag.state).toBe('init-failed');

      const groups = await getAssetGroups();
      expect(groups.find((g) => g.id === groupId)?.diagnosticState).toBe('init-failed');

      clearAssetStateError(groupId);
      expect(getAssetStateError(groupId)).toBeUndefined();
    });
  });

  describe('Payload byte & header validation matrix (validateCachedResponse)', () => {
    it.each<{
      label: string;
      url: string;
      response: () => Response;
      expectedVersion?: string;
      expectedValid: boolean;
      expectedState: AssetDiagnosticState;
    }>([
      {
        label: 'valid WASM (\\0asm)',
        url: '/assets/web-tree-sitter.wasm',
        response: () => new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01]), { status: 200 }),
        expectedValid: true,
        expectedState: 'installed',
      },
      {
        label: 'bad WASM header',
        url: '/assets/tree-sitter-python.wasm',
        response: () => new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), { status: 200 }),
        expectedValid: false,
        expectedState: 'corrupted',
      },
      {
        label: 'valid WOFF2 (wOF2)',
        url: '/fonts/Xiaolai/subset.woff2',
        response: () => new Response(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00]), { status: 200 }),
        expectedValid: true,
        expectedState: 'installed',
      },
      {
        label: 'bad WOFF2 header',
        url: '/fonts/Xiaolai/subset.woff2',
        response: () => new Response(new Uint8Array([0x00, 0x01, 0x00, 0x00]), { status: 200 }),
        expectedValid: false,
        expectedState: 'corrupted',
      },
      {
        label: 'HTML SPA fallback for JS chunk',
        url: '/assets/mermaid.core.js',
        response: () =>
          new Response('<!doctype html><html><body>Not found</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          }),
        expectedValid: false,
        expectedState: 'corrupted',
      },
      {
        label: '0-byte CSS payload',
        url: '/assets/ExcalidrawWhiteboard.css',
        response: () => new Response('', { status: 200, headers: { 'Content-Type': 'text/css' } }),
        expectedValid: false,
        expectedState: 'corrupted',
      },
      {
        label: 'invalid JSON payload',
        url: '/optional-assets.json',
        response: () => new Response('{broken-json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
        expectedValid: false,
        expectedState: 'corrupted',
      },
      {
        label: 'version-mismatched JSON manifest',
        url: '/optional-assets.json',
        response: () =>
          new Response(JSON.stringify({ version: '1.0.0', assets: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedVersion: '1.3.0',
        expectedValid: false,
        expectedState: 'incompatible',
      },
      {
        label: 'compatible JSON manifest',
        url: '/optional-assets.json',
        response: () =>
          new Response(JSON.stringify({ version: '1.3.2', assets: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        expectedVersion: '1.3.0',
        expectedValid: true,
        expectedState: 'installed',
      },
    ])('$label -> valid=$expectedValid, state=$expectedState', async ({ url, response, expectedVersion, expectedValid, expectedState }) => {
      const res = await validateCachedResponse(url, response(), expectedVersion);
      expect(res.valid).toBe(expectedValid);
      expect(res.state).toBe(expectedState);
    });
  });

  describe('Tree-sitter runtime & preload error classification + retry recovery', () => {
    it('classifies CompileError and LinkError as init-failed and resets runtimeInitPromise for retry', async () => {
      resetOutlineGrammarsForTesting();
      vi.spyOn(offlineManager, 'getCachedAssetResponse').mockResolvedValue(null);
      vi.spyOn(offlineManager, 'getAssetStateError').mockReturnValue(undefined);

      const origInit = Parser.init.bind(Parser);
      const initSpy = vi
        .spyOn(Parser, 'init')
        .mockRejectedValueOnce(new WebAssembly.CompileError('bad wasm magic'))
        .mockRejectedValueOnce(new WebAssembly.LinkError('bad import'))
        .mockImplementationOnce(origInit);

      await expect(getParser('python')).rejects.toSatisfy(
        (err: unknown) => err instanceof OutlineGrammarDiagnosticError && err.classification === 'init-failed'
      );
      await expect(getParser('python')).rejects.toSatisfy(
        (err: unknown) => err instanceof OutlineGrammarDiagnosticError && err.classification === 'init-failed'
      );

      const parser = await getParser('python');
      expect(parser).toBeInstanceOf(Parser);
      expect(initSpy).toHaveBeenCalledTimes(3);
    });

    it('classifies preload errors consistently across offline vs online states', () => {
      expect(classifyAssetLoadError(new WebAssembly.CompileError('wasm error'), false)).toBe('init-failed');
      expect(classifyAssetLoadError(new WebAssembly.LinkError('link error'), true)).toBe('init-failed');
      expect(classifyAssetLoadError(new SyntaxError('Unexpected token <'), false)).toBe('corrupted');
      expect(classifyAssetLoadError(new Error('Failed to fetch dynamically imported module'), true)).toBe('not-installed');
      expect(classifyAssetLoadError(new Error('Failed to fetch dynamically imported module'), false)).toBe('download-failed');
    });

    it('inspectAllAssetGroups returns diagnostics for all 5 groups', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      const all = await inspectAllAssetGroups();
      expect(all.map((d) => d.id)).toEqual([
        'core-shell',
        'typography-fonts',
        'diagram-engines',
        'syntax-highlighters',
        'locale-packs',
      ]);
    });
  });

  describe('On-demand assets: excalidraw_library IndexedDB stencils & /version.json update-checker', () => {
    it('excalidraw_library seeds starters, persists custom stencils across restart, and rejects malformed JSON', async () => {
      let persistedItems: LibraryItems | undefined;
      const createBackedStore = (): LibraryStore => ({
        get: async () => persistedItems,
        put: async (items) => {
          persistedItems = items;
        },
      });

      setLibraryStoreForTesting(createBackedStore());

      // Empty store seeds starter stencils offline
      const seeded = await excalidrawLibraryAdapter.load({ source: 'load' });
      expect(seeded?.libraryItems.length).toBeGreaterThan(0);

      // Add a custom stencil
      const custom = createUserLibraryItem({
        name: 'CI Matrix Box',
        category: 'Custom',
        elements: [{ type: 'rectangle', id: 'r1', x: 0, y: 0, width: 100, height: 60 }],
      });
      await addUserLibraryItem(custom);

      // Simulated restart with fresh LibraryStore instance reading from same persistent backing
      setLibraryStoreForTesting(createBackedStore());
      const reloaded = await loadExcalidrawLibrary();
      expect(reloaded.some((item) => item.id === custom.id)).toBe(true);

      // Deleting custom stencil removes it cleanly
      await deleteLibraryItem(custom.id);
      const afterDelete = await loadExcalidrawLibrary();
      expect(afterDelete.some((item) => item.id === custom.id)).toBe(false);

      // Corrupted .excalidrawlib JSON fails cleanly without mutating stored library
      expect(() => parseExcalidrawLibraryJson('<!doctype html>not-json', 'bad.excalidrawlib')).toThrow();
    });

    it('/version.json update-checker handles up-to-date, update-available, offline, HTTP 500, and corrupted JSON', async () => {
      // Offline
      setOnline(false);
      const offlineRes = await checkRemoteVersion();
      expect(offlineRes.status).toBe('offline');

      // Up-to-date
      setOnline(true);
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ version: APP_VERSION }), { status: 200 })
      ) as typeof fetch;
      const upToDateRes = await checkRemoteVersion();
      expect(upToDateRes.status).toBe('up-to-date');

      // Update available
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ version: '99.0.0', releaseDate: '2026-12-01' }), { status: 200 })
      ) as typeof fetch;
      const updateRes = await checkRemoteVersion();
      expect(updateRes.status).toBe('update-available');
      expect(updateRes.version).toBe('99.0.0');

      // Corrupted HTML / invalid schema
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ version: 'not-semver' }), { status: 200 })
      ) as typeof fetch;
      const corruptRes = await checkRemoteVersion();
      expect(corruptRes.status).toBe('error');
      expect(corruptRes.error).toBe('INVALID_VERSION_SCHEMA');

      // Download failed (HTTP 500)
      globalThis.fetch = vi.fn().mockResolvedValue(new Response('Error', { status: 500 })) as typeof fetch;
      const errRes = await checkRemoteVersion();
      expect(errRes.status).toBe('error');
      expect(errRes.error).toBe('HTTP_500');
    });
  });

  describe('Task 12: Business-friendly descriptions, count clamping, and verification progress', () => {
    it('GROUP_DEFINITIONS keeps existing names and uses clear business-friendly descriptions', () => {
      expect(GROUP_DEFINITIONS['core-shell'].name).toBe('Core Application Shell');
      expect(GROUP_DEFINITIONS['core-shell'].description).toBe(
        'Essential workspace, split-screen editor, and document tools required to open, write, and save files offline.'
      );

      expect(GROUP_DEFINITIONS['typography-fonts'].name).toBe('Typography & Fonts (Additional Offline Assets)');
      expect(GROUP_DEFINITIONS['typography-fonts'].description).toBe(
        'Extra international and handwriting font packs so multilingual text and whiteboard sketches look crisp without internet.'
      );

      expect(GROUP_DEFINITIONS['diagram-engines'].name).toBe('Diagram Engines');
      expect(GROUP_DEFINITIONS['diagram-engines'].description).toBe(
        'Visual flowchart and whiteboard tools (Mermaid and Excalidraw) for drawing architecture diagrams and sketches offline.'
      );

      expect(GROUP_DEFINITIONS['syntax-highlighters'].name).toBe('Syntax Highlighters');
      expect(GROUP_DEFINITIONS['syntax-highlighters'].description).toBe(
        'Code color-coding and structure outlines for Python, C++, Rust, Go, Java, and SQL documents.'
      );

      expect(GROUP_DEFINITIONS['locale-packs'].name).toBe('Locale Packs');
      expect(GROUP_DEFINITIONS['locale-packs'].description).toBe(
        'Translated menus and interface labels for working in French, German, Japanese, Arabic, and 45+ other languages.'
      );
    });

    it('inspectAllAssetGroups invokes onProgress across all 5 groups with clamped percentages', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));

      const milestones: Array<{ verified: number; total: number; id: AssetGroupId; pct: number }> = [];
      const diagnostics = await inspectAllAssetGroups({}, (verified, total, currentGroupId, overallPercent) => {
        milestones.push({ verified, total, id: currentGroupId, pct: overallPercent });
      });

      expect(diagnostics).toHaveLength(5);
      expect(milestones).toEqual([
        { verified: 1, total: 5, id: 'core-shell', pct: 20 },
        { verified: 2, total: 5, id: 'typography-fonts', pct: 40 },
        { verified: 3, total: 5, id: 'diagram-engines', pct: 60 },
        { verified: 4, total: 5, id: 'syntax-highlighters', pct: 80 },
        { verified: 5, total: 5, id: 'locale-packs', pct: 100 },
      ]);
    });

    it('getAssetGroups clamps cachedAssets and progressPercent (never >100%) even with duplicate/extra cache entries', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const fontUrls = Array.from({ length: 5 }, (_, i) => `/fonts/Xiaolai/font-${i + 1}.woff2`);
      const partialManifest = {
        version: '1.3.0',
        assets: fontUrls,
        categories: {
          'typography-fonts': fontUrls,
          'diagram-engines': ['/assets/mermaid.core-1234.js', '/assets/excalidraw-1234.js'],
          'syntax-highlighters': ['/assets/python-1234.js'],
          'locale-packs': ['/assets/fr-FR-1234.js'],
        },
      };

      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(partialManifest), { status: 200 }));
      await metaCache.put('/index.html', makeValidResponse('/index.html'));

      // Cache 2 of 5 fonts (40%)
      const fontsCache = await storage.open(FONTS_CACHE_NAME);
      await fontsCache.put(fontUrls[0], makeValidResponse(fontUrls[0]));
      await fontsCache.put(fontUrls[1], makeValidResponse(fontUrls[1]));

      // Put diagram assets in both primary and auxiliary caches plus extra stale entries
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      const auxCache = await storage.open(AUXILIARY_CACHE_NAME);
      for (const url of partialManifest.categories['diagram-engines']) {
        await diagramsCache.put(url, makeValidResponse(url));
        await auxCache.put(url, makeValidResponse(url));
      }
      await diagramsCache.put('/assets/stale-extra-diagram.js', makeValidResponse('/assets/stale-extra-diagram.js'));
      await auxCache.put('/assets/another-extra-diagram.js', makeValidResponse('/assets/another-extra-diagram.js'));

      const groups = await getAssetGroups();
      const fontsGroup = groups.find((g) => g.id === 'typography-fonts');
      const diagramsGroup = groups.find((g) => g.id === 'diagram-engines');

      expect(fontsGroup?.totalAssets).toBe(5);
      expect(fontsGroup?.cachedAssets).toBe(2);
      expect(fontsGroup?.status).toBe('partial');
      expect(fontsGroup?.progressPercent).toBe(40);

      expect(diagramsGroup?.totalAssets).toBe(2);
      expect(diagramsGroup?.cachedAssets).toBe(2);
      expect(diagramsGroup?.cachedAssets).toBeLessThanOrEqual(diagramsGroup?.totalAssets ?? 0);
      expect(diagramsGroup?.progressPercent).toBe(100);
    });

    it('installAssetGroups failure reconciles cachedStatus via checkOfflineReadiness without runaway ratios', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const fontUrls = Array.from({ length: 50 }, (_, i) => `/fonts/Xiaolai/subset-${i + 1}.woff2`);
      const diagramUrls = ['/assets/diagram-mermaid-test.js', '/assets/diagram-excalidraw-test.js'];
      const syntaxUrls = ['/assets/syntax-python-test.js', '/assets/syntax-rust-test.js'];
      const localeUrls = ['/assets/locale-fr-test.js', '/assets/locale-de-test.js'];

      const manifest = {
        version: '1.3.0',
        assets: fontUrls,
        categories: {
          'typography-fonts': fontUrls,
          'diagram-engines': diagramUrls,
          'syntax-highlighters': syntaxUrls,
          'locale-packs': localeUrls,
        },
      };

      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(manifest), { status: 200 }));
      await metaCache.put('/index.html', makeValidResponse('/index.html'));

      // Pre-cache 45 of 50 fonts (leaving 56 total optional assets across all groups)
      const fontsCache = await storage.open(FONTS_CACHE_NAME);
      for (let i = 0; i < 45; i++) {
        await fontsCache.put(fontUrls[i], makeValidResponse(fontUrls[i]));
      }

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(manifest), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url === diagramUrls[0]) {
          return makeValidResponse(url);
        }
        return new Response('Internal Server Error', { status: 500 });
      }) as typeof fetch;

      await checkOfflineReadiness();
      const observedStatuses: OfflineCacheStatus[] = [];
      const unsubscribe = subscribeOfflineStatus((s) => {
        observedStatuses.push(s);
      });

      await expect(installAssetGroups(['diagram-engines'])).rejects.toThrow(/HTTP 500/);
      unsubscribe();

      // Never overwrote totalOptionalAssets with single-group count (2) or produced >100% ratio
      for (const s of observedStatuses) {
        expect(s.totalOptionalAssets).toBe(56);
        expect(s.cachedOptionalAssets).toBeLessThanOrEqual(s.totalOptionalAssets);
      }

      const finalStatus = getOfflineStatus();
      expect(finalStatus.totalOptionalAssets).toBe(56);
      expect(finalStatus.cachedOptionalAssets).toBe(45);
      expect(finalStatus.optionalReady).toBe(false);
      expect(finalStatus.isDownloading).toBe(false);

      // Atomic rollback purged partial diagram write
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      expect(await diagramsCache.match(diagramUrls[0])).toBeUndefined();
    });
  });

  describe('Task 16: Per-group repair isolation, cancel/restart race, monotonic progress & parity', () => {
    it('repairAssetGroup("syntax-highlighters") leaves diagram-engines and locale-packs caches intact', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));
      await metaCache.put('/index.html', makeValidResponse('/index.html'));

      // Populate healthy diagram-engines and locale-packs caches
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      for (const url of TEST_MANIFEST.categories['diagram-engines']) {
        await diagramsCache.put(url, makeValidResponse(url));
      }
      const localesCache = await storage.open(LOCALES_CACHE_NAME);
      for (const url of TEST_MANIFEST.categories['locale-packs']) {
        await localesCache.put(url, makeValidResponse(url));
      }

      // Corrupt syntax-highlighters primary cache + matching aux entry, plus healthy unrelated aux entry
      const syntaxCache = await storage.open(SYNTAX_CACHE_NAME);
      await syntaxCache.put(
        TEST_MANIFEST.categories['syntax-highlighters'][0],
        new Response('<!doctype html><html>corrupt</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      );
      const auxCache = await storage.open(AUXILIARY_CACHE_NAME);
      await auxCache.put(
        TEST_MANIFEST.categories['syntax-highlighters'][1],
        new Response('<!doctype html><html>corrupt</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      );
      await auxCache.put('/assets/unrelated-aux.js', makeValidResponse('/assets/unrelated-aux.js'));
      markAssetStateError('syntax-highlighters', 'corrupted', 'Corrupt WASM');

      const result = await repairAssetGroup('syntax-highlighters');
      expect(result.deletedCaches).toContain(SYNTAX_CACHE_NAME);
      expect(result.deletedCaches).not.toContain(DIAGRAMS_CACHE_NAME);
      expect(result.deletedCaches).not.toContain(LOCALES_CACHE_NAME);
      expect(result.deletedCaches).not.toContain(AUXILIARY_CACHE_NAME);
      expect(getAssetStateError('syntax-highlighters')).toBeUndefined();

      // Syntax entries purged while healthy diagram, locale, and unrelated auxiliary entries stay intact
      expect(await auxCache.match(TEST_MANIFEST.categories['syntax-highlighters'][1])).toBeUndefined();
      expect(await auxCache.match('/assets/unrelated-aux.js')).toBeDefined();
      expect(await isPackageCached('diagram-engines')).toBe(true);
      expect(await isPackageCached('locale-packs')).toBe(true);
    });

    it('cancelDownload() immediately followed by installAssetGroups() serializes cleanup and preserves Download #2 state', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });
      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(TEST_MANIFEST), { status: 200 }));
      await metaCache.put('/index.html', makeValidResponse('/index.html'));

      let firstSecondFetchStarted!: () => void;
      const firstSecondFetchPromise = new Promise<void>((resolve) => {
        firstSecondFetchStarted = resolve;
      });
      let releaseSecondInstall!: () => void;
      const secondInstallGate = new Promise<void>((resolve) => {
        releaseSecondInstall = resolve;
      });

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(TEST_MANIFEST), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        // Download #1 (diagram-engines): first asset succeeds, second asset stalls until aborted
        if (url === TEST_MANIFEST.categories['diagram-engines'][1]) {
          firstSecondFetchStarted();
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true }
            );
          });
        }
        // Download #2 (syntax-highlighters): pauses briefly so we can inspect isDownloading mid-flight
        if (url === TEST_MANIFEST.categories['syntax-highlighters'][0]) {
          await secondInstallGate;
        }
        return makeValidResponse(url);
      }) as typeof fetch;

      const p1 = installAssetGroups(['diagram-engines']);
      const p1Rejection = expect(p1).rejects.toThrow();
      await firstSecondFetchPromise;

      // Cancel Download #1 and immediately launch Download #2 without awaiting p1 first
      cancelDownload();
      const p2 = installAssetGroups(['syntax-highlighters']);

      // Wait a microtask tick for p1 rollback/finally to settle and p2 to enter active fetch
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(getOfflineStatus().isDownloading).toBe(true);

      releaseSecondInstall();
      await p1Rejection;
      await expect(p2).resolves.toBeUndefined();

      expect(getOfflineStatus().isDownloading).toBe(false);
      // Download #1 rolled back completely; Download #2 remained cached
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      expect(await diagramsCache.match(TEST_MANIFEST.categories['diagram-engines'][0])).toBeUndefined();
      expect(await isPackageCached('syntax-highlighters')).toBe(true);
    });

    it('multi-asset streaming progress in downloadPackage is strictly monotonic and never jumps backwards (99% -> 33%)', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const threeAssets = ['/assets/d1.js', '/assets/d2.js', '/assets/d3.js'];
      const manifest = {
        version: '1.3.0',
        assets: ['/fonts/f1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/f1.woff2'],
          'diagram-engines': threeAssets,
          'syntax-highlighters': ['/assets/s1.js'],
          'locale-packs': ['/assets/l1.js'],
        },
      };

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (url === '/optional-assets.json') {
          return new Response(JSON.stringify(manifest), { status: 200 });
        }
        // Asset 1 exceeds the entire group's estimatedSizeBytes (3.5 MB) to reproduce the old 99% -> 33% regression
        const chunkSize = url === threeAssets[0] ? 2 * 1024 * 1024 : 512 * 1024;
        const totalSize = chunkSize * 2;
        let idx = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (idx < 2) {
              const buf = new Uint8Array(chunkSize);
              buf.fill(65); // 'A'
              controller.enqueue(buf);
              idx++;
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': String(totalSize), 'content-type': 'application/javascript' },
        });
      }) as typeof fetch;

      const reportedPcts: number[] = [];
      const reportedCompleted: Array<number | undefined> = [];
      await downloadPackage('diagram-engines', (pct, _text, _loaded, _total, completed) => {
        reportedPcts.push(pct);
        reportedCompleted.push(completed);
      });

      expect(reportedPcts.length).toBeGreaterThan(3);
      for (let i = 1; i < reportedPcts.length; i++) {
        expect(reportedPcts[i]).toBeGreaterThanOrEqual(reportedPcts[i - 1]);
      }
      expect(reportedPcts[reportedPcts.length - 1]).toBe(100);
      // First asset streaming stayed bounded within <= 33% slice
      expect(reportedPcts[1]).toBeLessThanOrEqual(33);
      expect(reportedCompleted).toContain(0);
      expect(reportedCompleted[reportedCompleted.length - 1]).toBe(3);
    });

    it('aligns 0-asset categories across getAssetGroups, inspectAssetGroup, and downloadFullOfflinePackage, and matches auxiliary fallback in inspectAssetGroup', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const devManifest = {
        version: '1.3.0',
        assets: ['/fonts/Xiaolai/font1.woff2'],
        categories: {
          'typography-fonts': ['/fonts/Xiaolai/font1.woff2'],
          'diagram-engines': ['/assets/diagram-1.js'],
          'syntax-highlighters': ['/assets/syntax-1.js'],
          'locale-packs': [],
        },
      };

      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(devManifest), { status: 200 }));
      await metaCache.put('/index.html', makeValidResponse('/index.html'));

      // Corrupt primary diagram cache entry, valid entry in AUXILIARY_CACHE_NAME
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      await diagramsCache.put(
        '/assets/diagram-1.js',
        new Response('<!doctype html><html>corrupt</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      );
      const auxCache = await storage.open(AUXILIARY_CACHE_NAME);
      await auxCache.put('/assets/diagram-1.js', makeValidResponse('/assets/diagram-1.js'));

      const groups = await getAssetGroups();
      const localesGroup = groups.find((g) => g.id === 'locale-packs');
      const diagramsGroup = groups.find((g) => g.id === 'diagram-engines');
      expect(localesGroup?.status).toBe('installed');
      expect(localesGroup?.progressPercent).toBe(100);
      expect(localesGroup?.diagnosticState).toBe('installed');
      expect(diagramsGroup?.status).toBe('installed');

      const localesDiag = await inspectAssetGroup('locale-packs');
      const diagramsDiag = await inspectAssetGroup('diagram-engines');
      expect(localesDiag.state).toBe('installed');
      expect(diagramsDiag.state).toBe('installed');
      expect(diagramsDiag.installedCount).toBe(1);

      // Install remaining groups via downloadFullOfflinePackage and ensure 0-asset locale-packs bytes are excluded
      const fontsCache = await storage.open(FONTS_CACHE_NAME);
      await fontsCache.put('/fonts/Xiaolai/font1.woff2', makeValidResponse('/fonts/Xiaolai/font1.woff2'));
      const syntaxCache = await storage.open(SYNTAX_CACHE_NAME);
      await syntaxCache.put('/assets/syntax-1.js', makeValidResponse('/assets/syntax-1.js'));

      let reportedTotalBytes = -1;
      await downloadFullOfflinePackage((_pct, _text, _loaded, total) => {
        if (typeof total === 'number') reportedTotalBytes = total;
      });
      expect(reportedTotalBytes).not.toBe(
        GROUP_DEFINITIONS['locale-packs'].estimatedSizeBytes
      );
      expect(getOfflineStatus().optionalReady).toBe(true);
    });

    it('isPackageCached returns false for empty typography-fonts and resolves valid entries from AUXILIARY_CACHE_NAME', async () => {
      const { storage } = createInMemoryCacheStorage();
      Object.defineProperty(globalThis, 'caches', { value: storage, writable: true, configurable: true });

      const manifest = {
        version: '1.3.0',
        assets: [],
        categories: {
          'typography-fonts': [],
          'diagram-engines': ['/assets/diagram-1.js'],
          'syntax-highlighters': ['/assets/syntax-1.js'],
          'locale-packs': [],
        },
      };

      const metaCache = await storage.open('notepadxx-precache-v1');
      await metaCache.put('/optional-assets.json', new Response(JSON.stringify(manifest), { status: 200 }));
      setOnline(false);

      expect(await isPackageCached('typography-fonts')).toBe(false);
      expect(await isPackageCached('locale-packs')).toBe(true);

      // Corrupt primary diagram cache while AUXILIARY_CACHE_NAME holds a valid copy
      const diagramsCache = await storage.open(DIAGRAMS_CACHE_NAME);
      await diagramsCache.put(
        '/assets/diagram-1.js',
        new Response('<!doctype html><html>corrupt</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })
      );
      expect(await isPackageCached('diagram-engines')).toBe(false);

      const auxCache = await storage.open(AUXILIARY_CACHE_NAME);
      await auxCache.put('/assets/diagram-1.js', makeValidResponse('/assets/diagram-1.js'));
      expect(await isPackageCached('diagram-engines')).toBe(true);
    });
  });
});
