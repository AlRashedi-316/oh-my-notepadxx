// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  __vitePreload,
  classifyAssetLoadError,
  retryDynamicImport,
  setupPreloadErrorListener,
} from '@/lib/preload-helper';

describe('preload-helper', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    vi.restoreAllMocks();
    document.head.innerHTML = '';
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '';
  });

  it('classifyAssetLoadError distinguishes all 6 states and unknown', () => {
    expect(classifyAssetLoadError(new SyntaxError("Unexpected token '<'"))).toBe('corrupted');
    expect(classifyAssetLoadError(new Error('Failed to load script: MIME type ("text/html")'))).toBe('corrupted');
    expect(classifyAssetLoadError(new Error('Invalid WASM magic header'))).toBe('corrupted');
    expect(classifyAssetLoadError(new Error('Unable to preload CSS for /assets/style.css'), false)).toBe('corrupted');

    expect(classifyAssetLoadError(new Error('Manifest version 1.2.0 is incompatible with 1.3.0'))).toBe('incompatible');
    expect(classifyAssetLoadError(new Error('Asset version mismatch detected'))).toBe('incompatible');
    expect(classifyAssetLoadError(new Error('Stale version cache entry'))).toBe('incompatible');

    expect(classifyAssetLoadError(new Error('Failed to fetch dynamically imported module: /assets/mermaid-core.js'), false)).toBe('download-failed');
    expect(classifyAssetLoadError(new Error('Loading chunk excalidraw-123 failed'), false)).toBe('download-failed');
    expect(classifyAssetLoadError(new Error('HTTP 503 fetching tree-sitter.wasm'), false)).toBe('download-failed');
    expect(classifyAssetLoadError(new Error('NetworkError when attempting to fetch resource'), false)).toBe('download-failed');

    expect(classifyAssetLoadError(new Error('Failed to fetch dynamically imported module'), true)).toBe('not-installed');
    expect(classifyAssetLoadError(new Error('Unable to preload CSS for /assets/style.css'), true)).toBe('not-installed');
    expect(classifyAssetLoadError(new Error('Cannot load python grammar offline: package is not cached'), false)).toBe('not-installed');

    expect(classifyAssetLoadError(new Error('Excalidraw initialization failed in canvas'))).toBe('init-failed');
    expect(classifyAssetLoadError(new Error('WebAssembly.instantiate failed: bad import'))).toBe('init-failed');
    expect(classifyAssetLoadError(new Error('WebAssembly.CompileError: unexpected section'))).toBe('init-failed');
    expect(classifyAssetLoadError(new Error('Something unrelated crashed'))).toBe('unknown');
  });

  it('cleans up seen and non-CSS preload links when baseModule rejects so retries can re-preload', async () => {
    let shouldFail = true;
    const baseModule = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('Failed to fetch dynamically imported module: /assets/retry-chunk.js');
      }
      return { loaded: true };
    });

    await expect(
      __vitePreload(baseModule, ['assets/retry-dep.js'])
    ).rejects.toThrow(/dynamically imported module/);

    expect(document.head.querySelector('link[href="/assets/retry-dep.js"]')).toBeNull();

    shouldFail = false;
    await expect(
      __vitePreload(baseModule, ['assets/retry-dep.js'])
    ).resolves.toEqual({ loaded: true });

    expect(document.head.querySelector('link[href="/assets/retry-dep.js"]')).not.toBeNull();
  });

  it('safely guards relative dep resolution when importerUrl is invalid or omitted', async () => {
    const baseModule = vi.fn().mockResolvedValue({ ok: true });
    await expect(
      __vitePreload(baseModule, ['./relative-chunk.js'], 'not-a-valid-url-::')
    ).resolves.toEqual({ ok: true });
    expect(document.head.querySelector('link[href="/relative-chunk.js"]')).not.toBeNull();

    await expect(
      __vitePreload(baseModule, ['https://example.invalid/chunk.js'])
    ).resolves.toEqual({ ok: true });
    expect(document.head.querySelector('link[href="https://example.invalid/chunk.js"]')).not.toBeNull();
  });

  it('dispatches vite:preloadError and cleans up failed CSS link elements', async () => {
    const received: Array<{ classification: string; message: string }> = [];
    const unsubscribe = setupPreloadErrorListener((classification, err) => {
      received.push({
        classification,
        message: err instanceof Error ? err.message : String(err),
      });
    });

    const baseModule = vi.fn().mockResolvedValue({ ok: true });
    const preloadPromise = __vitePreload(baseModule, ['assets/ExcalidrawWhiteboard-test.css']);

    const link = document.head.querySelector('link[rel="stylesheet"]') as HTMLLinkElement | null;
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/assets/ExcalidrawWhiteboard-test.css');

    link?.dispatchEvent(new Event('error'));

    await expect(preloadPromise).rejects.toThrow(/Unable to preload CSS/);
    expect(baseModule).not.toHaveBeenCalled();
    expect(document.head.querySelector('link[rel="stylesheet"]')).toBeNull();
    expect(received).toHaveLength(1);
    expect(received[0].classification).toBe('corrupted');

    unsubscribe();
  });

  it('retryDynamicImport retries transient failures and skips retry on offline not-installed', async () => {
    let calls = 0;
    const flaky = vi.fn(async () => {
      calls++;
      if (calls < 2) {
        throw new Error('Transient network blip');
      }
      return 'loaded';
    });

    await expect(retryDynamicImport(flaky, 2, 0)).resolves.toBe('loaded');
    expect(calls).toBe(2);

    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const offlineImporter = vi.fn().mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    await expect(retryDynamicImport(offlineImporter, 2, 0)).rejects.toThrow(/dynamically imported module/);
    expect(offlineImporter).toHaveBeenCalledTimes(1);
  });

  it('handles missing document gracefully during SSR', async () => {
    const originalDoc = globalThis.document;
    Object.defineProperty(globalThis, 'document', {
      value: undefined,
      writable: true,
      configurable: true,
    });
    try {
      const mod = await __vitePreload(async () => ({ ssr: true }), ['assets/chunk.css']);
      expect(mod).toEqual({ ssr: true });
    } finally {
      Object.defineProperty(globalThis, 'document', {
        value: originalDoc,
        writable: true,
        configurable: true,
      });
    }
  });
});
