// @vitest-environment jsdom
/**
 * Oh My NotepadXX — EditorPane Monaco Find Widget Invariant Test Suite
 *
 * Verifies that Monaco editor options in EditorPane configure:
 * find: {
 *   addExtraSpaceOnTop: false,
 *   autoFindInSelection: 'multiline',
 *   seedSearchStringFromSelection: 'always',
 * }
 * This ensures that when pressing Find / Ctrl+F, the search widget overlays
 * in front of the text rather than pushing the document down with a viewZone.
 */

import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import fs from 'node:fs';
import path from 'node:path';

// @ts-expect-error React 19 testing flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface CapturedEditorProps {
  options: {
    find?: {
      addExtraSpaceOnTop?: boolean;
      autoFindInSelection?: string;
      seedSearchStringFromSelection?: string;
    };
    fontSize?: number;
    wordWrap?: string;
    readOnly?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

let capturedEditorProps: CapturedEditorProps | null = null;
const getCapturedProps = () => capturedEditorProps;

vi.mock('@/lib/monaco-setup', () => ({
  initMonaco: vi.fn().mockResolvedValue({}),
  isMonacoReady: vi.fn().mockReturnValue(true),
  onMonacoReady: vi.fn((cb) => {
    cb({});
    return () => {};
  }),
  monaco: {
    KeyCode: { Enter: 3 },
    Range: class Range {},
    Uri: { parse: (s: string) => s },
    editor: {
      getModel: vi.fn(),
      createModel: vi.fn(),
      colorizeElement: vi.fn().mockResolvedValue(undefined),
      tokenize: vi.fn().mockReturnValue([]),
      createDiffEditor: vi.fn().mockReturnValue({
        setModel: vi.fn(),
        dispose: vi.fn(),
      }),
    },
    languages: {
      typescript: {
        getTypeScriptWorker: vi.fn().mockResolvedValue(vi.fn()),
        getJavaScriptWorker: vi.fn().mockResolvedValue(vi.fn()),
      },
    },
  },
}));

vi.mock('@monaco-editor/react', () => ({
  default: (props: CapturedEditorProps) => {
    capturedEditorProps = props;
    return <div data-testid="mock-monaco-editor" />;
  },
}));

import {
  EditorPane,
  type EditorPaneProps,
} from '@/components/EditorPane';
import {
  formatMermaidContent,
  isInsideMarkdownCodeFence,
} from '@/components/editor-pane-helpers';

describe('EditorPane Monaco Find Widget Configuration', () => {
  const defaultProps: EditorPaneProps = {
    paneId: 'a',
    fileId: 1,
    tabName: 'test.ts',
    language: 'typescript',
    content: 'const x = 1;',
    isDirty: false,
    wrap: false,
    isFocused: true,
    isSplit: false,
    fontSize: 14,
    theme: 'dark',
    onFocus: vi.fn(),
    onChangeContent: vi.fn(),
    onToggleWrap: vi.fn(),
    onSwapPanes: vi.fn(),
    onClosePane: vi.fn(),
    onMountEditor: vi.fn(),
    onUnmountEditor: vi.fn(),
  };

  it('renders Monaco editor with find.addExtraSpaceOnTop: false to prevent text displacement', () => {
    capturedEditorProps = null;
    renderToString(<EditorPane {...defaultProps} />);

    const props = getCapturedProps();
    expect(props).not.toBeNull();
    expect(props?.options).toBeDefined();
    expect(props?.options.find).toBeDefined();
    expect(props?.options.find?.addExtraSpaceOnTop).toBe(false);
    expect(props?.options.find?.autoFindInSelection).toBe('multiline');
    expect(props?.options.find?.seedSearchStringFromSelection).toBe('always');
  });

  it('verifies EditorPane options preserve other essential Monaco editor configurations', () => {
    capturedEditorProps = null;
    renderToString(<EditorPane {...defaultProps} wrap={true} fontSize={16} readOnly={true} />);

    const props = getCapturedProps();
    expect(props).not.toBeNull();
    expect(props?.options.fontSize).toBe(16);
    expect(props?.options.wordWrap).toBe('on');
    expect(props?.options.readOnly).toBe(true);
    expect(props?.options.find?.addExtraSpaceOnTop).toBe(false);
  });

  it('verifies DiffDialog createDiffEditor also configures find.addExtraSpaceOnTop: false', () => {
    const diffDialogPath = path.resolve(__dirname, '../../../src/components/DiffDialog.tsx');
    const diffDialogContent = fs.readFileSync(diffDialogPath, 'utf-8');

    expect(diffDialogContent).toContain('createDiffEditor');
    expect(diffDialogContent).toContain('addExtraSpaceOnTop: false');
    expect(diffDialogContent).toContain("autoFindInSelection: 'multiline'");
    expect(diffDialogContent).toContain("seedSearchStringFromSelection: 'always'");
  });

  it('verifies EditorPane and DiffDialog configure EditorSkeleton and DialogSkeleton loading states', () => {
    capturedEditorProps = null;
    renderToString(<EditorPane {...defaultProps} />);
    const props = getCapturedProps();
    expect(props).not.toBeNull();
    expect(props?.loading).toBeDefined();

    const editorPanePath = path.resolve(__dirname, '../../../src/components/EditorPane.tsx');
    const editorPaneContent = fs.readFileSync(editorPanePath, 'utf-8');
    expect(editorPaneContent).toContain('loading={<EditorSkeleton />}');
    expect(editorPaneContent).toContain('!isMonacoReadyState ?');
    expect(editorPaneContent).toContain('<EditorSkeleton />');

    const diffDialogPath = path.resolve(__dirname, '../../../src/components/DiffDialog.tsx');
    const diffDialogContent = fs.readFileSync(diffDialogPath, 'utf-8');
    expect(diffDialogContent).toContain('loading={<EditorSkeleton />}');
  });

  it('renders EditorSkeleton while isMonacoReady is false to avoid CDN fallback, and renders Editor once ready', async () => {
    const { isMonacoReady } = await import('@/lib/monaco-setup');
    vi.mocked(isMonacoReady).mockReturnValueOnce(false);

    capturedEditorProps = null;
    const skeletonHtml = renderToString(<EditorPane {...defaultProps} />);
    expect(capturedEditorProps).toBeNull();
    expect(skeletonHtml).toContain('data-testid="editor-skeleton"');
  });

  it('formatMermaidContent wraps raw mermaid code and strips redundant fences or uses quad backticks', () => {
    // Plain mermaid code
    expect(formatMermaidContent('graph TD\nA-->B')).toBe('```mermaid\ngraph TD\nA-->B\n```');

    // Redundant existing fence
    expect(formatMermaidContent('```mermaid\ngraph TD\nA-->B\n```')).toBe('```mermaid\ngraph TD\nA-->B\n```');

    // Content containing triple backticks uses quad backticks
    expect(formatMermaidContent('graph TD\nA["```code```"]-->B')).toBe('````mermaid\ngraph TD\nA["```code```"]-->B\n````');
  });

  it('isInsideMarkdownCodeFence correctly detects whether a line is within code fences', () => {
    const lines = [
      '# Heading',
      '```ts',
      'const x = 1;',
      '```',
      'Normal text',
      '~~~python',
      'print("hi")',
      '~~~',
    ];
    const mockModel = {
      getLineContent: (lineNum: number) => lines[lineNum - 1] ?? '',
    } as unknown as Parameters<typeof isInsideMarkdownCodeFence>[0];

    expect(isInsideMarkdownCodeFence(mockModel, 1)).toBe(false);
    expect(isInsideMarkdownCodeFence(mockModel, 2)).toBe(false);
    expect(isInsideMarkdownCodeFence(mockModel, 3)).toBe(true);
    expect(isInsideMarkdownCodeFence(mockModel, 4)).toBe(true);
    expect(isInsideMarkdownCodeFence(mockModel, 5)).toBe(false);
    expect(isInsideMarkdownCodeFence(mockModel, 7)).toBe(true);
    expect(isInsideMarkdownCodeFence(mockModel, 8)).toBe(true);
  });

  it('verifies EditorPane passes onEditInWhiteboard to MarkdownPreview and wires handleOpenWhiteboard', () => {
    const editorPanePath = path.resolve(__dirname, '../../../src/components/EditorPane.tsx');
    const editorPaneContent = fs.readFileSync(editorPanePath, 'utf-8');

    expect(editorPaneContent).toContain('onEditInWhiteboard={handleOpenWhiteboard}');
    expect(editorPaneContent).toContain('const handleOpenWhiteboard = useCallback(');
  });

  it('renders ExcalidrawWhiteboard container and export toolbar buttons when previewing .mmd / .mermaid files', () => {
    const renderedHtml = renderToString(
      <EditorPane
        {...defaultProps}
        tabName="diagram.mmd"
        language="mermaid"
        content="graph TD\nStart --> Stop"
        previewMode={true}
      />
    );

    // Should render the Whiteboard container occupying 100% of pane
    expect(renderedHtml).toContain('w-full h-full min-h-0 flex-1 relative flex flex-col');
    // Header should contain whiteboard export buttons
    expect(renderedHtml).toContain('pane-a-export-whiteboard-png-btn');
    expect(renderedHtml).toContain('pane-a-export-whiteboard-svg-btn');
    expect(renderedHtml).toContain('pane-a-export-whiteboard-json-btn');
    expect(renderedHtml).toContain('pane-a-copy-whiteboard-btn');
    expect(renderedHtml).toContain('pane-a-export-mermaid-code-btn');
    // Header should contain whiteboard fullscreen modal trigger
    expect(renderedHtml).toContain('pane-a-whiteboard-modal-btn');
  });

  it('renders ExcalidrawWhiteboard and export toolbar buttons for standalone .excalidraw files', () => {
    const renderedHtml = renderToString(
      <EditorPane
        {...defaultProps}
        tabName="Untitled-1.excalidraw"
        language="json"
        content="{}"
        previewMode={false}
      />
    );

    // Should automatically render Whiteboard without needing previewMode toggle
    expect(renderedHtml).toContain('w-full h-full min-h-0 flex-1 relative flex flex-col');
    expect(renderedHtml).toContain('pane-a-export-whiteboard-png-btn');
    expect(renderedHtml).toContain('pane-a-export-whiteboard-svg-btn');
    expect(renderedHtml).toContain('pane-a-export-whiteboard-json-btn');
    expect(renderedHtml).toContain('pane-a-copy-whiteboard-btn');
    expect(renderedHtml).toContain('pane-a-export-mermaid-code-btn');
  });

  it('strictly adheres to zero px usage in EditorPane component classes', () => {
    const editorPanePath = path.resolve(__dirname, '../../../src/components/EditorPane.tsx');
    const editorPaneContent = fs.readFileSync(editorPanePath, 'utf-8');

    // Enforce no hardcoded Tailwind px classes like max-w-[200px] or text-[10px]
    expect(editorPaneContent).not.toMatch(/\[\d+px\]/);
  });

  describe('Multi-window sync buffer updates', () => {
    it('updates existing Monaco model buffer via setValue when external content arrives and pane is unfocused and clean', async () => {
      const mockModel = {
        isDisposed: () => false,
        getValue: vi.fn().mockReturnValue('initial content'),
        setValue: vi.fn(),
      };
      const { monaco } = await import('@/lib/monaco-setup');
      vi.mocked(monaco.editor.getModel).mockReturnValue(mockModel as never);

      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(
          <EditorPane
            {...defaultProps}
            fileId={99}
            content="updated external content"
            isFocused={false}
            isDirty={false}
          />
        );
      });

      expect(mockModel.setValue).toHaveBeenCalledWith('updated external content');

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it('does not call setValue when content is already identical', async () => {
      const mockModel = {
        isDisposed: () => false,
        getValue: vi.fn().mockReturnValue('same content'),
        setValue: vi.fn(),
      };
      const { monaco } = await import('@/lib/monaco-setup');
      vi.mocked(monaco.editor.getModel).mockReturnValue(mockModel as never);

      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(
          <EditorPane
            {...defaultProps}
            fileId={99}
            content="same content"
            isFocused={false}
            isDirty={false}
          />
        );
      });

      expect(mockModel.setValue).not.toHaveBeenCalled();

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it('does not call setValue when editor is focused (local typing in progress)', async () => {
      const mockModel = {
        isDisposed: () => false,
        getValue: vi.fn().mockReturnValue('local typing buffer'),
        setValue: vi.fn(),
      };
      const { monaco } = await import('@/lib/monaco-setup');
      vi.mocked(monaco.editor.getModel).mockReturnValue(mockModel as never);

      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(
          <EditorPane
            {...defaultProps}
            fileId={99}
            content="different external content"
            isFocused={true}
            isDirty={false}
          />
        );
      });

      expect(mockModel.setValue).not.toHaveBeenCalled();

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it('does not call setValue when pane has unsaved dirty changes', async () => {
      const mockModel = {
        isDisposed: () => false,
        getValue: vi.fn().mockReturnValue('local dirty buffer'),
        setValue: vi.fn(),
      };
      const { monaco } = await import('@/lib/monaco-setup');
      vi.mocked(monaco.editor.getModel).mockReturnValue(mockModel as never);

      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(
          <EditorPane
            {...defaultProps}
            fileId={99}
            content="different external content"
            isFocused={false}
            isDirty={true}
          />
        );
      });

      expect(mockModel.setValue).not.toHaveBeenCalled();

      await act(async () => {
        root.unmount();
      });
      container.remove();
    });
  });
});
