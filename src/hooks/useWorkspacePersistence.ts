import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import type * as monacoType from 'monaco-editor';
import {
  openWorkspaceDB,
  readWorkspace,
  writeWorkspace,
  workspaceChanges,
  WorkspaceWrites,
  normalizeFile,
  validateBackup,
  makeBackup,
  workspaceLayout,
  subscribeToRevisionUpdates,
  acquireWorkspaceOperation,
  releaseWorkspaceOperation,
  type WorkspaceOperation,
  type WorkspaceSnapshot,
  type WorkspaceSetting,
  type WorkspaceBackup,
} from '../lib/workspace-persistence';
import { fnv1a } from '../lib/hash';
import { clearAllWhiteboardScenes, deleteWhiteboardScene, getWhiteboardSceneId } from '../lib/excalidraw-storage';
import { sanitizeLayout, type LayoutState, type PaneId } from '../lib/panes';
import type { Theme, PendingCursorJump } from '../components/EditorPane';
import type { QuickSlashAction } from './useShortcuts';
import { restoreDirectoryWorkspace, type DirectoryWorkspace } from '../lib/directory-workspace';
import type { Tab } from './useTabOperations';

export interface UseWorkspacePersistenceOptions {
  tabsRef: React.MutableRefObject<Tab[]>;
  setTabsState: React.Dispatch<React.SetStateAction<Tab[]>>;
  layoutRef: React.MutableRefObject<LayoutState>;
  setLayoutState: React.Dispatch<React.SetStateAction<LayoutState>>;
  editorsRef: React.RefObject<Record<PaneId, monacoType.editor.IStandaloneCodeEditor | null>>;
  applyTheme: (theme: Theme) => void;
  setThemeState: React.Dispatch<React.SetStateAction<Theme>>;
  setFontSize: React.Dispatch<React.SetStateAction<number>>;
  setQuickSlashAction: React.Dispatch<React.SetStateAction<QuickSlashAction>>;
  setDirectoryWorkspace: React.Dispatch<React.SetStateAction<DirectoryWorkspace | null>>;
  repoStatusRef: React.RefObject<{ stop(): void } | null>;
  detachAndDisposeModel: (id: number) => void;
  showAlertMessage: (message: string, type?: 'error' | 'success') => void;
  setPendingCursorJump: React.Dispatch<React.SetStateAction<PendingCursorJump | null>>;
  setEditingTabId: React.Dispatch<React.SetStateAction<number | null>>;
  setSearchInitialQuery: React.Dispatch<React.SetStateAction<string>>;
  setShowSearchDrawer: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useWorkspacePersistence(options: UseWorkspacePersistenceOptions) {
  const {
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
    detachAndDisposeModel,
    showAlertMessage,
    setPendingCursorJump,
    setEditingTabId,
    setSearchInitialQuery,
    setShowSearchDrawer,
  } = options;

  const settingsRef = useRef<WorkspaceSetting[]>([]);
  const pendingDeletedSettingKeysRef = useRef<Set<string>>(new Set());
  const writesRef = useRef(new WorkspaceWrites());
  const revisionRef = useRef(0);
  const writeCountRef = useRef(0);
  const settingChangeCountRef = useRef(0);
  const persistedIdsRef = useRef<number[]>([]);
  const persistedSnapshotRef = useRef<WorkspaceSnapshot | null>(null);
  const layoutUpdatedAtRef = useRef(Date.now());
  const initializedDBRef = useRef(false);
  const mutationGateRef = useRef(false);
  const mutationOwnerRef = useRef<WorkspaceOperation | null>(null);
  const dirtyWriteRef = useRef(false);
  const layoutSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [mutationLocked, setMutationLocked] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [storageWarning, setStorageWarning] = useState('');
  const [workspaceGeneration, setWorkspaceGeneration] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [restoreData, setRestoreData] = useState<WorkspaceBackup | null>(null);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);

