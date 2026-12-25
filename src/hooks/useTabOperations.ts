import { useState, useRef, useCallback } from 'react';
import type * as monacoType from 'monaco-editor';
import { monaco } from '../lib/monaco-setup';
import { fnv1a, isDirty } from '../lib/hash';
import { deleteWhiteboardScene, getWhiteboardSceneId, saveWhiteboardScene } from '../lib/excalidraw-storage';
import {
  reconcileMcpWorkspaceSync,
  parseMcpExcalidrawScene,
  type McpWorkspaceSyncPayload,
  type ReconcileMcpWorkspaceSyncResult,
} from '../lib/mcp-workspace-sync';
import { LANGUAGES, detectLanguage, detectLanguageFromContent, hasExtension, downloadFileName } from '../lib/languages';
import {
  type LayoutState,
  type PaneId,
  createInitialLayout,
  switchTabInLayout,
  onTabClosedInLayout,
  sanitizeLayout,
} from '../lib/panes';
import type { DirectoryWorkspace, WorkspaceFile as DirectoryWorkspaceFile } from '../lib/directory-workspace';
import type { WorkspaceSnapshot, WorkspaceWrites } from '../lib/workspace-persistence';
import { validateTabRename } from '../lib/tab-rename';
import { saveFileToDisk, type SaveAsFormat, type SaveFileResult } from '../lib/save-as';
import { createRopeBufferClient } from '../lib/rope-buffer-client';

export interface Tab {
  id: number;
  name: string;
  content: string;
  language: string;
  savedContentHash?: string;
  savedContent?: string;
  relativePath?: string;
  workspaceId?: string;
  mcpTabId?: string;
}

function getMeaningfulLines(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 3 && /[a-zA-Z0-9]/.test(line));
}

function hasSignificantLineOverlap(prevContent: string, nextContent: string): boolean {
  if (!prevContent.includes('\n') || !nextContent.includes('\n')) {
    return false;
  }
  const prevLines = getMeaningfulLines(prevContent);
  const nextLines = getMeaningfulLines(nextContent);
  if (prevLines.length === 0 || nextLines.length === 0) {
    return false;
  }

  const prevCounts = new Map<string, number>();
  let prevChars = 0;
  for (const line of prevLines) {
    prevCounts.set(line, (prevCounts.get(line) ?? 0) + 1);
    prevChars += line.length;
  }

  let nextChars = 0;
  let sharedChars = 0;
  for (const line of nextLines) {
    nextChars += line.length;
    const remaining = prevCounts.get(line) ?? 0;
    if (remaining > 0) {
      prevCounts.set(line, remaining - 1);
      sharedChars += line.length;
    }
  }

  const maxChars = Math.max(prevChars, nextChars);
  return maxChars > 0 && sharedChars / maxChars >= 0.5;
}

