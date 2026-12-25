// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useEffect } from 'react';

const api = {
  updateScene: vi.fn(),
  scrollToContent: vi.fn(),
  addFiles: vi.fn(),
  getAppState: vi.fn(() => ({
    zoom: { value: 1 },
    scrollX: 0,
    scrollY: 0,
    viewBackgroundColor: '#ffffff',
  })),
  getSceneElements: vi.fn(() => []),
  setActiveTool: vi.fn(),
};

let lastExcalidrawProps: Record<string, unknown> = {};
const useHandleLibrary = vi.fn();

vi.mock('@excalidraw/excalidraw', () => ({
  useHandleLibrary: (...a: unknown[]) => useHandleLibrary(...a),
  convertToExcalidrawElements: (s: unknown) => s,
  exportToSvg: vi.fn(),
  Excalidraw: (props: Record<string, unknown>) => {
    lastExcalidrawProps = props;
    const bind = props.excalidrawAPI as (a: unknown) => void;
    useEffect(() => {
      bind?.(api);
    }, [bind]);
    return <div data-testid="fake-excalidraw" />;
  },
}));
vi.mock('@excalidraw/excalidraw/index.css', () => ({}));

const storedScenes = new Map<string, unknown>();
vi.mock('../../src/lib/excalidraw-storage', () => ({
  getWhiteboardSceneId: (id: number) => `file-${id}`,
  loadWhiteboardScene: vi.fn(async (id: string) => storedScenes.get(id) || null),
  saveWhiteboardScene: vi.fn(async (record: { id: string; fileId: number; elements: unknown[] }) => {
    storedScenes.set(record.id, record);
  }),
}));

vi.mock('../../src/lib/mermaid-excalidraw', () => ({
  parseMarkdownToExcalidrawElements: vi.fn().mockResolvedValue({ elements: [], files: {}, errors: [] }),
}));

import { ExcalidrawWhiteboard } from '../../src/components/ExcalidrawWhiteboard';
import { saveWhiteboardScene, loadWhiteboardScene } from '../../src/lib/excalidraw-storage';

const initialRect = { id: 'r1', type: 'rectangle', x: 10, y: 10, width: 100, height: 50 };
const editedRect = { id: 'r1', type: 'rectangle', x: 99, y: 99, width: 100, height: 50 };

const standaloneDoc = (elements: unknown[] = [initialRect]) =>
  JSON.stringify({ elements, appState: { viewBackgroundColor: '#ffffff' }, files: {} });