  const lockWorkspace = useCallback((owner: WorkspaceOperation, locked: boolean) => {
    const nextOwner = locked
      ? acquireWorkspaceOperation(mutationOwnerRef.current, owner)
      : releaseWorkspaceOperation(mutationOwnerRef.current, owner);
    if (!locked && mutationOwnerRef.current !== owner) return;
    mutationOwnerRef.current = nextOwner;
    mutationGateRef.current = locked;
    setMutationLocked(locked);
    (['a', 'b'] as PaneId[]).forEach((id) =>
      editorsRef.current?.[id]?.updateOptions({ readOnly: locked, domReadOnly: locked })
    );
  }, [editorsRef]);

  const captureWorkspace = useCallback((): WorkspaceSnapshot => ({
    files: tabsRef.current.map((tab) => ({ ...tab })),
    settings: [
      ...settingsRef.current.filter((s) => s.key !== 'layout'),
      { key: 'layout', value: structuredClone(layoutRef.current), updatedAt: layoutUpdatedAtRef.current },
    ],
  }), [layoutRef, tabsRef]);

  const cancelScheduledWrites = useCallback(() => {
    if (layoutSaveTimerRef.current) clearTimeout(layoutSaveTimerRef.current);
    layoutSaveTimerRef.current = null;
  }, []);

  const persistSnapshot = useCallback(async (snapshot: WorkspaceSnapshot, replace = false) => {
    const db = await openWorkspaceDB();
    try {
      const isLazyRecovery = !initializedDBRef.current;
      if (isLazyRecovery) {
        const recovered = await readWorkspace(db);
        if (recovered.snapshot.files.length || recovered.snapshot.settings.length) {
          throw new Error(
            'Existing storage could not be loaded at startup. Emergency-backup this live workspace before reloading; existing data will not be replaced.'
          );
        }
        revisionRef.current = recovered.revision;
        initializedDBRef.current = true;
      }
      const ids = new Set(snapshot.files.map((file) => file.id));
      const changes = replace ? snapshot : workspaceChanges(persistedSnapshotRef.current, snapshot);
      const keysToDelete = Array.from(pendingDeletedSettingKeysRef.current);
      try {
        revisionRef.current = await writeWorkspace(
          db,
          changes,
          revisionRef.current,
          persistedIdsRef.current.filter((id) => !ids.has(id)),
          replace,
          keysToDelete
        );
        for (const k of keysToDelete) {
          pendingDeletedSettingKeysRef.current.delete(k);
        }
      } catch (writeError) {
        if (isLazyRecovery) {
          const latest = await readWorkspace(db);
          revisionRef.current = latest.revision;
          revisionRef.current = await writeWorkspace(
            db,
            changes,
            revisionRef.current,
            persistedIdsRef.current.filter((id) => !ids.has(id)),
            replace,
            keysToDelete
          );
          for (const k of keysToDelete) {
            pendingDeletedSettingKeysRef.current.delete(k);
          }
        } else {
          throw writeError;
        }
      }
      writeCountRef.current += 1;
      persistedIdsRef.current = [...ids];
      persistedSnapshotRef.current = snapshot;
      setStorageWarning('');
      return revisionRef.current;
    } finally {
      db.close();
    }
  }, []);

  const flushWorkspace = useCallback(async () => {
    cancelScheduledWrites();
    const snapshot = captureWorkspace();
    dirtyWriteRef.current = false;
    setIsSaving(true);
    try {
      const result = await writesRef.current.enqueue(() => persistSnapshot(snapshot));
      if (result === undefined) throw new Error('Workspace changed while backup/write was pending. Please retry.');
      await writesRef.current.drain();
      return snapshot;
    } catch (error) {
      dirtyWriteRef.current = true;
      setStorageWarning(
        `Storage failed: ${error instanceof Error ? error.message : String(error)}. Your live notes remain available; download or emergency-backup them.`
      );
      throw error;
    } finally {
      setIsSaving(false);
    }
  }, [cancelScheduledWrites, captureWorkspace, persistSnapshot]);

