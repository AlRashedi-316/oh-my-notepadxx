// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useEffect, useRef } from 'react';

const mockAppState: Record<string, unknown> = {
  zoom: { value: 1 },
  scrollX: 0,
  scrollY: 0,
  width: 900,
  height: 600,
  editingTextElement: null,
};

const mockApi = {
  updateScene: vi.fn(),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
  updateLibrary: vi.fn().mockResolvedValue(undefined),
  getAppState: vi.fn(() => mockAppState),
  getSceneElements: vi.fn().mockReturnValue([]),
};

let renderNativeHistoryButtons = false;
let nativeUndoInitiallyDisabled = true;
let nativeRedoInitiallyDisabled = true;
const nativeUndoClickSpy = vi.fn();
const nativeRedoClickSpy = vi.fn();

vi.mock('@excalidraw/excalidraw', () => ({
  useHandleLibrary: vi.fn(),
  convertToExcalidrawElements: (skeleton: Array<Record<string, unknown>>) => skeleton.map((s) => ({ ...s })),
  restoreElements: (elements: Array<Record<string, unknown>>) => elements.map((el) => ({ ...el })),
  exportToSvg: vi.fn().mockImplementation(async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    return svg;
  }),
  Excalidraw: (props: Record<string, unknown>) => {
    const bind = props.excalidrawAPI as ((a: unknown) => void) | undefined;
    const nativeUndoRef = useRef<HTMLButtonElement>(null);
    const nativeRedoRef = useRef<HTMLButtonElement>(null);
    useEffect(() => {
      bind?.(mockApi);
    }, [bind]);
    // Set initial disabled attributes imperatively on mount so parent re-renders
    // do not overwrite DOM attribute mutations triggered by tests.
    useEffect(() => {
      if (nativeUndoRef.current) nativeUndoRef.current.disabled = nativeUndoInitiallyDisabled;
      if (nativeRedoRef.current) nativeRedoRef.current.disabled = nativeRedoInitiallyDisabled;
    }, []);
    const topRight = (props.renderTopRightUI as (() => React.ReactNode) | undefined)?.();
    return (
      <div className="excalidraw-container" data-testid="fake-excalidraw-container">
        {topRight}
        {renderNativeHistoryButtons && (
          <div data-testid="native-history-controls">
            <button
              ref={nativeUndoRef}
              type="button"
              data-testid="button-undo"
              onClick={nativeUndoClickSpy}
            >
              Native Undo
            </button>
            <button
              ref={nativeRedoRef}
              type="button"
              data-testid="button-redo"
              onClick={nativeRedoClickSpy}
            >
              Native Redo
            </button>
          </div>
        )}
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
import { setLibraryStoreForTesting } from '../../src/lib/excalidraw-library';

describe('ExcalidrawWhiteboard toolbar Undo & Redo buttons', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(navigator, 'platform');

  const setPlatform = (platform: string) => {
    Object.defineProperty(navigator, 'platform', {
      value: platform,
      configurable: true,
    });
  };

  const renderBoard = (props: Partial<React.ComponentProps<typeof ExcalidrawWhiteboard>> = {}) =>
    flushSync(() =>
      root.render(
        <ExcalidrawWhiteboard fileId={1} content="" isMermaid={false} isStandalone theme="light" {...props} />
      )
    );

  beforeEach(() => {
    vi.clearAllMocks();
    renderNativeHistoryButtons = false;
    nativeUndoInitiallyDisabled = true;
    nativeRedoInitiallyDisabled = true;
    mockAppState.editingTextElement = null;
    setPlatform('Linux x86_64');
    setLibraryStoreForTesting({
      get: async () => undefined,
      put: async () => undefined,
    });
    window.matchMedia ??= ((q: string) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
    })) as never;
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => root.unmount());
    document.body.innerHTML = '';
    setLibraryStoreForTesting(null);
    if (originalPlatformDescriptor) {
      Object.defineProperty(navigator, 'platform', originalPlatformDescriptor);
    }
  });

  it('renders accessible Undo and Redo buttons with 2.75rem touch targets in standalone and converted diagram modes', () => {
    for (const props of [
      { isStandalone: true, isMermaid: false },
      { isStandalone: false, isMermaid: true },
    ]) {
      renderBoard(props);

      const group = container.querySelector('[role="group"][aria-label="Canvas history"]');
      expect(group).not.toBeNull();

      const undoBtn = container.querySelector('[data-testid="whiteboard-undo-btn"]') as HTMLButtonElement;
      const redoBtn = container.querySelector('[data-testid="whiteboard-redo-btn"]') as HTMLButtonElement;

      expect(undoBtn).not.toBeNull();
      expect(redoBtn).not.toBeNull();
      expect(undoBtn.getAttribute('aria-label')).toBe('Undo');
      expect(undoBtn.getAttribute('title')).toBe('Undo (Ctrl+Z)');
      expect(redoBtn.getAttribute('aria-label')).toBe('Redo');
      expect(redoBtn.getAttribute('title')).toBe('Redo (Ctrl+Shift+Z)');

      expect(undoBtn.className).toContain('min-h-[2.75rem]');
      expect(undoBtn.className).toContain('min-w-[2.75rem]');
      expect(undoBtn.className).toContain('touch-manipulation');
      expect(redoBtn.className).toContain('min-h-[2.75rem]');
      expect(redoBtn.className).toContain('min-w-[2.75rem]');
      expect(redoBtn.className).toContain('touch-manipulation');
    }
  });

  it('mirrors native button disabled state via MutationObserver and proxies clicks to native buttons', async () => {
    renderNativeHistoryButtons = true;
    nativeUndoInitiallyDisabled = true;
    nativeRedoInitiallyDisabled = true;

    renderBoard();

    const undoBtn = container.querySelector('[data-testid="whiteboard-undo-btn"]') as HTMLButtonElement;
    const redoBtn = container.querySelector('[data-testid="whiteboard-redo-btn"]') as HTMLButtonElement;
    const nativeUndo = container.querySelector('button[data-testid="button-undo"]') as HTMLButtonElement;
    const nativeRedo = container.querySelector('button[data-testid="button-redo"]') as HTMLButtonElement;

    const excalidrawEl = container.querySelector('.excalidraw-container') as HTMLElement;
    const keydownSpy = vi.fn();
    excalidrawEl.addEventListener('keydown', keydownSpy);

    expect(undoBtn.disabled).toBe(true);
    expect(redoBtn.disabled).toBe(true);

    // Enable native undo -> MutationObserver syncs toolbar button
    nativeUndo.disabled = false;
    await vi.waitFor(() => {
      expect(undoBtn.disabled).toBe(false);
    });
    expect(redoBtn.disabled).toBe(true);

    undoBtn.click();
    expect(nativeUndoClickSpy).toHaveBeenCalledTimes(1);
    expect(keydownSpy).not.toHaveBeenCalled();

    // Enable native redo and disable native undo -> mirrors both
    nativeUndo.disabled = true;
    nativeRedo.disabled = false;
    await vi.waitFor(() => {
      expect(undoBtn.disabled).toBe(true);
      expect(redoBtn.disabled).toBe(false);
    });

    redoBtn.click();
    expect(nativeRedoClickSpy).toHaveBeenCalledTimes(1);
    expect(keydownSpy).not.toHaveBeenCalled();
  });

  it('dispatches fallback keydown events on .excalidraw-container when native buttons are absent (Ctrl on non-Darwin, Cmd on Darwin)', () => {
    renderNativeHistoryButtons = false;
    renderBoard();

    const undoBtn = container.querySelector('[data-testid="whiteboard-undo-btn"]') as HTMLButtonElement;
    const redoBtn = container.querySelector('[data-testid="whiteboard-redo-btn"]') as HTMLButtonElement;
    const excalidrawEl = container.querySelector('.excalidraw-container') as HTMLElement;

    expect(undoBtn.disabled).toBe(false);
    expect(redoBtn.disabled).toBe(false);

    const events: KeyboardEvent[] = [];
    excalidrawEl.addEventListener('keydown', (e) => events.push(e as KeyboardEvent));

    // Non-Darwin (Ctrl+Z / Ctrl+Shift+Z)
    setPlatform('Linux x86_64');
    undoBtn.click();
    redoBtn.click();

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
    });
    expect(events[1]).toMatchObject({
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      metaKey: false,
      shiftKey: true,
    });

    // Darwin (Cmd+Z / Cmd+Shift+Z)
    setPlatform('MacIntel');
    undoBtn.click();
    redoBtn.click();

    expect(events).toHaveLength(4);
    expect(events[2]).toMatchObject({
      key: 'z',
      code: 'KeyZ',
      ctrlKey: false,
      metaKey: true,
      shiftKey: false,
    });
    expect(events[3]).toMatchObject({
      key: 'z',
      code: 'KeyZ',
      ctrlKey: false,
      metaKey: true,
      shiftKey: true,
    });
  });

  it('does not dispatch fallback keyboard events while editing text on canvas or when a textarea has focus', () => {
    renderNativeHistoryButtons = false;
    renderBoard();

    const undoBtn = container.querySelector('[data-testid="whiteboard-undo-btn"]') as HTMLButtonElement;
    const redoBtn = container.querySelector('[data-testid="whiteboard-redo-btn"]') as HTMLButtonElement;
    const excalidrawEl = container.querySelector('.excalidraw-container') as HTMLElement;

    const keydownSpy = vi.fn();
    excalidrawEl.addEventListener('keydown', keydownSpy);

    // 1. Active Excalidraw editingTextElement blocks history action
    mockAppState.editingTextElement = { id: 'text-1', type: 'text' };
    undoBtn.click();
    redoBtn.click();
    expect(keydownSpy).not.toHaveBeenCalled();

    // 2. Focused textarea blocks history action
    mockAppState.editingTextElement = null;
    const textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
    textarea.focus();
    expect(document.activeElement).toBe(textarea);

    undoBtn.click();
    redoBtn.click();
    expect(keydownSpy).not.toHaveBeenCalled();

    // 3. Blurring textarea re-enables dispatch
    textarea.blur();
    undoBtn.click();
    expect(keydownSpy).toHaveBeenCalledTimes(1);
  });
});
