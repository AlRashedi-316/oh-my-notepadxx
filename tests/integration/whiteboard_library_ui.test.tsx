// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useEffect } from 'react';

const api = {
  updateScene: vi.fn(),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
  updateLibrary: vi.fn().mockResolvedValue(undefined),
  getAppState: vi.fn().mockReturnValue({
    zoom: { value: 1.5 },
    scrollX: -150,
    scrollY: 200,
    width: 900,
    height: 600,
  }),
  getSceneElements: vi.fn().mockReturnValue([]),
};
let lastExcalidrawProps: Record<string, unknown> = {};
const useHandleLibrary = vi.fn();

vi.mock('@excalidraw/excalidraw', () => ({
  useHandleLibrary: (...a: unknown[]) => useHandleLibrary(...a),
  convertToExcalidrawElements: (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })),
  restoreElements: (elements: Array<Record<string, unknown>>) => elements.map((el) => ({ ...el })),
  exportToSvg: vi.fn().mockImplementation(async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    return svg;
  }),
  Excalidraw: (props: Record<string, unknown>) => {
    lastExcalidrawProps = props;
    const bind = props.excalidrawAPI as (a: unknown) => void;
    useEffect(() => { bind(api); }, [bind]);
    const topRight = (props.renderTopRightUI as (() => React.ReactNode) | undefined)?.();
    return (
      <div data-testid="fake-excalidraw">
        {topRight}
        <label className="sidebar-trigger__label-element" data-testid="native-library-trigger">
          <input type="checkbox" className="default-sidebar-trigger" aria-label="Library" />
        </label>
        <a data-testid="browse-libraries" href="https://libraries.excalidraw.com/?target=x">Browse libraries</a>
        <a data-testid="other-link" href="https://example.com/">Other</a>
      </div>
    );
  },
}));
vi.mock('@excalidraw/excalidraw/index.css', () => ({}));
vi.mock('../../src/lib/excalidraw-storage', () => ({
  getWhiteboardSceneId: (id: number) => `scene-${id}`,
  loadWhiteboardScene: vi.fn().mockResolvedValue(null),
  saveWhiteboardScene: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/lib/mermaid-excalidraw', () => ({
  parseMarkdownToExcalidrawElements: vi.fn().mockResolvedValue({ elements: [], files: {}, errors: [] }),
}));

import { ExcalidrawWhiteboard } from '../../src/components/ExcalidrawWhiteboard';
import * as offlineManager from '../../src/lib/offline-manager';
import {
  excalidrawLibraryAdapter,
  setLibraryStoreForTesting,
  computeViewportCenterScene,
  computeElementsBoundingBox,
  TARGET_WINDOW_NAME,
  loadExcalidrawLibrary,
  isProtectedLibraryItem,
  setExpectedMarketplaceToken,
  normalizeCommunityLibraryUrl,
} from '../../src/lib/excalidraw-library';

