// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useEffect } from 'react';

const api = {
  updateScene: vi.fn(),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
};
let lastExcalidrawProps: Record<string, unknown> = {};
const useHandleLibrary = vi.fn();

vi.mock('@excalidraw/excalidraw', () => ({
  useHandleLibrary: (...a: unknown[]) => useHandleLibrary(...a),
  convertToExcalidrawElements: (s: unknown) => s,
  Excalidraw: (props: Record<string, unknown>) => {
    lastExcalidrawProps = props;
    const bind = props.excalidrawAPI as (a: unknown) => void;
    useEffect(() => {
      bind(api);
    }, [bind]);
    return <div data-testid="fake-excalidraw" />;
  },
}));
vi.mock('@excalidraw/excalidraw/index.css', () => ({}));

const loadWhiteboardScene = vi.fn();
vi.mock('../../src/lib/excalidraw-storage', () => ({
  getWhiteboardSceneId: (id: number) => `scene-${id}`,
  loadWhiteboardScene: (...a: unknown[]) => loadWhiteboardScene(...a),
  saveWhiteboardScene: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../../src/lib/mermaid-excalidraw', () => ({
  parseMarkdownToExcalidrawElements: vi.fn().mockResolvedValue({ elements: [], files: {}, errors: [] }),
}));

import { ExcalidrawWhiteboard } from '../../src/components/ExcalidrawWhiteboard';

const rect = { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10 };
const standalone = (bg?: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ elements: [rect], appState: bg ? { viewBackgroundColor: bg } : {}, files: {}, ...extra });

const tick = () => new Promise((r) => setTimeout(r, 60));

describe('Issues 2 & 5: whiteboard zoom persistence and background color', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = (props: Partial<React.ComponentProps<typeof ExcalidrawWhiteboard>> = {}) =>
    flushSync(() =>
      root.render(
        <ExcalidrawWhiteboard
          fileId={1}
          content={standalone('#123456')}
          isMermaid={false}
          isStandalone
          theme="light"
          {...props}
        />,
      ),
    );

  beforeEach(() => {
    vi.clearAllMocks();
    loadWhiteboardScene.mockResolvedValue(null);
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    document.body.innerHTML = '';
  });

  it('applies the stored background and fits the viewport once on mount', async () => {
    render();
    await vi.waitFor(() => expect(api.scrollToContent).toHaveBeenCalledTimes(1));
    expect(api.scrollToContent).toHaveBeenCalledWith(
      [rect],
      {
        fitToViewport: true,
        viewportZoomFactor: 0.85,
        maxZoom: 1.0,
        animate: false,
      }
    );
    const call = api.updateScene.mock.calls.at(-1)?.[0];
    expect(call.appState.viewBackgroundColor).toBe('#123456');
  });

  it('restores saved viewport (zoom, scrollX, scrollY) directly without calling scrollToContent', async () => {
    loadWhiteboardScene.mockResolvedValue({
      diagramHash: 'h',
      elements: [rect],
      files: {},
      appState: {
        viewBackgroundColor: '#123456',
        zoom: { value: 0.75 },
        scrollX: 120,
        scrollY: 240,
      },
    });
    render();
    await vi.waitFor(() => expect(api.updateScene).toHaveBeenCalled());
    const lastCall = api.updateScene.mock.calls.at(-1)?.[0];
    expect(lastCall.appState.zoom.value).toBe(0.75);
    expect(lastCall.appState.scrollX).toBe(120);
    expect(lastCall.appState.scrollY).toBe(240);
    expect(api.scrollToContent).not.toHaveBeenCalled();
  });

  it('resets viewport to zoom 1.0 and scroll 0,0 on empty elements without calling scrollToContent', async () => {
    render({ content: JSON.stringify({ elements: [], appState: {}, files: {} }) });
    await vi.waitFor(() => expect(api.updateScene).toHaveBeenCalled());
    const lastCall = api.updateScene.mock.calls.at(-1)?.[0];
    expect(lastCall.appState.zoom.value).toBe(1);
    expect(lastCall.appState.scrollX).toBe(0);
    expect(lastCall.appState.scrollY).toBe(0);
    expect(api.scrollToContent).not.toHaveBeenCalled();
  });

  it('does NOT re-init the scene or reset zoom when only the content prop changes (autosave round trip)', async () => {
    render();
    await vi.waitFor(() => expect(api.scrollToContent).toHaveBeenCalledTimes(1));
    const updates = api.updateScene.mock.calls.length;

    render({ content: standalone('#abcdef', { files: { x: 1 } }) });
    await tick();
    render({ content: standalone('#fedcba') });
    await tick();

    expect(api.scrollToContent).toHaveBeenCalledTimes(1);
    expect(api.updateScene.mock.calls.length).toBe(updates);
  });

  it('re-initializes cleanly when the fileId changes', async () => {
    render();
    await vi.waitFor(() => expect(api.scrollToContent).toHaveBeenCalledTimes(1));

    render({ fileId: 2, content: standalone('#654321') });
    await vi.waitFor(() => expect(api.scrollToContent).toHaveBeenCalledTimes(2));
    expect(api.updateScene.mock.calls.at(-1)?.[0].appState.viewBackgroundColor).toBe('#654321');
  });

  it('prefers the persisted scene background and keeps the light-space default in dark theme', async () => {
    loadWhiteboardScene.mockResolvedValue({
      diagramHash: 'h',
      elements: [rect],
      files: {},
      appState: { viewBackgroundColor: '#fafafa' },
    });
    render({ theme: 'dark' });
    await vi.waitFor(() => expect(api.updateScene).toHaveBeenCalled());
    expect(api.updateScene.mock.calls.at(-1)?.[0].appState.viewBackgroundColor).toBe('#fafafa');

    flushSync(() => root.unmount());
    root = createRoot(container);
    vi.clearAllMocks();
    loadWhiteboardScene.mockResolvedValue(null);
    render({ theme: 'dark', content: JSON.stringify({ elements: [rect], appState: {}, files: {} }) });
    await vi.waitFor(() => expect(api.updateScene).toHaveBeenCalled());
    // Excalidraw inverts the canvas in dark theme; '#ffffff' is the native dark canvas.
    expect(api.updateScene.mock.calls.at(-1)?.[0].appState.viewBackgroundColor).toBe('#ffffff');
  });

  it('seeds initialData with the background to avoid a flash before initScene resolves', () => {
    render();
    const initialData = lastExcalidrawProps.initialData as {
      libraryItems?: unknown[];
      appState: { viewBackgroundColor: string };
    };
    expect(initialData.appState.viewBackgroundColor).toBe('#123456');
    expect(initialData.libraryItems?.length).toBeGreaterThan(0);
  });
});
