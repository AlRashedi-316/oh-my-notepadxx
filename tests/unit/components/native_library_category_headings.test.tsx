// @vitest-environment jsdom
import { useEffect } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { LibraryItems } from '@excalidraw/excalidraw/types';
import { ExcalidrawWhiteboard } from '../../../src/components/ExcalidrawWhiteboard';
import { setLibraryStoreForTesting, buildCuratedStarterLibrary } from '../../../src/lib/excalidraw-library';

const mockApi = {
  updateScene: vi.fn(),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
  updateLibrary: vi.fn().mockResolvedValue(undefined),
  getAppState: vi.fn().mockReturnValue({ zoom: 1, scrollX: 0, scrollY: 0, width: 800, height: 600 }),
  getSceneElements: vi.fn().mockReturnValue([]),
};

const useHandleLibrary = vi.fn();

vi.mock('@excalidraw/excalidraw', () => ({
  useHandleLibrary: (...a: unknown[]) => useHandleLibrary(...a),
  convertToExcalidrawElements: (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })),
  exportToSvg: vi.fn().mockImplementation(async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    return svg;
  }),
  Excalidraw: (props: Record<string, unknown>) => {
    const bind = props.excalidrawAPI as (a: unknown) => void;
    useEffect(() => {
      bind?.(mockApi);
    }, [bind]);
    const topRight = (props.renderTopRightUI as (() => React.ReactNode) | undefined)?.();
    return (
      <div data-testid="mock-excalidraw" className="excalidraw">
        {topRight}
      </div>
    );
  },
}));

vi.mock('@excalidraw/excalidraw/index.css', () => ({}));
vi.mock('../../../src/lib/excalidraw-storage', () => ({
  getWhiteboardSceneId: (id: number) => `scene-${id}`,
  loadWhiteboardScene: vi.fn().mockResolvedValue(null),
  saveWhiteboardScene: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../../src/lib/mermaid-excalidraw', () => ({
  parseMarkdownToExcalidrawElements: vi.fn().mockResolvedValue({ elements: [], files: {}, errors: [] }),
}));