describe('Issues 3 & 4: whiteboard library wiring, unified library drawer, and viewport centering', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const render = (props: Partial<React.ComponentProps<typeof ExcalidrawWhiteboard>> = {}) =>
    flushSync(() => root.render(
      <ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" {...props} />,
    ));
  const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });

  let testStoreItems: unknown[] | undefined = undefined;
  let testStoreFavorites: string[] = [];
  let testStoreHiddenStarters: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    testStoreItems = undefined;
    testStoreFavorites = [];
    testStoreHiddenStarters = [];
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    setExpectedMarketplaceToken(null);
    setLibraryStoreForTesting({
      get: async () => testStoreItems as never,
      put: async (items) => { testStoreItems = items as never; },
      getFavorites: async () => testStoreFavorites,
      putFavorites: async (ids) => { testStoreFavorites = ids; },
      getHiddenStarters: async () => testStoreHiddenStarters,
      putHiddenStarters: async (ids) => { testStoreHiddenStarters = ids; },
    });
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    window.confirm = () => true;
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    window.location.hash = '';
    setOnline(true);
  });
  afterEach(() => {
    flushSync(() => root.unmount());
    document.body.innerHTML = '';
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    setExpectedMarketplaceToken(null);
    setOnline(true);
    setLibraryStoreForTesting(null);
    window.location.hash = '';
  });

  it('passes libraryReturnUrl (origin + path, no hash) and persists via useHandleLibrary for standalone boards', async () => {
    render();
    expect(lastExcalidrawProps.libraryReturnUrl).toBe(`${window.location.origin}${window.location.pathname}`);
    await vi.waitFor(() => {
      const last = useHandleLibrary.mock.calls.at(-1)?.[0];
      expect(last.excalidrawAPI).toBe(api);
      expect(last.adapter).toBe(excalidrawLibraryAdapter);
    });
    expect(window.name).toBe(TARGET_WINDOW_NAME);
  });

  it('seeds initialData.libraryItems with curated starter stencils on mount', () => {
    render();
    const initialData = lastExcalidrawProps.initialData as { libraryItems?: unknown[] };
    expect(initialData.libraryItems).toBeDefined();
    expect(initialData.libraryItems!.length).toBeGreaterThan(5);
  });

  it('ensures target=notepadxx_window in marketplace URL parameters when clicked online', () => {
    render();
    const online = new MouseEvent('click', { bubbles: true, cancelable: true });
    const link = container.querySelector('[data-testid="browse-libraries"]') as HTMLAnchorElement;
    link.dispatchEvent(online);
    expect(link.getAttribute('target')).toBe('_excalidraw_libraries');
    const href = link.getAttribute('href') || '';
    const url = new URL(href);
    expect(url.searchParams.get('target')).toBe(TARGET_WINDOW_NAME);
    expect(url.searchParams.get('theme')).toBe('light');
  });

  it('does not let converted (non-standalone) diagrams process library redirects', () => {
    render({ isStandalone: false, isMermaid: true });
    expect(useHandleLibrary.mock.calls.every(([o]) => o.excalidrawAPI === null)).toBe(true);
  });

  it('shows an offline notice instead of navigating to the marketplace, and offers offline stencils', async () => {
    render();
    setOnline(false);
    const link = container.querySelector('[data-testid="browse-libraries"]') as HTMLAnchorElement;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(container.querySelector('[data-testid="whiteboard-library-offline-notice"]')).not.toBeNull());
    expect(container.textContent).toMatch(/needs internet access/i);
    (container.querySelector('[data-testid="whiteboard-library-offline-notice"] button') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(api.updateLibrary).toHaveBeenCalledTimes(1));
    const arg = api.updateLibrary.mock.calls[0][0];
    expect(arg.merge).toBe(true);
    expect(arg.libraryItems.length).toBeGreaterThan(5);
  });

  it('lets the marketplace link through when online and never blocks other links', () => {
    render();
    const online = new MouseEvent('click', { bubbles: true, cancelable: true });
    let reachedDocument = false;
    const observe = (e: Event) => { reachedDocument = !e.defaultPrevented; e.preventDefault(); };
    document.addEventListener('click', observe);
    container.querySelector('[data-testid="browse-libraries"]')!.dispatchEvent(online);
    document.removeEventListener('click', observe);
    expect(reachedDocument).toBe(true);
    setOnline(false);
    const other = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.addEventListener('click', observe);
    container.querySelector('[data-testid="other-link"]')!.dispatchEvent(other);
    document.removeEventListener('click', observe);
    expect(reachedDocument).toBe(true);
    expect(container.querySelector('[data-testid="whiteboard-library-offline-notice"]')).toBeNull();
  });

  it('the top-right "Library" button installs the curated library without network and opens the Categorized Library Drawer (Issues 12 & 13)', async () => {
    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

    // Verify both data-testid="whiteboard-library-btn" and data-alias="whiteboard-offline-stencils-btn"
    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    expect(libBtn).not.toBeNull();
    expect(libBtn.getAttribute('data-alias')).toContain('whiteboard-offline-stencils-btn');
    expect(libBtn.textContent).toContain('Library');
    expect(libBtn.getAttribute('aria-expanded')).toBe('false');

    // Also query via data-alias alias selector
    const aliasBtn = container.querySelector('[data-alias*="whiteboard-offline-stencils-btn"]') as HTMLButtonElement;
    expect(aliasBtn).toBe(libBtn);

    libBtn.click();
    await vi.waitFor(() => expect(api.updateLibrary).toHaveBeenCalledTimes(1));
    expect(api.updateScene).toHaveBeenCalledWith(expect.objectContaining({ appState: { openSidebar: null } }));

    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
    );

    expect(libBtn.getAttribute('aria-expanded')).toBe('true');
    expect(libBtn.className).toContain('bg-primary');

    const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]');
    expect(drawer).not.toBeNull();
    const drawerText = drawer?.textContent || '';
    expect(drawerText).toContain('Library');
    expect(drawerText).toContain('Offline Stencils (Built-in)');
    expect(drawerText).toContain('Imported from Excalidraw');
    expect(drawerText).toContain('Software Architecture');
    expect(drawerText).not.toContain('AWS');
    expect(drawerText).toContain('Flowchart');
    expect(drawerText).toContain('Database');
    expect(drawerText).toContain('UI Wireframe');

    // Verify drawer header action buttons: Browse, Import, Close, and Search filter
    expect(drawer?.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).not.toBeNull();
    expect(drawer?.querySelector('[data-testid="whiteboard-import-excalidrawlib-btn"]')).not.toBeNull();
    expect(drawer?.querySelector('[data-testid="whiteboard-close-category-drawer-btn"]')).not.toBeNull();
    expect(drawer?.querySelector('[data-testid="whiteboard-library-search-input"]')).not.toBeNull();

    // Verify native sidebar suppression styles are injected
    const styleTags = Array.from(container.querySelectorAll('style'));
    const suppressionRule = styleTags.some((tag) =>
      tag.textContent?.includes('.sidebar-trigger[data-testid="library"]') &&
      tag.textContent?.includes('.layer-ui__library') &&
      tag.textContent?.includes('display: none !important')
    );
    expect(suppressionRule).toBe(true);

    // Clicking again toggles the drawer closed
    libBtn.click();
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).toBeNull()
    );
    expect(libBtn.getAttribute('aria-expanded')).toBe('false');
  });

  it('centers inserted stencils in current scene viewport, auto-selects them, and keeps drawer open', async () => {
    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
    );

    // Find and click the first stencil item in the drawer
    const stencilBtn = container.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLButtonElement;
    expect(stencilBtn).not.toBeNull();

    api.updateScene.mockClear();
    stencilBtn.click();

    expect(api.updateScene).toHaveBeenCalledTimes(1);
    const updateCallArg = api.updateScene.mock.calls[0][0];
    const insertedElements = updateCallArg.elements;
    expect(insertedElements.length).toBeGreaterThan(0);

    // Verify viewport center calculation:
    // appState has zoom: 1.5, scrollX: -150, scrollY: 200, width: 900, height: 600
    // Expected center:
    // X = (900/2) / 1.5 - (-150) = 300 + 150 = 450
    // Y = (600/2) / 1.5 - 200 = 200 - 200 = 0
    const expectedCenter = computeViewportCenterScene(api.getAppState());
    expect(expectedCenter).toEqual({ x: 450, y: 0 });

    // The bounding box center of inserted elements should match expectedCenter + offsetStep
    const bbox = computeElementsBoundingBox(insertedElements);
    const centerInsertedX = bbox.minX + bbox.width / 2;
    const centerInsertedY = bbox.minY + bbox.height / 2;
    // offsetStep is 20 for first insertion
    expect(centerInsertedX).toBeCloseTo(expectedCenter.x + 20, 0);
    expect(centerInsertedY).toBeCloseTo(expectedCenter.y + 20, 0);

    // Verify auto-selection: appState.selectedElementIds must contain the newly inserted elements
    const selectedIds = updateCallArg.appState?.selectedElementIds;
    expect(selectedIds).toBeDefined();
    for (const el of insertedElements) {
      expect(selectedIds[el.id]).toBe(true);
    }

    // Verify drawer remains open after insertion for rapid sequential placement
    expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull();
  });

  it('handles Browse Libraries in drawer header when online vs offline', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).not.toBeNull()
    );

    const browseBtn = container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLButtonElement;

    // Online click -> opens window with TARGET_WINDOW_NAME
    browseBtn.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    const [openedUrl, windowTarget] = openSpy.mock.calls[0];
    expect(windowTarget).toBe('_excalidraw_libraries');
    const parsedUrl = new URL(openedUrl as string);
    expect(parsedUrl.searchParams.get('target')).toBe(TARGET_WINDOW_NAME);
    expect(parsedUrl.searchParams.get('token')).toBeTruthy();
    expect(parsedUrl.searchParams.get('theme')).toBe('light');

    // Offline click -> displays offline notice
    setOnline(false);
    browseBtn.click();
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-library-offline-notice"]')).not.toBeNull()
    );

    openSpy.mockRestore();
  });

  it('includes theme=dark when clicking Browse Marketplace from a dark theme', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    render({ theme: 'dark' });
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).not.toBeNull()
    );

    const browseBtn = container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLButtonElement;
    browseBtn.click();

    expect(openSpy).toHaveBeenCalled();
    const [openedUrl] = openSpy.mock.calls.at(-1)!;
    const parsedUrl = new URL(openedUrl as string);
    expect(parsedUrl.searchParams.get('theme')).toBe('dark');
    expect(parsedUrl.searchParams.get('target')).toBe(TARGET_WINDOW_NAME);

    // Also verify anchor links clicked in dark theme update searchParams with theme=dark
    const link = container.querySelector('[data-testid="browse-libraries"]') as HTMLAnchorElement;
    if (link) {
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const linkUrl = new URL(link.getAttribute('href') || '');
      expect(linkUrl.searchParams.get('theme')).toBe('dark');
    }

    openSpy.mockRestore();
  });

  it('renders stencil loading skeletons before or during RoughJS SVG generation', async () => {
    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));
    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
    );

    // Stencil items should be present, and either skeletons or svgs are rendered
    const stencilItems = container.querySelectorAll('[data-testid="whiteboard-stencil-item"]');
    expect(stencilItems.length).toBeGreaterThan(0);
    // At least one stencil item contains a skeleton or rendered SVG
    const hasSkeletonsOrSvgs =
      container.querySelectorAll('[data-testid="stencil-skeleton"]').length > 0 ||
      container.querySelectorAll('[data-testid="whiteboard-stencil-item"] svg').length > 0;
    expect(hasSkeletonsOrSvgs).toBe(true);
  });

  it('handles #addLibrary= redirection by scrubbing hash and importing into drawer', async () => {
    const fakeJson = JSON.stringify({
      library: [
        [{ id: 'stick-1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
      ],
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => fakeJson,
    } as Response);

    setExpectedMarketplaceToken('tok_test');
    window.location.hash = '#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fstick-figures.excalidrawlib&token=tok_test';

    render();

    // Verify hash scrubbing
    await vi.waitFor(() => {
      expect(window.location.hash).toBe('');
    });

    // Verify drawer opened automatically with imported pack
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull();
    });

    fetchSpy.mockRestore();
  });

  it('refuses #addLibrary= redirection when browse token is missing or mismatched', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({ library: [] }),
    } as Response);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // 1. Missing token
    window.location.hash = '#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fstick-figures.excalidrawlib';
    render();
    await vi.waitFor(() => {
      expect(window.location.hash).toBe('');
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Mismatched token
    setExpectedMarketplaceToken('expected_tok_123');
    window.location.hash = '#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fstick-figures.excalidrawlib&token=wrong_tok';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => {
      expect(window.location.hash).toBe('');
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('clicking Browse Libraries binds the issued token so matching #addLibrary= return succeeds', async () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const fakeJson = JSON.stringify({
      library: [
        [{ id: 'bound-1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
      ],
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      text: async () => fakeJson,
    } as Response);

    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();
    await vi.waitFor(() =>
      expect(container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).not.toBeNull()
    );

    const browseBtn = container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLButtonElement;
    browseBtn.click();

    expect(openSpy).toHaveBeenCalledTimes(1);
    const [openedUrl] = openSpy.mock.calls[0];
    const issuedToken = new URL(openedUrl as string).searchParams.get('token');
    expect(issuedToken).toBeTruthy();

    window.location.hash = `#addLibrary=https%3A%2F%2Flibraries.excalidraw.com%2Flibraries%2Fstick-figures.excalidrawlib&token=${issuedToken}`;
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/stick-figures.excalidrawlib',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    fetchSpy.mockRestore();
    openSpy.mockRestore();
  });

  it('validateLibraryUrl rejects non-official .excalidraw.com and .githubusercontent.com subdomains', async () => {
    render();
    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0]).toBeDefined());
    const { validateLibraryUrl } = useHandleLibrary.mock.calls.at(-1)![0] as {
      validateLibraryUrl: (url: string) => boolean;
    };

    expect(validateLibraryUrl('https://libraries.excalidraw.com/libraries/test.excalidrawlib')).toBe(true);
    expect(validateLibraryUrl('https://evil.excalidraw.com/libraries/test.excalidrawlib')).toBe(false);
    expect(validateLibraryUrl('https://raw.githubusercontent.com/user/repo/main/test.excalidrawlib')).toBe(false);
    expect(validateLibraryUrl('https://gist.githubusercontent.com/user/123/raw/test.excalidrawlib')).toBe(false);
    expect(normalizeCommunityLibraryUrl('https://evil.excalidraw.com/libraries/test.excalidrawlib')).toBeNull();
  });

  describe('ISSUE-14: Excalidraw Library UI Parity, Mouse Freeze Fix, and Marketplace Polish', () => {
    it('[EXCAL-LIB-01] suppresses native Excalidraw library trigger and drawer at CSS and container level', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      // Check style tags for comprehensive selector suppression
      const styleTags = Array.from(container.querySelectorAll('style'));
      const foundComprehensiveRule = styleTags.some((tag) => {
        const text = tag.textContent || '';
        return (
          text.includes('.sidebar-trigger__label-element') &&
          text.includes('.default-sidebar-trigger') &&
          text.includes('.default-sidebar') &&
          text.includes('display: none !important')
        );
      });
      expect(foundComprehensiveRule).toBe(true);

      api.updateScene.mockClear();

      // Check container click capture intercepting any native sidebar triggers
      const nativeTrigger = container.querySelector('[data-testid="native-library-trigger"]') as HTMLElement;
      expect(nativeTrigger).not.toBeNull();
      nativeTrigger.click();

      // Should ensure openSidebar is null on api
      expect(api.updateScene).toHaveBeenCalledWith(
        expect.objectContaining({
          appState: expect.objectContaining({ openSidebar: null }),
        })
      );
    });

    it('[EXCAL-LIB-02] applies custom brand violet accent to Browse button and provides inline empty state action', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      const browseBtn = container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLElement;
      expect(browseBtn).not.toBeNull();
      // Verifies custom brand violet styling (#6965db)
      expect(browseBtn.className).toContain('bg-[#6965db]');
      expect(browseBtn.textContent).toContain('Browse Marketplace');
      expect(browseBtn.getAttribute('title')).toBe(
        'Open official Excalidraw Marketplace to browse and install community stencil libraries'
      );
      expect(browseBtn.getAttribute('aria-label')).toBe('Browse Marketplace');

      const importBtn = container.querySelector('[data-testid="whiteboard-import-excalidrawlib-btn"]') as HTMLElement;
      expect(importBtn).not.toBeNull();
      // Verifies import button is secondary
      expect(importBtn.className).not.toContain('bg-[#6965db]');

      // Verifies inline Browse Community Marketplace button in empty imported tier
      const emptyState = container.querySelector('[data-testid="whiteboard-imported-empty-state"]');
      expect(emptyState).not.toBeNull();
      const inlineBrowseBtn = emptyState?.querySelector('button');
      expect(inlineBrowseBtn?.textContent).toContain('Browse Community Marketplace');
      expect(inlineBrowseBtn?.className).toContain('bg-[#6965db]');
    });

    it('[EXCAL-LIB-03] displays immediate visual loading banner when browsing marketplace or importing', async () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).not.toBeNull()
      );

      const browseBtn = container.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLButtonElement;
      browseBtn.click();

      // Immediately shows loading banner and spinner
      await vi.waitFor(() => {
        const banner = container.querySelector('[data-testid="whiteboard-library-loading-banner"]');
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toContain('Opening Excalidraw Libraries marketplace');
      });

      openSpy.mockRestore();
    });

    it('[EXCAL-LIB-04] inserts stencil with unlocked elements, resets activeTool to selection, and restores focus', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull()
      );

      const stencilBtn = container.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLButtonElement;
      api.updateScene.mockClear();
      stencilBtn.click();

      expect(api.updateScene).toHaveBeenCalled();
      const lastCall = api.updateScene.mock.calls[api.updateScene.mock.calls.length - 1][0];

      // Elements must all be unlocked
      const insertedElements = lastCall.elements;
      expect(insertedElements.length).toBeGreaterThan(0);
      insertedElements.forEach((el: { locked?: boolean; isDeleted?: boolean; angle?: number }) => {
        expect(el.locked).toBe(false);
        expect(el.isDeleted).toBe(false);
        expect(typeof el.angle).toBe('number');
        expect(isNaN(el.angle as number)).toBe(false);
      });

      // activeTool must be reset to selection tool
      expect(lastCall.appState.activeTool).toEqual(
        expect.objectContaining({ type: 'selection' })
      );
    });

    it('footer displays "100% Offline • Click or drag stencil to insert"', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]');
      expect(drawer?.textContent).toContain('100% Offline • Click or drag stencil to insert');
    });

    it('collapsing a starter category does not collapse an imported category with the same name', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      // Open drawer
      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // Import a community library with the same category name "Software Architecture"
      const fileInput = container.querySelector('[data-testid="whiteboard-import-excalidrawlib-input"]') as HTMLInputElement;
      const fakeJson = JSON.stringify({
        libraryItems: [
          {
            id: 'imported-arch-1',
            name: '[Software Architecture] Custom Router',
            elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 60 }],
          },
        ],
      });
      const file = new File([fakeJson], 'software-architecture.json', { type: 'application/json' });
      (file as unknown as { text?: () => Promise<string> }).text = async () => fakeJson;
      Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));

      // Wait until the imported tier renders the imported "Software Architecture" category
      await vi.waitFor(() => {
        const importedSection = container.querySelector('[data-testid="whiteboard-tier-imported-section"]');
        expect(importedSection?.querySelector('[data-category="Software Architecture"]')).not.toBeNull();
      });

      const starterSection = container.querySelector('[data-testid="whiteboard-tier-starter-section"]');
      const importedSection = container.querySelector('[data-testid="whiteboard-tier-imported-section"]');

      const starterCategoryEl = starterSection?.querySelector('[data-category="Software Architecture"]');
      const importedCategoryEl = importedSection?.querySelector('[data-category="Software Architecture"]');

      expect(starterCategoryEl).not.toBeNull();
      expect(importedCategoryEl).not.toBeNull();

      // Initially both categories have their stencil items visible
      expect(starterCategoryEl?.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull();
      expect(importedCategoryEl?.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull();

      // Click to collapse the STARTER "Software Architecture" header
      const starterHeaderBtn = starterCategoryEl?.querySelector('[data-testid="whiteboard-library-category-header"]') as HTMLButtonElement;
      starterHeaderBtn.click();

      // The starter category is now collapsed (no stencil items visible)
      await vi.waitFor(() => {
        expect(starterCategoryEl?.querySelector('[data-testid="whiteboard-stencil-item"]')).toBeNull();
      });

      // The imported category MUST remain open and its stencil items MUST still be visible
      expect(importedCategoryEl?.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull();
    });

    it('stencil buttons are draggable={true} and populate dataTransfer payload on dragstart', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull()
      );

      const stencilBtn = container.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLButtonElement;
      expect(stencilBtn.getAttribute('draggable')).toBe('true');

      const storage: Record<string, string> = {};
      const dataTransfer = {
        setData: vi.fn((format: string, data: string) => { storage[format] = data; }),
        getData: vi.fn((format: string) => storage[format] || ''),
        types: [] as string[],
        effectAllowed: '',
        dropEffect: '',
      };

      const dragStartEvent = new Event('dragstart', { bubbles: true, cancelable: true });
      Object.defineProperty(dragStartEvent, 'dataTransfer', { value: dataTransfer, configurable: true });

      stencilBtn.dispatchEvent(dragStartEvent);

      expect(dataTransfer.setData).toHaveBeenCalledWith(
        'application/vnd.notepadxx.stencil+json',
        expect.any(String)
      );
      expect(dataTransfer.setData).toHaveBeenCalledWith('text/plain', expect.any(String));
      expect(dataTransfer.effectAllowed).toBe('copy');

      const parsedPayload = JSON.parse(storage['application/vnd.notepadxx.stencil+json']);
      expect(parsedPayload).toBeDefined();
      expect(Array.isArray(parsedPayload.elements)).toBe(true);
    });

    it('canvas container accepts drop events and inserts stencils at drop scene coordinates', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const whiteboardContainer = container.querySelector(
        '[data-testid="excalidraw-whiteboard-container"]'
      ) as HTMLDivElement;
      expect(whiteboardContainer).not.toBeNull();

      // Mock getBoundingClientRect on container: left=0, top=0
      vi.spyOn(whiteboardContainer, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        right: 900,
        bottom: 600,
        width: 900,
        height: 600,
        x: 0,
        y: 0,
        toJSON: () => {},
      });

      const sampleStencil = {
        id: 'dragged-stencil',
        name: 'Dragged Stencil',
        elements: [
          { id: 'drag-el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 60 },
        ],
      };
      const jsonPayload = JSON.stringify(sampleStencil);

      const dataTransfer = {
        types: ['application/vnd.notepadxx.stencil+json', 'text/plain'],
        getData: vi.fn((type: string) => (type === 'application/vnd.notepadxx.stencil+json' ? jsonPayload : '')),
        setData: vi.fn(),
        dropEffect: '',
        effectAllowed: 'copy',
      };

      // 1. Verify dragover sets dropEffect to copy and prevents default
      const dragOverEvent = new Event('dragover', { bubbles: true, cancelable: true });
      Object.defineProperty(dragOverEvent, 'dataTransfer', { value: dataTransfer, configurable: true });
      whiteboardContainer.dispatchEvent(dragOverEvent);
      expect(dragOverEvent.defaultPrevented).toBe(true);
      expect(dataTransfer.dropEffect).toBe('copy');

      // 2. Dispatch drop at clientX: 450, clientY: 300
      api.updateScene.mockClear();
      const dropEvent = new Event('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(dropEvent, 'dataTransfer', { value: dataTransfer, configurable: true });
      Object.defineProperty(dropEvent, 'clientX', { value: 450, configurable: true });
      Object.defineProperty(dropEvent, 'clientY', { value: 300, configurable: true });

      whiteboardContainer.dispatchEvent(dropEvent);
      expect(dropEvent.defaultPrevented).toBe(true);

      // Verify updateScene called with inserted elements
      expect(api.updateScene).toHaveBeenCalledTimes(1);
      const updateCallArg = api.updateScene.mock.calls[0][0];
      const insertedElements = updateCallArg.elements;
      expect(insertedElements.length).toBeGreaterThan(0);

      // appState has zoom: 1.5, scrollX: -150, scrollY: 200
      // Expected drop scene coordinates:
      // sceneX = 450 / 1.5 - (-150) = 300 + 150 = 450
      // sceneY = 300 / 1.5 - 200 = 200 - 200 = 0
      // Bounding box center should match (450, 0)
      const bbox = computeElementsBoundingBox(insertedElements);
      const centerX = bbox.minX + bbox.width / 2;
      const centerY = bbox.minY + bbox.height / 2;
      expect(centerX).toBeCloseTo(450, 0);
      expect(centerY).toBeCloseTo(0, 0);

      // Elements are selected and activeTool is reset to selection
      expect(updateCallArg.appState.activeTool).toEqual(
        expect.objectContaining({ type: 'selection' })
      );
      for (const el of insertedElements) {
        expect(updateCallArg.appState.selectedElementIds[el.id]).toBe(true);
      }
    });
  });

  describe('Chunk 5.3: Library Drawer UI & Interaction Updates', () => {
    it('toggles favorites on and off and updates the Favorites section reactively', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // Initially no favorites section
      expect(container.querySelector('[data-testid="whiteboard-tier-favorites-section"]')).toBeNull();

      // Find first stencil item and its favorite button
      const firstStencil = container.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLElement;
      expect(firstStencil).not.toBeNull();
      const favBtn = firstStencil.querySelector('[data-testid="whiteboard-favorite-stencil-btn"]') as HTMLButtonElement;
      expect(favBtn).not.toBeNull();
      expect(favBtn.getAttribute('aria-label')).toBe('Add to favorites');

      // Click favorite button
      favBtn.click();

      // Favorites section appears with the item
      await vi.waitFor(() => {
        expect(container.querySelector('[data-testid="whiteboard-tier-favorites-section"]')).not.toBeNull();
      });

      const favSection = container.querySelector('[data-testid="whiteboard-tier-favorites-section"]') as HTMLElement;
      expect(favSection.textContent).toContain('Favorites');
      expect(favSection.querySelector('[data-testid="whiteboard-stencil-item"]')).not.toBeNull();
      expect(favBtn.getAttribute('aria-label')).toBe('Remove from favorites');

      // Un-favorite by clicking the star button on the card inside Favorites
      const favCard = favSection.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLElement;
      const unfavBtn = favCard.querySelector('[data-testid="whiteboard-favorite-stencil-btn"]') as HTMLButtonElement;
      expect(unfavBtn.getAttribute('aria-label')).toBe('Remove from favorites');
      unfavBtn.click();

      // Favorites section is removed immediately
      await vi.waitFor(() => {
        expect(container.querySelector('[data-testid="whiteboard-tier-favorites-section"]')).toBeNull();
      });

      // Item in its original starter category remains and is now un-favorited
      expect(firstStencil.isConnected).toBe(true);
      expect(firstStencil.querySelector('[data-testid="whiteboard-favorite-stencil-btn"]')?.getAttribute('aria-label')).toBe('Add to favorites');
    });

    it('shows inline notice when trying to save stencil without selection, and saves selected canvas elements into custom category', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // 1. Click Save Selection button when no elements are selected
      api.getAppState.mockReturnValue({
        zoom: { value: 1.5 },
        scrollX: 0,
        scrollY: 0,
        width: 800,
        height: 600,
        selectedElementIds: {},
      });
      api.getSceneElements.mockReturnValue([]);

      const saveBtn = container.querySelector('[data-testid="whiteboard-save-stencil-btn"]') as HTMLButtonElement;
      expect(saveBtn).not.toBeNull();
      saveBtn.click();

      // Inline notice is shown
      await vi.waitFor(() => {
        const notice = container.querySelector('[data-testid="whiteboard-save-stencil-notice"]');
        expect(notice).not.toBeNull();
        expect(notice?.textContent).toContain('Select elements on canvas to save as a custom stencil');
      });
      expect(container.querySelector('[data-testid="whiteboard-save-stencil-form"]')).toBeNull();

      // 2. Mock selected elements on canvas
      api.getAppState.mockReturnValue({
        zoom: { value: 1.5 },
        scrollX: 0,
        scrollY: 0,
        width: 800,
        height: 600,
        selectedElementIds: { 'custom-node-1': true },
      });
      api.getSceneElements.mockReturnValue([
        { id: 'custom-node-1', type: 'rectangle', x: 20, y: 30, width: 120, height: 80, isDeleted: false },
      ]);

      // Click Save Selection again
      saveBtn.click();

      // Form opens and notice is dismissed
      await vi.waitFor(() => {
        expect(container.querySelector('[data-testid="whiteboard-save-stencil-form"]')).not.toBeNull();
      });
      expect(container.querySelector('[data-testid="whiteboard-save-stencil-notice"]')).toBeNull();

      const nameInput = container.querySelector('[data-testid="whiteboard-save-stencil-name-input"]') as HTMLInputElement;
      const categoryInput = container.querySelector('[data-testid="whiteboard-save-stencil-category-input"]') as HTMLInputElement;
      const submitBtn = container.querySelector('[data-testid="whiteboard-save-stencil-submit-btn"]') as HTMLButtonElement;

      // Submit is disabled while name is empty
      expect(submitBtn.disabled).toBe(true);

      // Enter name and custom category
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      nativeInputValueSetter?.call(nameInput, 'Cloud Cluster Architecture');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));

      nativeInputValueSetter?.call(categoryInput, 'Infrastructure');
      categoryInput.dispatchEvent(new Event('input', { bubbles: true }));

      expect(submitBtn.disabled).toBe(false);
      submitBtn.click();

      // Form closes and the stencil is saved and displayed in the drawer
      await vi.waitFor(() => {
        expect(container.querySelector('[data-testid="whiteboard-save-stencil-form"]')).toBeNull();
        const customCategory = container.querySelector('[data-category="Infrastructure"]');
        expect(customCategory).not.toBeNull();
        expect(customCategory?.textContent).toContain('Cloud Cluster Architecture');
      });

      // Verify excalidraw updateLibrary was called
      expect(api.updateLibrary).toHaveBeenCalledWith(
        expect.objectContaining({
          libraryItems: expect.arrayContaining([
            expect.objectContaining({
              name: expect.stringContaining('Cloud Cluster Architecture'),
              category: 'Infrastructure',
            }),
          ]),
          merge: false,
        })
      );
    });

    it('custom stencils and built-in starter stencils can be removed from personal library and favorites', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // 1. Verify starter stencils HAVE a remove-from-library button, and starter category header has a remove category button
      const starterSection = container.querySelector('[data-testid="whiteboard-tier-starter-section"]') as HTMLElement;
      const starterItem = starterSection.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLElement;
      const starterDeleteBtn = starterItem.querySelector('[data-testid="whiteboard-delete-stencil-btn"]') as HTMLElement;
      expect(starterDeleteBtn).not.toBeNull();
      expect(starterDeleteBtn.getAttribute('aria-label')).toBe('Remove from personal library');

      const starterCategoryHeader = starterSection.querySelector('[data-testid="whiteboard-library-category-section"]');
      const starterCatRemoveBtn = starterCategoryHeader?.querySelector('[data-testid="whiteboard-remove-category-btn"]');
      expect(starterCatRemoveBtn).not.toBeNull();
      expect(starterCatRemoveBtn?.getAttribute('aria-label')).toBe('Remove category Software Architecture');

      // Deleting a starter stencil opens confirmation modal and confirms removal
      const stencilName = starterItem.getAttribute('data-stencil-name');
      const deleteStarterBtn = starterItem.querySelector('[data-testid="whiteboard-delete-stencil-btn"]') as HTMLButtonElement;
      deleteStarterBtn.click();
      const starterReactProps = (deleteStarterBtn as unknown as Record<string, unknown>)[
        Object.keys(deleteStarterBtn).find((k) => k.startsWith('__reactProps')) || ''
      ] as { onClick?: (e: unknown) => void } | undefined;
      starterReactProps?.onClick?.({ stopPropagation() {} });

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });
      const confirmDialog = document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]') as HTMLElement;
      expect(confirmDialog.textContent).toContain('Are you sure you want to delete this? This action cannot be undone.');
      expect(confirmDialog.textContent).toContain("You can restore default stencils anytime using the 'Restore Default Stencils' button.");

      const confirmBtn = confirmDialog.querySelector('[data-testid="whiteboard-delete-confirm-btn"]') as HTMLButtonElement;
      confirmBtn.click();

      await vi.waitFor(() => {
        expect(container.querySelector(`[data-stencil-name="${stencilName}"]`)).toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]')).not.toBeNull();
      });

      // Clicking Restore Default Stencils restores the stencil
      const restoreBtn = container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]') as HTMLButtonElement;
      restoreBtn.click();
      await vi.waitFor(() => {
        expect(container.querySelector(`[data-stencil-name="${stencilName}"]`)).not.toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]')).toBeNull();
      });

      // 2. Import custom stencils to imported tier
      const fileInput = container.querySelector('[data-testid="whiteboard-import-excalidrawlib-input"]') as HTMLInputElement;
      const fakeJson = JSON.stringify({
        libraryItems: [
          {
            id: 'custom-to-delete-1',
            name: '[Deletable] Temp Gateway',
            category: 'Deletable',
            elements: [{ id: 'del-1', type: 'rectangle', x: 0, y: 0, width: 80, height: 60 }],
          },
          {
            id: 'custom-to-delete-2',
            name: '[Deletable] Second Gateway',
            category: 'Deletable',
            elements: [{ id: 'del-2', type: 'ellipse', x: 10, y: 10, width: 70, height: 70 }],
          },
        ],
      });
      const file = new File([fakeJson], 'temp-gateway.json', { type: 'application/json' });
      (file as unknown as { text?: () => Promise<string> }).text = async () => fakeJson;
      Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));

      await vi.waitFor(() => {
        expect(container.querySelector('[data-category="Deletable"]')).not.toBeNull();
      });

      const importedCategory = container.querySelector('[data-category="Deletable"]') as HTMLElement;
      const customItem = importedCategory.querySelector('[data-stencil-name="Temp Gateway"]') as HTMLElement;
      expect(customItem).not.toBeNull();

      // Favorite the custom item
      const favBtn = customItem.querySelector('[data-testid="whiteboard-favorite-stencil-btn"]') as HTMLButtonElement;
      favBtn.click();
      await vi.waitFor(() => {
        expect(container.querySelector('[data-testid="whiteboard-tier-favorites-section"]')).not.toBeNull();
      });

      // Custom item HAS a delete button
      const deleteBtn = customItem.querySelector('[data-testid="whiteboard-delete-stencil-btn"]') as HTMLButtonElement;
      expect(deleteBtn).not.toBeNull();
      expect(deleteBtn.getAttribute('aria-label')).toBe('Delete stencil');

      // Click delete button -> opens modal -> confirm
      deleteBtn.click();
      const deleteReactProps = (deleteBtn as unknown as Record<string, unknown>)[
        Object.keys(deleteBtn).find((k) => k.startsWith('__reactProps')) || ''
      ] as { onClick?: (e: unknown) => void } | undefined;
      deleteReactProps?.onClick?.({ stopPropagation() {} });

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });
      (document.querySelector('[data-testid="whiteboard-delete-confirm-btn"]') as HTMLButtonElement).click();

      // Custom item is removed from drawer and favorites, but category remains because Second Gateway exists
      await vi.waitFor(() => {
        expect(container.querySelector('[data-stencil-name="Temp Gateway"]')).toBeNull();
        expect(container.querySelector('[data-stencil-name="Second Gateway"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-tier-favorites-section"]')).toBeNull();
      });

      // Category header has remove category button
      const activeImportedCategory = container.querySelector('[data-category="Deletable"]') as HTMLElement;
      const categoryRemoveBtn = activeImportedCategory?.querySelector('[data-testid="whiteboard-remove-category-btn"]') as HTMLButtonElement;
      expect(categoryRemoveBtn).not.toBeNull();

      categoryRemoveBtn.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });
      (document.querySelector('[data-testid="whiteboard-delete-confirm-btn"]') as HTMLButtonElement).click();

      await vi.waitFor(() => {
        expect(container.querySelector('[data-category="Deletable"]')).toBeNull();
      });
    });

    it('removes imported category directly via remove category button down to 0 items and displays empty state', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      // Open drawer ([data-testid="whiteboard-library-btn"])
      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // Import stencil pack with 2 items in category [Community Stencils]
      const fileInput = container.querySelector('[data-testid="whiteboard-import-excalidrawlib-input"]') as HTMLInputElement;
      const fakeJson = JSON.stringify({
        libraryItems: [
          {
            id: 'comm-stencil-1',
            name: 'Item One',
            category: '[Community Stencils]',
            elements: [{ id: 'comm-1', type: 'rectangle', x: 0, y: 0, width: 80, height: 60 }],
          },
          {
            id: 'comm-stencil-2',
            name: '[Community Stencils] Item Two',
            elements: [{ id: 'comm-2', type: 'ellipse', x: 10, y: 10, width: 50, height: 50 }],
          },
        ],
      });
      const file = new File([fakeJson], '[Community Stencils].excalidrawlib', { type: 'application/json' });
      Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));

      // Verify imported category header ([data-category="Community Stencils"]) is visible and empty state is absent
      await vi.waitFor(() => {
        expect(container.querySelector('[data-category="Community Stencils"]')).not.toBeNull();
      });
      expect(container.querySelector('[data-testid="whiteboard-imported-empty-state"]')).toBeNull();

      // Click [data-testid="whiteboard-remove-category-btn"] on the category header
      const importedCategory = container.querySelector('[data-category="Community Stencils"]') as HTMLElement;
      expect(importedCategory).not.toBeNull();
      const removeCategoryBtn = importedCategory.querySelector('[data-testid="whiteboard-remove-category-btn"]') as HTMLButtonElement;
      expect(removeCategoryBtn).not.toBeNull();

      removeCategoryBtn.click();

      // Click Delete button in confirmation modal
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });
      (document.querySelector('[data-testid="whiteboard-delete-confirm-btn"]') as HTMLButtonElement).click();

      // Verify with vi.waitFor that category is gone from DOM, empty state is rendered, total badge in imported section is 0, and backing library has 0 imported items
      await vi.waitFor(async () => {
        expect(container.querySelector('[data-category="Community Stencils"]')).toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-imported-empty-state"]')).not.toBeNull();
        const importedSection = container.querySelector('[data-testid="whiteboard-tier-imported-section"]');
        const countBadge = importedSection?.querySelector('span.rounded-full');
        expect(countBadge?.textContent?.trim()).toBe('0');
        const backingLibrary = await loadExcalidrawLibrary();
        const importedItems = backingLibrary.filter((item) => !isProtectedLibraryItem(item));
        expect(importedItems).toHaveLength(0);
      });
    });

    it('deletes a starter category via the confirmation modal, hides all its stencils, and restores them', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      const starterSection = container.querySelector('[data-testid="whiteboard-tier-starter-section"]') as HTMLElement;
      expect(starterSection).not.toBeNull();

      // Find Software Architecture category
      const archCategory = starterSection.querySelector('[data-category="Software Architecture"]') as HTMLElement;
      expect(archCategory).not.toBeNull();

      const removeCategoryBtn = archCategory.querySelector('[data-testid="whiteboard-remove-category-btn"]') as HTMLButtonElement;
      expect(removeCategoryBtn).not.toBeNull();

      // Click remove category -> modal opens
      removeCategoryBtn.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });

      const confirmDialog = document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]') as HTMLElement;
      expect(confirmDialog.textContent).toContain('Software Architecture');
      expect(confirmDialog.textContent).toContain("You can restore default stencils anytime using the 'Restore Default Stencils' button.");

      // Test Cancel button first
      const cancelBtn = confirmDialog.querySelector('[data-testid="whiteboard-delete-cancel-btn"]') as HTMLButtonElement;
      cancelBtn.click();

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).toBeNull();
        expect(starterSection.querySelector('[data-category="Software Architecture"]')).not.toBeNull();
      });

      // Click remove category again and confirm
      removeCategoryBtn.click();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="whiteboard-delete-confirm-dialog"]')).not.toBeNull();
      });
      const confirmDeleteBtn = document.querySelector('[data-testid="whiteboard-delete-confirm-btn"]') as HTMLButtonElement;
      confirmDeleteBtn.click();

      // Category is gone and restore button is visible
      await vi.waitFor(() => {
        expect(starterSection.querySelector('[data-category="Software Architecture"]')).toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]')).not.toBeNull();
      });

      // Click Restore Default Stencils
      const restoreBtn = container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]') as HTMLButtonElement;
      restoreBtn.click();

      // Category is restored
      await vi.waitFor(() => {
        expect(starterSection.querySelector('[data-category="Software Architecture"]')).not.toBeNull();
        expect(container.querySelector('[data-testid="whiteboard-restore-default-stencils-btn"]')).toBeNull();
      });
    });

    it('toggles library drawer open and closed using Alt+L shortcut', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).toBeNull();

      // Press Alt+L to open drawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', altKey: true, bubbles: true }));

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      // Press Alt+L again to close drawer
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', altKey: true, bubbles: true }));

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).toBeNull()
      );
    });

    it('supports selecting and deselecting stencils via click and Escape key', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      const firstStencil = container.querySelector('[data-testid="whiteboard-stencil-item"]') as HTMLElement;
      expect(firstStencil).not.toBeNull();

      // Initially not selected
      expect(firstStencil.getAttribute('data-selected')).toBeNull();

      // Click once: selected
      firstStencil.click();
      await vi.waitFor(() => {
        expect(firstStencil.getAttribute('data-selected')).toBe('true');
        expect(firstStencil.className).toContain('ring-[#6965db]');
      });

      // Click again: deselected
      firstStencil.click();
      await vi.waitFor(() => {
        expect(firstStencil.getAttribute('data-selected')).toBeNull();
      });

      // Click once more: selected
      firstStencil.click();
      await vi.waitFor(() => {
        expect(firstStencil.getAttribute('data-selected')).toBe('true');
      });

      // Press Escape: deselected
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await vi.waitFor(() => {
        expect(firstStencil.getAttribute('data-selected')).toBeNull();
      });
    });

    it('exports library to .excalidrawlib file when clicking Export Library button', async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

      const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
      libBtn.click();

      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );

      let createdBlob: Blob | null = null;
      let downloadedFilename = '';
      const createObjectURLMock = vi.fn((blob: Blob) => {
        createdBlob = blob;
        return 'blob:http://localhost/test';
      });
      const revokeObjectURLMock = vi.fn();
      window.URL.createObjectURL = createObjectURLMock;
      window.URL.revokeObjectURL = revokeObjectURLMock;
      globalThis.URL.createObjectURL = createObjectURLMock;
      globalThis.URL.revokeObjectURL = revokeObjectURLMock;
      URL.createObjectURL = createObjectURLMock;
      URL.revokeObjectURL = revokeObjectURLMock;

      const origAppend = document.body.appendChild.bind(document.body);
      const appendSpy = vi.spyOn(document.body, 'appendChild').mockImplementation((node: Node) => {
        if ((node as HTMLElement).tagName === 'A') {
          const a = node as HTMLAnchorElement;
          a.click = () => {
            downloadedFilename = a.download;
          };
        }
        return origAppend(node);
      });

      const exportBtn = container.querySelector('[data-testid="whiteboard-export-library-btn"]') as HTMLButtonElement;
      expect(exportBtn).not.toBeNull();
      const reactPropsKey = Object.keys(exportBtn).find((k) => k.startsWith('__reactProps'));
      const reactProps = reactPropsKey ? (exportBtn as unknown as Record<string, unknown>)[reactPropsKey] : null;
      if (typeof (reactProps as { onClick?: () => void })?.onClick === 'function') {
        (reactProps as { onClick: () => void }).onClick();
      } else {
        exportBtn.click();
      }

      await vi.waitFor(() => {
        expect(downloadedFilename).toBe('notepadxx-library.excalidrawlib');
        expect(createObjectURLMock).toHaveBeenCalled();
        expect(createdBlob).not.toBeNull();
      });

      appendSpy.mockRestore();
    });
  });

  describe('Offline diagram-engines diagnostics and locale-packs langCode wiring', () => {
    const changeSelect = (selectEl: HTMLSelectElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
      setter?.call(selectEl, value);
      selectEl.dispatchEvent(new Event('change', { bubbles: true }));
    };

    it('surfaces accessible recovery alert when downloadPackage("diagram-engines") fails', async () => {
      const onOpenOfflineCache = vi.fn();
      const isCachedSpy = vi.spyOn(offlineManager, 'isPackageCached').mockResolvedValue(false);
      const downloadSpy = vi
        .spyOn(offlineManager, 'downloadPackage')
        .mockRejectedValueOnce(new Error('HTTP 503 downloading diagram-engines'));
      const markSpy = vi.spyOn(offlineManager, 'markAssetStateError');

      try {
        render({ onOpenOfflineCache });
        await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));

        const browseBtn = container.querySelector('[data-testid="browse-libraries"]') as HTMLAnchorElement;
        setOnline(false);
        browseBtn.click();

        await vi.waitFor(() =>
          expect(container.querySelector('[data-testid="whiteboard-cache-diagram-engines-btn"]')).not.toBeNull()
        );

        setOnline(true);
        const cacheBtn = container.querySelector('[data-testid="whiteboard-cache-diagram-engines-btn"]') as HTMLButtonElement;
        cacheBtn.click();

        await vi.waitFor(() => {
          expect(downloadSpy).toHaveBeenCalledWith('diagram-engines');
          const alert = container.querySelector('[data-testid="whiteboard-diagnostic-alert"]');
          expect(alert).not.toBeNull();
          expect(alert?.getAttribute('role')).toBe('alert');
          expect(alert?.textContent).toContain('Diagram Engines');
        });
        expect(markSpy).toHaveBeenCalled();

        const openCacheBtn = container.querySelector('[data-testid="whiteboard-diagnostic-open-cache-btn"]') as HTMLButtonElement;
        openCacheBtn.click();
        expect(onOpenOfflineCache).toHaveBeenCalledTimes(1);
      } finally {
        isCachedSpy.mockRestore();
        downloadSpy.mockRestore();
        markSpy.mockRestore();
      }
    });

    it('passes persisted langCode to Excalidraw and updates localStorage on online switch', async () => {
      const fetchCatSpy = vi.spyOn(offlineManager, 'fetchOptionalAssetCategory').mockResolvedValue([]);
      try {
        render();
        await vi.waitFor(() => expect(lastExcalidrawProps.langCode).toBe('en'));

        const select = container.querySelector('[data-testid="whiteboard-locale-select"]') as HTMLSelectElement;
        expect(select).not.toBeNull();
        expect(select.getAttribute('aria-label')).toBe('Canvas language');

        changeSelect(select, 'ja-JP');

        await vi.waitFor(() => {
          expect(lastExcalidrawProps.langCode).toBe('ja-JP');
          expect(localStorage.getItem('notepadxx-excalidraw-lang')).toBe('ja-JP');
        });
      } finally {
        fetchCatSpy.mockRestore();
      }
    });

    it('guards offline switch to uncached locale-packs, shows recovery alert, and falls back to en', async () => {
      const fetchCatSpy = vi.spyOn(offlineManager, 'fetchOptionalAssetCategory').mockResolvedValue([]);
      const inspectSpy = vi.spyOn(offlineManager, 'inspectAssetGroup').mockResolvedValue({
        id: 'locale-packs',
        state: 'not-installed',
        installedCount: 0,
        corruptedCount: 0,
        missingUrls: ['/assets/fr-FR-123.js'],
        corruptedUrls: [],
        reason: 'Language Packs are not cached offline.',
      });
      const onOpenOfflineCache = vi.fn();

      try {
        setOnline(false);
        render({ onOpenOfflineCache });
        await vi.waitFor(() => expect(lastExcalidrawProps.langCode).toBe('en'));

        const select = container.querySelector('[data-testid="whiteboard-locale-select"]') as HTMLSelectElement;
        changeSelect(select, 'fr-FR');

        await vi.waitFor(() => {
          const alert = container.querySelector('[data-testid="whiteboard-locale-alert"]');
          expect(alert).not.toBeNull();
          expect(alert?.getAttribute('role')).toBe('alert');
          expect(alert?.textContent).toContain('Language pack unavailable offline');
          expect(lastExcalidrawProps.langCode).toBe('en');
        });

        const openCacheBtn = container.querySelector('[data-testid="whiteboard-diagnostic-open-cache-btn"]') as HTMLButtonElement;
        openCacheBtn.click();
        expect(onOpenOfflineCache).toHaveBeenCalledTimes(1);
      } finally {
        fetchCatSpy.mockRestore();
        inspectSpy.mockRestore();
      }
    });

    it('detects corrupted cached locale chunk offline, falls back to en, and repairs when Repair is clicked', async () => {
      const fetchCatSpy = vi
        .spyOn(offlineManager, 'fetchOptionalAssetCategory')
        .mockResolvedValue(['/assets/de-DE-abc123.js']);
      const fakeCache = {
        match: vi.fn().mockImplementation(async () => new Response('<html>corrupt</html>', { status: 200 })),
      };
      const origCaches = globalThis.caches;
      vi.stubGlobal('caches', {
        open: vi.fn().mockResolvedValue(fakeCache),
        match: vi.fn().mockImplementation(async () => new Response('<html>corrupt</html>', { status: 200 })),
      });
      const validateSpy = vi
        .spyOn(offlineManager, 'validateCachedResponse')
        .mockResolvedValueOnce({ valid: false, state: 'corrupted', reason: 'HTML fallback cached for de-DE.' })
        .mockResolvedValue({ valid: true, state: 'installed' });
      const repairSpy = vi
        .spyOn(offlineManager, 'repairOfflineAssets')
        .mockResolvedValue({ purgedEntries: 1, deletedCaches: [] });
      const markSpy = vi.spyOn(offlineManager, 'markAssetStateError');

      try {
        setOnline(false);
        render();
        await vi.waitFor(() => expect(lastExcalidrawProps.langCode).toBe('en'));

        const select = container.querySelector('[data-testid="whiteboard-locale-select"]') as HTMLSelectElement;
        changeSelect(select, 'de-DE');

        await vi.waitFor(() => {
          const alert = container.querySelector('[data-testid="whiteboard-locale-alert"]');
          expect(alert?.textContent).toContain('Language pack cache error');
          expect(alert?.textContent).toContain('HTML fallback cached for de-DE.');
          expect(lastExcalidrawProps.langCode).toBe('en');
        });
        expect(markSpy).toHaveBeenCalledWith('locale-packs', 'corrupted', 'HTML fallback cached for de-DE.');

        const repairBtn = container.querySelector('[data-testid="whiteboard-diagnostic-repair-btn"]') as HTMLButtonElement;
        expect(repairBtn).not.toBeNull();
        repairBtn.click();

        await vi.waitFor(() => {
          expect(repairSpy).toHaveBeenCalledTimes(1);
        });
      } finally {
        fetchCatSpy.mockRestore();
        validateSpy.mockRestore();
        repairSpy.mockRestore();
        markSpy.mockRestore();
        vi.stubGlobal('caches', origCaches);
      }
    });
  });

  describe('Library drawer close button, live library refresh, and MCP theme consistency', () => {
    const openDrawer = async () => {
      render();
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));
      (container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement).click();
      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );
    };

    it('renders a visible Close Library X button in Row 1, with Marketplace/Import in a separate wrapping row', async () => {
      await openDrawer();
      const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]') as HTMLElement;
      const closeBtn = drawer.querySelector('[data-testid="whiteboard-close-category-drawer-btn"]') as HTMLButtonElement;
      expect(closeBtn.getAttribute('aria-label')).toBe('Close Library');
      expect(closeBtn.getAttribute('title')).toBe('Close Library (Alt+L)');
      expect(closeBtn.className).toContain('shrink-0');

      const row1 = closeBtn.parentElement as HTMLElement;
      expect(row1.textContent).toContain('Library');
      expect(row1.querySelector('[data-testid="whiteboard-browse-libraries-btn"]')).toBeNull();
      expect(row1.querySelector('[data-testid="whiteboard-import-excalidrawlib-btn"]')).toBeNull();

      const browse = drawer.querySelector('[data-testid="whiteboard-browse-libraries-btn"]') as HTMLElement;
      const row2 = browse.parentElement as HTMLElement;
      expect(row2.className).toContain('flex-wrap');
      expect(row2.querySelector('[data-testid="whiteboard-import-excalidrawlib-btn"]')).not.toBeNull();
      expect(row2.querySelector('[data-testid="whiteboard-close-category-drawer-btn"]')).toBeNull();
    });

    it('closes the drawer from the Row 1 X button and re-opens it from the Library button', async () => {
      await openDrawer();
      (container.querySelector('[data-testid="whiteboard-close-category-drawer-btn"]') as HTMLButtonElement).click();
      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).toBeNull()
      );
      (container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement).click();
      await vi.waitFor(() =>
        expect(container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]')).not.toBeNull()
      );
    });

    it("reloads library items and syncs Excalidraw when 'notepadxx:library-updated' fires", async () => {
      await openDrawer();
      api.updateLibrary.mockClear();
      testStoreItems = [
        {
          id: 'installed-pack-item-1',
          status: 'published',
          created: 1,
          name: 'Installed Pack Stencil',
          elements: [
            {
              id: 'pack-rect-1',
              type: 'rectangle',
              x: 0,
              y: 0,
              width: 50,
              height: 50,
              isDeleted: false,
              version: 1,
              versionNonce: 1,
              seed: 1,
            },
          ],
        },
      ];
      window.dispatchEvent(new CustomEvent('notepadxx:library-updated'));
      await vi.waitFor(() => {
        const calls = api.updateLibrary.mock.calls.map((c) => c[0] as { libraryItems: Array<{ id: string }> });
        expect(calls.some((c) => c.libraryItems.some((i) => i.id === 'installed-pack-item-1'))).toBe(true);
      });
    });

    it('stops listening for library updates after unmount', async () => {
      await openDrawer();
      flushSync(() => root.unmount());
      api.updateLibrary.mockClear();
      testStoreItems = [{ id: 'late-item', status: 'published', created: 1, elements: [{ id: 'x', type: 'rectangle' }] }];
      window.dispatchEvent(new CustomEvent('notepadxx:library-updated'));
      await new Promise((r) => setTimeout(r, 20));
      expect(api.updateLibrary).not.toHaveBeenCalled();
      root = createRoot(container);
    });

    it("keeps the user's dark theme when an MCP scene with a stale light/dark theme syncs in", async () => {
      const scene = (theme: string, bg: string, version: number) =>
        JSON.stringify({
          elements: [
            { id: 'a', type: 'rectangle', x: 0, y: 0, width: 80, height: 40, strokeColor: '#d4d4d8', version },
          ],
          appState: { theme, viewBackgroundColor: bg },
          files: {},
        });
      render({ theme: 'dark', content: scene('light', '#ffffff', 1), externalSyncVersion: 1 });
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));
      await new Promise((r) => setTimeout(r, 20));
      api.updateScene.mockClear();

      render({ theme: 'dark', content: scene('dark', '#1e1e1e', 2), externalSyncVersion: 2 });
      await vi.waitFor(() => {
        const withElements = api.updateScene.mock.calls
          .map((c) => c[0] as { elements?: unknown[]; appState?: Record<string, unknown> })
          .filter((c) => Array.isArray(c.elements) && c.elements.length > 0);
        expect(withElements.length).toBeGreaterThan(0);
        const appState = withElements.at(-1)!.appState!;
        expect(appState.theme).toBe('dark');
        expect(appState.viewBackgroundColor).toBe('#ffffff');
      });
      const themes = api.updateScene.mock.calls
        .map((c) => (c[0] as { appState?: { theme?: string } }).appState?.theme)
        .filter((t) => t !== undefined);
      expect(themes.every((t) => t === 'dark')).toBe(true);
    });

    it('pushes the active theme to Excalidraw when the app theme changes', async () => {
      render({ theme: 'light' });
      await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0].excalidrawAPI).toBe(api));
      api.updateScene.mockClear();
      render({ theme: 'dark' });
      await vi.waitFor(() =>
        expect(api.updateScene).toHaveBeenCalledWith(expect.objectContaining({ appState: { theme: 'dark' } }))
      );
    });
  });
});