function isFullBufferReplacement(prevContent: string, nextContent: string): boolean {
  const prevTrimmed = prevContent.trim();
  const nextTrimmed = nextContent.trim();
  if (!prevTrimmed || !nextTrimmed) return false;
  if (prevTrimmed === nextTrimmed) return false;

  const prevCompact = prevTrimmed.replace(/\s+/g, '');
  const nextCompact = nextTrimmed.replace(/\s+/g, '');
  if (prevCompact === nextCompact) return false;

  if (
    nextTrimmed.endsWith(prevTrimmed) ||
    prevTrimmed.endsWith(nextTrimmed) ||
    nextTrimmed.startsWith(prevTrimmed) ||
    prevTrimmed.startsWith(nextTrimmed)
  ) {
    return false;
  }

  const minLen = Math.min(prevCompact.length, nextCompact.length);
  let prefixLen = 0;
  while (prefixLen < minLen && prevCompact[prefixLen] === nextCompact[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    prefixLen + suffixLen < minLen &&
    prevCompact[prevCompact.length - 1 - suffixLen] === nextCompact[nextCompact.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const sharedLen = prefixLen + suffixLen;
  const prevChanged = prevCompact.length - sharedLen;
  const nextChanged = nextCompact.length - sharedLen;
  const maxLen = Math.max(prevCompact.length, nextCompact.length);

  if (prevChanged === 0 || nextChanged === 0) {
    return false;
  }

  if (
    (prevChanged <= 2 && nextChanged <= 2 && sharedLen >= 4) ||
    (maxLen > 0 && sharedLen / maxLen >= 0.75)
  ) {
    return false;
  }

  if (hasSignificantLineOverlap(prevTrimmed, nextTrimmed)) {
    return false;
  }

  return true;
}

export function getNextUntitledName(existingTabs: Tab[]): string {
  const used = new Set<number>();
  for (const tab of existingTabs) {
    const match = tab.name.match(/^Untitled-(\d+)$/i);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > 0) {
        used.add(num);
      }
    }
  }
  let index = 1;
  while (used.has(index)) {
    index++;
  }
  return `Untitled-${index}`;
}

export function detachAndDisposeModel(
  id: number,
  editorsRef: React.RefObject<Record<PaneId, monacoType.editor.IStandaloneCodeEditor | null>>
) {
  try {
    const uri = monaco.Uri.parse(`file:///${id}`);
    (['a', 'b'] as PaneId[]).forEach((paneId) => {
      const ed = editorsRef.current?.[paneId];
      if (ed && ed.getModel()?.uri.toString() === uri.toString()) {
        ed.setModel(null);
      }
    });
    const model = monaco.editor.getModel(uri);
    if (model) {
      model.dispose();
    }
  } catch (err) {
    console.warn('Failed to dispose model for tab:', id, err);
  }
}

export interface UseTabOperationsOptions {
  tabs: Tab[];
  tabsRef: React.MutableRefObject<Tab[]>;
  setTabs: (next: Tab[], options?: { immediate?: boolean }) => void;
  layout: LayoutState;
  layoutRef: React.MutableRefObject<LayoutState>;
  updateLayout: (layout: LayoutState) => void;
  commitStructuralMutation: (nextTabs: Tab[], nextLayout: LayoutState) => Promise<WorkspaceSnapshot | undefined>;
  mutationGateRef: React.RefObject<boolean>;
  workspaceReady: boolean;
  editorsRef: React.RefObject<Record<PaneId, monacoType.editor.IStandaloneCodeEditor | null>>;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  showAlertMessage: (message: string, type?: 'error' | 'success') => void;
  writesRef: React.RefObject<WorkspaceWrites>;
}

export function useTabOperations(options: UseTabOperationsOptions) {
  const {
    tabs,
    tabsRef,
    setTabs,
    layout,
    layoutRef,
    updateLayout,
    commitStructuralMutation,
    mutationGateRef,
    workspaceReady,
    editorsRef,
    fileInputRef,
    showAlertMessage,
    writesRef,
  } = options;

  const [editingTabId, setEditingTabId] = useState<number | null>(null);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [tabToClose, setTabToClose] = useState<number | null>(null);
  const [showCloseOthersConfirm, setShowCloseOthersConfirm] = useState(false);
  const [closeOthersPreserveId, setCloseOthersPreserveId] = useState<number | null>(null);

  const idCounterRef = useRef(0);
  const manualLanguageIdsRef = useRef<Set<number>>(new Set());

  const getNextTabId = useCallback((existingTabs: readonly Tab[]) => {
    idCounterRef.current += 1;
    const maxExisting = existingTabs.length > 0 ? Math.max(...existingTabs.map((t) => t.id)) : 0;
    return Math.max(Date.now() + idCounterRef.current, maxExisting + 1);
  }, []);

  const hasContent = useCallback((tab: Tab) => {
    return isDirty(tab.content, tab.savedContentHash);
  }, []);

  const disposeTabModel = useCallback((id: number) => {
    detachAndDisposeModel(id, editorsRef);
  }, [editorsRef]);

  const activeTabId = layout.panes[layout.focused]?.fileId ?? layout.panes.a.fileId;
  const activeTab = tabs.find((t) => t.id === activeTabId);

  const addTab = useCallback(() => {
    if (mutationGateRef.current || !workspaceReady) return;
    const newId = getNextTabId(tabsRef.current);
    const newName = getNextUntitledName(tabsRef.current);
    const newTab: Tab = {
      id: newId,
      name: newName,
      content: '',
      language: 'plaintext',
      savedContentHash: fnv1a(''),
      savedContent: '',
    };
    const nextTabs = [...tabsRef.current, newTab];
    const res = switchTabInLayout(layoutRef.current, newId);
    commitStructuralMutation(nextTabs, res.layout);
  }, [commitStructuralMutation, getNextTabId, layoutRef, mutationGateRef, tabsRef, workspaceReady]);

  const addFileWithTemplate = useCallback((file: { name: string; language: string; content: string }) => {
    if (mutationGateRef.current || !workspaceReady) return;
    const newId = getNextTabId(tabsRef.current);
    if (file.language !== 'plaintext') {
      manualLanguageIdsRef.current.add(newId);
    }
    const newTab: Tab = {
      id: newId,
      name: file.name,
      content: file.content,
      language: file.language,
      savedContentHash: fnv1a(''),
      savedContent: '',
    };
    const nextTabs = [...tabsRef.current, newTab];
    const res = switchTabInLayout(layoutRef.current, newId);
    commitStructuralMutation(nextTabs, res.layout);
  }, [commitStructuralMutation, getNextTabId, layoutRef, mutationGateRef, tabsRef, workspaceReady]);

  const addWhiteboardTab = useCallback(() => {
    if (mutationGateRef.current || !workspaceReady) return;
    const newId = getNextTabId(tabsRef.current);
    const used = new Set<number>();
    for (const tab of tabsRef.current) {
      const match = tab.name.match(/^Untitled-(\d+)\.excalidraw$/i);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!Number.isNaN(num) && num > 0) {
          used.add(num);
        }
      }
    }
    let index = 1;
    while (used.has(index)) {
      index++;
    }
    const newName = `Untitled-${index}.excalidraw`;
    const initialContent = JSON.stringify(
      { elements: [], appState: { viewBackgroundColor: '#ffffff' }, files: {} },
      null,
      2
    );
    const newTab: Tab = {
      id: newId,
      name: newName,
      content: initialContent,
      language: 'json',
      savedContentHash: fnv1a(initialContent),
      savedContent: initialContent,
    };
    const nextTabs = [...tabsRef.current, newTab];
    const res = switchTabInLayout(layoutRef.current, newId);
    commitStructuralMutation(nextTabs, res.layout);
  }, [commitStructuralMutation, getNextTabId, layoutRef, mutationGateRef, tabsRef, workspaceReady]);

  const handleOpenClick = useCallback(async () => {
    if (mutationGateRef.current || !workspaceReady) return;
    const generation = writesRef.current?.generation;
    if (typeof window !== 'undefined' && 'showOpenFilePicker' in window) {
      try {
        const pickerHandles = await (window as unknown as {
          showOpenFilePicker: (opts: unknown) => Promise<Array<{ getFile: () => Promise<File> }>>;
        }).showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: 'Supported Code & Text Files',
              accept: {
                'text/plain': LANGUAGES.flatMap((language) => language.extensions.map((extension) => `.${extension}`)),
              },
            },
            {
              description: 'All Files',
              accept: { '*/*': [] },
            },
          ],
        });
        const handle = pickerHandles[0];
        if (handle) {
          const file = await handle.getFile();
          let content: string;
          let savedContentHash: string;
          if (file.size > 10 * 1024 * 1024) {
            showAlertMessage('File exceeds 10MB limit. Opening very large files may degrade performance.', 'error');
            const ropeClient = createRopeBufferClient();
            try {
              await ropeClient.load(file);
              content = await ropeClient.getText();
              savedContentHash = await ropeClient.computeHash();
            } finally {
              ropeClient.terminate();
            }
          } else {
            content = await file.text();
            savedContentHash = fnv1a(content);
          }
          if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
          const matchedLang = detectLanguage(file.name);
          const detectedLang = matchedLang || 'plaintext';
          const newId = getNextTabId(tabsRef.current);
          if (matchedLang) {
            manualLanguageIdsRef.current.add(newId);
          }
          const newTab: Tab = {
            id: newId,
            name: file.name,
            content,
            language: detectedLang,
            savedContentHash,
            savedContent: content,
          };
          const nextTabs = [...tabsRef.current, newTab];
          const res = switchTabInLayout(layoutRef.current, newId);
          commitStructuralMutation(nextTabs, res.layout);
          return;
        }
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }
    if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
    fileInputRef.current?.click();
  }, [commitStructuralMutation, fileInputRef, getNextTabId, layoutRef, mutationGateRef, showAlertMessage, tabsRef, workspaceReady, writesRef]);

  const openFileFromDisk = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (mutationGateRef.current) return;
    const generation = writesRef.current?.generation;
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      showAlertMessage('File exceeds 10MB limit. Opening very large files may degrade performance.', 'error');
      const ropeClient = createRopeBufferClient();
      ropeClient.load(file)
        .then(async () => {
          const content = await ropeClient.getText();
          const savedContentHash = await ropeClient.computeHash();
          return { content, savedContentHash };
        })
        .then(({ content, savedContentHash }) => {
          ropeClient.terminate();
          if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
          const matchedLang = detectLanguage(file.name);
          const detectedLang = matchedLang || 'plaintext';
          const newId = getNextTabId(tabsRef.current);
          if (matchedLang) {
            manualLanguageIdsRef.current.add(newId);
          }
          const newTab: Tab = {
            id: newId,
            name: file.name,
            content,
            language: detectedLang,
            savedContentHash,
            savedContent: content,
          };
          const nextTabs = [...tabsRef.current, newTab];
          const res = switchTabInLayout(layoutRef.current, newId);
          commitStructuralMutation(nextTabs, res.layout);
        })
        .catch((err: unknown) => {
          ropeClient.terminate();
          if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
          showAlertMessage(`Failed to read file: ${(err as Error)?.message || 'Read error'}`, 'error');
        });
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
      showAlertMessage(`Failed to read file: ${reader.error?.message || 'Read error'}`, 'error');
    };
    reader.onload = async (event) => {
      if (generation !== writesRef.current?.generation || mutationGateRef.current) return;
      const content = (event.target?.result as string) || '';
      const matchedLang = detectLanguage(file.name);
      const detectedLang = matchedLang || 'plaintext';
      const newId = getNextTabId(tabsRef.current);
      if (matchedLang) {
        manualLanguageIdsRef.current.add(newId);
      }
      const newTab: Tab = {
        id: newId,
        name: file.name,
        content,
        language: detectedLang,
        savedContentHash: fnv1a(content),
        savedContent: content,
      };

      const nextTabs = [...tabsRef.current, newTab];
      const res = switchTabInLayout(layoutRef.current, newId);
      commitStructuralMutation(nextTabs, res.layout);
    };
    reader.readAsText(file);
    e.target.value = '';
  }, [commitStructuralMutation, getNextTabId, layoutRef, mutationGateRef, showAlertMessage, tabsRef, writesRef]);

  const downloadFile = useCallback(async () => {
    if (mutationGateRef.current) return;
    const currentId = layoutRef.current.panes[layoutRef.current.focused]?.fileId;
    const downloadedTab = tabsRef.current.find((tab) => tab.id === currentId);
    if (!downloadedTab) return;
    const filename = downloadFileName(downloadedTab.name, downloadedTab.language);
    const blob = new Blob([downloadedTab.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      a.addEventListener('click', (e) => e.preventDefault(), { once: true });
    }

    let clicked = false;
    try {
      document.body.appendChild(a);
      a.click();
      clicked = true;
    } finally {
      if (a.parentNode) {
        a.parentNode.removeChild(a);
      }
      if (clicked) {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        URL.revokeObjectURL(url);
      }
    }

    const newHash = fnv1a(downloadedTab.content);
    setTabs(
      tabsRef.current.map((t) => (t.id === downloadedTab.id ? { ...t, savedContentHash: newHash, savedContent: downloadedTab.content } : t)),
      { immediate: true }
    );
  }, [layoutRef, mutationGateRef, setTabs, tabsRef]);

  const executeCloseTabWithId = useCallback(async (id: number) => {
    if (mutationGateRef.current || !tabsRef.current.some((tab) => tab.id === id)) return;
    manualLanguageIdsRef.current.delete(id);
    disposeTabModel(id);
    deleteWhiteboardScene(getWhiteboardSceneId(id)).catch(console.error);

    const isLastTab = tabsRef.current.length <= 1;
    const remainingTabs = tabsRef.current.filter((t) => t.id !== id);

    if (isLastTab) {
      const newId = getNextTabId([]);
      const newTab: Tab = {
        id: newId,
        name: getNextUntitledName([]),
        content: '',
        language: 'plaintext',
        savedContentHash: fnv1a(''),
        savedContent: '',
      };
      const singleLayout = createInitialLayout(newId);
      commitStructuralMutation([newTab], singleLayout);
    } else {
      const nextLayout = sanitizeLayout(onTabClosedInLayout(layoutRef.current, id, remainingTabs), remainingTabs);
      commitStructuralMutation(remainingTabs, nextLayout);
    }

    setShowCloseConfirm(false);
    setTabToClose(null);
  }, [commitStructuralMutation, disposeTabModel, getNextTabId, layoutRef, mutationGateRef, tabsRef]);

  const closeTab = useCallback(async (id: number) => {
    if (mutationGateRef.current) return;
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!tab) return;
    if (hasContent(tab)) {
      setTabToClose(id);
      setShowCloseConfirm(true);
      return;
    }
    await executeCloseTabWithId(id);
  }, [executeCloseTabWithId, hasContent, mutationGateRef, tabsRef]);

  const executeCloseTab = useCallback(async () => {
    if (tabToClose === null) return;
    await executeCloseTabWithId(tabToClose);
  }, [executeCloseTabWithId, tabToClose]);

  const executeCloseOtherTabs = useCallback(async (preserveId: number) => {
    if (mutationGateRef.current || !tabsRef.current.some((tab) => tab.id === preserveId)) return;
    const tabsToClose = tabsRef.current.filter((t) => t.id !== preserveId);
    for (const t of tabsToClose) {
      manualLanguageIdsRef.current.delete(t.id);
      disposeTabModel(t.id);
      deleteWhiteboardScene(getWhiteboardSceneId(t.id)).catch(console.error);
    }

    const preserved = tabsRef.current.filter((t) => t.id === preserveId);
    const nextLayout = sanitizeLayout(createInitialLayout(preserveId), preserved);
    commitStructuralMutation(preserved, nextLayout);
    setShowCloseOthersConfirm(false);
    setCloseOthersPreserveId(null);
  }, [commitStructuralMutation, disposeTabModel, mutationGateRef, tabsRef]);

  const closeOtherTabs = useCallback(async (preserveId: number) => {
    if (mutationGateRef.current || !tabsRef.current.some((tab) => tab.id === preserveId)) return;
    const tabsToClose = tabsRef.current.filter((t) => t.id !== preserveId);
    const hasDirty = tabsToClose.some((t) => isDirty(t.content, t.savedContentHash));
    if (hasDirty) {
      setCloseOthersPreserveId(preserveId);
      setShowCloseOthersConfirm(true);
      return;
    }
    await executeCloseOtherTabs(preserveId);
  }, [executeCloseOtherTabs, mutationGateRef, tabsRef]);

  const handleTabClick = useCallback((fileId: number) => {
    if (mutationGateRef.current) return;
    const res = switchTabInLayout(layoutRef.current, fileId);
    updateLayout(res.layout);
    const editor = editorsRef.current?.[res.layout.focused];
    if (editor?.getModel()?.uri.toString() === `file:///${fileId}`) editor.focus();
  }, [editorsRef, layoutRef, mutationGateRef, updateLayout]);

  const handleNextTab = useCallback(() => {
    if (tabs.length <= 1) return;
    const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
    const nextIndex = (currentIndex + 1) % tabs.length;
    handleTabClick(tabs[nextIndex].id);
  }, [activeTabId, handleTabClick, tabs]);

  const handlePrevTab = useCallback(() => {
    if (tabs.length <= 1) return;
    const currentIndex = tabs.findIndex((t) => t.id === activeTabId);
    const prevIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    handleTabClick(tabs[prevIndex].id);
  }, [activeTabId, handleTabClick, tabs]);

  const updateContentForFile = useCallback((fileId: number, value: string | undefined) => {
    if (mutationGateRef.current) return;
    const nextContent = value || '';
    const currentTab = tabsRef.current.find((tab) => tab.id === fileId);
    if (currentTab?.content === nextContent) return;

    let nextLanguage = currentTab?.language;
    if (
      currentTab &&
      !manualLanguageIdsRef.current.has(fileId) &&
      !hasExtension(currentTab.name) &&
      /^Untitled\b/i.test(currentTab.name) &&
      nextContent.trim()
    ) {
      const shouldDetect =
        currentTab.language === 'plaintext' ||
        !currentTab.content.trim() ||
        isFullBufferReplacement(currentTab.content, nextContent);

      if (shouldDetect) {
        const detected = detectLanguageFromContent(nextContent);
        if (detected && detected !== currentTab.language) {
          nextLanguage = detected;
          try {
            const uri = monaco.Uri.parse(`file:///${fileId}`);
            const model = monaco.editor.getModel(uri);
            if (model && (typeof model.isDisposed !== 'function' || !model.isDisposed())) {
              monaco.editor.setModelLanguage(model, detected);
            }
          } catch (err) {
            console.warn('Failed to update model language:', err);
          }
        }
      }
    }

    const nextTabs = tabsRef.current.map((t) =>
      t.id === fileId ? { ...t, content: nextContent, language: nextLanguage ?? t.language } : t
    );
    setTabs(nextTabs);
  }, [mutationGateRef, setTabs, tabsRef]);

  const updateLanguage = useCallback(async (
    lang: string,
    updateOptions?: { tabId?: number; manual?: boolean }
  ) => {
    if (mutationGateRef.current) return;
    const targetId = updateOptions?.tabId ?? layoutRef.current.panes[layoutRef.current.focused]?.fileId;
    if (targetId === undefined) return;
    if (updateOptions?.manual !== false) {
      manualLanguageIdsRef.current.add(targetId);
    }
    const nextTabs = tabsRef.current.map((t) => (t.id === targetId ? { ...t, language: lang } : t));
    setTabs(nextTabs);
    updateLayout(sanitizeLayout(layoutRef.current, nextTabs));
  }, [layoutRef, mutationGateRef, setTabs, tabsRef, updateLayout]);

  const updateTabName = useCallback(async (id: number, name: string) => {
    if (mutationGateRef.current) return;
    const target = tabsRef.current.find((t) => t.id === id);
    if (!target) return;

    const detectedLang = detectLanguage(name);
    const newLang = detectedLang || target.language;

    const updatedTab = { ...target, name, language: newLang };
    setTabs(tabsRef.current.map((t) => (t.id === id ? updatedTab : t)), { immediate: true });
    updateLayout(sanitizeLayout(layoutRef.current, tabsRef.current));
  }, [layoutRef, mutationGateRef, setTabs, tabsRef, updateLayout]);

  const renameTab = useCallback(async (id: number, newName: string) => {
    if (mutationGateRef.current) return;
    const target = tabsRef.current.find((t) => t.id === id);
    if (!target) return;

    const trimmed = newName.trim();
    const validation = validateTabRename(trimmed, id, tabsRef.current);
    if (!validation.valid) return;

    if (target.name === trimmed) return;

    const detectedLang = detectLanguage(trimmed);
    const newLang = detectedLang || target.language;

    if (detectedLang) {
      try {
        const uri = monaco.Uri.parse(`file:///${id}`);
        const model = monaco.editor.getModel(uri);
        if (model && (typeof model.isDisposed !== 'function' || !model.isDisposed())) {
          monaco.editor.setModelLanguage(model, detectedLang);
        }
      } catch (err) {
        console.warn('Failed to update model language on rename:', err);
      }
    }

    const updatedTab = { ...target, name: trimmed, language: newLang };
    const nextTabs = tabsRef.current.map((t) => (t.id === id ? updatedTab : t));
    setTabs(nextTabs, { immediate: true });
    updateLayout(sanitizeLayout(layoutRef.current, tabsRef.current));
  }, [layoutRef, mutationGateRef, setTabs, tabsRef, updateLayout]);

  const saveTabAs = useCallback(
    async (id: number, filename: string, format: SaveAsFormat): Promise<SaveFileResult> => {
      if (mutationGateRef.current) {
        return { success: false, filename };
      }
      const target = tabsRef.current.find((t) => t.id === id);
      if (!target) {
        return { success: false, filename };
      }

      const trimmedName = filename.trim();
      const saveResult = await saveFileToDisk({
        filename: trimmedName,
        format,
        content: target.content,
        language: target.language,
        tabId: id,
      });

      if (!saveResult.success) {
        return saveResult;
      }

      const finalName = saveResult.filename || trimmedName;
      const detectedLang = detectLanguage(finalName);
      const newLang = detectedLang || target.language;

      if (detectedLang) {
        try {
          const uri = monaco.Uri.parse(`file:///${id}`);
          const model = monaco.editor.getModel(uri);
          if (model && (typeof model.isDisposed !== 'function' || !model.isDisposed())) {
            monaco.editor.setModelLanguage(model, detectedLang);
          }
        } catch (err) {
          console.warn('Failed to update model language on save as:', err);
        }
      }

      const newHash = fnv1a(target.content);
      const updatedTab: Tab = {
        ...target,
        name: finalName,
        language: newLang,
        savedContentHash: newHash,
        savedContent: target.content,
      };

      const nextTabs = tabsRef.current.map((t) => (t.id === id ? updatedTab : t));
      setTabs(nextTabs, { immediate: true });
      updateLayout(sanitizeLayout(layoutRef.current, tabsRef.current));

      return {
        success: true,
        filename: finalName,
      };
    },
    [layoutRef, mutationGateRef, setTabs, tabsRef, updateLayout]
  );

  const handleOpenWorkspaceFile = useCallback((file: DirectoryWorkspaceFile, workspace: DirectoryWorkspace) => {
    if (file.state !== 'text' || file.text === undefined) return;
    const existing = tabsRef.current.find((t) => t.relativePath === file.path && t.workspaceId === workspace.id);
    if (existing) {
      handleTabClick(existing.id);
      return;
    }
    const newId = getNextTabId(tabsRef.current);
    manualLanguageIdsRef.current.add(newId);
    const newTab: Tab = {
      id: newId,
      name: file.path.split('/').pop() || file.path,
      content: file.text,
      language: file.language,
      savedContentHash: fnv1a(file.text),
      savedContent: file.text,
      relativePath: file.path,
      workspaceId: workspace.id,
    };
    const nextTabs = [...tabsRef.current, newTab];
    const res = switchTabInLayout(layoutRef.current, newId);
    commitStructuralMutation(nextTabs, res.layout);
  }, [commitStructuralMutation, getNextTabId, handleTabClick, layoutRef, tabsRef]);

  const applyMcpWorkspaceSync = useCallback(async (
    snapshot: McpWorkspaceSyncPayload
  ): Promise<ReconcileMcpWorkspaceSyncResult<Tab> | null> => {
    if (mutationGateRef.current || !workspaceReady) return null;

    const reconciled = reconcileMcpWorkspaceSync(tabsRef.current, snapshot, {
      allocateTabId: (existing) => getNextTabId(existing),
    });

    for (const removedId of reconciled.removedTabIds) {
      manualLanguageIdsRef.current.delete(removedId);
      disposeTabModel(removedId);
      deleteWhiteboardScene(getWhiteboardSceneId(removedId)).catch(console.error);
    }

    if (reconciled.updatedExcalidrawTabs.length > 0) {
      await Promise.all(
        reconciled.updatedExcalidrawTabs.map((tab) => {
          const scene = parseMcpExcalidrawScene(tab.content);
          return saveWhiteboardScene({
            id: getWhiteboardSceneId(tab.id),
            fileId: tab.id,
            diagramHash: fnv1a(tab.content),
            elements: scene.elements,
            appState: scene.appState,
            files: scene.files,
            updatedAt: Date.now(),
          });
        })
      );
    }

    for (const textTab of reconciled.updatedTextTabs) {
      try {
        const uri = monaco.Uri.parse(`file:///${textTab.id}`);
        const model = monaco.editor.getModel(uri);
        if (model && (typeof model.isDisposed !== 'function' || !model.isDisposed())) {
          if (model.getValue() !== textTab.content) {
            model.setValue(textTab.content);
          }
          if (model.getLanguageId() !== textTab.language) {
            monaco.editor.setModelLanguage(model, textTab.language);
          }
        }
      } catch (err) {
        console.warn('Failed to update Monaco model during MCP sync:', err);
      }
    }

    let finalTabs = reconciled.nextTabs;
    if (finalTabs.length === 0) {
      const newId = getNextTabId([]);
      finalTabs = [{
        id: newId,
        name: getNextUntitledName([]),
        content: '',
        language: 'plaintext',
        savedContentHash: fnv1a(''),
        savedContent: '',
      }];
    }

    let nextLayout = layoutRef.current;
    if (
      reconciled.activeBrowserTabId !== null &&
      finalTabs.some((t) => t.id === reconciled.activeBrowserTabId)
    ) {
      nextLayout = switchTabInLayout(nextLayout, reconciled.activeBrowserTabId).layout;
    }
    const sanitizedLayout = sanitizeLayout(nextLayout, finalTabs);

    await commitStructuralMutation(finalTabs, sanitizedLayout);

    return {
      ...reconciled,
      nextTabs: finalTabs,
    };
  }, [commitStructuralMutation, disposeTabModel, getNextTabId, layoutRef, mutationGateRef, tabsRef, workspaceReady]);

  return {
    activeTabId,
    activeTab,
    editingTabId,
    setEditingTabId,
    showCloseConfirm,
    setShowCloseConfirm,
    tabToClose,
    setTabToClose,
    showCloseOthersConfirm,
    setShowCloseOthersConfirm,
    closeOthersPreserveId,
    setCloseOthersPreserveId,
    getNextTabId,
    hasContent,
    detachAndDisposeModel: disposeTabModel,
    addTab,
    addFileWithTemplate,
    addWhiteboardTab,
    handleOpenClick,
    openFileFromDisk,
    downloadFile,
    closeTab,
    executeCloseTabWithId,
    executeCloseTab,
    closeOtherTabs,
    executeCloseOtherTabs,
    handleTabClick,
    handleNextTab,
    handlePrevTab,
    updateContentForFile,
    updateLanguage,
    updateTabName,
    renameTab,
    saveTabAs,
    handleOpenWorkspaceFile,
    applyMcpWorkspaceSync,
  };
}
