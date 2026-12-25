// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type * as monacoType from 'monaco-editor';
import { useWorkspacePersistence, type UseWorkspacePersistenceOptions } from '@/hooks/useWorkspacePersistence';
import { createInitialLayout, type LayoutState } from '@/lib/panes';
import type { Tab } from '@/hooks/useTabOperations';
import * as wp from '@/lib/workspace-persistence';
import type { IDBPDatabase } from 'idb';

vi.mock('@/lib/workspace-persistence', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace-persistence')>('@/lib/workspace-persistence');
  return {
    ...actual,
    openWorkspaceDB: vi.fn(),
    readWorkspace: vi.fn(),
    writeWorkspace: vi.fn(),
    subscribeToRevisionUpdates: vi.fn().mockReturnValue(() => {}),
  };
});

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

describe('useWorkspacePersistence', () => {
  let tabsRef: { current: Tab[] };
  let setTabsState: ReturnType<typeof vi.fn>;
  let layoutRef: { current: LayoutState };
  let setLayoutState: ReturnType<typeof vi.fn>;
  let options: UseWorkspacePersistenceOptions;
  let mockDb: { close: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    mockDb = { close: vi.fn() };
    vi.mocked(wp.openWorkspaceDB).mockResolvedValue(mockDb as unknown as IDBPDatabase);
    vi.mocked(wp.readWorkspace).mockResolvedValue({
      snapshot: {
        files: [{ id: 1, name: 'Untitled-1', content: 'test', language: 'plaintext' }],
        settings: [],
      },
      revision: 1,
      migrated: false,
    });
    vi.mocked(wp.writeWorkspace).mockResolvedValue(2);

    tabsRef = {
      current: [{ id: 1, name: 'Untitled-1', content: 'test', language: 'plaintext' }],
    };
    setTabsState = vi.fn();
    layoutRef = { current: createInitialLayout(1) };
    setLayoutState = vi.fn();

    options = {
      tabsRef,
      setTabsState: setTabsState as unknown as UseWorkspacePersistenceOptions['setTabsState'],
      layoutRef,
      setLayoutState: setLayoutState as unknown as UseWorkspacePersistenceOptions['setLayoutState'],
      editorsRef: { current: { a: null, b: null } },
      applyTheme: vi.fn(),
      setThemeState: vi.fn(),
      setFontSize: vi.fn(),
      setQuickSlashAction: vi.fn(),
      setDirectoryWorkspace: vi.fn(),
      repoStatusRef: { current: null },
      detachAndDisposeModel: vi.fn(),
      showAlertMessage: vi.fn(),
      setPendingCursorJump: vi.fn(),
      setEditingTabId: vi.fn(),
      setSearchInitialQuery: vi.fn(),
      setShowSearchDrawer: vi.fn(),
    };
  });

  function createTestHook() {
    return renderHook(() => useWorkspacePersistence(options));
  }

  it('exposes clean methods like saveWorkspace, restoreWorkspace, isSaving', () => {
    const { result, unmount } = createTestHook();

    expect(typeof result.current.saveWorkspace).toBe('function');
    expect(typeof result.current.flushWorkspace).toBe('function');
    expect(typeof result.current.restoreWorkspace).toBe('function');
    expect(typeof result.current.executeRestore).toBe('function');
    expect(typeof result.current.commitStructuralMutation).toBe('function');
    expect(typeof result.current.lockWorkspace).toBe('function');
    expect(typeof result.current.createBackup).toBe('function');
    expect(result.current.isSaving).toBe(false);
    unmount();
  });

  it('captureWorkspace produces a snapshot containing current files and settings', () => {
    const { result, unmount } = createTestHook();
    const snapshot = result.current.captureWorkspace();

    expect(snapshot.files).toEqual(tabsRef.current);
    expect(snapshot.settings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'layout' }),
      ])
    );
    unmount();
  });

  it('lockWorkspace toggles mutation locked state and passes updates to editors', () => {
    const updateOptions = vi.fn();
    options.editorsRef.current = {
      a: { updateOptions } as unknown as monacoType.editor.IStandaloneCodeEditor,
      b: null,
    };
    const { result, unmount } = createTestHook();

    result.current.lockWorkspace('update', true);
    expect(result.current.mutationGateRef.current).toBe(true);
    expect(updateOptions).toHaveBeenCalledWith({ readOnly: true, domReadOnly: true });

    result.current.lockWorkspace('update', false);
    expect(result.current.mutationGateRef.current).toBe(false);
    expect(updateOptions).toHaveBeenCalledWith({ readOnly: false, domReadOnly: false });
    unmount();
  });

  it('flushWorkspace enqueues and drains writes to IndexedDB', async () => {
    const { result, unmount } = createTestHook();
    await vi.waitFor(() => expect(result.current.workspaceReady).toBe(true));
    const snapshot = await result.current.flushWorkspace();

    expect(wp.openWorkspaceDB).toHaveBeenCalled();
    expect(snapshot.files[0]).toMatchObject({ id: 1, name: 'Untitled-1', content: 'test', language: 'plaintext' });
    expect(result.current.dirtyWriteRef.current).toBe(false);
    unmount();
  });

  it('commitStructuralMutation updates state and flushes workspace', async () => {
    const { result, unmount } = createTestHook();
    const nextTabs: Tab[] = [
      { id: 1, name: 'Untitled-1', content: 'new content', language: 'plaintext' },
      { id: 2, name: 'Untitled-2', content: '', language: 'plaintext' },
    ];
    const nextLayout = createInitialLayout(2);

    await result.current.commitStructuralMutation(nextTabs, nextLayout);

    expect(setTabsState).toHaveBeenCalledWith(nextTabs);
    expect(setLayoutState).toHaveBeenCalled();
    expect(wp.writeWorkspace).toHaveBeenCalled();
    unmount();
  });

  it('handles restoreWorkspace validation error cleanly', async () => {
    const { result, unmount } = createTestHook();
    result.current.setRestoreData(null);

    await result.current.restoreWorkspace();
    expect(options.showAlertMessage).toHaveBeenCalledWith('No data to restore.', 'error');
    unmount();
  });

  it('applies a newer remote empty workspace in a clean window during cross-window storage sync', async () => {
    const { result, unmount } = createTestHook();
    await vi.waitFor(() => expect(result.current.workspaceReady).toBe(true));
    await result.current.flushWorkspace();
    expect(result.current.dirtyWriteRef.current).toBe(false);

    setTabsState.mockClear();
    vi.mocked(wp.readWorkspace).mockResolvedValueOnce({
      snapshot: {
        files: [],
        settings: [],
      },
      revision: 3,
      migrated: false,
    });

    await result.current.syncFromStorage();

    expect(setTabsState).toHaveBeenCalledWith([]);
    expect(tabsRef.current).toEqual([]);
    unmount();
  });
});