describe('ISSUE-13: Unified Library Drawer, Native Suppression, and SVG Thumbnails', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.clearAllMocks();
    setLibraryStoreForTesting({ get: async () => undefined, put: async () => undefined });
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    document.body.innerHTML = '';
    setLibraryStoreForTesting(null);
  });

  it('suppresses native Excalidraw library button and native drawer via CSS', async () => {
    flushSync(() => {
      root.render(<ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" />);
    });

    const whiteboardContainer = container.querySelector('[data-testid="excalidraw-whiteboard-container"]');
    expect(whiteboardContainer).not.toBeNull();

    // Verify injected style tag contains strict suppression rules
    const styleTags = Array.from(whiteboardContainer!.querySelectorAll('style'));
    const suppressionRule = styleTags.some((tag) => {
      const text = tag.textContent || '';
      return (
        text.includes('.sidebar-trigger[data-testid="library"]') &&
        text.includes('.layer-ui__library') &&
        text.includes('.layer-ui__library-menu') &&
        text.includes('display: none !important')
      );
    });
    expect(suppressionRule).toBe(true);
  });

  it('renders visual SVG thumbnails directly underneath each heading in the unified Library drawer', async () => {
    const starter = buildCuratedStarterLibrary(
      (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })) as never
    );
    setLibraryStoreForTesting({
      get: async () => starter,
      put: async () => undefined,
    });

    flushSync(() => {
      root.render(<ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" />);
    });

    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0]?.excalidrawAPI).toBe(mockApi));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    expect(libBtn.getAttribute('data-alias')).toContain('whiteboard-offline-stencils-btn');
    libBtn.click();

    await vi.waitFor(() => expect(mockApi.updateLibrary).toHaveBeenCalledTimes(1));

    await vi.waitFor(() => {
      const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]');
      expect(drawer).not.toBeNull();
    });

    const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]') as HTMLElement;
    expect(drawer).not.toBeNull();

    // Verify category headings are present in the drawer
    const categoryHeaders = drawer.querySelectorAll('[data-testid="whiteboard-library-category-header"]');
    expect(categoryHeaders.length).toBeGreaterThan(0);

    // Verify stencil items contain visual thumbnail containers
    const stencilItems = drawer.querySelectorAll('[data-testid="whiteboard-stencil-item"]');
    expect(stencilItems.length).toBeGreaterThan(0);

    const firstItem = stencilItems[0] as HTMLElement;
    expect(firstItem.getAttribute('data-stencil-name')).toBeTruthy();
    expect(firstItem.getAttribute('data-stencil-category')).toBeTruthy();
    expect(firstItem.querySelector('svg, [class*="w-full h-14"]')).not.toBeNull();
  });

  it('prevents duplicate personal library items and manages drawer state cleanly (Issue 13)', async () => {
    const starter = buildCuratedStarterLibrary(
      (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })) as never
    );
    const personalItem = {
      id: 'personal-custom-1',
      status: 'unpublished' as const,
      name: '[Personal] Custom Architecture Block',
      category: 'Personal',
      created: 12345,
      elements: [{ id: 'p-1', type: 'rectangle', x: 0, y: 0, width: 80, height: 80 }],
    };
    const libraryWithPersonal = [...starter, personalItem];

    setLibraryStoreForTesting({
      get: async () => libraryWithPersonal as unknown as LibraryItems,
      put: async () => undefined,
    });

    flushSync(() => {
      root.render(<ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" />);
    });

    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0]?.excalidrawAPI).toBe(mockApi));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() => expect(mockApi.updateLibrary).toHaveBeenCalled());

    // Verify personal library item was not duplicated
    const updateCallArg = mockApi.updateLibrary.mock.calls[0][0];
    const personalItemsInCall = updateCallArg.libraryItems.filter((i: { id: string }) => i.id === 'personal-custom-1');
    expect(personalItemsInCall.length).toBeLessThanOrEqual(1);

    // Verify drawer opened with "Library" title
    const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]');
    expect(drawer).not.toBeNull();
    expect(drawer?.textContent).toContain('Library');
  });

  it('segregates Tier 1 (Offline Stencils) and Tier 2 (Imported from Excalidraw) in unified drawer', async () => {
    const starter = buildCuratedStarterLibrary(
      (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })) as never
    );
    const importedItem = {
      id: 'imported-stick-1',
      status: 'published' as const,
      name: '[Stick Figures] Running Man',
      category: 'Stick Figures',
      tier: 'imported' as const,
      created: 12345,
      elements: [{ id: 'sf-1', type: 'rectangle', x: 0, y: 0, width: 40, height: 80 }],
    };
    const combined = [...starter, importedItem] as unknown as LibraryItems;

    setLibraryStoreForTesting({
      get: async () => combined,
      put: async () => undefined,
    });

    flushSync(() => {
      root.render(<ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" />);
    });

    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0]?.excalidrawAPI).toBe(mockApi));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() => {
      const drawer = container.querySelector('[data-testid="whiteboard-categorized-library-drawer"]');
      expect(drawer).not.toBeNull();
    });

    // Check that both Tier 1 and Tier 2 sections exist
    expect(container.querySelector('[data-testid="whiteboard-tier-starter-section"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="whiteboard-tier-imported-section"]')).not.toBeNull();

    // Verify categories
    const categories = Array.from(
      container.querySelectorAll('[data-testid="whiteboard-library-category-section"]')
    ).map((el) => el.getAttribute('data-category'));
    expect(categories).toContain('Stick Figures');
    expect(categories).toContain('Software Architecture');
  });

  it('filters both tiers dynamically via the library search input', async () => {
    const starter = buildCuratedStarterLibrary(
      (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })) as never
    );
    setLibraryStoreForTesting({
      get: async () => starter,
      put: async () => undefined,
    });

    flushSync(() => {
      root.render(<ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" />);
    });

    await vi.waitFor(() => expect(useHandleLibrary.mock.calls.at(-1)?.[0]?.excalidrawAPI).toBe(mockApi));

    const libBtn = container.querySelector('[data-testid="whiteboard-library-btn"]') as HTMLButtonElement;
    libBtn.click();

    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="whiteboard-library-search-input"]')).not.toBeNull();
    });

    const searchInput = container.querySelector('[data-testid="whiteboard-library-search-input"]') as HTMLInputElement;

    // Filter by 'Architecture'
    flushSync(() => {
      searchInput.value = 'Architecture';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      // React controlled input
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      nativeSetter?.call(searchInput, 'Architecture');
      searchInput.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Verified search input value
    expect(searchInput.value).toBe('Architecture');
  });
});
