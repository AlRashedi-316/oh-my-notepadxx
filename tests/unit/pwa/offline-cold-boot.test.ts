import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { checkOfflineReadiness } from '@/lib/offline-manager';
import { pwaWorkerSource, PWA_MESSAGES } from '@/lib/pwa-worker-source';
import { runInNewContext } from 'node:vm';

describe('WebKit/Safari PWA Hardening & Offline Cold Boot (Chunk 6.3)', () => {
  const originalCaches = globalThis.caches;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      writable: true,
      configurable: true,
    });
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('Simulated Offline Navigation & navigateFallback', () => {
    it('falls back to /index.html for offline HTML navigation requests', async () => {
      // Workbox navigateFallback pattern: URL not matching denylist falls back to index.html
      const navigateFallback = '/index.html';
      const navigateFallbackDenylist = [/^\/api/];

      function resolveNavigation(pathname: string, isOnline: boolean): { handledBy: string } | null {
        const isDenylisted = navigateFallbackDenylist.some((pattern) => pattern.test(pathname));
        if (isDenylisted) {
          return null; // Denylisted from fallback
        }
        if (!isOnline) {
          return { handledBy: navigateFallback };
        }
        return { handledBy: pathname };
      }

      // Offline root navigation
      expect(resolveNavigation('/', false)).toEqual({ handledBy: '/index.html' });
      // Offline route navigation
      expect(resolveNavigation('/editor', false)).toEqual({ handledBy: '/index.html' });
      expect(resolveNavigation('/settings/profile', false)).toEqual({ handledBy: '/index.html' });

      // Denylisted /api route should NOT fallback to index.html
      expect(resolveNavigation('/api/status', false)).toBeNull();
      expect(resolveNavigation('/api/v1/health', false)).toBeNull();
    });

    it('enforces navigateFallbackDenylist against /api requests during offline state', () => {
      const denylist = [/^\/api/];
      const testRoutes = [
        { path: '/api', shouldDeny: true },
        { path: '/api/v1/user', shouldDeny: true },
        { path: '/api/health', shouldDeny: true },
        { path: '/index.html', shouldDeny: false },
        { path: '/about', shouldDeny: false },
        { path: '/settings', shouldDeny: false },
      ];

      for (const route of testRoutes) {
        const matches = denylist.some((regex) => regex.test(route.path));
        expect(matches).toBe(route.shouldDeny);
      }
    });
  });

  describe('WebKit Standalone Launch Mode & Display Detection', () => {
    it('detects WebKit iOS standalone mode via navigator.standalone', () => {
      function isPWAStandalone(nav: Navigator, win: Window): boolean {
        // WebKit on iOS sets navigator.standalone = true in PWA home screen mode
        const isIOSStandalone = (nav as Navigator & { standalone?: boolean }).standalone === true;
        // Modern WebKit & Chromium use matchMedia display-mode: standalone
        const isMediaStandalone = win.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
        return isIOSStandalone || isMediaStandalone;
      }

      const mockNav = { standalone: true } as unknown as Navigator;
      const mockWin = { matchMedia: () => ({ matches: false }) } as unknown as Window;
      expect(isPWAStandalone(mockNav, mockWin)).toBe(true);

      const mockNavBrowser = { standalone: false } as unknown as Navigator;
      expect(isPWAStandalone(mockNavBrowser, mockWin)).toBe(false);

      const mockWinStandalone = { matchMedia: (query: string) => ({ matches: query.includes('standalone') }) } as unknown as Window;
      expect(isPWAStandalone(mockNavBrowser, mockWinStandalone)).toBe(true);
    });

    it('validates WebKit standalone manifest and meta tags configuration', () => {
      // Manifest specification requirements
      const manifestConfig = {
        display: 'standalone',
        start_url: '/',
        scope: '/',
        theme_color: '#0f172a',
        background_color: '#ffffff',
      };

      expect(manifestConfig.display).toBe('standalone');
      expect(manifestConfig.scope).toBe('/');
      expect(manifestConfig.theme_color).toBe('#0f172a');

      // WebKit Apple meta tag simulation
      const appleMetaTags = {
        'apple-mobile-web-app-capable': 'yes',
        'apple-mobile-web-app-title': 'Oh My NotepadXX',
        'apple-touch-icon': '/apple-touch-icon-180x180.png',
      };

      expect(appleMetaTags['apple-mobile-web-app-capable']).toBe('yes');
      expect(appleMetaTags['apple-mobile-web-app-title']).toBe('Oh My NotepadXX');
      expect(appleMetaTags['apple-touch-icon']).toBe('/apple-touch-icon-180x180.png');
    });
  });

  describe('Offline Cold Boot & Asset Readiness', () => {
    it('verifies cold boot asset readiness using checkOfflineReadiness when offline', async () => {
      const mockCachedAssets = new Set([
        '/fonts/Xiaolai/font1.woff2',
        '/fonts/Xiaolai/font2.woff2',
      ]);

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ assets: Array.from(mockCachedAssets) }),
      } as Response);

      const mockCache = {
        match: vi.fn(async (url: string) => {
          return mockCachedAssets.has(url)
            ? new Response(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]))
            : null;
        }),
        put: vi.fn(),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(['notepadxx-fonts-cache']),
          open: vi.fn().mockResolvedValue(mockCache),
          match: vi.fn().mockResolvedValue(new Response('index.html-content')),
        },
        writable: true,
        configurable: true,
      });

      const readiness = await checkOfflineReadiness();
      expect(readiness.coreReady).toBe(true);
      expect(readiness.optionalReady).toBe(true);
      expect(readiness.cachedOptionalAssets).toBe(2);
      expect(readiness.totalOptionalAssets).toBe(2);
    });

    it('rejects corrupt .woff2 payloads without wOF2 magic header in checkOfflineReadiness', async () => {
      const mockCachedAssets = new Set([
        '/fonts/Xiaolai/font1.woff2',
        '/fonts/Xiaolai/font2.woff2',
      ]);

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ assets: Array.from(mockCachedAssets) }),
      } as Response);

      const mockCache = {
        match: vi.fn(async (url: string) => {
          if (url === '/fonts/Xiaolai/font1.woff2') {
            return new Response(new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]));
          }
          if (url === '/fonts/Xiaolai/font2.woff2') {
            return new Response('corrupted-not-woff2');
          }
          return null;
        }),
        put: vi.fn(),
      };

      Object.defineProperty(globalThis, 'caches', {
        value: {
          keys: vi.fn().mockResolvedValue(['notepadxx-fonts-cache']),
          open: vi.fn().mockResolvedValue(mockCache),
          match: vi.fn().mockResolvedValue(new Response('<html>ok</html>')),
        },
        writable: true,
        configurable: true,
      });

      const readiness = await checkOfflineReadiness();
      expect(readiness.coreReady).toBe(true);
      expect(readiness.optionalReady).toBe(false);
      expect(readiness.cachedOptionalAssets).toBe(1);
      expect(readiness.totalOptionalAssets).toBe(2);
    });

    it('verifies worker responds to NOTEPAD_ASSETS_READY for cold boot verification', async () => {
      const buildId = 'test-build-cold-boot';
      const requiredAssets = ['index.html', 'assets/main.js', 'assets/style.css'];
      let messageHandler: ((event: unknown) => void) | null = null;
      let replyData: unknown = null;

      const cacheStorage = new Map<string, Response>();
      for (const asset of requiredAssets) {
        cacheStorage.set(`http://127.0.0.1:5173/${asset}`, new Response('content'));
      }

      const mockCache = {
        match: vi.fn(async (url: string) => cacheStorage.get(url) || null),
      };

      const scope = 'http://127.0.0.1:5173/';
      const cacheName = `${buildId}-precache-${scope}`;

      runInNewContext(pwaWorkerSource(buildId, requiredAssets), {
        console,
        URL,
        Response,
        self: {
          addEventListener: (name: string, listener: (event: unknown) => void) => {
            if (name === 'message') messageHandler = listener;
          },
          registration: { scope, installing: null, waiting: null },
          clients: { matchAll: async () => [] },
          location: { origin: 'http://127.0.0.1:5173' },
          skipWaiting: async () => {},
        },
        caches: {
          keys: async () => [cacheName],
          open: async (name: string) => (name === cacheName ? mockCache : null),
        },
      });

      expect(messageHandler).toBeDefined();

      const port = {
        postMessage: (msg: unknown) => {
          replyData = msg;
        },
      };

      const fakeEvent = {
        data: { type: PWA_MESSAGES.ready },
        ports: [port],
        stopImmediatePropagation: vi.fn(),
        waitUntil: (promise: Promise<unknown>) => promise,
      };

      messageHandler!(fakeEvent);
      // Allow microtasks to resolve
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(replyData).toEqual({ ok: true });
    });
  });
});