  const scheduleWorkspaceWrite = useCallback(() => {
    if (mutationGateRef.current) return;
    if (layoutSaveTimerRef.current) clearTimeout(layoutSaveTimerRef.current);
    const generation = writesRef.current.generation;
    layoutSaveTimerRef.current = setTimeout(() => {
      layoutSaveTimerRef.current = null;
      if (generation === writesRef.current.generation) void flushWorkspace().catch(() => undefined);
    }, 300);
  }, [flushWorkspace]);

  const setTabs = useCallback((next: Tab[], options?: { immediate?: boolean }) => {
    if (mutationGateRef.current) return;
    if (
      next.length === tabsRef.current.length &&
      next.every((tab, index) => tab.id === tabsRef.current[index].id) &&
      !workspaceChanges({ files: tabsRef.current, settings: [] }, { files: next, settings: [] }).files.length
    ) {
      return;
    }
    tabsRef.current = next;
    dirtyWriteRef.current = true;
    setTabsState(tabsRef.current);
    if (options?.immediate) {
      cancelScheduledWrites();
      void flushWorkspace().catch(() => undefined);
    } else {
      scheduleWorkspaceWrite();
    }
  }, [cancelScheduledWrites, flushWorkspace, scheduleWorkspaceWrite, setTabsState, tabsRef]);

  const setLayout = useCallback((next: LayoutState, options?: { immediate?: boolean }) => {
    if (mutationGateRef.current) return;
    if (JSON.stringify(layoutRef.current) === JSON.stringify(next)) return;
    layoutRef.current = next;
    layoutUpdatedAtRef.current = Date.now();
    dirtyWriteRef.current = true;
    setLayoutState(next);
    if (options?.immediate) {
      cancelScheduledWrites();
      void flushWorkspace().catch(() => undefined);
    } else {
      scheduleWorkspaceWrite();
    }
  }, [cancelScheduledWrites, flushWorkspace, layoutRef, scheduleWorkspaceWrite, setLayoutState]);

  const commitStructuralMutation = useCallback((nextTabs: Tab[], nextLayout: LayoutState) => {
    if (mutationGateRef.current) return Promise.resolve(undefined);
    const sanitized = sanitizeLayout(nextLayout, nextTabs);
    tabsRef.current = nextTabs;
    layoutRef.current = sanitized;
    layoutUpdatedAtRef.current = Date.now();
    settingsRef.current = [
      ...settingsRef.current.filter((s) => s.key !== 'layout'),
      { key: 'layout', value: structuredClone(sanitized), updatedAt: layoutUpdatedAtRef.current },
    ];
    settingChangeCountRef.current += 1;
    dirtyWriteRef.current = true;
    setTabsState(tabsRef.current);
    setLayoutState(sanitized);
    cancelScheduledWrites();
    return flushWorkspace().catch(() => undefined);
  }, [cancelScheduledWrites, flushWorkspace, layoutRef, setLayoutState, setTabsState, tabsRef]);

  const saveSetting = useCallback(async (key: string, value: unknown) => {
    if (mutationGateRef.current) return;
    const old = settingsRef.current.find((setting) => setting.key === key);
    if (old && (Object.is(old.value, value) || (key === 'layout' && JSON.stringify(old.value) === JSON.stringify(value)))) return;
    settingsRef.current = [...settingsRef.current.filter((s) => s.key !== key), { key, value, updatedAt: Date.now() }];
    settingChangeCountRef.current += 1;
    dirtyWriteRef.current = true;
    scheduleWorkspaceWrite();
  }, [scheduleWorkspaceWrite]);