describe('BUG-01 & BUG-02: Whiteboard Unmount Autosave & Drag-and-Drop Handling', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    storedScenes.clear();
    lastExcalidrawProps = {};
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      flushSync(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
  });

  describe('BUG-01: Unmount Autosave & Data Loss Prevention', () => {
    it('flushes pending debounced edits immediately upon unmount without waiting 500ms', async () => {
      const onChangeContent = vi.fn();

      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={1}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
            onChangeContent={onChangeContent}
          />
        );
      });

      // Simulate a user edit on the canvas (triggers debounced handleCanvasChange)
      const onCanvasChange = lastExcalidrawProps.onChange as (
        elements: unknown[],
        appState: Record<string, unknown>,
        files: Record<string, unknown>
      ) => void;
      expect(onCanvasChange).toBeDefined();

      onCanvasChange(
        [editedRect],
        { zoom: { value: 1 }, scrollX: 0, scrollY: 0, viewBackgroundColor: '#ffffff' },
        {}
      );

      // Verify saveWhiteboardScene has NOT yet been called (debouncing 500ms)
      expect(saveWhiteboardScene).not.toHaveBeenCalled();

      // Rapidly unmount component BEFORE 500ms elapses
      flushSync(() => {
        root?.unmount();
        root = null;
      });

      // Verification 1: saveWhiteboardScene was flushed immediately on unmount
      expect(saveWhiteboardScene).toHaveBeenCalledTimes(1);
      expect(saveWhiteboardScene).toHaveBeenCalledWith(
        expect.objectContaining({
          fileId: 1,
          elements: [editedRect],
        })
      );

      // Verification 2: onChangeContent notified synchronously
      expect(onChangeContent).toHaveBeenCalledTimes(1);
      const serialized = JSON.parse(onChangeContent.mock.calls[0][0]);
      expect(serialized.elements).toEqual([editedRect]);

      // Verification 3: Reopening tab reloads the flushed edits from storage
      const loaded = await loadWhiteboardScene('file-1');
      expect(loaded).toBeDefined();
      expect(loaded?.elements).toEqual([editedRect]);
    });

    it('flushes pending edits when switching fileId rapidly', async () => {
      const onChangeContent = vi.fn();

      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={1}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
            onChangeContent={onChangeContent}
          />
        );
      });

      const onCanvasChange = lastExcalidrawProps.onChange as (
        elements: unknown[],
        appState: Record<string, unknown>,
        files: Record<string, unknown>
      ) => void;

      onCanvasChange(
        [editedRect],
        { zoom: { value: 1 }, scrollX: 0, scrollY: 0, viewBackgroundColor: '#ffffff' },
        {}
      );

      expect(saveWhiteboardScene).not.toHaveBeenCalled();

      // Rapidly switch fileId to 2
      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={2}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
            onChangeContent={onChangeContent}
          />
        );
      });

      // fileId 1 was flushed before switching to fileId 2
      expect(saveWhiteboardScene).toHaveBeenCalledWith(
        expect.objectContaining({
          fileId: 1,
          elements: [editedRect],
        })
      );
    });
  });

  describe('BUG-02: Native Drag-and-Drop vs Hijacking', () => {
    it('accepts and inserts stencil drops with application/vnd.notepadxx.stencil+json', async () => {
      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={1}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
          />
        );
      });

      // Allow API binding to settle
      await new Promise((r) => setTimeout(r, 20));

      const whiteboardEl = container.querySelector(
        '[data-testid="excalidraw-whiteboard-container"]'
      ) as HTMLDivElement;
      expect(whiteboardEl).not.toBeNull();

      // Test dragover for stencil
      const stencilDragOver = new Event('dragover', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(stencilDragOver, 'dataTransfer', {
        value: {
          types: ['application/vnd.notepadxx.stencil+json'],
          dropEffect: 'none',
        },
      });

      whiteboardEl.dispatchEvent(stencilDragOver);
      expect(stencilDragOver.defaultPrevented).toBe(true);
      expect(stencilDragOver.dataTransfer?.dropEffect).toBe('copy');

      // Test drop for stencil
      const stencilPayload = JSON.stringify({
        elements: [{ id: 'st-1', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 }],
      });
      const stencilDrop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(stencilDrop, 'dataTransfer', {
        value: {
          types: ['application/vnd.notepadxx.stencil+json'],
          getData: (type: string) =>
            type === 'application/vnd.notepadxx.stencil+json' ? stencilPayload : '',
        },
      });
      Object.defineProperty(stencilDrop, 'clientX', { value: 100 });
      Object.defineProperty(stencilDrop, 'clientY', { value: 100 });

      whiteboardEl.dispatchEvent(stencilDrop);
      expect(stencilDrop.defaultPrevented).toBe(true);
      expect(api.updateScene).toHaveBeenCalled();
    });

    it('delegates file drag and drop to native Excalidraw handling without calling preventDefault', () => {
      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={1}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
          />
        );
      });

      const whiteboardEl = container.firstElementChild as HTMLDivElement;

      // Dragging native image files (types includes 'Files')
      const fileDragOver = new Event('dragover', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(fileDragOver, 'dataTransfer', {
        value: {
          types: ['Files'],
          dropEffect: 'none',
        },
      });

      whiteboardEl.dispatchEvent(fileDragOver);
      // Native behavior must NOT be prevented so Excalidraw's canvas listeners process the image file
      expect(fileDragOver.defaultPrevented).toBe(false);

      const fileDrop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(fileDrop, 'dataTransfer', {
        value: {
          types: ['Files'],
          files: [new File(['fake-png-bytes'], 'test.png', { type: 'image/png' })],
          getData: () => '',
        },
      });

      whiteboardEl.dispatchEvent(fileDrop);
      expect(fileDrop.defaultPrevented).toBe(false);
    });

    it('prevents browser navigation when external arbitrary URLs/links are dropped without inserting stencils', () => {
      flushSync(() => {
        root?.render(
          <ExcalidrawWhiteboard
            fileId={1}
            content={standaloneDoc()}
            isMermaid={false}
            isStandalone
            theme="light"
          />
        );
      });

      const whiteboardEl = container.firstElementChild as HTMLDivElement;

      // Dragging arbitrary external URL link
      const urlDragOver = new Event('dragover', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(urlDragOver, 'dataTransfer', {
        value: {
          types: ['text/uri-list', 'text/plain'],
          dropEffect: 'copy',
        },
      });

      whiteboardEl.dispatchEvent(urlDragOver);
      // defaultPrevented must be true to prevent browser navigation, dropEffect must be 'none'
      expect(urlDragOver.defaultPrevented).toBe(true);
      expect(urlDragOver.dataTransfer?.dropEffect).toBe('none');

      api.updateScene.mockClear();

      const urlDrop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(urlDrop, 'dataTransfer', {
        value: {
          types: ['text/uri-list', 'text/plain'],
          getData: (type: string) => (type === 'text/plain' ? 'https://example.com/malicious-link' : ''),
        },
      });

      whiteboardEl.dispatchEvent(urlDrop);
      // Navigation must be stopped
      expect(urlDrop.defaultPrevented).toBe(true);
      // Stencil insert must NOT be invoked with arbitrary non-stencil URL
      expect(api.updateScene).not.toHaveBeenCalled();
    });
  });
});
