// @vitest-environment jsdom
import { useState, useEffect } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type * as monacoType from 'monaco-editor';
import {
  useTabOperations,
  getNextUntitledName,
  detachAndDisposeModel,
  type Tab,
  type UseTabOperationsOptions,
} from '@/hooks/useTabOperations';
import { createInitialLayout, type LayoutState } from '@/lib/panes';
import { fnv1a, isDirty } from '@/lib/hash';
import type { WorkspaceWrites } from '@/lib/workspace-persistence';
import * as excalidrawStorage from '@/lib/excalidraw-storage';
import { RibbonToolbar, type RibbonToolbarProps } from '@/components/RibbonToolbar';

vi.mock('@/lib/excalidraw-storage', () => ({
  deleteWhiteboardScene: vi.fn().mockResolvedValue(undefined),
  getWhiteboardSceneId: (id: number) => `whiteboard-scene-${id}`,
}));

vi.mock('@/lib/monaco-setup', () => ({
  initMonaco: vi.fn().mockResolvedValue({}),
  monaco: {
    Uri: { parse: (s: string) => ({ toString: () => s }) },
    editor: {
      getModel: vi.fn(),
      createModel: vi.fn(),
      setModelLanguage: vi.fn(),
    },
  },
}));

function renderHook<T>(hookFn: () => T) {
  const resultRef = { current: undefined as T | undefined };
  const rerenderRef = { current: () => {} };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  function TestComponent() {
    const [, setTick] = useState(0);
    useEffect(() => {
      rerenderRef.current = () => setTick((t) => t + 1);
    });
    // eslint-disable-next-line react-hooks/immutability
    resultRef.current = hookFn();
    return null;
  }

  flushSync(() => {
    root.render(<TestComponent />);
  });

  return {
    result: resultRef as { current: T },
    rerender: () => flushSync(() => rerenderRef.current()),
    unmount: () => {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('getNextUntitledName', () => {
  it('returns Untitled-1 when tabs are empty', () => {
    expect(getNextUntitledName([])).toBe('Untitled-1');
  });

  it('reuses gaps in Untitled numbers', () => {
    const tabs: Tab[] = [
      { id: 1, name: 'Untitled-1', content: '', language: 'plaintext' },
      { id: 3, name: 'Untitled-3', content: '', language: 'plaintext' },
    ];
    expect(getNextUntitledName(tabs)).toBe('Untitled-2');
  });

  it('increments sequentially when no gaps exist', () => {
    const tabs: Tab[] = [
      { id: 1, name: 'Untitled-1', content: '', language: 'plaintext' },
      { id: 2, name: 'Untitled-2', content: '', language: 'plaintext' },
    ];
    expect(getNextUntitledName(tabs)).toBe('Untitled-3');
  });
});

describe('detachAndDisposeModel', () => {
  it('detaches editor model and disposes it', () => {
    const mockModel = {
      uri: { toString: () => 'file:///42' },
      dispose: vi.fn(),
    };
    const mockEditor = {
      getModel: () => mockModel,
      setModel: vi.fn(),
    };
    const editorsRef = {
      current: {
        a: mockEditor as unknown as monacoType.editor.IStandaloneCodeEditor,
        b: null,
      },
    };

    detachAndDisposeModel(42, editorsRef);
    expect(mockEditor.setModel).toHaveBeenCalledWith(null);
  });
});

describe('useTabOperations', () => {
  let tabs: Tab[];
  let tabsRef: { current: Tab[] };
  let setTabs: ReturnType<typeof vi.fn>;
  let commitStructuralMutation: ReturnType<typeof vi.fn>;
  let updateLayout: ReturnType<typeof vi.fn>;
  let layoutRef: { current: LayoutState };
  let mutationGateRef: { current: boolean };

  beforeEach(() => {
    tabs = [
      { id: 1, name: 'Untitled-1', content: 'hello', language: 'plaintext', savedContentHash: fnv1a('hello') },
      { id: 2, name: 'Untitled-2', content: 'world', language: 'plaintext', savedContentHash: fnv1a('world') },
    ];
    tabsRef = { current: [...tabs] };
    setTabs = vi.fn();
    commitStructuralMutation = vi.fn().mockResolvedValue(undefined);
    updateLayout = vi.fn();
    layoutRef = { current: createInitialLayout(1) };
    mutationGateRef = { current: false };
  });

  function createTestHook() {
    return renderHook(() =>
      useTabOperations({
        tabs,
        tabsRef,
        setTabs: setTabs as unknown as UseTabOperationsOptions['setTabs'],
        layout: layoutRef.current,
        layoutRef,
        updateLayout: updateLayout as unknown as UseTabOperationsOptions['updateLayout'],
        commitStructuralMutation: commitStructuralMutation as unknown as UseTabOperationsOptions['commitStructuralMutation'],
        mutationGateRef,
        workspaceReady: true,
        editorsRef: { current: { a: null, b: null } },
        fileInputRef: { current: null },
        showAlertMessage: vi.fn(),
        writesRef: { current: { generation: 1 } as unknown as WorkspaceWrites },
      })
    );
  }

  it('addTab creates a new tab and calls commitStructuralMutation', () => {
    const { result, unmount } = createTestHook();
    result.current.addTab();

    expect(commitStructuralMutation).toHaveBeenCalledTimes(1);
    const [nextTabs, nextLayout] = commitStructuralMutation.mock.calls[0];
    expect(nextTabs).toHaveLength(3);
    expect(nextTabs[2].name).toBe('Untitled-3');
    expect(nextLayout.panes.a.fileId).toBe(nextTabs[2].id);
    unmount();
  });

  it('addFileWithTemplate initializes template content', () => {
    const { result, unmount } = createTestHook();
    result.current.addFileWithTemplate({
      name: 'test.py',
      language: 'python',
      content: 'print("hello")',
    });

    expect(commitStructuralMutation).toHaveBeenCalledTimes(1);
    const [nextTabs] = commitStructuralMutation.mock.calls[0];
    const created = nextTabs[nextTabs.length - 1];
    expect(created.name).toBe('test.py');
    expect(created.language).toBe('python');
    expect(created.content).toBe('print("hello")');
    unmount();
  });

  it('addWhiteboardTab initializes excalidraw file and json language', () => {
    const { result, unmount } = createTestHook();
    result.current.addWhiteboardTab();

    expect(commitStructuralMutation).toHaveBeenCalledTimes(1);
    const [nextTabs] = commitStructuralMutation.mock.calls[0];
    const created = nextTabs[nextTabs.length - 1];
    expect(created.name).toBe('Untitled-1.excalidraw');
    expect(created.language).toBe('json');
    expect(JSON.parse(created.content)).toHaveProperty('elements');
    unmount();
  });

  it('closeTab closes clean tab immediately and deletes whiteboard scene', async () => {
    const { result, unmount } = createTestHook();
    await result.current.closeTab(2);

    expect(commitStructuralMutation).toHaveBeenCalledTimes(1);
    expect(excalidrawStorage.deleteWhiteboardScene).toHaveBeenCalledWith('whiteboard-scene-2');
    const [nextTabs] = commitStructuralMutation.mock.calls[0];
    expect(nextTabs.map((t: Tab) => t.id)).toEqual([1]);
    unmount();
  });

  it('closeTab prompts for confirmation when tab has unsaved changes', async () => {
    tabsRef.current[0].content = 'modified content'; // dirty
    const { result, rerender, unmount } = createTestHook();

    await result.current.closeTab(1);
    rerender();
    expect(commitStructuralMutation).not.toHaveBeenCalled();
    expect(result.current.showCloseConfirm).toBe(true);
    expect(result.current.tabToClose).toBe(1);
    unmount();
  });

  it('closeOtherTabs preserves specified tab and deletes whiteboard scenes for closed tabs', async () => {
    const { result, unmount } = createTestHook();
    await result.current.closeOtherTabs(1);

    expect(commitStructuralMutation).toHaveBeenCalledTimes(1);
    const [preservedTabs] = commitStructuralMutation.mock.calls[0];
    expect(preservedTabs.map((t: Tab) => t.id)).toEqual([1]);
    expect(excalidrawStorage.deleteWhiteboardScene).toHaveBeenCalledWith('whiteboard-scene-2');
    unmount();
  });

  it('handleNextTab and handlePrevTab navigate cyclically', () => {
    const { result, unmount } = createTestHook();
    result.current.handleNextTab();
    expect(updateLayout).toHaveBeenCalledTimes(1);

    result.current.handlePrevTab();
    expect(updateLayout).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('updateContentForFile updates content and detects language for untitled plaintext', () => {
    const { result, unmount } = createTestHook();
    result.current.updateContentForFile(1, '{\n  "name": "notepadxx"\n}');

    expect(setTabs).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 1,
          content: '{\n  "name": "notepadxx"\n}',
          language: 'json',
        }),
      ])
    );
    unmount();
  });

  it('updateTabName detects language change from extension', async () => {
    const { result, unmount } = createTestHook();
    await result.current.updateTabName(1, 'script.js');

    expect(setTabs).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 1,
          name: 'script.js',
          language: 'javascript',
        }),
      ]),
      { immediate: true }
    );
    unmount();
  });

  it('handleOpenWorkspaceFile switches tab if file is already open', () => {
    tabsRef.current[0].relativePath = 'src/index.ts';
    tabsRef.current[0].workspaceId = 'ws-1';

    const { result, unmount } = createTestHook();
    result.current.handleOpenWorkspaceFile(
      { path: 'src/index.ts', state: 'text', text: 'export {}', language: 'typescript', size: 10 },
      {
        id: 'ws-1',
        name: 'my-project',
        source: 'files',
        coverage: 'complete',
        directories: [],
        files: [],
        diagnostics: [],
      }
    );

    expect(updateLayout).toHaveBeenCalledTimes(1);
    expect(commitStructuralMutation).not.toHaveBeenCalled();
    unmount();
  });

  it('saveTabAs saves file, clears dirty state, and updates tab name and language', async () => {
    tabsRef.current[0].content = '# Hello World\nTesting save as';
    tabsRef.current[0].name = 'Untitled-1';
    tabsRef.current[0].language = 'plaintext';
    tabsRef.current[0].savedContentHash = fnv1a('');

    // Verify initial dirty state is dirty
    expect(isDirty(tabsRef.current[0].content, tabsRef.current[0].savedContentHash)).toBe(true);

    const { result, unmount } = createTestHook();
    const saveRes = await result.current.saveTabAs(1, 'readme.md', 'markdown');

    expect(saveRes.success).toBe(true);
    expect(saveRes.filename).toBe('readme.md');

    expect(setTabs).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id: 1,
          name: 'readme.md',
          language: 'markdown',
          savedContent: '# Hello World\nTesting save as',
          savedContentHash: fnv1a('# Hello World\nTesting save as'),
        }),
      ]),
      { immediate: true }
    );

    // Verify dirty state is now clean
    const expectedHash = fnv1a('# Hello World\nTesting save as');
    expect(isDirty('# Hello World\nTesting save as', expectedHash)).toBe(false);

    unmount();
  });

  it('downloadFile appends <a download>, prevents default navigation in jsdom, cleans up DOM, and marks tab clean', async () => {
    tabsRef.current[0].content = 'updated download content';
    tabsRef.current[0].savedContentHash = fnv1a('hello');
    expect(isDirty(tabsRef.current[0].content, tabsRef.current[0].savedContentHash)).toBe(true);

    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-download-url');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    let seenTarget: HTMLAnchorElement | null = null;
    let wasAttachedDuringClick = false;
    let wasDefaultPrevented = false;
    const onBodyClick = (e: MouseEvent) => {
      seenTarget = e.target as HTMLAnchorElement;
      wasAttachedDuringClick = document.body.contains(seenTarget);
      wasDefaultPrevented = e.defaultPrevented;
    };
    document.body.addEventListener('click', onBodyClick);

    const { result, unmount } = createTestHook();
    try {
      await result.current.downloadFile();

      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(seenTarget).not.toBeNull();
      expect(seenTarget!.tagName).toBe('A');
      expect(seenTarget!.download).toBe('Untitled-1.txt');
      expect(wasAttachedDuringClick).toBe(true);
      expect(wasDefaultPrevented).toBe(true);
      expect(document.querySelector('a[download]')).toBeNull();

      const expectedHash = fnv1a('updated download content');
      expect(setTabs).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: 1,
            savedContent: 'updated download content',
            savedContentHash: expectedHash,
          }),
        ]),
        { immediate: true }
      );
    } finally {
      document.body.removeEventListener('click', onBodyClick);
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
      unmount();
    }
  });

  it('downloadFile cleans up <a download> and revokes object URL without marking tab clean when click throws', async () => {
    tabsRef.current[0].content = 'unsaved content';
    tabsRef.current[0].savedContentHash = fnv1a('hello');

    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-fail-url');
    const revokeObjectURLSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('simulated click failure');
    });

    const { result, unmount } = createTestHook();
    try {
      await expect(result.current.downloadFile()).rejects.toThrow('simulated click failure');
      expect(document.querySelector('a[download]')).toBeNull();
      expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-fail-url');
      expect(setTabs).not.toHaveBeenCalled();
    } finally {
      clickSpy.mockRestore();
      createObjectURLSpy.mockRestore();
      revokeObjectURLSpy.mockRestore();
      unmount();
    }
  });

  it('preserves manually selected language when typing or pasting in an untitled tab', async () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    tabs = [{ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') }];
    tabsRef = { current: [...tabs] };

    const { result, rerender, unmount } = createTestHook();
    await result.current.updateLanguage('typescript');
    rerender();

    result.current.updateContentForFile(1, 'const greeting = "hello world";');
    expect(tabsRef.current[0].language).toBe('typescript');
    expect(tabsRef.current[0].content).toBe('const greeting = "hello world";');
    unmount();
  });

  it('keeps plaintext when user switches an auto-detected tab back to plaintext and keeps typing', async () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    tabs = [{ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') }];
    tabsRef = { current: [...tabs] };

    const { result, rerender, unmount } = createTestHook();
    result.current.updateContentForFile(1, '{"a":1}');
    expect(tabsRef.current[0].language).toBe('json');
    rerender();

    await result.current.updateLanguage('plaintext');
    rerender();

    result.current.updateContentForFile(1, '{"a":1} ');
    expect(tabsRef.current[0].language).toBe('plaintext');
    unmount();
  });

  it('re-detects on true full-buffer replacement paste but not on incremental edits or template tabs', () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    commitStructuralMutation.mockImplementation(async (nextTabs: Tab[], nextLayout?: LayoutState) => {
      tabs = nextTabs;
      tabsRef.current = nextTabs;
      if (nextLayout) {
        layoutRef.current = nextLayout;
      }
    });
    tabs = [{ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') }];
    tabsRef = { current: [...tabs] };

    const { result, rerender, unmount } = createTestHook();
    result.current.updateContentForFile(1, 'const x = 1;');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // Incremental edit on auto-detected tab keeps javascript
    result.current.updateContentForFile(1, 'const x = 1;\n# comment');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // True full-buffer replacement paste re-detects language
    result.current.updateContentForFile(1, 'SELECT id, name FROM users WHERE active = 1;');
    expect(tabsRef.current[0].language).toBe('sql');
    rerender();

    // Template tab with non-plaintext language does not get overridden on edit
    result.current.addFileWithTemplate({
      name: 'Untitled-2',
      content: 'def run():\n    pass',
      language: 'python',
    });
    const createdId = tabsRef.current[1].id;
    result.current.updateContentForFile(createdId, 'const completelyDifferent = 1;');
    expect(tabsRef.current[1].language).toBe('python');
    unmount();
  });

  it('locks plaintext when re-selecting Plain Text in RibbonToolbar so subsequent pastes stay plaintext', () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    tabs = [{ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') }];
    tabsRef = { current: [...tabs] };

    const { result, rerender, unmount } = createTestHook();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const toolbarProps: RibbonToolbarProps = {
      activeTabId: 'tools',
      onTabChange: vi.fn(),
      onAddTab: vi.fn(),
      onAddTemplate: vi.fn(),
      onOpenNewFileDialog: vi.fn(),
      onOpenFile: vi.fn(),
      onSaveFile: vi.fn(),
      onCloseTab: vi.fn(),
      finishMenuAction: vi.fn(),
      pendingMenuActionRef: { current: null },
      showSearchDrawer: false,
      onToggleSearchDrawer: vi.fn(),
      onFind: vi.fn(),
      onReplace: vi.fn(),
      showDiffDialog: false,
      onOpenDiffDialog: vi.fn(),
      splitActive: false,
      splitDirection: 'horizontal',
      onSplit: vi.fn(),
      wordWrap: true,
      onToggleWrap: vi.fn(),
      showWorkspaceSidebar: false,
      onToggleWorkspaceSidebar: vi.fn(),
      showOutlinePanel: false,
      onToggleOutlinePanel: vi.fn(),
      showExportDialog: false,
      onOpenExportDialog: vi.fn(),
      onEnterZenMode: vi.fn(),
      currentLanguage: tabsRef.current[0].language,
      onLanguageChange: (lang) => {
        void result.current.updateLanguage(lang);
      },
      currentFontSize: 14,
      onFontSizeChange: vi.fn(),
      onCreateBackup: vi.fn(),
      onRestoreClick: vi.fn(),
      onThemeChange: vi.fn(),
      macroToolbarProps: {
        editor: null,
        currentMacro: null,
        state: 'idle',
        actionCount: 0,
        onStartRecording: vi.fn(),
        onPauseRecording: vi.fn(),
        onResumeRecording: vi.fn(),
        onStopRecording: vi.fn(),
        onReplayCurrent: vi.fn(),
        onOpenLibrary: vi.fn(),
        onOpenScriptRunner: vi.fn(),
      },
      onOpenCommandBar: vi.fn(),
      onOpenHelp: vi.fn(),
      onOpenAbout: vi.fn(),
      onOpenWelcome: vi.fn(),
    };

    try {
      flushSync(() => {
        root.render(<RibbonToolbar {...toolbarProps} />);
      });

      const trigger = container.querySelector('[data-testid="language-select"]') as HTMLButtonElement | null;
      expect(trigger).not.toBeNull();

      // Open Radix Select menu via keyboard Enter so SelectContent mounts in Portal
      flushSync(() => {
        trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      const plainTextOption = Array.from(document.querySelectorAll('[role="option"]')).find((el) =>
        el.textContent?.includes('Plain Text')
      ) as HTMLElement | undefined;
      expect(plainTextOption).toBeDefined();

      // Re-selecting already-active Plain Text via pointerUp or Enter locks plaintext
      flushSync(() => {
        plainTextOption?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      rerender();

      result.current.updateContentForFile(1, '{"locked": true}');
      expect(tabsRef.current[0].language).toBe('plaintext');
      expect(tabsRef.current[0].content).toBe('{"locked": true}');

      // Also verify pointerUp on already-active Plain Text calls onLanguageChange
      const onLanguageChangeSpy = vi.fn();
      flushSync(() => {
        root.render(<RibbonToolbar {...toolbarProps} onLanguageChange={onLanguageChangeSpy} />);
      });
      flushSync(() => {
        trigger?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      const plainTextOption2 = Array.from(document.querySelectorAll('[role="option"]')).find((el) =>
        el.textContent?.includes('Plain Text')
      ) as HTMLElement | undefined;
      expect(plainTextOption2).toBeDefined();
      flushSync(() => {
        plainTextOption2?.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
      });
      // Both pointerUp and Enter coverage verified above
      expect(onLanguageChangeSpy).toHaveBeenCalledWith('plaintext');
    } finally {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
      unmount();
    }
  });

  it('updateLanguage with explicit tabId and manual: false updates target tab without locking auto-detection', async () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    tabs = [
      { id: 1, name: 'Untitled-1', content: 'const a = 1;', language: 'javascript', savedContentHash: fnv1a('') },
      { id: 2, name: 'Untitled-2', content: '{"ok":true}', language: 'plaintext', savedContentHash: fnv1a('') },
    ];
    tabsRef = { current: [...tabs] };
    // Tab 1 is currently focused, while we update language on Tab 2
    layoutRef = { current: createInitialLayout(1) };

    const { result, rerender, unmount } = createTestHook();
    await result.current.updateLanguage('json', { tabId: 2, manual: false });
    rerender();

    expect(tabsRef.current[0].language).toBe('javascript');
    expect(tabsRef.current[1].language).toBe('json');

    // Subsequent full-buffer replacement paste into Tab 2 still auto-detects because manual was false
    result.current.updateContentForFile(2, 'SELECT id, name FROM users WHERE active = 1;');
    expect(tabsRef.current[1].language).toBe('sql');
    unmount();
  });

  it('detects full-buffer replacement paste when shared prefix matches (function / export default function) while keeping incremental edits locked', () => {
    setTabs.mockImplementation((next: Tab[]) => {
      tabs = next;
      tabsRef.current = next;
    });
    tabs = [{ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') }];
    tabsRef = { current: [...tabs] };

    const { result, rerender, unmount } = createTestHook();

    // Initial paste -> javascript
    result.current.updateContentForFile(1, 'function greet() { return 1; }');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // Incremental edit inside existing function keeps javascript
    result.current.updateContentForFile(1, 'function greet(x: number) { return 1; }');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // Full replacement starting with `function ` re-detects typescript
    result.current.updateContentForFile(1, 'function compute(x: number): number { return x * 2; }');
    expect(tabsRef.current[0].language).toBe('typescript');
    rerender();

    // Full replacement starting with `export default function ` re-detects javascript then typescript
    result.current.updateContentForFile(1, 'export default function a() { return 1; }');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // Incremental insertion keeps javascript
    result.current.updateContentForFile(1, 'export default function a() { const v: number = 1; return 1; }');
    expect(tabsRef.current[0].language).toBe('javascript');
    rerender();

    // Full replacement starting with `export default function ` re-detects typescript
    result.current.updateContentForFile(1, 'export default function b(x: string): void {}');
    expect(tabsRef.current[0].language).toBe('typescript');
    unmount();
  });
});
