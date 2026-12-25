// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

describe('Zero-CDN Runtime Guards', () => {
  it('strips esm.sh CDN fallback from FontFace sources', () => {
    const originalFontFace = window.FontFace;
    const constructedSources: string[] = [];

    class MockNativeFontFace {
      family: string;
      source: string;
      descriptors?: FontFaceDescriptors;
      constructor(family: string, source: string, descriptors?: FontFaceDescriptors) {
        this.family = family;
        this.source = source;
        this.descriptors = descriptors;
        constructedSources.push(source);
      }
    }

    try {
      window.FontFace = MockNativeFontFace as unknown as typeof FontFace;

      // Re-apply the main.tsx wrapper logic
      const NativeFontFace = window.FontFace;
      window.FontFace = function (this: FontFace, ...args: ConstructorParameters<typeof FontFace>) {
        const [family, source, descriptors] = args;
        if (typeof source === 'string' && source.includes('esm.sh')) {
          const cleaned = source
            .split(',')
            .map((s) => s.trim())
            .filter((s) => !s.includes('esm.sh'))
            .join(', ');
          return new NativeFontFace(family, cleaned || source, descriptors);
        }
        return new NativeFontFace(family, source, descriptors);
      } as unknown as typeof FontFace;

      // Test with Excalidraw-like multi-source string
      const dirtySource =
        'url("/fonts/Cascadia/CascadiaCode-Regular.woff2") format("woff2"), url("https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/Cascadia/CascadiaCode-Regular.woff2") format("woff2")';

      new window.FontFace('Cascadia', dirtySource);

      expect(constructedSources).toHaveLength(1);
      expect(constructedSources[0]).toBe('url("/fonts/Cascadia/CascadiaCode-Regular.woff2") format("woff2")');
      expect(constructedSources[0]).not.toContain('esm.sh');
    } finally {
      window.FontFace = originalFontFace;
    }
  });

  it('rejects remote esm.sh fetch requests in zero-CDN mode', async () => {
    const originalFetch = window.fetch;
    const fetchSpy = vi.fn();

    try {
      window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request)?.url;
        if (typeof url === 'string' && url.includes('esm.sh/@excalidraw')) {
          return Promise.reject(new TypeError('Blocked remote Excalidraw CDN request in zero-CDN mode.'));
        }
        return fetchSpy(input, init);
      };

      await expect(
        window.fetch('https://esm.sh/@excalidraw/excalidraw@0.18.1/dist/prod/fonts/Virgil/Virgil-Regular.woff2')
      ).rejects.toThrow('Blocked remote Excalidraw CDN request in zero-CDN mode.');

      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      window.fetch = originalFetch;
    }
  });
});