  const deleteSetting = useCallback(async (key: string) => {
    if (mutationGateRef.current) return;
    settingsRef.current = settingsRef.current.filter((s) => s.key !== key);
    settingChangeCountRef.current += 1;
    pendingDeletedSettingKeysRef.current.add(key);
    dirtyWriteRef.current = true;
    scheduleWorkspaceWrite();

    return writesRef.current.enqueue(async () => {
      const db = await openWorkspaceDB();
      try {
        const snapshot = captureWorkspace();
        const ids = new Set(snapshot.files.map((file) => file.id));
        const changes = workspaceChanges(persistedSnapshotRef.current, snapshot);
        const keysToDelete = Array.from(pendingDeletedSettingKeysRef.current);
        revisionRef.current = await writeWorkspace(
          db,
          changes,
          revisionRef.current,
          persistedIdsRef.current.filter((id) => !ids.has(id)),
          false,
          keysToDelete
        );
        for (const k of keysToDelete) {
          pendingDeletedSettingKeysRef.current.delete(k);
        }
        writeCountRef.current += 1;
        persistedIdsRef.current = [...ids];
        persistedSnapshotRef.current = snapshot;
        setStorageWarning('');
        return revisionRef.current;
      } finally {
        db.close();
      }
    });
  }, [captureWorkspace, scheduleWorkspaceWrite]);

  const applyWorkspace = useCallback((snapshot: WorkspaceSnapshot, options?: { keepDirectory?: boolean }) => {
    tabsRef.current = snapshot.files.map((file) => {
      const normalized = normalizeFile(file);
      const cast = normalized as unknown as Tab;
      return {
        ...cast,
        savedContent: cast.savedContent ?? (cast.savedContentHash === fnv1a(cast.content) ? cast.content : undefined),
      };
    });
    layoutRef.current = workspaceLayout(snapshot);
    settingsRef.current = snapshot.settings;
    layoutUpdatedAtRef.current = snapshot.settings.find((setting) => setting.key === 'layout')?.updatedAt ?? Date.now();
    setTabsState(tabsRef.current);
    setLayoutState(layoutRef.current);

    const value = (key: string) => snapshot.settings.find((s) => s.key === key)?.value;
    const restoredTheme = ['light', 'dark', 'system'].includes(String(value('theme')))
      ? (value('theme') as Theme)
      : 'system';
    try {
      localStorage.setItem('notepadxx_theme', restoredTheme);
    } catch {
      // Safe storage fallback
    }
    setThemeState(restoredTheme);
    applyTheme(restoredTheme);

    const rawFontSize = Number(value('fontSize'));
    setFontSize(Number.isInteger(rawFontSize) && rawFontSize >= 10 && rawFontSize <= 32 ? rawFontSize : 14);

    setQuickSlashAction(
      ['search', 'commandBar', 'disabled'].includes(String(value('quickSlashAction')))
        ? (value('quickSlashAction') as QuickSlashAction)
        : 'search'
    );

    const wsSnapshot = value('workspaceSnapshot');
    if (options?.keepDirectory) {
      // Cross-window sync: leave the live directory handle untouched.
    } else if (wsSnapshot) {
      const raw = typeof wsSnapshot === 'string' ? wsSnapshot : JSON.stringify(wsSnapshot);
      void restoreDirectoryWorkspace(raw)
        .then((restored) => setDirectoryWorkspace(restored))
        .catch((err) => console.warn('Failed to restore directory workspace:', err));
    } else {
      setDirectoryWorkspace(null);
    }
  }, [applyTheme, layoutRef, setDirectoryWorkspace, setFontSize, setLayoutState, setQuickSlashAction, setTabsState, setThemeState, tabsRef]);

  const isWorkspaceClean = useCallback(() =>
    !dirtyWriteRef.current &&
    writesRef.current.pending === 0 &&
    !layoutSaveTimerRef.current &&
    !mutationGateRef.current, []);

