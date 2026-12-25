import { useState, useRef, useEffect, useCallback, useMemo, lazy, Suspense } from 'react';
import type * as monacoType from 'monaco-editor';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { monaco } from './lib/monaco-setup';
import type {
  BrowseWhiteboardMarketplaceResult,
  InstallWhiteboardLibraryResult,
  McpConnectionState,
  McpLoopbackClient,
  McpWorkspaceSyncPayload,
  WhiteboardBridgeHandlers,
} from './lib/mcp-client';
import type {
  McpActivityEntry as DrawerMcpActivityEntry,
  SyncedMcpTab,
} from './components/LocalMcpDrawer';
import { makeBackup } from './lib/workspace-persistence';
import {
  X,
  Plus,
  AlertCircle,
  CheckCircle,
  Minimize2,
} from 'lucide-react';
import type { SearchMatch } from './lib/search';
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  ResizablePanelGroup,
  ResizablePanel,
  ResizableHandle,
} from "@/components/ui/resizable";
import { usePWA } from './hooks/usePWA';
import { useOfflineReadyToast } from './hooks/useOfflineReadyToast';
import { useIsMobile } from './hooks/use-mobile';
import { Toaster } from "@/components/ui/sonner";
import { toast } from 'sonner';
import { fnv1a, isDirty } from './lib/hash';
import { deleteWhiteboardScene, clearAllWhiteboardScenes, getWhiteboardSceneId } from './lib/excalidraw-storage';
import { FILE_PICKER_ACCEPT_ATTRIBUTE, languageLabel } from './lib/languages';
import {
  type LayoutState,
  type PaneId,
  createInitialLayout,
  splitPane,
  closePane,
  swapPanes,
  switchTabInLayout,
  openInOtherPane,
  toggleWrapInLayout,
  sanitizeLayout,
  isPreviewable,
  togglePreviewInLayout,
} from './lib/panes';
import { useShortcuts, type QuickSlashAction } from './hooks/useShortcuts';
import { EditorPane, type Theme, type PendingCursorJump } from './components/EditorPane';
import { StatusBar } from './components/StatusBar';
import {
  checkOfflineReadiness,
  subscribeOfflineStatus,
  type OfflineCacheStatus,
} from './lib/offline-manager';
import { initMonaco } from './lib/monaco-setup';
import { isUntitledTab, type SaveAsFormat } from './lib/save-as';
import { RepositoryStatus } from './components/RepositoryStatus';
import { RibbonToolbar, type RibbonTabId } from './components/RibbonToolbar';
import {
  WELCOME_DISMISSED_KEY,
  LAST_SEEN_VERSION_KEY,
  PATCH_NOTES_MUTED_KEY,
} from './lib/constants';
import { shouldAutoOpenPatchNotes } from './lib/patch-notes';
import { APP_VERSION } from './lib/version';
import { WorkspaceTreeSkeleton, OutlinePanelSkeleton, DialogSkeleton, EditorSkeleton, Skeleton } from './components/ui/skeletons';
import { useMacroRecorder } from './lib/macro-recorder';
import { executeMacroWithRepeat } from './lib/macro-playback';
import { createTransformationWorkerClient } from './lib/transformation-worker-client';
import type { Macro } from './lib/macro';
import { matchesShortcut, isTypingInputOutsideEditor } from './lib/shortcuts';
import { serializeDirectoryWorkspace, type DirectoryWorkspace } from './lib/directory-workspace';
import { matchesPreviewWorkspaceFile } from './lib/preview-paths';
import { useWorkspacePersistence } from './hooks/useWorkspacePersistence';
import { useTabOperations, getNextUntitledName, type Tab } from './hooks/useTabOperations';
import { useCommandMap } from './hooks/useCommandMap';
import { formatActiveDocument } from './lib/format-document';

export type { Tab } from './hooks/useTabOperations';

const HelpDialog = lazy(() => import('./components/HelpDialog').then((m) => ({ default: m.HelpDialog })));
const DiffDialog = lazy(() => import('./components/DiffDialog').then((m) => ({ default: m.DiffDialog })));
const ExportDialog = lazy(() => import('./components/ExportDialog').then((m) => ({ default: m.ExportDialog })));
const WorkspaceTree = lazy(() => import('./components/WorkspaceTree').then((m) => ({ default: m.WorkspaceTree })));
const OutlinePanel = lazy(() => import('./components/OutlinePanel').then((m) => ({ default: m.OutlinePanel })));
const MacroLibraryModal = lazy(() => import('./components/MacroLibraryModal').then((m) => ({ default: m.MacroLibraryModal })));
const ScriptRunnerModal = lazy(() => import('./components/ScriptRunnerModal').then((m) => ({ default: m.ScriptRunnerModal })));
const WelcomeModal = lazy(() => import('./components/WelcomeModal').then((m) => ({ default: m.WelcomeModal })));
const PatchNotesModal = lazy(() => import('./components/PatchNotesModal').then((m) => ({ default: m.PatchNotesModal })));
const NewFileDialog = lazy(() => import('./components/NewFileDialog').then((m) => ({ default: m.NewFileDialog })));
const RenameTabDialog = lazy(() => import('./components/RenameTabDialog').then((m) => ({ default: m.RenameTabDialog })));
const SaveAsDialog = lazy(() => import('./components/SaveAsDialog').then((m) => ({ default: m.SaveAsDialog })));
const OfflineCacheModal = lazy(() => import('./components/OfflineCacheModal').then((m) => ({ default: m.OfflineCacheModal })));
const CommandBar = lazy(() => import('./components/CommandBar').then((m) => ({ default: m.CommandBar })));
const AboutModal = lazy(() => import('./components/AboutModal').then((m) => ({ default: m.AboutModal })));
const SearchDrawer = lazy(() => import('./components/SearchDrawer').then((m) => ({ default: m.SearchDrawer })));
const McpSetupModal = lazy(() => import('./components/McpSetupModal').then((m) => ({ default: m.McpSetupModal })));
const LocalMcpDrawer = lazy(() => import('./components/LocalMcpDrawer').then((m) => ({ default: m.LocalMcpDrawer })));

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function getEffectiveTheme(theme: Theme): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'light';
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return theme;
}

function findLiveMonacoModel(tabId: number): monacoType.editor.ITextModel | null {
  const targetUri = `file:///${tabId}`;
  const winMonaco =
    typeof window !== 'undefined'
      ? (window as unknown as { monaco?: typeof monacoType }).monaco
      : undefined;
  const fromModels = winMonaco?.editor
    ?.getModels?.()
    ?.find(
      (candidate) =>
        candidate?.uri?.toString?.() === targetUri &&
        (typeof candidate.isDisposed !== 'function' || !candidate.isDisposed())
    );
  if (fromModels) return fromModels;

  const uri = winMonaco?.Uri?.parse?.(targetUri) ?? monaco?.Uri?.parse?.(targetUri);
  const direct =
    (uri ? winMonaco?.editor?.getModel?.(uri) : null) ??
    (uri ? monaco?.editor?.getModel?.(uri) : null);
  if (direct && (typeof direct.isDisposed !== 'function' || !direct.isDisposed())) {
    return direct;
  }
  return null;
}

function syncFormattedMonacoModel(tabId: number, nextContent: string): void {
  try {
    const targetModel = findLiveMonacoModel(tabId);
    if (!targetModel) return;
    if (typeof targetModel.getValue === 'function' && targetModel.getValue() === nextContent) {
      return;
    }
    const modelWithOptionalUndo = targetModel as monacoType.editor.ITextModel & {
      pushUndoStop?: () => void;
    };
    const pushStop = () => {
      if (typeof targetModel.pushStackElement === 'function') {
        targetModel.pushStackElement();
      } else if (typeof modelWithOptionalUndo.pushUndoStop === 'function') {
        modelWithOptionalUndo.pushUndoStop();
      }
    };
    pushStop();
    if (
      typeof targetModel.getFullModelRange === 'function' &&
      typeof targetModel.pushEditOperations === 'function'
    ) {
      targetModel.pushEditOperations(
        [],
        [
          {
            range: targetModel.getFullModelRange(),
            text: nextContent,
            forceMoveMarkers: true,
          },
        ],
        () => null
      );
    } else if (typeof targetModel.setValue === 'function') {
      targetModel.setValue(nextContent);
    }
    pushStop();
  } catch (err) {
    console.warn('Failed to sync formatted content to Monaco model:', err);
  }
}

