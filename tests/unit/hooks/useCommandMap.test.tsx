// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type * as monacoType from 'monaco-editor';
import { useCommandMap, type UseCommandMapOptions } from '@/hooks/useCommandMap';
import { createInitialLayout } from '@/lib/panes';

function renderHook<T>(hookFn: () => T) {
  const resultRef = { current: undefined as T | undefined };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  function TestComponent() {
    resultRef.current = hookFn();
    return null;
  }

  flushSync(() => {
    root.render(<TestComponent />);
  });

  return {
    result: resultRef as { current: T },
    unmount: () => {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('useCommandMap', () => {
  let options: UseCommandMapOptions;
  let mockTrigger: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    mockTrigger = vi.fn();
    options = {
      mutationGateRef: { current: false },
      activeTabId: 42,
      layout: createInitialLayout(42),
      editorsRef: {
        current: {
          a: { trigger: mockTrigger } as unknown as monacoType.editor.IStandaloneCodeEditor,
          b: null,
        },
      },
      setHelpTopic: vi.fn(),
      setShowHelpDialog: vi.fn(),
      addTab: vi.fn(),
      addFileWithTemplate: vi.fn(),
      addWhiteboardTab: vi.fn(),
      closeTab: vi.fn(),
      setQuickSlashAction: vi.fn(),
      saveSetting: vi.fn().mockResolvedValue(undefined),
      showAlertMessage: vi.fn(),
      setShowNewFileDialog: vi.fn(),
      setSearchInitialQuery: vi.fn(),
      setShowSearchDrawer: vi.fn(),
      handleSideBySidePreview: vi.fn(),
      handleToggleMarkdownPreview: vi.fn(),
      handleOpenClick: vi.fn(),
      downloadFile: vi.fn(),
      handleSplit: vi.fn(),
      handleCloseSplit: vi.fn(),
      handleSwapPanes: vi.fn(),
      handleToggleWrap: vi.fn(),
      setShowScriptRunner: vi.fn(),
      setShowAbout: vi.fn(),
      setShowDiffDialog: vi.fn(),
      setShowExportDialog: vi.fn(),
      setShowWorkspaceSidebar: vi.fn(),
      handleClearWorkspace: vi.fn(),
      setShowOutlinePanel: vi.fn(),
      createBackup: vi.fn(),
      handleRestoreClick: vi.fn(),
      setShowWelcomeModal: vi.fn(),
      setShowPatchNotesModal: vi.fn(),
      installApp: vi.fn(),
      handleOpenSaveAsDialog: vi.fn(),
    };
  });

  it('handles help and man commands', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));

    result.current.executeCommand({ kind: 'help', topic: 'shortcuts' });
    expect(options.setHelpTopic).toHaveBeenCalledWith('shortcuts');
    expect(options.setShowHelpDialog).toHaveBeenCalledWith(true);

    result.current.executeCommand({ kind: 'man' });
    expect(options.setHelpTopic).toHaveBeenCalledWith('overview');
    unmount();
  });

  it('handles new command without language by creating blank tab', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'new' });
    expect(options.addTab).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('handles new command with known language template', async () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'new', language: 'python' });
    await vi.waitFor(() => {
      expect(options.addFileWithTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ language: 'python' })
      );
    });
    unmount();
  });

  it('handles template command with known templateId', async () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'template', templateId: 'python' });
    await vi.waitFor(() => {
      expect(options.addFileWithTemplate).toHaveBeenCalledWith(
        expect.objectContaining({ language: 'python', name: 'Untitled.py' })
      );
    });
    unmount();
  });

  it('handles template command with unknown templateId with error alert', async () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'template', templateId: 'nonexistent-template-xyz' });
    await vi.waitFor(() => {
      expect(options.showAlertMessage).toHaveBeenCalledWith(
        expect.stringContaining('Unknown template')
      );
    });
    unmount();
  });

  it('handles template command without templateId by opening New File dialog', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'template' });
    expect(options.setShowNewFileDialog).toHaveBeenCalledWith(true);
    unmount();
  });

  it('handles new command with unknown language with error alert', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'new', language: 'nonexistent-lang-xyz' });
    expect(options.showAlertMessage).toHaveBeenCalledWith(
      expect.stringContaining('Unknown language or template')
    );
    unmount();
  });

  it('handles close command for active tab', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'close' });
    expect(options.closeTab).toHaveBeenCalledWith(42);
    unmount();
  });

  it('handles slash configuration command', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'slash', action: 'commandBar' });
    expect(options.setQuickSlashAction).toHaveBeenCalledWith('commandBar');
    expect(options.saveSetting).toHaveBeenCalledWith('quickSlashAction', 'commandBar');
    expect(options.showAlertMessage).toHaveBeenCalledWith(
      expect.stringContaining('Quick slash (/) action configured to: commandBar'),
      'success'
    );
    unmount();
  });

  it('handles search command with and without query', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'search', query: 'function findMe' });
    expect(options.setSearchInitialQuery).toHaveBeenCalledWith('function findMe');
    expect(options.setShowSearchDrawer).toHaveBeenCalledWith(true);
    unmount();
  });

  it('handles preview command side and standard toggles', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'preview', side: true });
    expect(options.handleSideBySidePreview).toHaveBeenCalledTimes(1);

    result.current.executeCommand({ kind: 'preview', side: false });
    expect(options.handleToggleMarkdownPreview).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('handles split and layout commands', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'split', direction: 'vertical' });
    expect(options.handleSplit).toHaveBeenCalledWith('vertical');

    result.current.executeCommand({ kind: 'close-split' });
    expect(options.handleCloseSplit).toHaveBeenCalledTimes(1);

    result.current.executeCommand({ kind: 'swap' });
    expect(options.handleSwapPanes).toHaveBeenCalledTimes(1);

    result.current.executeCommand({ kind: 'wrap' });
    expect(options.handleToggleWrap).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('triggers monaco editor quickCommand', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'monaco' });
    expect(mockTrigger).toHaveBeenCalledWith('commandBar', 'editor.action.quickCommand', null);
    unmount();
  });

  it('handles whiteboard and workspace commands', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'whiteboard' });
    expect(options.addWhiteboardTab).toHaveBeenCalledTimes(1);

    result.current.executeCommand({ kind: 'clear-workspace' });
    expect(options.handleClearWorkspace).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('handles install/download command', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'install' });
    expect(options.installApp).toHaveBeenCalledTimes(1);

    result.current.executeCommand({ kind: 'download' });
    expect(options.installApp).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('handles saveas command', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'saveas' });
    expect(options.handleOpenSaveAsDialog).toHaveBeenCalledWith(42);
    unmount();
  });

  it('handles whatsnew command', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'whatsnew' });
    expect(options.setShowPatchNotesModal).toHaveBeenCalledWith(true);
    unmount();
  });

  it('handles unknown command with alert message', () => {
    const { result, unmount } = renderHook(() => useCommandMap(options));
    result.current.executeCommand({ kind: 'unknown', raw: '/foo' });
    expect(options.showAlertMessage).toHaveBeenCalledWith(
      'Unknown command: "/foo". Try /help for manual.',
      'error'
    );
    unmount();
  });

  it('blocks execution when mutationGate is locked', () => {
    options.mutationGateRef = { current: true };
    const { result, unmount } = renderHook(() => useCommandMap(options));

    result.current.executeCommand({ kind: 'new' });
    expect(options.addTab).not.toHaveBeenCalled();

    result.current.executeCommand({ kind: 'close' });
    expect(options.closeTab).not.toHaveBeenCalled();
    unmount();
  });
});