  const syncFromStorageRef = useRef<() => Promise<void>>(async () => undefined);
  const syncFromStorage = useCallback(async () => {
    if (!initializedDBRef.current || !isWorkspaceClean()) return;
    const before = {
      tabs: tabsRef.current,
      layout: layoutRef.current,
      writes: writeCountRef.current,
      settings: settingChangeCountRef.current,
    };
    const db = await openWorkspaceDB();
    try {
      const loaded = await readWorkspace(db);
      const unchanged =
        tabsRef.current === before.tabs &&
        layoutRef.current === before.layout &&
        writeCountRef.current === before.writes &&
        settingChangeCountRef.current === before.settings;
      if (!unchanged || !isWorkspaceClean() || loaded.revision <= revisionRef.current) {
        return;
      }
      const delta = workspaceChanges(persistedSnapshotRef.current, loaded.snapshot);
      revisionRef.current = loaded.revision;
      persistedIdsRef.current = loaded.snapshot.files.map((file) => file.id);
      persistedSnapshotRef.current = loaded.migrated ? null : loaded.snapshot;
      if (delta.files.length || delta.settings.length || loaded.snapshot.files.length !== before.tabs.length) {
        applyWorkspace(loaded.snapshot, { keepDirectory: true });
      }
      setStorageWarning((prev) => (prev.includes('another window') ? '' : prev));
    } finally {
      db.close();
    }
  }, [applyWorkspace, isWorkspaceClean, layoutRef, tabsRef]);