function App() {
  const [tabs, setTabsState] = useState<Tab[]>([]);
  const [layout, setLayoutState] = useState<LayoutState>(() => createInitialLayout(1));
  const [fontSize, setFontSize] = useState(14);
  const [theme, setThemeState] = useState<Theme>('system');

  // Ribbon & Dialog States
  const [activeRibbonTab, setActiveRibbonTab] = useState<RibbonTabId>('home');
  const [showWelcomeModal, setShowWelcomeModal] = useState(false);
  const [showPatchNotesModal, setShowPatchNotesModal] = useState(false);
  const [showMcpSetupModal, setShowMcpSetupModal] = useState(false);
  const [showMcpDrawer, setShowMcpDrawer] = useState(false);
  const [mcpConnectionState, setMcpConnectionState] = useState<McpConnectionState>('disconnected');
  const [mcpBridgePort, setMcpBridgePort] = useState<number>(31600);
  const [mcpPairingToken, setMcpPairingToken] = useState<string>('');
  const [mcpConnectionError, setMcpConnectionError] = useState<string | null>(null);
  const [mcpActivities, setMcpActivities] = useState<DrawerMcpActivityEntry[]>([]);
  const [mcpIsSyncing, setMcpIsSyncing] = useState(false);
  const [externalSyncVersions, setExternalSyncVersions] = useState<Record<number, number>>({});
  const whiteboardApisRef = useRef<Map<number, ExcalidrawImperativeAPI>>(new Map());
  const mcpClientRef = useRef<McpLoopbackClient | null>(null);
  const mcpAutoConnectAttemptedRef = useRef(false);
  const mcpSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [showAbout, setShowAbout] = useState(false);
  const [showNewFileDialog, setShowNewFileDialog] = useState(false);
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameTargetTabId, setRenameTargetTabId] = useState<number | null>(null);
  const [renameTargetName, setRenameTargetName] = useState<string>('');
  const [saveAsDialogOpen, setSaveAsDialogOpen] = useState(false);
  const [saveAsTargetTabId, setSaveAsTargetTabId] = useState<number | null>(null);
  const [saveAsTargetName, setSaveAsTargetName] = useState<string>('');
  const [saveAsTargetLanguage, setSaveAsTargetLanguage] = useState<string>('plaintext');
  const [showCommandBar, setShowCommandBar] = useState(false);
  const [showHelpDialog, setShowHelpDialog] = useState(false);
  const [helpTopic, setHelpTopic] = useState<string | undefined>(undefined);
  const [showAlert, setShowAlert] = useState(false);
  const [alertMessage, setAlertMessage] = useState('');
  const [alertType, setAlertType] = useState<'error' | 'success'>('error');
  const [showClearWorkspaceConfirm, setShowClearWorkspaceConfirm] = useState(false);

  // Multi-file search and markdown preview states
  const [showSearchDrawer, setShowSearchDrawer] = useState(false);
  const [searchInitialQuery, setSearchInitialQuery] = useState('');
  const panePreviews = { a: layout.panes.a.role === 'preview', b: layout.panes.b?.role === 'preview' };
  const [pendingCursorJump, setPendingCursorJump] = useState<PendingCursorJump | null>(null);
  const [quickSlashAction, setQuickSlashAction] = useState<QuickSlashAction>('search');

  // TDL Feature States
  const [showDiffDialog, setShowDiffDialog] = useState(false);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [showWorkspaceSidebar, setShowWorkspaceSidebar] = useState(false);
  const [showOutlinePanel, setShowOutlinePanel] = useState(false);
  const [showMacroLibrary, setShowMacroLibrary] = useState(false);
  const [showScriptRunner, setShowScriptRunner] = useState(false);
  const [showOfflineModal, setShowOfflineModal] = useState(false);

  useEffect(() => {
    const handleOpenOfflineCache = () => setShowOfflineModal(true);
    window.addEventListener('notepadxx:open-offline-cache', handleOpenOfflineCache);
    return () => window.removeEventListener('notepadxx:open-offline-cache', handleOpenOfflineCache);
  }, []);
  const [offlineStatus, setOfflineStatus] = useState<OfflineCacheStatus>({
    coreReady: true,
    optionalReady: false,
    totalOptionalAssets: 209,
    cachedOptionalAssets: 0,
    optionalSizeEstimatedBytes: 14 * 1024 * 1024,
    isDownloading: false,
  });
  const [cursorPos, setCursorPos] = useState({ line: 1, column: 1 });
  const [directoryWorkspace, setDirectoryWorkspace] = useState<DirectoryWorkspace | null>(null);
  const repoStatusRef = useRef<{ stop(): void } | null>(null);

  const tabsRef = useRef<Tab[]>([]);
  const layoutRef = useRef(layout);
  const themeRef = useRef<Theme>(theme);
  themeRef.current = theme;
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewContainersRef = useRef<{ a: HTMLDivElement | null; b: HTMLDivElement | null }>({
    a: null,
    b: null,
  });
  const scrollLockRef = useRef<{
    activeSource: 'editor' | 'preview' | null;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    activeSource: null,
    timer: null,
  });

  const isSplittingRef = useRef(false);
  const formattingInFlightRef = useRef<Set<number>>(new Set());
  const pendingMenuActionRef = useRef<(() => void) | null>(null);
  const finishMenuAction = (event: Event) => {
    const action = pendingMenuActionRef.current;
    if (!action) return;
    event.preventDefault();
    pendingMenuActionRef.current = null;
    action();
  };

  const isMobile = useIsMobile();

  const editorsRef = useRef<Record<PaneId, monacoType.editor.IStandaloneCodeEditor | null>>({
    a: null,
    b: null,
  });

  const [activeEditor, setActiveEditor] = useState<monacoType.editor.IStandaloneCodeEditor | null>(null);
  const [isZenMode, setIsZenMode] = useState<boolean>(false);

  const showAlertMessage = useCallback((message: string, type: 'error' | 'success' = 'error') => {
    setAlertMessage(message);
    setAlertType(type);
    setShowAlert(true);
  }, []);

  const applyTheme = useCallback((themeValue: Theme) => {
    const root = document.documentElement;
    const effectiveTheme = getEffectiveTheme(themeValue);
    root.classList.remove('light', 'dark');
    root.classList.add(effectiveTheme);
  }, []);

  useEffect(() => {
    void initMonaco();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeOfflineStatus(setOfflineStatus);
    let cancelled = false;
    const runCheck = () => {
      if (cancelled) return;
      void checkOfflineReadiness().then((status) => {
        if (!cancelled) {
          setOfflineStatus(status);
        }
      });
    };

    const win = window as Window & {
      requestIdleCallback?: (cb: IdleRequestCallback, options?: IdleRequestOptions) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    if (typeof win.requestIdleCallback === 'function') {
      const idleId = win.requestIdleCallback(runCheck, { timeout: 2000 });
      return () => {
        cancelled = true;
        win.cancelIdleCallback?.(idleId);
        unsubscribe();
      };
    }

    const timeoutId = window.setTimeout(runCheck, 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!activeEditor) return;
    const disposable = activeEditor.onDidChangeCursorPosition((e) => {
      setCursorPos({ line: e.position.lineNumber, column: e.position.column });
    });
    const pos = activeEditor.getPosition();
    if (pos) {
      setCursorPos({ line: pos.lineNumber, column: pos.column });
    }
    return () => {
      disposable.dispose();
    };
  }, [activeEditor]);

  const detachTabModel = useCallback((id: number) => {
    try {
      const uri = monaco.Uri.parse(`file:///${id}`);
      (['a', 'b'] as PaneId[]).forEach((paneId) => {
        const ed = editorsRef.current[paneId];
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
  }, []);

  // Audit and reconcile Monaco editor models: when tabs are closed, ensure models are disposed to avoid memory leaks
  useEffect(() => {
    if (!monaco?.editor?.getModels) return;
    try {
      const activeUris = new Set(tabs.map((t) => `file:///${t.id}`));
      const allModels = monaco.editor.getModels();
      for (const m of allModels) {
        const uriStr = m.uri.toString();
        if (uriStr.startsWith('file:///') && !activeUris.has(uriStr)) {
          (['a', 'b'] as PaneId[]).forEach((paneId) => {
            const ed = editorsRef.current[paneId];
            if (ed && ed.getModel() === m) {
              ed.setModel(null);
            }
          });
          m.dispose();
        }
      }
    } catch (err) {
      console.warn('Failed to prune orphaned Monaco editor models:', err);
    }
  }, [tabs]);

  const persistence = useWorkspacePersistence({
    tabsRef,
    setTabsState,
    layoutRef,
    setLayoutState,
    editorsRef,
    applyTheme,
    setThemeState,
    setFontSize,
    setQuickSlashAction,
    setDirectoryWorkspace,
    repoStatusRef,
    detachAndDisposeModel: detachTabModel,
    showAlertMessage,
    setPendingCursorJump,
    setEditingTabId: () => {},
    setSearchInitialQuery,
    setShowSearchDrawer,
  });

  const { cancelScheduledWrites, setLayout, saveSetting, mutationGateRef } = persistence;

  const updateLayout = useCallback((newLayout: LayoutState) => {
    if (mutationGateRef.current) return;
    cancelScheduledWrites();
    const next = sanitizeLayout(newLayout, tabsRef.current);
    setLayout(next);
    void saveSetting('layout', next);
  }, [cancelScheduledWrites, mutationGateRef, saveSetting, setLayout]);

  const tabOps = useTabOperations({
    tabs,
    tabsRef,
    setTabs: persistence.setTabs,
    layout,
    layoutRef,
    updateLayout,
    commitStructuralMutation: persistence.commitStructuralMutation,
    mutationGateRef: persistence.mutationGateRef,
    workspaceReady: persistence.workspaceReady,
    editorsRef,
    fileInputRef,
    showAlertMessage,
    writesRef: persistence.writesRef,
  });

  const {
    activeTabId,
    activeTab,
    editingTabId,
    setEditingTabId,
    showCloseConfirm,
    setShowCloseConfirm,
    setTabToClose,
    showCloseOthersConfirm,
    setShowCloseOthersConfirm,
    closeOthersPreserveId,
    setCloseOthersPreserveId,
    addTab,
    addFileWithTemplate,
    addWhiteboardTab,
    handleOpenClick,
    openFileFromDisk,
    downloadFile,
    closeTab,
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
  } = tabOps;

  const handleWhiteboardApiReady = useCallback(
    (fileId: number, api: ExcalidrawImperativeAPI | null) => {
      if (api) {
        whiteboardApisRef.current.set(fileId, api);
      } else {
        whiteboardApisRef.current.delete(fileId);
      }
    },
    []
  );

  const handleMcpWorkspaceSync = useCallback(
    (snapshot: McpWorkspaceSyncPayload): Promise<void> => {
      const run = async () => {
        const reconciled = await applyMcpWorkspaceSync(snapshot);
        if (!reconciled) return;

        for (const textTab of reconciled.updatedTextTabs) {
          syncFormattedMonacoModel(textTab.id, textTab.content);
          try {
            const targetModel = findLiveMonacoModel(textTab.id);
            if (targetModel && targetModel.getLanguageId() !== textTab.language) {
              monaco.editor.setModelLanguage?.(targetModel, textTab.language);
            }
          } catch (err) {
            console.warn('Failed to sync MCP tab language:', err);
          }
        }

        if (reconciled.updatedExcalidrawTabs.length > 0) {
          const { parseMcpExcalidrawScene } = await import('./lib/mcp-workspace-sync');
          const effectiveTheme = getEffectiveTheme(themeRef.current);
          for (const excalTab of reconciled.updatedExcalidrawTabs) {
            const api = whiteboardApisRef.current.get(excalTab.id);
            if (api) {
              const parsed = parseMcpExcalidrawScene(excalTab.content);
              const { theme: _strippedTheme, ...safeAppState } = parsed.appState;
              void _strippedTheme;
              if (parsed.files && Object.keys(parsed.files).length > 0) {
                api.addFiles(Object.values(parsed.files) as never);
              }
              api.updateScene({
                elements: parsed.elements as never,
                appState: {
                  ...safeAppState,
                  theme: effectiveTheme,
                } as never,
              });
              if (parsed.elements.length > 0) {
                api.scrollToContent(parsed.elements as never, {
                  fitToViewport: true,
                  viewportZoomFactor: 0.85,
                  maxZoom: 1.0,
                  animate: false,
                });
              }
            }
            setExternalSyncVersions((prev) => ({
              ...prev,
              [excalTab.id]: (prev[excalTab.id] ?? 0) + 1,
            }));
          }
        }

        if (reconciled.activityEntry) {
          const entry = reconciled.activityEntry;
          const drawerEntry: DrawerMcpActivityEntry = {
            id: entry.id,
            tool: entry.tool,
            summary: entry.summary,
            timestamp: entry.timestampMs,
            status: 'success',
          };
          setMcpActivities((prev) => [drawerEntry, ...prev].slice(0, 50));
        }
      };

      mcpSyncQueueRef.current = mcpSyncQueueRef.current.then(run, run);
      return mcpSyncQueueRef.current;
    },
    [applyMcpWorkspaceSync]
  );

  const handleMcpWorkspaceSyncRef = useRef(handleMcpWorkspaceSync);
  useEffect(() => {
    handleMcpWorkspaceSyncRef.current = handleMcpWorkspaceSync;
  }, [handleMcpWorkspaceSync]);

  const createWhiteboardBridgeHandlers = useCallback(
    (McpToolErrorClass: new (message: string) => Error): WhiteboardBridgeHandlers => {
      const getActiveWhiteboardApi = (): ExcalidrawImperativeAPI => {
        const focusedId =
          layoutRef.current.panes[layoutRef.current.focused]?.fileId ??
          layoutRef.current.panes.a.fileId;
        const direct = whiteboardApisRef.current.get(focusedId);
        if (direct) return direct;
        const paneA = whiteboardApisRef.current.get(layoutRef.current.panes.a.fileId);
        if (paneA) return paneA;
        const paneBId = layoutRef.current.panes.b?.fileId;
        if (paneBId !== undefined) {
          const paneB = whiteboardApisRef.current.get(paneBId);
          if (paneB) return paneB;
        }
        const first = whiteboardApisRef.current.values().next().value;
        if (first) return first;
        throw new McpToolErrorClass(
          'No active Excalidraw whiteboard canvas is currently open in the browser.'
        );
      };

      return {
        read_whiteboard: (params) => {
          const api = getActiveWhiteboardApi();
          const appState = api.getAppState();
          const selectedIds = appState.selectedElementIds ?? {};
          const allElements = api.getSceneElements();
          const elements = params.selectedOnly
            ? allElements.filter((el) => Boolean(selectedIds[el.id]))
            : [...allElements];
          const rawZoom =
            typeof appState.zoom === 'object' && appState.zoom !== null
              ? (appState.zoom as { value?: number }).value
              : typeof appState.zoom === 'number'
                ? appState.zoom
                : 1;
          return {
            elements: [...elements],
            ...(params.includeAppState
              ? {
                  appState: {
                    viewBackgroundColor: appState.viewBackgroundColor,
                    currentItemStrokeColor: appState.currentItemStrokeColor,
                    currentItemBackgroundColor: appState.currentItemBackgroundColor,
                    gridSize: appState.gridSize,
                  },
                }
              : {}),
            ...(params.includeFiles ? { files: api.getFiles() as unknown as Record<string, unknown> } : {}),
            selectedElementIds: selectedIds,
            viewport: {
              scrollX: typeof appState.scrollX === 'number' ? appState.scrollX : 0,
              scrollY: typeof appState.scrollY === 'number' ? appState.scrollY : 0,
              zoom: typeof rawZoom === 'number' && Number.isFinite(rawZoom) ? rawZoom : 1,
            },
          };
        },

        insert_whiteboard_stencil: async (params) => {
          const api = getActiveWhiteboardApi();
          const [libMod, excalMod] = await Promise.all([
            import('./lib/excalidraw-library'),
            import('@excalidraw/excalidraw'),
          ]);
          const [userItems] = await Promise.all([libMod.loadExcalidrawLibrary()]);
          const starterItems = libMod.buildCuratedStarterLibrary(
            excalMod.convertToExcalidrawElements as never
          );
          const allItems = [...starterItems, ...userItems];
          const needle = params.stencilId.trim().toLowerCase();
          const matched = allItems.find((item) => {
            const idMatch = typeof item.id === 'string' && item.id.toLowerCase() === needle;
            const nameMatch = typeof item.name === 'string' && item.name.toLowerCase() === needle;
            return idMatch || nameMatch;
          });
          if (!matched) {
            throw new McpToolErrorClass(`Stencil "${params.stencilId}" was not found in the library.`);
          }
          const appState = api.getAppState();
          const targetCenter =
            params.x !== undefined && params.y !== undefined
              ? { x: params.x, y: params.y }
              : libMod.computeViewportCenterScene(appState);
          const prepared = libMod.prepareStencilElementsForInsert(
            matched.elements as unknown as readonly Record<string, unknown>[],
            targetCenter
          );
          const scale = params.scale ?? 1;
          const scaledElements = prepared.elements.map((el) => {
            const updated: Record<string, unknown> = { ...el };
            if (scale !== 1) {
              const dx = (typeof updated.x === 'number' ? updated.x : 0) - targetCenter.x;
              const dy = (typeof updated.y === 'number' ? updated.y : 0) - targetCenter.y;
              updated.x = targetCenter.x + dx * scale;
              updated.y = targetCenter.y + dy * scale;
              if (typeof updated.width === 'number') updated.width = updated.width * scale;
              if (typeof updated.height === 'number') updated.height = updated.height * scale;
            }
            if (params.groupIds && params.groupIds.length > 0) {
              const existingGroups = Array.isArray(updated.groupIds)
                ? (updated.groupIds as string[])
                : [];
              updated.groupIds = Array.from(new Set([...existingGroups, ...params.groupIds]));
            }
            return updated;
          });
          const merged = [...api.getSceneElements(), ...scaledElements];
          api.updateScene({ elements: merged as never });
          return {
            insertedIds: scaledElements.map((el) => String(el.id)),
            stencilId: params.stencilId,
          };
        },

        mutate_whiteboard_elements: (params) => {
          const api = getActiveWhiteboardApi();
          let elements: Array<Record<string, unknown>> = params.replace
            ? []
            : [...api.getSceneElements()].map((el) => ({ ...(el as unknown as Record<string, unknown>) }));

          for (const op of params.operations) {
            if (op.action === 'create' && op.element) {
              const raw = { ...op.element };
              const id =
                typeof raw.id === 'string' && raw.id.length > 0
                  ? raw.id
                  : `mcp-el-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
              elements.push({
                ...raw,
                id,
                isDeleted: false,
                locked: false,
                version: typeof raw.version === 'number' ? raw.version : 1,
                versionNonce:
                  typeof raw.versionNonce === 'number'
                    ? raw.versionNonce
                    : Math.floor(Math.random() * 1000000) + 1,
                seed:
                  typeof raw.seed === 'number' ? raw.seed : Math.floor(Math.random() * 1000000) + 1,
                updated: Date.now(),
              });
            } else if (op.action === 'update' && op.id) {
              const idx = elements.findIndex((el) => el.id === op.id);
              if (idx !== -1) {
                const patch = op.patch ?? op.element ?? {};
                const prev = elements[idx];
                const prevVer = typeof prev.version === 'number' ? prev.version : 1;
                elements[idx] = {
                  ...prev,
                  ...patch,
                  id: prev.id,
                  locked: false,
                  version: prevVer + 1,
                  updated: Date.now(),
                };
              }
            } else if (op.action === 'delete') {
              const deleteIds = new Set<string>([
                ...(op.id ? [op.id] : []),
                ...(op.ids ?? []),
              ]);
              elements = elements.filter((el) => !deleteIds.has(String(el.id)));
            } else if (op.action === 'group' && op.ids) {
              const targetIds = new Set(op.ids);
              const groupId = op.groupId || `grp-${Date.now().toString(36)}`;
              elements = elements.map((el) => {
                if (!targetIds.has(String(el.id))) return el;
                const existing = Array.isArray(el.groupIds) ? (el.groupIds as string[]) : [];
                return {
                  ...el,
                  groupIds: existing.includes(groupId) ? existing : [...existing, groupId],
                };
              });
            } else if (op.action === 'ungroup' && op.ids) {
              const targetIds = new Set(op.ids);
              elements = elements.map((el) => {
                if (!targetIds.has(String(el.id))) return el;
                const existing = Array.isArray(el.groupIds) ? (el.groupIds as string[]) : [];
                return {
                  ...el,
                  groupIds: op.groupId ? existing.filter((g) => g !== op.groupId) : [],
                };
              });
            }
          }

          api.updateScene({ elements: elements as never });
          return {
            applied: params.operations.length,
            elementIds: elements.map((el) => String(el.id)),
            version: Date.now(),
          };
        },

        control_whiteboard_viewport: (params) => {
          const api = getActiveWhiteboardApi();
          if (params.scrollToContent || params.action === 'scroll_to_content') {
            const allElements = api.getSceneElements();
            const targetElements =
              params.elementIds && params.elementIds.length > 0
                ? allElements.filter((el) => params.elementIds!.includes(el.id))
                : allElements;
            api.scrollToContent(targetElements as never, {
              fitToViewport: true,
              viewportZoomFactor: 0.85,
              maxZoom: 1.0,
              animate: false,
            });
          } else if (params.action === 'reset') {
            api.updateScene({
              appState: {
                scrollX: 0,
                scrollY: 0,
                zoom: { value: 1 as never },
              },
            });
          } else {
            const patch: Record<string, unknown> = {};
            if (params.scrollX !== undefined) patch.scrollX = params.scrollX;
            if (params.scrollY !== undefined) patch.scrollY = params.scrollY;
            if (params.zoom !== undefined) patch.zoom = { value: params.zoom };
            api.updateScene({ appState: patch as never });
          }

          const nextState = api.getAppState();
          const rawZoom =
            typeof nextState.zoom === 'object' && nextState.zoom !== null
              ? (nextState.zoom as { value?: number }).value
              : typeof nextState.zoom === 'number'
                ? nextState.zoom
                : 1;
          return {
            scrollX: typeof nextState.scrollX === 'number' ? nextState.scrollX : 0,
            scrollY: typeof nextState.scrollY === 'number' ? nextState.scrollY : 0,
            zoom: typeof rawZoom === 'number' && Number.isFinite(rawZoom) ? rawZoom : 1,
          };
        },

        export_whiteboard: async (params) => {
          const api = getActiveWhiteboardApi();
          const excalMod = await import('@excalidraw/excalidraw');
          const appState = api.getAppState();
          const selectedIds = appState.selectedElementIds ?? {};
          const allElements = api.getSceneElements();
          const elements = params.selectedOnly
            ? allElements.filter((el) => Boolean(selectedIds[el.id]))
            : allElements;
          const files = api.getFiles();

          if (params.format === 'json' || params.format === 'excalidraw') {
            const json = excalMod.serializeAsJSON(
              elements as never,
              {
                exportWithDarkMode: Boolean(params.darkMode),
                viewBackgroundColor: appState.viewBackgroundColor ?? '#ffffff',
              } as never,
              files,
              'local'
            );
            return {
              format: params.format,
              mimeType: 'application/json',
              data: json,
              encoding: 'utf-8' as const,
            };
          }

          if (params.format === 'svg') {
            const svg = await excalMod.exportToSvg({
              elements: elements as never,
              files,
              appState: {
                exportWithDarkMode: Boolean(params.darkMode),
                exportBackground: params.exportBackground ?? true,
              } as never,
            });
            return {
              format: 'svg',
              mimeType: 'image/svg+xml',
              data: new XMLSerializer().serializeToString(svg),
              encoding: 'utf-8' as const,
            };
          }

          const blob = await excalMod.exportToBlob({
            elements: elements as never,
            files,
            appState: {
              exportWithDarkMode: Boolean(params.darkMode),
              exportBackground: params.exportBackground ?? true,
            } as never,
            mimeType: 'image/png',
            exportPadding: 16,
          });
          const buffer = await blob.arrayBuffer();
          return {
            format: 'png',
            mimeType: 'image/png',
            data: arrayBufferToBase64(buffer),
            encoding: 'base64' as const,
          };
        },

        render_diagram: async (params) => {
          const mermaidMod = await import('./lib/mermaid-excalidraw');
          const direction =
            params.direction ??
            (typeof params.mermaid === 'string' || typeof params.source === 'string'
              ? 'mermaid_to_excalidraw'
              : 'excalidraw_to_mermaid');

          if (direction === 'excalidraw_to_mermaid') {
            const elements =
              params.useCurrentScene || !params.elements
                ? getActiveWhiteboardApi().getSceneElements()
                : (params.elements as never);
            const mermaid = mermaidMod.exportWhiteboardToMermaid(elements as never);
            return { direction: 'excalidraw_to_mermaid', mermaid };
          }

          const source = params.mermaid ?? params.source ?? '';
          const converted = await mermaidMod.parseMarkdownToExcalidrawElements(source, true, {
            fontSize: params.fontSize,
          });
          if (converted.errors.length > 0 && converted.elements.length === 0) {
            throw new McpToolErrorClass(converted.errors[0].error);
          }

          if (params.applyToCanvas) {
            const api = getActiveWhiteboardApi();
            if (converted.files && Object.keys(converted.files).length > 0) {
              api.addFiles(Object.values(converted.files));
            }
            api.updateScene({ elements: converted.elements as never });
            if (converted.elements.length > 0) {
              api.scrollToContent(converted.elements as never, {
                fitToViewport: true,
                viewportZoomFactor: 0.85,
                maxZoom: 1.0,
                animate: false,
              });
            }
          }

          return {
            direction: 'mermaid_to_excalidraw',
            elements: [...converted.elements],
            files: converted.files as unknown as Record<string, unknown>,
            applied: Boolean(params.applyToCanvas),
          };
        },

        browse_whiteboard_marketplace: async (params): Promise<BrowseWhiteboardMarketplaceResult> => {
          const [libMod, excalMod] = await Promise.all([
            import('./lib/excalidraw-library'),
            import('@excalidraw/excalidraw'),
          ]);
          const [localItems, hiddenStarterIds] = await Promise.all([
            libMod.loadExcalidrawLibrary(),
            libMod.getHiddenStarterItemIds(),
          ]);
          const starterItems = libMod.buildCuratedStarterLibrary(
            excalMod.convertToExcalidrawElements as never
          );
          const catalog =
            params.source !== 'local'
              ? await libMod.fetchExcalidrawMarketplaceCatalog()
              : undefined;
          return libMod.searchLocalAndMarketplaceStencils(params, {
            localItems,
            starterItems,
            hiddenStarterIds,
            ...(catalog ? { catalog } : {}),
          });
        },

        install_whiteboard_library: async (params): Promise<InstallWhiteboardLibraryResult> => {
          const libMod = await import('./lib/excalidraw-library');
          let result: Awaited<ReturnType<typeof libMod.installOfficialMarketplaceLibrary>>;
          try {
            result = await libMod.installOfficialMarketplaceLibrary(params.libraryUrl, {
              category: params.category,
            });
          } catch (err) {
            throw new McpToolErrorClass(err instanceof Error ? err.message : String(err));
          }

          for (const api of whiteboardApisRef.current.values()) {
            try {
              await api.updateLibrary({
                libraryItems: result.mergedItems,
                merge: true,
              });
            } catch (err) {
              console.warn('[App] Failed to update live whiteboard library:', err);
            }
          }

          return {
            libraryUrl: result.libraryUrl,
            normalizedUrl: result.normalizedUrl,
            category: result.category,
            addedCount: result.addedCount,
            totalLibraryItems: result.totalLibraryItems,
            addedStencils: result.addedStencils,
          };
        },
      };
    },
    []
  );

  const connectMcpBridge = useCallback(
    async (
      port: number,
      token: string,
      opts?: { openDrawer?: boolean; closeModal?: boolean }
    ) => {
      const {
        McpLoopbackClient: ClientCtor,
        McpToolError: ToolErrorCtor,
        saveBridgeConfig,
      } = await import('./lib/mcp-client');

      const normalizedToken = token.trim().toLowerCase();
      mcpClientRef.current?.disconnect();
      mcpClientRef.current = null;
      setMcpBridgePort(port);
      setMcpPairingToken(normalizedToken);
      setMcpConnectionError(null);

      const client = new ClientCtor({
        port,
        token: normalizedToken,
        autoReconnect: true,
        handlers: createWhiteboardBridgeHandlers(ToolErrorCtor),
        onStateChange: (state) => setMcpConnectionState(state),
        onError: (err) => setMcpConnectionError(err.message),
        onWorkspaceSync: (snapshot) => {
          void handleMcpWorkspaceSyncRef.current(snapshot);
        },
      });
      mcpClientRef.current = client;

      try {
        await client.connect({ port, token: normalizedToken, autoReconnect: true });
        await saveBridgeConfig({ port, token: normalizedToken, autoConnect: true });
        if (opts?.openDrawer) {
          setShowMcpDrawer(true);
        }
        if (opts?.closeModal) {
          setShowMcpSetupModal(false);
        }
      } catch (err) {
        if (mcpClientRef.current === client) {
          client.disconnect();
          mcpClientRef.current = null;
        }
        const message = err instanceof Error ? err.message : String(err);
        setMcpConnectionError(message);
        setMcpConnectionState('disconnected');
        throw err;
      }
    },
    [createWhiteboardBridgeHandlers]
  );

  const connectMcpBridgeRef = useRef(connectMcpBridge);
  useEffect(() => {
    connectMcpBridgeRef.current = connectMcpBridge;
  }, [connectMcpBridge]);

  const handleDisconnectMcp = useCallback(async () => {
    mcpClientRef.current?.disconnect();
    mcpClientRef.current = null;
    setMcpConnectionState('disconnected');
    setMcpConnectionError(null);
    try {
      const { saveBridgeConfig, clearBridgeConfig, isValidPairingToken } = await import(
        './lib/mcp-client'
      );
      if (isValidPairingToken(mcpPairingToken)) {
        await saveBridgeConfig({
          port: mcpBridgePort,
          token: mcpPairingToken,
          autoConnect: false,
        });
      } else {
        await clearBridgeConfig();
      }
    } catch (err) {
      console.warn('Failed to persist MCP disconnect state:', err);
    }
  }, [mcpBridgePort, mcpPairingToken]);

  const handleGenerateMcpToken = useCallback(async (): Promise<string> => {
    const { rotatePairingToken } = await import('./lib/mcp-client');
    const record = await rotatePairingToken();
    setMcpPairingToken(record.token);
    return record.token;
  }, []);

  const handleMcpResync = useCallback(async () => {
    const client = mcpClientRef.current;
    if (!client?.isConnected()) return;
    setMcpIsSyncing(true);
    try {
      const snapshot = await client.requestWorkspaceSync();
      await handleMcpWorkspaceSyncRef.current(snapshot);
      setMcpConnectionError(null);
    } catch (err) {
      setMcpConnectionError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpIsSyncing(false);
    }
  }, []);

  useEffect(() => {
    if (!persistence.workspaceReady || mcpAutoConnectAttemptedRef.current) return;
    mcpAutoConnectAttemptedRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const { getBridgeConfig, getPairingToken, isValidPairingToken } = await import(
          './lib/mcp-client'
        );
        const config = await getBridgeConfig();
        if (cancelled) return;
        if (config) {
          setMcpBridgePort(config.port);
          if (config.token) {
            setMcpPairingToken(config.token);
          }
          if (config.autoConnect && isValidPairingToken(config.token)) {
            await connectMcpBridgeRef.current(config.port, config.token, {
              openDrawer: false,
              closeModal: false,
            });
          }
        } else {
          const existingToken = await getPairingToken();
          if (!cancelled && existingToken?.token) {
            setMcpPairingToken(existingToken.token);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setMcpConnectionError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [persistence.workspaceReady]);

  useEffect(() => {
    return () => {
      mcpClientRef.current?.disconnect();
      mcpClientRef.current = null;
    };
  }, []);

  const syncedMcpTabs = useMemo<SyncedMcpTab[]>(
    () =>
      tabs
        .filter((tab) => tab.mcpTabId !== undefined)
        .map((tab) => ({
          id: tab.id,
          name: tab.name,
          path: tab.relativePath,
          isWhiteboard: tab.name.toLowerCase().endsWith('.excalidraw'),
          dirty: isDirty(tab.content, tab.savedContentHash),
          isActive: tab.id === activeTabId,
        })),
    [tabs, activeTabId]
  );

  const handleOpenRenameDialog = useCallback((tabId: number) => {
    const target = tabs.find((t) => t.id === tabId);
    if (!target) return;
    setRenameTargetTabId(tabId);
    setRenameTargetName(target.name);
    setRenameDialogOpen(true);
  }, [tabs]);

  const handleOpenSaveAsDialog = useCallback((tabId?: number) => {
    const id = tabId ?? activeTabId;
    const target = tabs.find((t) => t.id === id);
    if (!target) return;
    setSaveAsTargetTabId(id);
    setSaveAsTargetName(target.name);
    setSaveAsTargetLanguage(target.language);
    setSaveAsDialogOpen(true);
  }, [activeTabId, tabs]);

  const handleSaveTabAs = useCallback(
    async (filename: string, format: SaveAsFormat) => {
      if (saveAsTargetTabId === null) return;
      const result = await saveTabAs(saveAsTargetTabId, filename, format);
      if (result.success) {
        showAlertMessage(`Saved ${result.filename}`, 'success');
      }
      return result;
    },
    [saveAsTargetTabId, saveTabAs, showAlertMessage]
  );

  const handleSave = useCallback(() => {
    if (!activeTab) return;
    if (isUntitledTab(activeTab)) {
      handleOpenSaveAsDialog(activeTab.id);
    } else {
      void downloadFile();
    }
  }, [activeTab, handleOpenSaveAsDialog, downloadFile]);

  useEffect(() => {
    document.title = activeTab?.name ? `${activeTab.name} — Oh My NotepadXX` : 'Oh My NotepadXX';
  }, [activeTab?.name]);

  useEffect(() => {
    const scrollLock = scrollLockRef.current;
    return () => {
      cancelScheduledWrites();
      if (scrollLock.timer) clearTimeout(scrollLock.timer);
    };
  }, [cancelScheduledWrites]);

  // Updates use the same exclusive live-workspace barrier as restore.
  const {
    offlineReady,
    isInstalled,
    canInstall,
    installApp,
    checkForUpdates,
    isCheckingUpdate,
    updateStatus,
    updateCheckResult,
    applyUpdate,
  } = usePWA({
    beforeUpdate: async () => {
      repoStatusRef.current?.stop();
      if (!tabsRef.current.length) throw new Error('Workspace is still loading. Retry the update after notes appear.');
      if (persistence.mutationGateRef.current) throw new Error('A workspace operation is already in progress.');
      persistence.lockWorkspace('update', true);
      try {
        await persistence.flushWorkspace();
      } catch (error) {
        persistence.lockWorkspace('update', false);
        throw error;
      }
    },
    onUpdateError: (error) => {
      persistence.lockWorkspace('update', false);
      persistence.setStorageWarning(
        `Update postponed: ${error instanceof Error ? error.message : String(error)}. Download notes or use Emergency backup below.`
      );
    },
  });
  useOfflineReadyToast(offlineReady);

  const handleCheckForUpdate = useCallback(() => {
    void checkForUpdates();
  }, [checkForUpdates]);

  const handleSyncCursorToLine = useCallback(
    (sourcePaneId: PaneId, line: number) => {
      const otherPaneId: PaneId = sourcePaneId === 'a' ? 'b' : 'a';
      const targetEditor =
        layoutRef.current.split && editorsRef.current[otherPaneId]
          ? editorsRef.current[otherPaneId]
          : (editorsRef.current[sourcePaneId] || activeEditor);

      if (targetEditor) {
        targetEditor.setPosition({ lineNumber: line, column: 1 });
        targetEditor.revealPositionInCenter({ lineNumber: line, column: 1 });
        targetEditor.focus();
      }
    },
    [activeEditor]
  );

  const macroRecorder = useMacroRecorder(
    activeEditor,
    useCallback(async (ed: monacoType.editor.IStandaloneCodeEditor, macro: Macro, repeatCount?: number) => {
      await executeMacroWithRepeat(ed, macro, repeatCount);
    }, [])
  );

  const setTheme = async (newTheme: Theme) => {
    if (persistence.mutationGateRef.current) return;
    themeRef.current = newTheme;
    setThemeState(newTheme);
    try {
      localStorage.setItem('notepadxx_theme', newTheme);
    } catch {
      // Safe storage fallback
    }
    await persistence.saveSetting('theme', newTheme);
    applyTheme(newTheme);
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handleSystemThemeChange = () => {
      if (theme === 'system') {
        applyTheme('system');
      }
    };
    mql.addEventListener?.('change', handleSystemThemeChange);
    return () => {
      mql.removeEventListener?.('change', handleSystemThemeChange);
    };
  }, [applyTheme, theme]);

  // First-time Welcome Modal & Returning-user What's New Modal auto-open
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const isE2E = Boolean(navigator.webdriver);
    let isWelcomeDismissed = false;
    let lastSeenVersion: string | null = null;
    let isMuted = false;

    try {
      isWelcomeDismissed = localStorage.getItem(WELCOME_DISMISSED_KEY) === 'true';
      lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_KEY);
      isMuted = localStorage.getItem(PATCH_NOTES_MUTED_KEY) === 'true';
    } catch {
      // Safe storage fallback
    }

    if (!isWelcomeDismissed) {
      try {
        localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_VERSION);
      } catch {
        // Safe storage fallback
      }
      if (!isE2E) {
        setShowWelcomeModal(true);
      }
      return;
    }

    if (
      shouldAutoOpenPatchNotes({
        welcomeDismissed: isWelcomeDismissed,
        lastSeenVersion,
        currentVersion: APP_VERSION,
        muted: isMuted,
        isWebdriver: isE2E,
      })
    ) {
      setShowPatchNotesModal(true);
    } else if (isMuted && lastSeenVersion !== APP_VERSION) {
      try {
        localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_VERSION);
      } catch {
        // Safe storage fallback
      }
    }
  }, []);

  // Global Ctrl + Mouse Wheel Zoom
  useEffect(() => {
    const handleWheelZoom = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setFontSize((prev) => {
        const next = e.deltaY < 0 ? Math.min(32, prev + 1) : Math.max(10, prev - 1);
        if (next !== prev && !mutationGateRef.current) {
          void saveSetting('fontSize', next);
        }
        return next;
      });
    };

    window.addEventListener('wheel', handleWheelZoom, { passive: false });
    return () => window.removeEventListener('wheel', handleWheelZoom);
  }, [mutationGateRef, saveSetting]);

  const tellMeInputRef = useRef<HTMLInputElement | null>(null);
  const tellMeTabs = useMemo(() => tabs.map((t) => ({ id: t.id, name: t.name })), [tabs]);

  // Editor pane interactions
  const handleMountEditor = useCallback((paneId: PaneId, editor: monacoType.editor.IStandaloneCodeEditor) => {
    editorsRef.current[paneId] = editor;
    editor.updateOptions({
      readOnly: persistence.mutationGateRef.current,
      domReadOnly: persistence.mutationGateRef.current,
    });
    if (layoutRef.current.focused === paneId) {
      setActiveEditor(editor);
    }
  }, [persistence.mutationGateRef]);

  const handleUnmountEditor = useCallback((paneId: PaneId) => {
    editorsRef.current[paneId] = null;
    if (layoutRef.current.focused === paneId) {
      setActiveEditor(null);
    }
  }, []);

  const handleFocusPane = (paneId: PaneId) => {
    if (persistence.mutationGateRef.current) return;
    if (layoutRef.current.focused !== paneId) {
      updateLayout({ ...layoutRef.current, focused: paneId });
    }
    const ed = editorsRef.current[paneId];
    setActiveEditor(ed);
    ed?.focus();
  };

  // Split & Pane Actions
  const handleSplit = async (direction: 'horizontal' | 'vertical') => {
    if (persistence.mutationGateRef.current) return;
    if (isSplittingRef.current) return;
    isSplittingRef.current = true;
    try {
      let currentTabs = tabsRef.current;
      let fallbackId: number | undefined;
      const currentFileId =
        layoutRef.current.panes[layoutRef.current.focused]?.fileId ?? layoutRef.current.panes.a.fileId;
      const otherTab = currentTabs.find((t) => t.id !== currentFileId);

      if (!otherTab) {
        const newId = tabOps.getNextTabId(currentTabs);
        const newTab: Tab = {
          id: newId,
          name: getNextUntitledName(currentTabs),
          content: '',
          language: 'plaintext',
          savedContentHash: fnv1a(''),
          savedContent: '',
        };
        currentTabs = [...currentTabs, newTab];
        fallbackId = newId;
      }

      const next = splitPane(layoutRef.current, direction, currentTabs, fallbackId ? () => fallbackId! : undefined);
      await persistence.commitStructuralMutation(currentTabs, next);
    } finally {
      isSplittingRef.current = false;
    }
  };

  const handleCloseSplit = () => {
    if (layoutRef.current.split) {
      const closingPane = layoutRef.current.focused === 'a' ? 'b' : 'a';
      const next = closePane(layoutRef.current, closingPane);
      persistence.commitStructuralMutation(tabsRef.current, next);
    }
  };

  const handleSwapPanes = () => {
    if (layoutRef.current.split) {
      const next = swapPanes(layoutRef.current);
      persistence.commitStructuralMutation(tabsRef.current, next);
    }
  };

  const handleToggleWrap = (paneId?: PaneId) => {
    const next = toggleWrapInLayout(layoutRef.current, paneId);
    updateLayout(next);
  };

  const handleOpenInOtherPane = async (fileId: number) => {
    if (persistence.mutationGateRef.current) return;
    let currentTabs = tabsRef.current;
    let fallbackId: number | undefined;
    const currentPaneAId = layoutRef.current.panes.a.fileId;

    if (!layoutRef.current.split && currentPaneAId === fileId) {
      const otherTab = currentTabs.find((t) => t.id !== fileId);
      if (!otherTab) {
        const newId = tabOps.getNextTabId(currentTabs);
        const newTab: Tab = {
          id: newId,
          name: getNextUntitledName(currentTabs),
          content: '',
          language: 'plaintext',
          savedContentHash: fnv1a(''),
          savedContent: '',
        };
        currentTabs = [...currentTabs, newTab];
        fallbackId = newId;
      }
    }

    const next = openInOtherPane(
      layoutRef.current,
      fileId,
      'horizontal',
      currentTabs,
      fallbackId ? () => fallbackId! : undefined
    );
    persistence.commitStructuralMutation(currentTabs, next);
  };

  const handleImportWorkspace = async (snapshot: DirectoryWorkspace) => {
    if (persistence.mutationGateRef.current) return;
    setDirectoryWorkspace(snapshot);
    const serialized = serializeDirectoryWorkspace(snapshot);
    await persistence.saveSetting('workspaceSnapshot', serialized);
  };

  const handleClearWorkspace = async () => {
    if (persistence.mutationGateRef.current) return;
    const closedWorkspaceId = directoryWorkspace?.id;
    if (closedWorkspaceId) {
      const tabsToClose = tabsRef.current.filter((t) => t.workspaceId === closedWorkspaceId);
      const dirtyTabs = tabsToClose.filter((t) => isDirty(t.content, t.savedContentHash));
      if (dirtyTabs.length > 0) {
        setShowClearWorkspaceConfirm(true);
        return;
      }
    }
    await executeClearWorkspace();
  };

  const executeClearWorkspace = async () => {
    if (persistence.mutationGateRef.current) return;
    clearAllWhiteboardScenes().catch(console.error);
    const closedWorkspaceId = directoryWorkspace?.id;
    setDirectoryWorkspace(null);
    await persistence.deleteSetting('workspaceSnapshot');

    if (closedWorkspaceId) {
      const tabsToClose = tabsRef.current.filter((t) => t.workspaceId === closedWorkspaceId);
      for (const t of tabsToClose) {
        tabOps.detachAndDisposeModel(t.id);
        deleteWhiteboardScene(getWhiteboardSceneId(t.id)).catch(console.error);
      }
      const remainingTabs = tabsRef.current.filter((t) => t.workspaceId !== closedWorkspaceId);
      if (remainingTabs.length === 0) {
        const newId = tabOps.getNextTabId([]);
        const newTab: Tab = {
          id: newId,
          name: getNextUntitledName([]),
          content: '',
          language: 'plaintext',
          savedContentHash: fnv1a(''),
          savedContent: '',
        };
        const singleLayout = createInitialLayout(newId);
        persistence.commitStructuralMutation([newTab], singleLayout);
      } else {
        const nextLayout = sanitizeLayout(layoutRef.current, remainingTabs);
        persistence.commitStructuralMutation(remainingTabs, nextLayout);
      }
    }
    setShowClearWorkspaceConfirm(false);
    toast.success('Workspace cleared and closed');
  };

  const handlePreviewNavigate = (href: string) => {
    const cleanHref = href.trim();
    const filename = cleanHref.split('/').pop() || cleanHref;

    if (directoryWorkspace) {
      const matchedFile = directoryWorkspace.files.find((f) =>
        matchesPreviewWorkspaceFile(f.path, cleanHref)
      );
      if (matchedFile) {
        handleOpenWorkspaceFile(matchedFile, directoryWorkspace);
        return;
      }
    }

    const matchedTab = tabsRef.current.find(
      (t) => t.relativePath === cleanHref || t.name === filename || t.name.toLowerCase() === filename.toLowerCase()
    );
    if (matchedTab) {
      const res = switchTabInLayout(layoutRef.current, matchedTab.id);
      updateLayout(res.layout);
      return;
    }

    toast(`Relative link: "${href}". Navigation inside the preview is sandboxed.`);
  };

  const handleFind = () => {
    const editor = editorsRef.current[layout.focused] || editorsRef.current.a;
    if (editor) {
      editor.getAction('actions.find')?.run();
    }
  };

  const handleReplace = () => {
    const editor = editorsRef.current[layout.focused] || editorsRef.current.a;
    if (editor) {
      editor.getAction('editor.action.startFindReplaceAction')?.run();
    }
  };

  const handleFormatDocument = useCallback(async () => {
    if (persistence.mutationGateRef.current) return;
    const focusedPane = layoutRef.current.focused;
    const pane = layoutRef.current.panes[focusedPane];
    const currentFileId = pane?.fileId ?? activeTabId;
    const tab = tabsRef.current.find((t) => t.id === currentFileId) ?? activeTab;
    if (!tab) return;

    const tabId = tab.id;
    if (formattingInFlightRef.current.has(tabId)) return;
    formattingInFlightRef.current.add(tabId);

    try {
      const rawEditor =
        editorsRef.current[focusedPane] ?? (pane?.role !== 'preview' ? activeEditor : null);
      const editor =
        rawEditor?.getModel?.()?.uri.toString() === `file:///${tabId}` ? rawEditor : null;
      const model = editor?.getModel?.();
      const content =
        model && (typeof model.isDisposed !== 'function' || !model.isDisposed())
          ? model.getValue()
          : tab.content;

      await formatActiveDocument({
        content,
        language: tab.language,
        editor,
        onUpdateContent: (nextContent) => {
          updateContentForFile(tabId, nextContent);
          if (!editor) {
            syncFormattedMonacoModel(tabId, nextContent);
          }
        },
        onSwitchLanguage: async (detectedLanguage) => {
          try {
            const targetModel = findLiveMonacoModel(tabId);
            if (targetModel) {
              monaco.editor.setModelLanguage?.(targetModel, detectedLanguage);
            }
          } catch (err) {
            console.warn('Failed to update model language:', err);
          }
          await updateLanguage(detectedLanguage, { tabId, manual: false });
        },
      });
    } finally {
      formattingInFlightRef.current.delete(tabId);
    }
  }, [activeEditor, activeTab, activeTabId, persistence.mutationGateRef, updateContentForFile, updateLanguage]);

  const handleToggleMarkdownPreview = (paneId?: PaneId) => {
    if (persistence.mutationGateRef.current) return;
    const targetPane = paneId || layoutRef.current.focused;
    const tab = tabsRef.current.find((t) => t.id === layoutRef.current.panes[targetPane]?.fileId);
    if (!isPreviewable(tab)) {
      showAlertMessage('Preview is available for Markdown and HTML documents only.');
      return;
    }
    updateLayout(togglePreviewInLayout(layoutRef.current, targetPane));
  };

  const handleSideBySidePreview = () => {
    if (persistence.mutationGateRef.current) return;
    scrollLockRef.current.activeSource = null;
    const currentFocusedPane = layoutRef.current.focused;
    const currentFileId = layoutRef.current.panes[currentFocusedPane]?.fileId;
    if (!currentFileId) return;
    if (!isPreviewable(tabsRef.current.find((t) => t.id === currentFileId))) {
      showAlertMessage('Preview is available for Markdown and HTML documents only.');
      return;
    }

    const updated: LayoutState = {
      ...layoutRef.current,
      split: true,
      direction: 'horizontal',
      sizes: layoutRef.current.split ? layoutRef.current.sizes : [50, 50],
      focused: 'a',
      panes: {
        a: { ...layoutRef.current.panes[currentFocusedPane]!, fileId: currentFileId, role: 'editor' },
        b: { fileId: currentFileId, wrap: false, role: 'preview' },
      },
    };
    updateLayout(updated);
  };

  const handleMountPreview = useCallback((paneId: PaneId, container: HTMLDivElement | null) => {
    previewContainersRef.current[paneId] = container;
    if (container) {
      const otherPaneId: PaneId = paneId === 'a' ? 'b' : 'a';
      const companionEditor = editorsRef.current[otherPaneId];
      if (companionEditor) {
        const layoutInfo = companionEditor.getLayoutInfo();
        const maxScroll = companionEditor.getScrollHeight() - (layoutInfo ? layoutInfo.height : 0);
        const ratio = maxScroll > 0 ? companionEditor.getScrollTop() / maxScroll : 0;
        const targetMax = container.scrollHeight - container.clientHeight;
        if (targetMax > 0 && ratio > 0) {
          container.scrollTop = ratio * targetMax;
        }
      }
    }
  }, []);

  const handleEditorScrollRatio = useCallback((sourcePaneId: PaneId, ratio: number) => {
    if (scrollLockRef.current.activeSource === 'preview') return;

    const otherPaneId: PaneId = sourcePaneId === 'a' ? 'b' : 'a';
    const targetPreview = previewContainersRef.current[otherPaneId];
    if (layoutRef.current.split && layoutRef.current.panes[otherPaneId]?.role === 'preview' && targetPreview) {
      const maxScroll = targetPreview.scrollHeight - targetPreview.clientHeight;
      if (maxScroll > 0) {
        scrollLockRef.current.activeSource = 'editor';
        targetPreview.scrollTop = ratio * maxScroll;
        targetPreview.dispatchEvent(new Event('scroll'));
        scrollLockRef.current.activeSource = null;
      }
    }
  }, []);

  const handlePreviewScrollRatio = useCallback((sourcePaneId: PaneId, ratio: number) => {
    if (scrollLockRef.current.activeSource === 'editor') return;

    const otherPaneId: PaneId = sourcePaneId === 'a' ? 'b' : 'a';
    const targetEditor = editorsRef.current[otherPaneId];
    if (layoutRef.current.split && layoutRef.current.panes[otherPaneId]?.role !== 'preview' && targetEditor) {
      const maxScroll = targetEditor.getScrollHeight() - targetEditor.getLayoutInfo().height;
      if (maxScroll > 0) {
        scrollLockRef.current.activeSource = 'preview';
        targetEditor.setScrollTop(ratio * maxScroll);
        scrollLockRef.current.activeSource = null;
      }
    }
  }, []);

  const handleSelectSearchMatch = (match: SearchMatch, options?: { focusEditor?: boolean }) => {
    const targetLayout = switchTabInLayout(layoutRef.current, match.fileId).layout;
    updateLayout(targetLayout);

    const jump: PendingCursorJump = {
      fileId: match.fileId,
      line: match.line,
      column: match.column,
      length: match.length,
    };
    setPendingCursorJump(jump);

    const targetPaneId = targetLayout.focused;
    const editor = editorsRef.current[targetPaneId] || editorsRef.current.a;

    if (editor) {
      const uri = monaco.Uri.parse(`file:///${match.fileId}`);
      let targetModel = monaco.editor.getModel(uri);
      if (!targetModel || targetModel.isDisposed()) {
        const targetTab = tabs.find((t) => t.id === match.fileId);
        if (targetTab) {
          targetModel = monaco.editor.createModel(targetTab.content, targetTab.language, uri);
        }
      }
      if (targetModel && editor.getModel() !== targetModel) {
        editor.setModel(targetModel);
      }
      if (options?.focusEditor !== false) {
        editor.focus();
      }
      const range = new monaco.Range(
        match.line,
        match.column,
        match.line,
        match.column + match.length
      );
      editor.setSelection(range);
      editor.revealPositionInCenter({
        lineNumber: match.line,
        column: match.column,
      });
      setPendingCursorJump(null);
    }
  };

  const { executeCommand: handleExecuteCommand } = useCommandMap({
    mutationGateRef: persistence.mutationGateRef,
    activeTabId,
    layout,
    editorsRef,
    setHelpTopic,
    setShowHelpDialog,
    addTab,
    addFileWithTemplate,
    addWhiteboardTab,
    closeTab,
    setQuickSlashAction,
    saveSetting: persistence.saveSetting,
    showAlertMessage,
    setShowNewFileDialog,
    setSearchInitialQuery,
    setShowSearchDrawer,
    handleSideBySidePreview,
    handleToggleMarkdownPreview,
    handleOpenClick,
    downloadFile,
    handleSplit,
    handleCloseSplit,
    handleSwapPanes,
    handleToggleWrap,
    setShowScriptRunner,
    setShowAbout,
    setShowDiffDialog,
    setShowExportDialog,
    setShowWorkspaceSidebar,
    handleClearWorkspace,
    setShowOutlinePanel,
    createBackup: persistence.createBackup,
    handleRestoreClick: persistence.handleRestoreClick,
    setShowWelcomeModal,
    setShowPatchNotesModal,
    installApp,
    handleOpenRenameDialog,
    handleOpenSaveAsDialog,
  });

  // Capture-phase shortcuts
  useShortcuts({
    disabled: persistence.mutationLocked || !persistence.workspaceReady,
    onSave: handleSave,
    onSaveAs: () => handleOpenSaveAsDialog(activeTabId),
    onOpen: handleOpenClick,
    onNewTab: addTab,
    onNewFile: () => setShowNewFileDialog(true),
    onTemplates: () => setShowNewFileDialog(true),
    onCloseTab: () => closeTab(activeTabId),
    onRename: () => handleOpenRenameDialog(activeTabId),
    onNextTab: handleNextTab,
    onPrevTab: handlePrevTab,
    onSplitRight: () => handleSplit('horizontal'),
    onSplitDown: () => handleSplit('vertical'),
    onFocusPane1: () => handleFocusPane('a'),
    onFocusPane2: () => {
      if (layout.split) handleFocusPane('b');
    },
    onSwapPanes: handleSwapPanes,
    onCloseSplit: handleCloseSplit,
    onToggleWrap: () => handleToggleWrap(),
    onZenMode: () => setIsZenMode((prev) => !prev),
    onCommandBar: () => setShowCommandBar(true),
    onTellMe: () => tellMeInputRef.current?.focus(),
    onScriptRunner: () => setShowScriptRunner(true),
    onSearch: () => setShowSearchDrawer((v) => !v),
    onMarkdownPreview: () => handleToggleMarkdownPreview(),
    onDiff: () => setShowDiffDialog(true),
    onExport: () => setShowExportDialog(true),
    onWorkspace: () => setShowWorkspaceSidebar((v) => !v),
    onOutline: () => setShowOutlinePanel((v) => !v),
    onFormatDocument: () => {
      void handleFormatDocument();
    },
    quickSlashAction,
  });

  // Macro Replay Hotkey (F4 / Ctrl+Shift+R)
  useEffect(() => {
    const handleMacroHotkeys = (event: KeyboardEvent) => {
      if (persistence.mutationGateRef.current || event.isComposing) return;
      if (matchesShortcut(event, 'F4') || matchesShortcut(event, 'Ctrl+Shift+R')) {
        const target = event.target as HTMLElement | null;
        if (isTypingInputOutsideEditor(target)) return;

        event.preventDefault();
        event.stopPropagation();
        const ed = editorsRef.current[layoutRef.current.focused] || activeEditor;
        if (ed) {
          void macroRecorder.replayCurrent(ed, 1);
        }
      }
    };

    window.addEventListener('keydown', handleMacroHotkeys, { capture: true });
    return () => window.removeEventListener('keydown', handleMacroHotkeys, { capture: true });
  }, [activeEditor, macroRecorder, persistence.mutationGateRef]);

  const otherPaneFileId = layout.split
    ? layout.focused === 'a'
      ? layout.panes.b?.fileId
      : layout.panes.a.fileId
    : undefined;

  const currentPaneWrap = layout.panes[layout.focused]?.wrap ?? false;

  return (
    <div
      className="h-screen h-dvh flex flex-col bg-background text-foreground overflow-hidden"
      onClickCapture={(event) => {
        if (persistence.mutationGateRef.current) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {/* Hidden Open File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept={FILE_PICKER_ACCEPT_ATTRIBUTE}
        className="hidden"
        onChange={openFileFromDisk}
        data-testid="hidden-file-input"
      />

      <Toaster position="bottom-right" />
      {persistence.storageWarning && (
        <div role="status" data-testid="storage-warning" className="border-b border-amber-500 p-2 text-sm">
          {persistence.storageWarning}
          <Button size="sm" variant="outline" onClick={() => void persistence.flushWorkspace().catch(() => undefined)}>
            Retry storage
          </Button>
          <Button size="sm" variant="outline" onClick={downloadFile}>
            Download note
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => persistence.downloadBackup(makeBackup(persistence.captureWorkspace()), true)}
          >
            Emergency backup (live workspace)
          </Button>
        </div>
      )}
      {persistence.mutationLocked && (
        <div role="status">Protecting workspace — editing paused until this operation completes.</div>
      )}

      {/* Menubar / Toolbar */}
      {isZenMode ? (
        <div className="bg-muted/90 px-3 py-1.5 flex justify-between items-center border-b select-none transition-all duration-200">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span className="font-semibold text-foreground" data-testid="zen-mode-title">
              {activeTab?.name || 'Untitled'}
            </span>
            <span>•</span>
            <span>{languageLabel(activeTab?.language || 'plaintext')}</span>
            {activeTab && isDirty(activeTab.content, activeTab.savedContentHash) && (
              <span className="text-amber-500 font-bold leading-none" title="Unsaved changes">●</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsZenMode(false)}
              data-testid="zen-mode-exit-btn"
              title="Exit Zen Mode (Ctrl+K Z)"
              className="h-7 text-xs"
            >
              <Minimize2 size={13} className="mr-1" />
              <span>Exit Zen</span>
            </Button>
          </div>
        </div>
      ) : (
        <RibbonToolbar
          activeTabId={activeRibbonTab}
          onTabChange={setActiveRibbonTab}
          onAddTab={addTab}
          onAddTemplate={addFileWithTemplate}
          onOpenNewFileDialog={() => setShowNewFileDialog(true)}
          onOpenFile={handleOpenClick}
          onSaveFile={handleSave}
          onSaveAsFile={() => handleOpenSaveAsDialog(activeTabId)}
          onCloseTab={() => closeTab(activeTabId)}
          finishMenuAction={finishMenuAction}
          pendingMenuActionRef={pendingMenuActionRef}
          showSearchDrawer={showSearchDrawer}
          onToggleSearchDrawer={() => setShowSearchDrawer((v) => !v)}
          onFind={handleFind}
          onReplace={handleReplace}
          onFormatDocument={handleFormatDocument}
          showDiffDialog={showDiffDialog}
          onOpenDiffDialog={() => setShowDiffDialog(true)}
          splitActive={layout.split}
          splitDirection={layout.direction}
          onSplit={handleSplit}
          wordWrap={currentPaneWrap}
          onToggleWrap={() => handleToggleWrap()}
          showWorkspaceSidebar={showWorkspaceSidebar}
          onToggleWorkspaceSidebar={() => setShowWorkspaceSidebar((v) => !v)}
          showOutlinePanel={showOutlinePanel}
          onToggleOutlinePanel={() => setShowOutlinePanel((v) => !v)}
          showExportDialog={showExportDialog}
          onOpenExportDialog={() => setShowExportDialog(true)}
          onEnterZenMode={() => setIsZenMode(true)}
          currentLanguage={activeTab?.language || 'plaintext'}
          onLanguageChange={updateLanguage}
          currentFontSize={fontSize}
          onFontSizeChange={async (value) => {
            if (persistence.mutationGateRef.current) return;
            setFontSize(value);
            await persistence.saveSetting('fontSize', value);
          }}
          onCreateBackup={persistence.createBackup}
          onRestoreClick={persistence.handleRestoreClick}
          onNewWhiteboard={addWhiteboardTab}
          theme={theme}
          onThemeChange={setTheme}
          macroToolbarProps={{
            editor: activeEditor,
            state: macroRecorder.state,
            currentMacro: macroRecorder.currentMacro,
            actionCount: macroRecorder.actionCount,
            onStartRecording: macroRecorder.startRecording,
            onPauseRecording: macroRecorder.pauseRecording,
            onResumeRecording: macroRecorder.resumeRecording,
            onStopRecording: macroRecorder.stopRecording,
            onReplayCurrent: (count) => macroRecorder.replayCurrent(activeEditor, count),
            onOpenLibrary: () => setShowMacroLibrary(true),
            onOpenScriptRunner: () => setShowScriptRunner(true),
            disabled: persistence.mutationLocked || !persistence.workspaceReady,
          }}
          onOpenCommandBar={() => setShowCommandBar(true)}
          onExecuteCommand={handleExecuteCommand}
          openTabs={tellMeTabs}
          onFocusTab={handleTabClick}
          tellMeInputRef={tellMeInputRef}
          onOpenHelp={(topic) => {
            setHelpTopic(topic || 'overview');
            setShowHelpDialog(true);
          }}
          onOpenAbout={() => setShowAbout(true)}
          onOpenWelcome={() => setShowWelcomeModal(true)}
          onOpenPatchNotes={() => setShowPatchNotesModal(true)}
          onOpenMcpSetup={() => setShowMcpSetupModal(true)}
          mcpConnectionState={mcpConnectionState}
          showMcpDrawer={showMcpDrawer}
          onToggleMcpDrawer={() => setShowMcpDrawer((v) => !v)}
          isAppInstalled={isInstalled}
          canInstallApp={canInstall}
          onInstallApp={installApp}
          onOpenOfflineModal={() => setShowOfflineModal(true)}
          onCheckForUpdate={handleCheckForUpdate}
          isCheckingUpdate={isCheckingUpdate}
        />
      )}

      {/* Editor Main Content Area */}
      <div className="flex-1 w-full min-h-0 overflow-hidden relative">
        {(() => {
          const renderEditorPanes = () => {
            if (layout.split && layout.panes.b) {
              return (
                <ResizablePanelGroup
                  key={isMobile ? 'vertical' : layout.direction}
                  direction={isMobile ? 'vertical' : layout.direction}
                  onLayout={(sizes) => {
                    if (
                      sizes.length === 2 &&
                      !persistence.mutationGateRef.current &&
                      layoutRef.current.split &&
                      (sizes[0] !== layoutRef.current.sizes[0] || sizes[1] !== layoutRef.current.sizes[1])
                    ) {
                      const updated: LayoutState = {
                        ...layoutRef.current,
                        sizes: [sizes[0], sizes[1]],
                      };
                      persistence.setLayout(updated);
                    }
                  }}
                >
                  <ResizablePanel defaultSize={layout.sizes[0]} minSize={15}>
                    {(() => {
                      const paneATab = tabs.find((t) => t.id === layout.panes.a.fileId) || tabs[0];
                      return (
                        <EditorPane
                          paneId="a"
                          fileId={paneATab?.id || 1}
                          tabName={paneATab?.name || 'Untitled'}
                          language={paneATab?.language || 'plaintext'}
                          content={paneATab?.content || ''}
                          isDirty={paneATab ? isDirty(paneATab.content, paneATab.savedContentHash) : false}
                          wrap={layout.panes.a.wrap}
                          isFocused={layout.focused === 'a'}
                          isSplit={true}
                          fontSize={fontSize}
                          theme={theme}
                          workspaceGeneration={persistence.workspaceGeneration}
                          readOnly={persistence.mutationLocked}
                          previewMode={panePreviews.a}
                          isPrimaryExportPane={!layout.split || !panePreviews.b || layout.focused === 'a'}
                          onTogglePreview={() => handleToggleMarkdownPreview('a')}
                          onPreviewToSide={handleSideBySidePreview}
                          onFocus={() => handleFocusPane('a')}
                          onChangeContent={(val) => updateContentForFile(paneATab?.id || 1, val)}
                          onToggleWrap={() => handleToggleWrap('a')}
                          onSwapPanes={handleSwapPanes}
                          onClosePane={() => {
                            persistence.commitStructuralMutation(tabsRef.current, closePane(layoutRef.current, 'a'));
                          }}
                          onMountEditor={handleMountEditor}
                          onUnmountEditor={handleUnmountEditor}
                          onMountPreview={handleMountPreview}
                          onEditorScrollRatio={handleEditorScrollRatio}
                          onPreviewScrollRatio={handlePreviewScrollRatio}
                          pendingCursorJump={pendingCursorJump}
                          onClearPendingCursorJump={() => setPendingCursorJump(null)}
                          onSyncCursorToLine={handleSyncCursorToLine}
                          onNavigate={handlePreviewNavigate}
                          externalSyncVersion={externalSyncVersions[paneATab?.id || 1] ?? 0}
                          onWhiteboardApiReady={handleWhiteboardApiReady}
                        />
                      );
                    })()}
                  </ResizablePanel>

                  <ResizableHandle withHandle />

                  <ResizablePanel defaultSize={layout.sizes[1]} minSize={15}>
                    {(() => {
                      const paneBTab =
                        tabs.find((t) => t.id === layout.panes.b?.fileId) ||
                        tabs.find((t) => t.id !== layout.panes.a.fileId) ||
                        tabs[0];
                      return (
                        <EditorPane
                          paneId="b"
                          fileId={paneBTab?.id || 1}
                          tabName={paneBTab?.name || 'Untitled'}
                          language={paneBTab?.language || 'plaintext'}
                          content={paneBTab?.content || ''}
                          isDirty={paneBTab ? isDirty(paneBTab.content, paneBTab.savedContentHash) : false}
                          wrap={layout.panes.b?.wrap ?? false}
                          isFocused={layout.focused === 'b'}
                          isSplit={true}
                          fontSize={fontSize}
                          theme={theme}
                          workspaceGeneration={persistence.workspaceGeneration}
                          readOnly={persistence.mutationLocked}
                          previewMode={panePreviews.b}
                          isPrimaryExportPane={layout.split && panePreviews.b && (!panePreviews.a || layout.focused === 'b')}
                          onTogglePreview={() => handleToggleMarkdownPreview('b')}
                          onPreviewToSide={handleSideBySidePreview}
                          onFocus={() => handleFocusPane('b')}
                          onChangeContent={(val) => updateContentForFile(paneBTab?.id || 1, val)}
                          onToggleWrap={() => handleToggleWrap('b')}
                          onSwapPanes={handleSwapPanes}
                          onClosePane={() => {
                            persistence.commitStructuralMutation(tabsRef.current, closePane(layoutRef.current, 'b'));
                          }}
                          onMountEditor={handleMountEditor}
                          onUnmountEditor={handleUnmountEditor}
                          onMountPreview={handleMountPreview}
                          onEditorScrollRatio={handleEditorScrollRatio}
                          onPreviewScrollRatio={handlePreviewScrollRatio}
                          pendingCursorJump={pendingCursorJump}
                          onClearPendingCursorJump={() => setPendingCursorJump(null)}
                          onSyncCursorToLine={handleSyncCursorToLine}
                          onNavigate={handlePreviewNavigate}
                          externalSyncVersion={externalSyncVersions[paneBTab?.id || 1] ?? 0}
                          onWhiteboardApiReady={handleWhiteboardApiReady}
                        />
                      );
                    })()}
                  </ResizablePanel>
                </ResizablePanelGroup>
              );
            }

            const currentTab = tabs.find((t) => t.id === layout.panes.a.fileId) || tabs[0];
            return (
              <EditorPane
                paneId="a"
                fileId={currentTab?.id || 1}
                tabName={currentTab?.name || 'Untitled'}
                language={currentTab?.language || 'plaintext'}
                content={currentTab?.content || ''}
                isDirty={currentTab ? isDirty(currentTab.content, currentTab.savedContentHash) : false}
                wrap={layout.panes.a.wrap}
                isFocused={true}
                isSplit={false}
                fontSize={fontSize}
                theme={theme}
                workspaceGeneration={persistence.workspaceGeneration}
                readOnly={persistence.mutationLocked}
                previewMode={panePreviews.a}
                onTogglePreview={() => handleToggleMarkdownPreview('a')}
                onPreviewToSide={handleSideBySidePreview}
                onFocus={() => handleFocusPane('a')}
                onChangeContent={(val) => updateContentForFile(currentTab?.id || 1, val)}
                onToggleWrap={() => handleToggleWrap('a')}
                onSwapPanes={handleSwapPanes}
                onClosePane={() => {}}
                onMountEditor={handleMountEditor}
                onUnmountEditor={handleUnmountEditor}
                onMountPreview={handleMountPreview}
                onEditorScrollRatio={handleEditorScrollRatio}
                onPreviewScrollRatio={handlePreviewScrollRatio}
                pendingCursorJump={pendingCursorJump}
                onClearPendingCursorJump={() => setPendingCursorJump(null)}
                onSyncCursorToLine={handleSyncCursorToLine}
                onNavigate={handlePreviewNavigate}
                externalSyncVersion={externalSyncVersions[currentTab?.id || 1] ?? 0}
                onWhiteboardApiReady={handleWhiteboardApiReady}
              />
            );
          };

          return (
            <div className="flex-1 w-full h-full min-h-0 overflow-hidden relative flex">
              {showWorkspaceSidebar && (
                <div
                  className={`${
                    isMobile ? 'absolute inset-0 z-30' : 'w-64 lg:w-72 shrink-0'
                  } h-full border-r border-border flex flex-col bg-sidebar shadow-md overflow-hidden min-h-0`}
                  data-testid="workspace-sidebar"
                >
                  {isMobile && (
                    <div className="flex items-center justify-between p-2 border-b bg-muted/40 shrink-0">
                      <span className="text-xs font-semibold">Workspace Explorer</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        onClick={() => setShowWorkspaceSidebar(false)}
                        title="Close sidebar"
                        aria-label="Close workspace sidebar"
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  )}
                  <Suspense fallback={<WorkspaceTreeSkeleton />}>
                    <WorkspaceTree
                      workspace={directoryWorkspace}
                      onImport={handleImportWorkspace}
                      onOpen={handleOpenWorkspaceFile}
                      onClear={handleClearWorkspace}
                      className="flex-1 overflow-auto"
                    />
                  </Suspense>
                  <RepositoryStatus
                    ref={repoStatusRef}
                    workspace={directoryWorkspace}
                    paused={persistence.mutationLocked}
                    onOpenPath={(_wId, path) => {
                      const file = directoryWorkspace?.files.find((f) => f.path === path);
                      if (file && directoryWorkspace) void handleOpenWorkspaceFile(file, directoryWorkspace);
                    }}
                    className="border-t max-h-48 overflow-auto"
                  />
                </div>
              )}
              {showSearchDrawer && (
                <div
                  className={`${
                    isMobile ? 'absolute inset-0 z-30' : 'w-80 lg:w-96 shrink-0'
                  } h-full border-r border-border flex flex-col bg-sidebar shadow-md overflow-hidden min-h-0`}
                >
                  <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading search...</div>}>
                    <SearchDrawer
                      open={showSearchDrawer}
                      onClose={() => setShowSearchDrawer(false)}
                      files={tabs}
                      onSelectMatch={handleSelectSearchMatch}
                      initialQuery={searchInitialQuery}
                    />
                  </Suspense>
                </div>
              )}
              <div className="flex-1 h-full min-h-0 min-w-0 overflow-hidden flex flex-col">
                {/* Tab Strip */}
                <div className="bg-muted/70 px-2 pt-1.5 flex items-center space-x-1 border-b overflow-x-auto whitespace-nowrap select-none shrink-0 scrollbar-thin touch-pan-x">
                  {tabs.map((tab) => {
                    const isActiveInFocusedPane = activeTabId === tab.id;
                    const isOpenInOtherPane = otherPaneFileId === tab.id;
                    const dirty = isDirty(tab.content, tab.savedContentHash);

                    return (
                      <ContextMenu key={tab.id}>
                        <ContextMenuTrigger asChild>
                          <div
                            data-testid={`tab-item-${tab.id}`}
                            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-t text-xs cursor-pointer border border-b-0 transition-all ${
                              isActiveInFocusedPane
                                ? 'bg-background text-foreground font-medium border-border border-t-2 border-t-primary shadow-xs'
                                : isOpenInOtherPane
                                ? 'bg-secondary/70 text-foreground/80 border-border/80 border-t-2 border-t-primary/40'
                                : 'bg-muted text-muted-foreground border-transparent hover:bg-secondary/60 hover:text-foreground'
                            }`}
                            onClick={() => handleTabClick(tab.id)}
                          >
                            {editingTabId === tab.id ? (
                              <Input
                                value={tab.name}
                                onChange={(e) => updateTabName(tab.id, e.target.value)}
                                onBlur={() => setEditingTabId(null)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') setEditingTabId(null);
                                }}
                                className="bg-transparent border-none outline-hidden shadow-none p-0 h-4 text-xs w-24"
                                autoFocus
                              />
                            ) : (
                              <span
                                onDoubleClick={() => handleOpenRenameDialog(tab.id)}
                                className="truncate max-w-[8.75rem]"
                                title={tab.name}
                              >
                                {tab.name}
                              </span>
                            )}

                            {dirty && (
                              <span
                                className="text-amber-500 font-bold leading-none select-none"
                                title="Unsaved changes since last download"
                                data-testid={`tab-dirty-${tab.id}`}
                              >
                                ●
                              </span>
                            )}

                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="h-4 w-4 p-0 ml-1 hover:bg-muted-foreground/20 rounded-full"
                              onClick={(e) => {
                                e.stopPropagation();
                                closeTab(tab.id);
                              }}
                              title="Close Tab"
                              data-testid={`tab-close-btn-${tab.id}`}
                            >
                              <X size={11} />
                            </Button>
                          </div>
                        </ContextMenuTrigger>

                        <ContextMenuContent>
                          <ContextMenuItem onClick={() => handleOpenInOtherPane(tab.id)}>
                            Open in other pane
                          </ContextMenuItem>
                          <ContextMenuItem onClick={() => handleOpenRenameDialog(tab.id)}>
                            Rename tab <span className="ml-auto text-xs text-muted-foreground">F2</span>
                          </ContextMenuItem>
                          <ContextMenuItem onClick={() => handleOpenSaveAsDialog(tab.id)}>
                            Save As... <span className="ml-auto text-xs text-muted-foreground">Ctrl+Shift+S</span>
                          </ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem onClick={() => closeTab(tab.id)}>
                            Close tab
                          </ContextMenuItem>
                          <ContextMenuItem onClick={() => closeOtherTabs(tab.id)}>
                            Close other tabs
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    );
                  })}

                  {tabs.length === 0 && !persistence.workspaceReady && (
                    <div
                      className="h-7 px-3 py-1 flex items-center gap-2 border border-border border-b-transparent rounded-t bg-background shrink-0 select-none animate-pulse"
                      data-testid="tab-skeleton"
                    >
                      <Skeleton className="h-2.5 w-14 rounded" />
                      <Skeleton className="h-2.5 w-2.5 rounded" />
                    </div>
                  )}

                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2.5 rounded-t text-xs"
                    onClick={addTab}
                    title="New Tab (Alt+N)"
                    data-testid="add-tab-btn"
                  >
                    <Plus size={13} />
                  </Button>
                </div>

                {/* Editor Panes Container */}
                <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
                  {persistence.workspaceReady ? renderEditorPanes() : <EditorSkeleton />}
                </div>

                {/* Status Bar */}
                <StatusBar
                  onOpenOfflineModal={() => setShowOfflineModal(true)}
                  offlineStatus={offlineStatus}
                  line={cursorPos.line}
                  column={cursorPos.column}
                  language={languageLabel(activeTab?.language || 'plaintext')}
                />
              </div>
              {showOutlinePanel && activeTab && (
                <div
                  className={`${
                    isMobile ? 'absolute inset-0 z-30' : 'w-64 lg:w-72 shrink-0'
                  } h-full border-l border-border flex flex-col bg-background shadow-md overflow-hidden min-h-0`}
                  data-testid="outline-sidebar"
                >
                  {isMobile && (
                    <div className="flex items-center justify-between p-2 border-b bg-muted/40 shrink-0">
                      <span className="text-xs font-semibold">Symbol Outline</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0"
                        onClick={() => setShowOutlinePanel(false)}
                        title="Close outline"
                        aria-label="Close outline panel"
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  )}
                  <Suspense fallback={<OutlinePanelSkeleton />}>
                    <OutlinePanel
                      fileId={activeTab.id}
                      fileName={activeTab.name}
                      language={activeTab.language}
                      content={activeTab.content}
                      onOpenOfflineCache={() => setShowOfflineModal(true)}
                      onNavigate={({ line, column }) => {
                        const editor = editorsRef.current[layout.focused] || editorsRef.current.a;
                        editor?.setPosition({ lineNumber: line, column });
                        editor?.revealPositionInCenter({ lineNumber: line, column });
                        editor?.focus();
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {showMcpDrawer && (
                <div
                  className={`${
                    isMobile ? 'absolute inset-0 z-30' : 'w-72 lg:w-80 shrink-0'
                  } h-full border-l border-border flex flex-col bg-background shadow-md overflow-hidden min-h-0`}
                  data-testid="mcp-drawer-sidebar"
                >
                  <Suspense fallback={<OutlinePanelSkeleton />}>
                    <LocalMcpDrawer
                      connectionState={mcpConnectionState}
                      bridgePort={mcpBridgePort}
                      syncedTabs={syncedMcpTabs}
                      activeTabId={activeTabId}
                      activities={mcpActivities}
                      isSyncing={mcpIsSyncing}
                      onResync={() => void handleMcpResync()}
                      onOpenSettings={() => setShowMcpSetupModal(true)}
                      onDisconnect={() => void handleDisconnectMcp()}
                      onClose={() => setShowMcpDrawer(false)}
                      onSelectTab={(tabId) => {
                        const numericId = typeof tabId === 'number' ? tabId : Number(tabId);
                        if (Number.isFinite(numericId)) {
                          handleTabClick(numericId);
                        }
                      }}
                    />
                  </Suspense>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* New File Dialog */}
      {showNewFileDialog && (
        <Suspense fallback={<DialogSkeleton />}>
          <NewFileDialog
            open={showNewFileDialog}
            onOpenChange={setShowNewFileDialog}
            onCreate={addFileWithTemplate}
          />
        </Suspense>
      )}

      {/* Rename Tab Dialog */}
      {renameDialogOpen && (
        <Suspense fallback={<DialogSkeleton />}>
          <RenameTabDialog
            open={renameDialogOpen}
            onOpenChange={setRenameDialogOpen}
            tabId={renameTargetTabId}
            currentName={renameTargetName}
            existingTabs={tabs}
            onRename={renameTab}
          />
        </Suspense>
      )}

      {/* Save As Dialog */}
      {saveAsDialogOpen && (
        <Suspense fallback={<DialogSkeleton />}>
          <SaveAsDialog
            open={saveAsDialogOpen}
            onOpenChange={setSaveAsDialogOpen}
            tabId={saveAsTargetTabId}
            currentName={saveAsTargetName}
            currentLanguage={saveAsTargetLanguage}
            onSave={handleSaveTabAs}
          />
        </Suspense>
      )}

      {/* Offline Cache Manager Modal */}
      {showOfflineModal && (
        <Suspense fallback={<DialogSkeleton />}>
          <OfflineCacheModal
            open={showOfflineModal}
            onOpenChange={setShowOfflineModal}
          />
        </Suspense>
      )}

      {/* Command Bar Dialog */}
      {showCommandBar && (
        <Suspense fallback={null}>
          <CommandBar
            open={showCommandBar}
            onOpenChange={setShowCommandBar}
            onExecuteCommand={handleExecuteCommand}
            tabs={tellMeTabs}
            onFocusTab={handleTabClick}
            fontSize={fontSize}
            onFontSizeChange={async (value) => {
              if (persistence.mutationGateRef.current) return;
              setFontSize(value);
              await persistence.saveSetting('fontSize', value);
            }}
            onThemeChange={setTheme}
          />
        </Suspense>
      )}

      {/* Help Dialog */}
      {showHelpDialog && (
        <Suspense fallback={<DialogSkeleton />}>
          <HelpDialog
            open={showHelpDialog}
            onOpenChange={setShowHelpDialog}
            initialTopic={helpTopic}
            isAppInstalled={isInstalled}
            canInstallApp={canInstall}
            onInstallApp={installApp}
          />
        </Suspense>
      )}

      {/* Welcome & Onboarding Modal */}
      {showWelcomeModal && (
        <Suspense fallback={<DialogSkeleton />}>
          <WelcomeModal
            open={showWelcomeModal}
            onOpenChange={setShowWelcomeModal}
            onOpenHelp={() => {
              setHelpTopic('overview');
              setShowHelpDialog(true);
            }}
          />
        </Suspense>
      )}

      {/* What's New (Patch Notes) Modal */}
      {showPatchNotesModal && (
        <Suspense fallback={null}>
          <PatchNotesModal
            open={showPatchNotesModal}
            onOpenChange={setShowPatchNotesModal}
            onOpenHelp={() => {
              setHelpTopic('overview');
              setShowHelpDialog(true);
            }}
          />
        </Suspense>
      )}

      {/* MCP Setup Modal */}
      {showMcpSetupModal && (
        <Suspense fallback={<DialogSkeleton />}>
          <McpSetupModal
            open={showMcpSetupModal}
            onOpenChange={setShowMcpSetupModal}
            connectionState={mcpConnectionState}
            bridgePort={mcpBridgePort}
            pairingToken={mcpPairingToken}
            connectionError={mcpConnectionError}
            onConnect={async (port, token) => {
              await connectMcpBridge(port, token, { openDrawer: true, closeModal: true });
            }}
            onDisconnect={() => void handleDisconnectMcp()}
            onGenerateToken={handleGenerateMcpToken}
          />
        </Suspense>
      )}

      {/* About Modal */}
      {showAbout && (
        <Suspense fallback={<DialogSkeleton />}>
          <AboutModal
            open={showAbout}
            onOpenChange={setShowAbout}
            onCheckForUpdate={handleCheckForUpdate}
            isCheckingUpdate={isCheckingUpdate}
            updateStatus={updateStatus}
            updateCheckResult={updateCheckResult}
            onApplyUpdate={applyUpdate}
            onOpenPatchNotes={() => setShowPatchNotesModal(true)}
          />
        </Suspense>
      )}

      {/* Restore Confirmation Modal */}
      <Dialog
        open={persistence.showRestoreConfirm}
        onOpenChange={(open) => {
          if (!open) {
            persistence.setShowRestoreConfirm(false);
            persistence.setRestoreData(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Restore</DialogTitle>
            <DialogDescription>
              This action will replace all current data with the backup and cannot be undone
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p>This will replace all current data with the backup. This action cannot be undone.</p>
            <p>Are you sure you want to continue?</p>
          </div>
          <div className="flex space-x-4 justify-end">
            <Button variant="destructive" onClick={persistence.executeRestore}>
              Yes, Restore
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                persistence.setShowRestoreConfirm(false);
                persistence.setRestoreData(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Alert Dialog */}
      <Dialog open={showAlert} onOpenChange={setShowAlert}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {alertType === 'error' ? (
                <>
                  <AlertCircle className="h-5 w-5 text-destructive" />
                  Error
                </>
              ) : (
                <>
                  <CheckCircle className="h-5 w-5 text-green-600" />
                  Success
                </>
              )}
            </DialogTitle>
          </DialogHeader>
          <div className="py-2">
            <p className={alertType === 'error' ? 'text-destructive' : 'text-green-600'}>
              {alertMessage}
            </p>
          </div>
          <div className="flex justify-end">
            <Button onClick={() => setShowAlert(false)}>OK</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Close Confirmation Dialog */}
      <Dialog
        open={showCloseConfirm}
        onOpenChange={(open) => {
          if (!open) {
            setShowCloseConfirm(false);
            setTabToClose(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close Tab</DialogTitle>
            <DialogDescription>
              This tab contains unsaved or modified content. Are you sure you want to close it?
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p>This tab contains unsaved or modified content. Are you sure you want to close it?</p>
          </div>
          <div className="flex space-x-4 justify-end">
            <Button variant="destructive" onClick={executeCloseTab} data-testid="confirm-close-tab-btn">
              Close
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setShowCloseConfirm(false);
                setTabToClose(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Close Other Tabs Confirmation Dialog */}
      <Dialog
        open={showCloseOthersConfirm}
        onOpenChange={(open) => {
          if (!open) {
            setShowCloseOthersConfirm(false);
            setCloseOthersPreserveId(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Close Other Tabs</DialogTitle>
            <DialogDescription>
              One or more tabs have unsaved changes. Are you sure you want to close them?
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p>One or more tabs contain unsaved changes. Are you sure you want to close them?</p>
          </div>
          <div className="flex space-x-4 justify-end">
            <Button
              variant="destructive"
              onClick={() => closeOthersPreserveId !== null && executeCloseOtherTabs(closeOthersPreserveId)}
              data-testid="confirm-close-others-btn"
            >
              Close All Others
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setShowCloseOthersConfirm(false);
                setCloseOthersPreserveId(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Clear Workspace Confirmation Dialog */}
      <Dialog
        open={showClearWorkspaceConfirm}
        onOpenChange={(open) => {
          if (!open) {
            setShowClearWorkspaceConfirm(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clear &amp; Close Workspace</DialogTitle>
            <DialogDescription>
              One or more workspace files contain unsaved changes. Discarding will lose these changes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <p>One or more tabs contain unsaved changes. Are you sure you want to discard them and clear the workspace?</p>
          </div>
          <div className="flex space-x-4 justify-end">
            <Button
              variant="destructive"
              onClick={() => void executeClearWorkspace()}
              data-testid="confirm-clear-workspace-btn"
            >
              Discard and Clear
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setShowClearWorkspaceConfirm(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Diff Dialog */}
      {showDiffDialog && (
        <Suspense fallback={<DialogSkeleton />}>
          <DiffDialog
            open={showDiffDialog}
            onOpenChange={(open) => {
              setShowDiffDialog(open);
              if (!open) {
                setTimeout(() => {
                  editorsRef.current[layout.focused]?.focus();
                }, 50);
              }
            }}
            files={tabs.map((t) => ({
              id: t.id,
              name: t.name,
              language: t.language,
              content: t.content,
              savedContent: t.savedContent,
            }))}
            initialFileId={activeTabId}
            theme={getEffectiveTheme(theme)}
          />
        </Suspense>
      )}

      {/* Export Dialog */}
      {showExportDialog && activeTab && (
        <Suspense fallback={<DialogSkeleton />}>
          <ExportDialog
            open={showExportDialog}
            onOpenChange={setShowExportDialog}
            documentKey={`${activeTab.id}-${persistence.workspaceGeneration}`}
            source={{
              name: activeTab.name,
              language: activeTab.language,
              content: activeTab.content,
            }}
            theme={getEffectiveTheme(theme)}
          />
        </Suspense>
      )}

      {/* Macro Library Modal */}
      {showMacroLibrary && (
        <Suspense fallback={<DialogSkeleton />}>
          <MacroLibraryModal
            open={showMacroLibrary}
            onOpenChange={(open) => {
              setShowMacroLibrary(open);
              if (!open) {
                setTimeout(() => {
                  editorsRef.current[layout.focused]?.focus();
                  if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
                    document.body.style.pointerEvents = '';
                  }
                }, 50);
              }
            }}
            editor={activeEditor}
            currentMacro={macroRecorder.currentMacro}
            onRunMacro={async (macro) => {
              if (!activeEditor) {
                throw new Error('No active editor instance found');
              }
              if (macro.type === 'keystroke') {
                const result = await executeMacroWithRepeat(activeEditor, {
                  id: macro.id,
                  name: macro.name,
                  type: 'keystroke',
                  actions: macro.actions,
                  createdAt: macro.createdAt,
                  updatedAt: macro.updatedAt,
                });
                if (result && !result.success) {
                  throw new Error(result.error || 'Keystroke macro replay failed');
                }
              } else if (macro.type === 'script') {
                const script = macro.scriptCode || (macro as unknown as { scriptContent?: string }).scriptContent;
                if (!script) {
                  throw new Error('Script macro contains no executable code');
                }
                const model = activeEditor.getModel();
                if (!model) {
                  throw new Error('No active editor buffer found');
                }
                const client = createTransformationWorkerClient();
                try {
                  const reply = await client.execute({
                    text: model.getValue(),
                    script,
                    timeoutMs: 5000,
                  });
                  if (!reply.success || reply.resultText === undefined) {
                    throw new Error(reply.error?.message || 'Script transformation failed');
                  }
                  if (typeof activeEditor.pushUndoStop === 'function') {
                    activeEditor.pushUndoStop();
                  }
                  if (typeof activeEditor.executeEdits === 'function') {
                    activeEditor.executeEdits('macro-script', [
                      {
                        range: model.getFullModelRange(),
                        text: reply.resultText,
                      },
                    ]);
                  } else if (typeof (model as unknown as { setValue?: (val: string) => void }).setValue === 'function') {
                    model.setValue(reply.resultText);
                  }
                  if (typeof activeEditor.pushUndoStop === 'function') {
                    activeEditor.pushUndoStop();
                  }
                } finally {
                  client.terminate();
                }
              }
            }}
          />
        </Suspense>
      )}

      {/* Script Runner Modal */}
      {showScriptRunner && (
        <Suspense fallback={<DialogSkeleton />}>
          <ScriptRunnerModal
            open={showScriptRunner}
            onOpenChange={(open) => {
              setShowScriptRunner(open);
              if (!open) {
                setTimeout(() => {
                  editorsRef.current[layout.focused]?.focus();
                  if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
                    document.body.style.pointerEvents = '';
                  }
                }, 50);
              }
            }}
            editor={activeEditor}
          />
        </Suspense>
      )}
    </div>
  );
}

export default App;