  useLayoutEffect(() => {
    syncFromStorageRef.current = syncFromStorage;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeToRevisionUpdates((remoteRevision) => {
      if (remoteRevision <= revisionRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void syncFromStorageRef.current().catch(() => undefined);
      }, 400);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, []);

  const flushRef = useRef(flushWorkspace);
  useLayoutEffect(() => {
    flushRef.current = flushWorkspace;
  });

  // Initial load
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      let snapshot: WorkspaceSnapshot = { files: [], settings: [] };
      try {
        const db = await openWorkspaceDB();
        try {
          const writesBefore = writeCountRef.current;
          const settingsBefore = settingChangeCountRef.current;
          const loaded = await readWorkspace(db);
          if (cancelled) return;
          const writeOccurred = writeCountRef.current !== writesBefore;
          const settingChanged = settingChangeCountRef.current !== settingsBefore;
          snapshot = loaded.snapshot;
          if (!writeOccurred) {
            revisionRef.current = loaded.revision;
            persistedIdsRef.current = snapshot.files.map((file) => file.id);
            persistedSnapshotRef.current = loaded.migrated
              ? null
              : { files: [...snapshot.files], settings: [...snapshot.settings] };
          }
          if (settingChanged) {
            const currentSettings = settingsRef.current;
            const currentKeys = new Set(currentSettings.map((s) => s.key));
            snapshot.settings = [
              ...snapshot.settings.filter((s) => !currentKeys.has(s.key)),
              ...currentSettings,
            ];
          }
          initializedDBRef.current = true;
        } finally {
          db.close();
        }
      } catch (error) {
        if (cancelled) return;
        setStorageWarning(
          `Storage unavailable: ${error instanceof Error ? error.message : String(error)}. Use downloads or Emergency backup to protect your notes.`
        );
      }
      if (cancelled) return;
      if (!snapshot.files.length) {
        snapshot.files = [
          {
            id: 1,
            name: 'Untitled-1',
            content: 'Welcome to Oh My NotepadXX',
            language: 'plaintext',
            savedContentHash: fnv1a('Welcome to Oh My NotepadXX'),
          },
        ];
      }
      applyWorkspace(snapshot);
      setWorkspaceReady(true);
      const changes = workspaceChanges(persistedSnapshotRef.current, captureWorkspace());
      dirtyWriteRef.current = Boolean(changes.files.length || changes.settings.length);
      if (dirtyWriteRef.current) scheduleWorkspaceWrite();
    };
    void init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush on page unload / hide
  useEffect(() => {
    const flush = () => {
      if (!mutationGateRef.current && tabsRef.current.length && (dirtyWriteRef.current || writesRef.current.error)) {
        void flushRef.current().catch(() => undefined);
      }
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyWriteRef.current || writesRef.current.pending || writesRef.current.error) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [tabsRef]);

  const downloadBackup = useCallback((backup: WorkspaceBackup, emergency: boolean) => {
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oh-my-notepadxx-${emergency ? 'emergency-live-workspace' : 'backup'}-${timestamp}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const createBackup = useCallback(async () => {
    try {
      downloadBackup(makeBackup(await flushWorkspace()), false);
    } catch (error) {
      console.error('Backup failed:', error);
      showAlertMessage(
        'Database backup failed. Live notes are unchanged. Use Emergency backup in the storage warning, or download each note.',
        'error'
      );
    }
  }, [downloadBackup, flushWorkspace, showAlertMessage]);

  const handleRestoreClick = useCallback(() => {
    if (mutationGateRef.current) return;
    const generation = writesRef.current.generation;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (file) {
        try {
          if (file.size > 220 * 1024 * 1024) throw new Error('Backup exceeds the 220 MiB file size limit.');
          const text = await file.text();
          const data = validateBackup(JSON.parse(text));
          if (generation !== writesRef.current.generation || mutationGateRef.current) return;
          setRestoreData(data);
          setShowRestoreConfirm(true);
        } catch (error) {
          if (generation !== writesRef.current.generation || mutationGateRef.current) return;
          console.error('Failed to parse backup file:', error);
          showAlertMessage(`Invalid backup: ${error instanceof Error ? error.message : String(error)}`, 'error');
        }
      }
    };
    input.click();
  }, [showAlertMessage]);

  const executeRestore = useCallback(async () => {
    if (mutationGateRef.current) return;
    if (!restoreData) {
      showAlertMessage('No data to restore.', 'error');
      return;
    }

    repoStatusRef.current?.stop();
    lockWorkspace('restore', true);
    cancelScheduledWrites();
    writesRef.current.invalidate();
    try {
      const snapshot = validateBackup(restoreData).backup.database.stores;
      await writesRef.current.drain();
      await writesRef.current.enqueue(() => persistSnapshot(snapshot, true));
      tabsRef.current.forEach((tab) => {
        detachAndDisposeModel(tab.id);
        deleteWhiteboardScene(getWhiteboardSceneId(tab.id)).catch(console.error);
      });
      clearAllWhiteboardScenes().catch(console.error);
      applyWorkspace(snapshot);
      dirtyWriteRef.current = false;
      setWorkspaceGeneration((generation) => generation + 1);
      setPendingCursorJump(null);
      setEditingTabId(null);
      setSearchInitialQuery('');
      setShowSearchDrawer(false);
      setShowRestoreConfirm(false);
      setRestoreData(null);
      lockWorkspace('restore', false);
      showAlertMessage('Restore completed successfully!', 'success');
    } catch (error) {
      console.error('Restore failed:', error);
      lockWorkspace('restore', false);
      dirtyWriteRef.current = true;
      scheduleWorkspaceWrite();
      showAlertMessage(
        `Restore failed; previous live workspace and models retained. ${error instanceof Error ? error.message : String(error)}`,
        'error'
      );
    }
  }, [
    applyWorkspace,
    cancelScheduledWrites,
    detachAndDisposeModel,
    lockWorkspace,
    persistSnapshot,
    repoStatusRef,
    restoreData,
    scheduleWorkspaceWrite,
    setEditingTabId,
    setPendingCursorJump,
    setSearchInitialQuery,
    setShowSearchDrawer,
    showAlertMessage,
    tabsRef,
  ]);

  return {
    workspaceReady,
    mutationLocked,
    storageWarning,
    setStorageWarning,
    workspaceGeneration,
    isSaving,
    mutationGateRef,
    writesRef,
    dirtyWriteRef,
    lockWorkspace,
    flushWorkspace,
    saveWorkspace: flushWorkspace,
    scheduleWorkspaceWrite,
    cancelScheduledWrites,
    commitStructuralMutation,
    setTabs,
    setLayout,
    saveSetting,
    deleteSetting,
    captureWorkspace,
    createBackup,
    downloadBackup,
    restoreData,
    setRestoreData,
    showRestoreConfirm,
    setShowRestoreConfirm,
    handleRestoreClick,
    executeRestore,
    restoreWorkspace: executeRestore,
    syncFromStorage,
    applyWorkspace,
  };
}
