/**
 * Oh My NotepadXX — Modular Checklist-Driven Offline Cache Manager Modal.
 * Displays categorized asset checklist, priority tags, visual status badges,
 * and enables granular and batch install/uninstall with full WCAG AA compliance.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import {
  getAssetGroups,
  inspectAllAssetGroups,
  installAssetGroups,
  uninstallAssetGroups,
  repairAssetGroup,
  downloadFullOfflinePackage,
  cancelDownload,
  checkOfflineReadiness,
  subscribeOfflineStatus,
  getStorageQuota,
  requestPersistentStorage,
  isStoragePersisted,
  GROUP_DEFINITIONS,
  type AssetGroup,
  type OfflineCacheStatus,
  type StorageQuotaEstimate,
} from '../lib/offline-manager';
import {
  CheckCircle2,
  Download,
  AlertCircle,
  AlertTriangle,
  HardDrive,
  ShieldAlert,
  ShieldCheck,
  Loader2,
  Trash2,
  Layers,
  Sparkles,
  Palette,
  Globe,
  FileCode,
  WifiOff,
  Wrench,
  XCircle,
} from 'lucide-react';

export interface OfflineCacheModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function isAbortError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError'
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getGroupIcon(id: string) {
  switch (id) {
    case 'core-shell':
      return ShieldCheck;
    case 'typography-fonts':
      return Palette;
    case 'diagram-engines':
      return Layers;
    case 'syntax-highlighters':
      return FileCode;
    case 'locale-packs':
      return Globe;
    default:
      return Sparkles;
  }
}

function getInitialAssetGroups(): AssetGroup[] {
  return Object.entries(GROUP_DEFINITIONS).map(([id, def]) => ({
    id,
    name: def.name,
    description: def.description,
    priority: def.priority,
    estimatedSizeBytes: def.estimatedSizeBytes,
    totalAssets: id === 'core-shell' ? 1 : id === 'typography-fonts' ? 209 : (def.defaultAssetUrls?.length || 1),
    cachedAssets: id === 'core-shell' ? 1 : 0,
    status: id === 'core-shell' ? 'installed' : 'available',
    progressPercent: id === 'core-shell' ? 100 : 0,
    isLocked: def.isLocked,
    cacheName: def.cacheName,
  }));
}

export function OfflineCacheModal({ open, onOpenChange }: OfflineCacheModalProps) {
  const [groups, setGroups] = useState<AssetGroup[]>(getInitialAssetGroups);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set(['core-shell']));
  const [status, setStatus] = useState<OfflineCacheStatus>({
    coreReady: true,
    optionalReady: false,
    totalOptionalAssets: 209,
    cachedOptionalAssets: 0,
    optionalSizeEstimatedBytes: 14 * 1024 * 1024,
    isDownloading: false,
  });
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadBytes, setDownloadBytes] = useState<{ loaded: number; total: number } | null>(null);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [groupProgressMap, setGroupProgressMap] = useState<
    Record<string, { percent: number; statusText: string; loadedBytes?: number; totalBytes?: number }>
  >({});
  const [usedPerGroupProgress, setUsedPerGroupProgress] = useState(false);
  const [storageInfo, setStorageInfo] = useState<StorageQuotaEstimate | null>(null);
  const [isPersisted, setIsPersisted] = useState(false);
  const isLocalDownloadingRef = useRef(false);
  const isVerifyingRef = useRef(false);
  const verifySeqRef = useRef(0);
  const repairingGroupIdRef = useRef<string | null>(null);
  const activeGroupIdRef = useRef<string | null>(null);
  const groupProgressMapRef = useRef<
    Record<string, { percent: number; statusText: string; loadedBytes?: number; totalBytes?: number }>
  >({});
  const groupPollSeqRef = useRef(0);
  const activeRefreshCountRef = useRef(0);

  const resetPointerEvents = useCallback(() => {
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
  }, []);

  const refreshGroups = useCallback(async () => {
    const pollSeq = ++groupPollSeqRef.current;
    try {
      const currentGroups = await getAssetGroups();
      if (pollSeq !== groupPollSeqRef.current) return;
      setGroups(currentGroups);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.add('core-shell');
        return next;
      });
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    let pollInFlight = false;
    let pollPending = false;
    let latestIsDownloading = false;

    const applyPolledGroups = (currentGroups: AssetGroup[], statusIsDownloading: boolean) => {
      setGroups((prev) => {
        if (!isLocalDownloadingRef.current && !statusIsDownloading) {
          return currentGroups;
        }
        const prevById = new Map(prev.map((p) => [p.id, p]));
        return currentGroups.map((g) => {
          const gp = groupProgressMapRef.current[g.id];
          const prevGroup = prevById.get(g.id);
          if (gp) {
            if (gp.percent >= 100) {
              return {
                ...g,
                status: 'installed',
                progressPercent: 100,
                cachedAssets: Math.max(g.cachedAssets, g.totalAssets),
              };
            }
            return {
              ...g,
              status: 'downloading',
              progressPercent: Math.min(
                100,
                Math.max(gp.percent, prevGroup?.progressPercent ?? 0, g.progressPercent)
              ),
              cachedAssets: Math.min(g.totalAssets, Math.max(g.cachedAssets, prevGroup?.cachedAssets ?? 0)),
            };
          }
          if (activeGroupIdRef.current === g.id) {
            return {
              ...g,
              status: 'downloading',
              progressPercent: Math.min(100, Math.max(prevGroup?.progressPercent ?? 0, g.progressPercent)),
              cachedAssets: Math.min(g.totalAssets, Math.max(g.cachedAssets, prevGroup?.cachedAssets ?? 0)),
            };
          }
          if (isLocalDownloadingRef.current && g.status === 'downloading') {
            const fallbackStatus =
              prevGroup && prevGroup.status !== 'downloading'
                ? prevGroup.status
                : g.totalAssets > 0 && g.cachedAssets >= g.totalAssets
                  ? 'installed'
                  : g.cachedAssets > 0
                    ? 'partial'
                    : 'available';
            return {
              ...g,
              status: fallbackStatus,
            };
          }
          return g;
        });
      });
    };

    const scheduleGroupPoll = (statusIsDownloading: boolean) => {
      latestIsDownloading = statusIsDownloading;
      if (pollInFlight) {
        pollPending = true;
        return;
      }
      pollInFlight = true;
      const pollSeq = ++groupPollSeqRef.current;
      void getAssetGroups()
        .then((currentGroups) => {
          if (!active || pollSeq !== groupPollSeqRef.current) return;
          applyPolledGroups(currentGroups, latestIsDownloading);
          setSelectedIds((prev) => {
            if (prev.has('core-shell')) return prev;
            const next = new Set(prev);
            next.add('core-shell');
            return next;
          });
        })
        .catch(() => {
          // ignore
        })
        .finally(() => {
          pollInFlight = false;
          if (active && pollPending && activeRefreshCountRef.current === 0 && !isLocalDownloadingRef.current) {
            pollPending = false;
            scheduleGroupPoll(latestIsDownloading);
          } else {
            pollPending = false;
          }
        });
    };

    const unsubscribe = subscribeOfflineStatus((newStatus) => {
      if (!active) return;
      setStatus(newStatus);
      if (!isLocalDownloadingRef.current && !isVerifyingRef.current) {
        setProgress(
          newStatus.totalOptionalAssets > 0
            ? Math.min(100, Math.max(0, Math.round((newStatus.cachedOptionalAssets / newStatus.totalOptionalAssets) * 100)))
            : 0
        );
      }
      // Local downloads receive live per-group progress directly; avoid spawning overlapping full cache scans per asset.
      if (!open || activeRefreshCountRef.current > 0 || isLocalDownloadingRef.current) return;
      scheduleGroupPoll(newStatus.isDownloading);
    });

    if (open) {
      if (!pollInFlight) {
        scheduleGroupPoll(false);
      }

      void checkOfflineReadiness().then((s) => {
        if (!active) return;
        setStatus(s);
      });

      void getStorageQuota().then((info) => {
        if (!active) return;
        setStorageInfo(info);
      });

      void isStoragePersisted().then((persisted) => {
        if (!active) return;
        setIsPersisted(persisted);
      });
    } else {
      verifySeqRef.current += 1;
      isVerifyingRef.current = false;
      setIsVerifying(false);
      setStatusText((prev) => (prev.startsWith('Verifying') ? '' : prev));
      resetPointerEvents();
    }

    return () => {
      active = false;
      verifySeqRef.current += 1;
      isVerifyingRef.current = false;
      unsubscribe();
      resetPointerEvents();
    };
  }, [open, resetPointerEvents]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetPointerEvents();
    }
    onOpenChange(nextOpen);
  };

  const isDownloading = useMemo(() => {
    return status.isDownloading || groups.some((g) => g.status === 'downloading');
  }, [status.isDownloading, groups]);

  // Toggle individual item checkbox
  const handleToggleGroup = (id: string) => {
    if (id === 'core-shell') return; // Locked
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Quick selection helpers
  const handleSelectAll = () => {
    setSelectedIds(new Set(groups.map((g) => g.id)));
  };

  const handleSelectAvailable = () => {
    const availableIds = groups.filter((g) => g.status !== 'installed').map((g) => g.id);
    availableIds.push('core-shell');
    setSelectedIds(new Set(availableIds));
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set(['core-shell']));
  };

  const [isVerifying, setIsVerifying] = useState(false);
  const [repairingGroupId, setRepairingGroupId] = useState<string | null>(null);

  const refreshModalState = useCallback(async () => {
    const seq = ++groupPollSeqRef.current;
    activeRefreshCountRef.current += 1;
    try {
      const [updatedGroups, updatedStatus, updatedQuota] = await Promise.all([
        getAssetGroups(),
        checkOfflineReadiness(),
        getStorageQuota(),
      ]);
      if (seq !== groupPollSeqRef.current) return undefined;
      setGroups(updatedGroups);
      setStatus(updatedStatus);
      setStorageInfo(updatedQuota);
      return { updatedGroups, updatedStatus, updatedQuota };
    } finally {
      activeRefreshCountRef.current = Math.max(0, activeRefreshCountRef.current - 1);
    }
  }, []);

  const handleVerifyAssets = async () => {
    if (isVerifyingRef.current || repairingGroupIdRef.current !== null || isLocalDownloadingRef.current) return;
    const verifySeq = ++verifySeqRef.current;
    isVerifyingRef.current = true;
    setIsVerifying(true);
    setErrorMessage(null);
    setDownloadBytes(null);
    setUsedPerGroupProgress(false);
    setActiveGroupId(null);
    activeGroupIdRef.current = null;
    groupProgressMapRef.current = {};
    setGroupProgressMap({});
    setProgress(0);
    setStatusText('Verifying cached asset groups...');

    try {
      const diagnostics = await inspectAllAssetGroups({}, (verified, total, groupId, pct) => {
        if (verifySeq !== verifySeqRef.current) return;
        const clampedPct = Math.min(100, Math.max(0, pct));
        setProgress(clampedPct);
        setStatusText(`Verifying ${groupId} (${verified}/${total})...`);
      });
      if (verifySeq !== verifySeqRef.current) return;

      const refreshed = await refreshModalState();
      if (verifySeq !== verifySeqRef.current) return;

      const optionalGroups = (refreshed?.updatedGroups ?? []).filter((g) => g.id !== 'core-shell');
      const groupCached = optionalGroups.reduce(
        (sum, g) => sum + Math.min(Math.max(0, g.totalAssets), Math.max(0, g.cachedAssets)),
        0
      );
      const groupTotal = optionalGroups.reduce((sum, g) => sum + Math.max(0, g.totalAssets), 0);
      const statusTotal = Math.max(0, refreshed?.updatedStatus.totalOptionalAssets ?? 0);
      const statusCached = Math.min(statusTotal, Math.max(0, refreshed?.updatedStatus.cachedOptionalAssets ?? 0));

      let verifiedCached = groupCached;
      let verifiedTotal = groupTotal;
      if (statusTotal > 0 && ((groupCached === 0 && statusCached > 0) || groupTotal === 0)) {
        verifiedCached = statusCached;
        verifiedTotal = statusTotal;
      }
      if (verifiedTotal === 0 && diagnostics.length > 0) {
        const optionalDiags = diagnostics.filter((d) => d.id !== 'core-shell');
        verifiedCached = optionalDiags.reduce((sum, d) => sum + Math.max(0, d.installedCount), 0);
        verifiedTotal = optionalDiags.reduce(
          (sum, d) => sum + Math.max(0, d.installedCount + d.missingUrls.length + d.corruptedUrls.length),
          0
        );
      }

      verifiedCached = verifiedTotal > 0 ? Math.min(verifiedTotal, Math.max(0, verifiedCached)) : 0;
      const verifiedPercent =
        verifiedTotal > 0
          ? Math.min(100, Math.max(0, Math.round((verifiedCached / verifiedTotal) * 100)))
          : 0;

      setProgress(verifiedPercent);
      setStatusText(
        verifiedTotal > 0
          ? `Verification complete: ${verifiedCached} of ${verifiedTotal} optional assets cached.`
          : 'Verification complete.'
      );
    } catch (err) {
      if (verifySeq !== verifySeqRef.current) return;
      setErrorMessage(err instanceof Error ? err.message : 'Failed to verify cached assets.');
      setStatusText('');
    } finally {
      if (verifySeq === verifySeqRef.current) {
        isVerifyingRef.current = false;
        setIsVerifying(false);
      }
    }
  };

  const handleRepairGroup = async (groupId: AssetGroup['id']) => {
    if (repairingGroupIdRef.current !== null || isVerifyingRef.current || isLocalDownloadingRef.current) return;
    repairingGroupIdRef.current = groupId;
    setRepairingGroupId(groupId);
    setErrorMessage(null);
    try {
      isLocalDownloadingRef.current = true;
      setStatusText('');
      setDownloadBytes(null);
      setUsedPerGroupProgress(false);
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      groupProgressMapRef.current = {};
      setGroupProgressMap({});
      await repairAssetGroup(groupId);
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (isOnline && groupId !== 'core-shell') {
        setUsedPerGroupProgress(true);
        activeGroupIdRef.current = groupId;
        setActiveGroupId(groupId);
        await installAssetGroups([groupId], handleGroupProgress);
      }
      isLocalDownloadingRef.current = false;
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      groupProgressMapRef.current = {};
      setGroupProgressMap({});
      setUsedPerGroupProgress(false);
      setStatusText('');
      await refreshModalState();
    } catch (err: unknown) {
      isLocalDownloadingRef.current = false;
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      groupProgressMapRef.current = {};
      setGroupProgressMap({});
      setUsedPerGroupProgress(false);
      if (isAbortError(err)) {
        setStatusText('Download paused/cancelled.');
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to repair offline assets.');
        setStatusText('');
      }
      await refreshModalState().catch(() => {});
    } finally {
      isLocalDownloadingRef.current = false;
      repairingGroupIdRef.current = null;
      setRepairingGroupId(null);
      setActiveGroupId(null);
      activeGroupIdRef.current = null;
      groupProgressMapRef.current = {};
      setGroupProgressMap({});
      setUsedPerGroupProgress(false);
    }
  };

  const selectedUninstalledGroups = useMemo(() => {
    return groups.filter(
      (g) => selectedIds.has(g.id) && g.id !== 'core-shell' && g.status !== 'installed'
    );
  }, [groups, selectedIds]);

  const selectedUninstallableGroups = useMemo(() => {
    return groups.filter(
      (g) => selectedIds.has(g.id) && g.id !== 'core-shell' && (g.status === 'installed' || g.status === 'partial')
    );
  }, [groups, selectedIds]);

  const allGroupsInstalled = useMemo(() => {
    if (status.optionalReady) return true;
    const nonCore = groups.filter((g) => g.id !== 'core-shell');
    return nonCore.length > 0 && nonCore.every((g) => g.status === 'installed');
  }, [status.optionalReady, groups]);

  const updateGroupProgress = useCallback(
    (
      groupId: string,
      groupProgress: number,
      text: string,
      completedInGroup: number | undefined,
      totalInGroup: number | undefined,
      loadedBytes: number | undefined,
      totalBytes: number | undefined,
      updateAggregate: boolean
    ) => {
      const clampedProgress = Math.min(100, Math.max(0, groupProgress));
      if (updateAggregate) {
        setUsedPerGroupProgress(true);
        setStatusText(text);
        setProgress(clampedProgress);
        if (typeof loadedBytes === 'number' && typeof totalBytes === 'number' && totalBytes > 0) {
          setDownloadBytes({ loaded: loadedBytes, total: totalBytes });
        }
      }
      activeGroupIdRef.current = groupId;
      setActiveGroupId(groupId);
      const nextEntry = {
        percent: groupProgress,
        statusText: text,
        loadedBytes,
        totalBytes,
      };
      groupProgressMapRef.current = {
        ...groupProgressMapRef.current,
        [groupId]: nextEntry,
      };
      setGroupProgressMap((prev) => ({
        ...prev,
        [groupId]: nextEntry,
      }));
      setGroups((prev) =>
        prev.map((g) => {
          if (g.id === groupId) {
            return {
              ...g,
              status: groupProgress >= 100 ? 'installed' : 'downloading',
              progressPercent: groupProgress,
              cachedAssets: typeof completedInGroup === 'number' ? completedInGroup : g.cachedAssets,
              totalAssets:
                typeof totalInGroup === 'number' && totalInGroup > 0 ? totalInGroup : g.totalAssets,
            };
          }
          return g;
        })
      );
    },
    []
  );

  const handleGroupProgress = useCallback(
    (
      groupId: string,
      groupProgress: number,
      text: string,
      completedInGroup?: number,
      totalInGroup?: number,
      loadedBytes?: number,
      totalBytes?: number
    ) => {
      updateGroupProgress(groupId, groupProgress, text, completedInGroup, totalInGroup, loadedBytes, totalBytes, true);
    },
    [updateGroupProgress]
  );

  const handleFullDownloadGroupProgress = useCallback(
    (
      groupId: string,
      groupProgress: number,
      text: string,
      completedInGroup?: number,
      totalInGroup?: number,
      loadedBytes?: number,
      totalBytes?: number
    ) => {
      updateGroupProgress(groupId, groupProgress, text, completedInGroup, totalInGroup, loadedBytes, totalBytes, false);
    },
    [updateGroupProgress]
  );

  const handleInstallSelected = async () => {
    setErrorMessage(null);
    const targetIds = selectedUninstalledGroups.map((g) => g.id);
    if (targetIds.length === 0) return;
    isLocalDownloadingRef.current = true;
    setStatusText('');
    setDownloadBytes(null);
    setUsedPerGroupProgress(true);
    activeGroupIdRef.current = targetIds[0];
    setActiveGroupId(targetIds[0]);
    groupProgressMapRef.current = {};
    setGroupProgressMap({});

    try {
      await installAssetGroups(targetIds, handleGroupProgress);
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      setUsedPerGroupProgress(false);
      setStatusText('Selected packages cached successfully.');
      await refreshGroups();
    } catch (err: unknown) {
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      setUsedPerGroupProgress(false);
      if (isAbortError(err)) {
        setStatusText('Download paused/cancelled.');
      } else {
        const msg = err instanceof Error ? err.message : 'Download failed.';
        setErrorMessage(msg);
        setStatusText(msg);
      }
      await refreshGroups();
    } finally {
      setUsedPerGroupProgress(false);
      isLocalDownloadingRef.current = false;
    }
  };

  const handleDownloadAll = async () => {
    setErrorMessage(null);
    isLocalDownloadingRef.current = true;
    setStatusText('Preparing download...');
    setDownloadBytes(null);
    setProgress(0);
    setUsedPerGroupProgress(false);
    activeGroupIdRef.current = null;
    setActiveGroupId(null);
    groupProgressMapRef.current = {};
    setGroupProgressMap({});
    try {
      await downloadFullOfflinePackage(
        (pct, text, loadedBytes, totalBytes) => {
          setProgress(Math.min(100, Math.max(0, pct)));
          setStatusText(text);
          if (typeof loadedBytes === 'number' && typeof totalBytes === 'number' && totalBytes > 0) {
            setDownloadBytes({ loaded: loadedBytes, total: totalBytes });
          }
        },
        undefined,
        handleFullDownloadGroupProgress
      );
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      setUsedPerGroupProgress(false);
      setStatusText('All offline assets successfully cached.');
      await refreshGroups();
    } catch (err: unknown) {
      activeGroupIdRef.current = null;
      setActiveGroupId(null);
      setUsedPerGroupProgress(false);
      if (isAbortError(err)) {
        setStatusText('Download paused/cancelled.');
      } else {
        const msg = err instanceof Error ? err.message : 'Download failed.';
        setErrorMessage(msg);
        setStatusText(msg);
      }
      await refreshGroups();
    } finally {
      setUsedPerGroupProgress(false);
      isLocalDownloadingRef.current = false;
    }
  };

  const handleUninstallSelected = async () => {
    setErrorMessage(null);
    const targetIds = selectedUninstallableGroups.map((g) => g.id);
    if (targetIds.length === 0) return;

    try {
      await uninstallAssetGroups(targetIds);
      setStatusText(`Uninstalled ${targetIds.length} asset group(s).`);
      await refreshGroups();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Uninstall failed.';
      setErrorMessage(msg);
    }
  };

  const handleCancelDownload = () => {
    cancelDownload();
    setStatusText('Download cancelled by user.');
  };

  const percentDisplay = Math.min(100, Math.max(0, progress));
  const isRepairing = repairingGroupId !== null;
  const isBusy = isDownloading || isVerifying || isRepairing;
  const isCompletionNotice =
    !isDownloading &&
    !isVerifying &&
    !errorMessage &&
    (statusText === 'All offline assets successfully cached.' ||
      statusText === 'Selected packages cached successfully.');

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-[38.75rem] max-h-[min(42rem,calc(100%-2rem))] flex flex-col p-0 overflow-hidden gap-0"
        data-testid="offline-cache-modal"
        aria-busy={isBusy}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          resetPointerEvents();
        }}
      >
        <DialogHeader className="p-4 sm:p-5 border-b border-border/60 shrink-0">
          <DialogTitle className="text-base font-semibold flex items-center gap-2 text-foreground">
            <HardDrive className="size-5 text-primary" aria-hidden="true" />
            <span>Offline Cache Manager</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground pt-1">
            Choose modular components to download and cache locally for complete offline productivity.
          </DialogDescription>
        </DialogHeader>

        {/* Quick Selection Toolbar */}
        <div className="px-4 sm:px-5 py-2.5 bg-muted/40 border-b border-border/40 flex items-center justify-between text-xs shrink-0 flex-wrap gap-2">
          <span className="text-muted-foreground font-medium">Quick Selection:</span>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSelectAll}
              disabled={isBusy}
              className="h-8 px-2.5 text-xs font-normal min-h-[2.25rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
            >
              Select All
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleSelectAvailable}
              disabled={isBusy}
              className="h-8 px-2.5 text-xs font-normal min-h-[2.25rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
            >
              Select Available
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClearSelection}
              disabled={isBusy}
              className="h-8 px-2.5 text-xs font-normal text-muted-foreground min-h-[2.25rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
            >
              Clear Selection
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleVerifyAssets()}
              disabled={isBusy}
              className="h-8 px-2.5 text-xs font-medium gap-1 min-h-[2.75rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="verify-assets-btn"
            >
              {isVerifying ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="size-3" aria-hidden="true" />
              )}
              <span>{isVerifying ? 'Verifying…' : 'Verify Assets'}</span>
            </Button>
          </div>
        </div>

        {/* Storage Quota & Persistence Indicator */}
        {storageInfo && storageInfo.quota > 0 && (
          <div className="px-4 sm:px-5 py-1.5 bg-muted/20 border-b border-border/30 flex items-center justify-between text-[0.6875rem] text-muted-foreground flex-wrap gap-2">
            <span data-testid="storage-quota-indicator">
              Disk Usage: ~{formatBytes(storageInfo.usage)} of ~{formatBytes(storageInfo.quota)} (~{formatBytes(storageInfo.remainingBytes)} free)
            </span>
            {!isPersisted ? (
              <button
                type="button"
                onClick={async () => {
                  const granted = await requestPersistentStorage();
                  setIsPersisted(granted);
                }}
                className="text-primary hover:underline font-medium text-[0.625rem]"
                data-testid="request-persistence-btn"
              >
                Enable Persistent Storage
              </button>
            ) : (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium text-[0.625rem] flex items-center gap-1">
                <ShieldCheck className="size-3" aria-hidden="true" /> Storage Persisted
              </span>
            )}
          </div>
        )}

        {/* Scrollable Checklist Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-3 space-y-2.5 text-xs">
          {groups.map((group) => {
            const isChecked = selectedIds.has(group.id);
            const isLocked = Boolean(group.isLocked);
            const Icon = getGroupIcon(group.id);
            const isDiagnosticError =
              group.diagnosticState === 'corrupted' ||
              group.diagnosticState === 'incompatible' ||
              group.diagnosticState === 'download-failed' ||
              group.diagnosticState === 'init-failed';
            const canRepair = Boolean(group.diagnosticReason) && isDiagnosticError;
            const clampedGroupPercent = Math.min(100, Math.max(0, group.progressPercent));
            const clampedCachedAssets =
              group.totalAssets > 0
                ? Math.min(group.totalAssets, Math.max(0, group.cachedAssets))
                : Math.max(0, group.cachedAssets);

            return (
              <div
                key={group.id}
                className={`flex flex-col gap-2 p-3 rounded-lg border transition-colors select-none min-h-[2.75rem] ${
                  isChecked
                    ? 'border-primary/40 bg-primary/[0.03] dark:bg-primary/[0.06]'
                    : 'border-border/60 bg-muted/20 hover:bg-muted/40'
                } ${isLocked ? 'opacity-95' : ''}`}
              >
                <div
                  role="checkbox"
                  aria-checked={isChecked}
                  aria-disabled={isLocked}
                  tabIndex={isLocked ? -1 : 0}
                  onClick={() => !isLocked && handleToggleGroup(group.id)}
                  onKeyDown={(e) => {
                    if (!isLocked && (e.key === ' ' || e.key === 'Enter')) {
                      e.preventDefault();
                      handleToggleGroup(group.id);
                    }
                  }}
                  className={`flex flex-col gap-2 w-full rounded ${
                    isLocked
                      ? 'cursor-default'
                      : 'cursor-pointer focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'
                  }`}
                >
                <div className="flex items-start justify-between gap-2 w-full">
                  <div className="flex items-start gap-3 pr-2 min-w-0">
                    {/* Accessible Checkbox Visual */}
                    <div
                      aria-hidden="true"
                      className={`mt-0.5 size-4 rounded flex items-center justify-center shrink-0 border transition-colors ${
                        isChecked
                          ? 'bg-primary border-primary text-primary-foreground'
                          : 'border-muted-foreground/40 bg-background'
                      }`}
                    >
                      {isChecked && <CheckCircle2 className="size-3 stroke-[3]" />}
                    </div>

                    {/* Group Info */}
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-foreground flex items-center gap-1.5">
                          <Icon className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                          <span>{group.name}</span>
                        </span>

                        {/* Priority Tag */}
                        {group.priority === 'essential' && (
                          <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[0.625rem] font-medium uppercase tracking-wider bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20">
                            Essential
                          </span>
                        )}
                        {group.priority === 'recommended' && (
                          <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[0.625rem] font-medium uppercase tracking-wider bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
                            Recommended
                          </span>
                        )}
                        {group.priority === 'optional' && (
                          <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[0.625rem] font-medium uppercase tracking-wider bg-muted text-muted-foreground border border-border/50">
                            Optional
                          </span>
                        )}
                      </div>

                      <p className="text-muted-foreground text-[0.6875rem] leading-relaxed">
                        {group.description}
                      </p>

                      <p className="text-[0.6875rem] font-mono text-muted-foreground/90 pt-0.5">
                        Size: ~{formatBytes(group.estimatedSizeBytes)} ({clampedCachedAssets} of {group.totalAssets} cached)
                      </p>

                      {group.diagnosticReason && group.diagnosticState && group.diagnosticState !== 'installed' && (
                        <div
                          data-testid={`offline-group-diagnostic-${group.id}`}
                          className="pt-1 flex flex-wrap items-center gap-2"
                        >
                          <p
                            className={`text-[0.6875rem] font-medium ${
                              group.diagnosticState === 'not-installed'
                                ? 'text-muted-foreground'
                                : 'text-destructive'
                            }`}
                          >
                            {group.diagnosticReason}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Status Badge (covers all 6 AssetDiagnosticState values + partial/downloading) */}
                  <div className="shrink-0 pt-0.5 pl-2">
                    {group.status === 'downloading' ? (
                      <Badge variant="outline" className="text-primary border-primary/30 bg-primary/10 font-medium shrink-0">
                        <Loader2 className="size-3 mr-1 animate-spin" aria-hidden="true" />
                        Downloading
                      </Badge>
                    ) : group.diagnosticState === 'corrupted' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-red-800 dark:text-red-200 border-red-500/40 bg-red-500/15 font-medium shrink-0"
                      >
                        <AlertTriangle className="size-3 mr-1 text-red-700 dark:text-red-300" aria-hidden="true" />
                        Corrupted
                      </Badge>
                    ) : group.diagnosticState === 'incompatible' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-amber-900 dark:text-amber-200 border-amber-500/50 bg-amber-500/15 font-medium shrink-0"
                      >
                        <ShieldAlert className="size-3 mr-1 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                        Incompatible
                      </Badge>
                    ) : group.diagnosticState === 'download-failed' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-red-800 dark:text-red-200 border-red-500/40 bg-red-500/15 font-medium shrink-0"
                      >
                        <WifiOff className="size-3 mr-1 text-red-700 dark:text-red-300" aria-hidden="true" />
                        Download Failed
                      </Badge>
                    ) : group.diagnosticState === 'init-failed' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-red-800 dark:text-red-200 border-red-500/40 bg-red-500/15 font-medium shrink-0"
                      >
                        <XCircle className="size-3 mr-1 text-red-700 dark:text-red-300" aria-hidden="true" />
                        Init Failed
                      </Badge>
                    ) : group.diagnosticState === 'installed' || group.status === 'installed' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10 font-medium shrink-0"
                      >
                        <CheckCircle2 className="size-3 mr-1 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        Installed
                      </Badge>
                    ) : group.status === 'partial' ? (
                      <Badge
                        variant="outline"
                        data-testid={`group-badge-${group.id}`}
                        className="text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10 font-medium shrink-0"
                      >
                        <AlertCircle className="size-3 mr-1 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                        Partial ({clampedGroupPercent}%)
                      </Badge>
                    ) : (
                      <Badge
                        variant="secondary"
                        data-testid={`group-badge-${group.id}`}
                        className="font-normal shrink-0 text-muted-foreground"
                      >
                        <Download className="size-3 mr-1" aria-hidden="true" />
                        Available
                      </Badge>
                    )}
                  </div>
                </div>

                {/* Inline Progress Bar directly below the active/partial asset */}
                {(group.status === 'downloading' || activeGroupId === group.id) && (() => {
                  const gp = groupProgressMap[group.id];
                  const itemPercent = Math.min(100, Math.max(0, gp?.percent ?? group.progressPercent));
                  const itemStatus = gp?.statusText || statusText || `Downloading ${group.name}...`;
                  const hasBytes = gp?.loadedBytes !== undefined && gp?.totalBytes !== undefined && gp.totalBytes > 0;
                  return (
                    <div
                      data-testid={`offline-group-progress-${group.id}`}
                      className="w-full pt-2 mt-0.5 border-t border-primary/20 space-y-1.5"
                    >
                      <div className="flex justify-between text-[0.6875rem] text-foreground font-medium gap-2">
                        <span className="truncate">{itemStatus}</span>
                        <span className="font-mono shrink-0" data-testid="offline-download-progress-bytes">
                          {hasBytes
                            ? `${formatBytes(gp.loadedBytes!)} / ${formatBytes(gp.totalBytes!)} (${itemPercent}%)`
                            : `${itemPercent}%`}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-valuenow={itemPercent}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`${group.name} download progress`}
                        className="w-full h-2 bg-muted rounded-full overflow-hidden"
                      >
                        <div
                          className="h-full bg-primary transition-all duration-200 ease-out"
                          style={{ width: `${itemPercent}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

                {group.status === 'partial' && activeGroupId !== group.id && !isDiagnosticError && (
                  <div
                    data-testid={`offline-group-partial-${group.id}`}
                    className="w-full pt-1.5 space-y-1"
                  >
                    <div
                      role="progressbar"
                      aria-valuenow={clampedGroupPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`${group.name} cached progress`}
                      className="w-full h-1.5 bg-muted rounded-full overflow-hidden"
                    >
                      <div
                        className="h-full bg-amber-500 transition-all duration-200 ease-out"
                        style={{ width: `${clampedGroupPercent}%` }}
                      />
                    </div>
                  </div>
                )}
                </div>

                {canRepair && (
                  <div className="pl-7 flex items-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleRepairGroup(group.id);
                      }}
                      className="h-6 px-2 text-[0.6875rem] gap-1 min-h-[2.75rem] sm:min-h-0 border-destructive/40 text-destructive hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring"
                      data-testid={`repair-group-btn-${group.id}`}
                    >
                      {repairingGroupId === group.id ? (
                        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Wrench className="size-3" aria-hidden="true" />
                      )}
                      <span>{repairingGroupId === group.id ? 'Repairing…' : 'Repair'}</span>
                    </Button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Fallback Progress / Verification / Completion Notice when no per-group bar is active */}
          {(isDownloading || isVerifying || statusText) && !usedPerGroupProgress && !activeGroupId && !groups.some((g) => g.status === 'downloading') && (
            <div className="p-3 rounded-lg border border-primary/30 bg-primary/[0.04] space-y-1.5">
              <div className="flex justify-between text-[0.6875rem] text-foreground font-medium">
                <span className="truncate pr-2">
                  {statusText || (isVerifying ? 'Verifying cached asset groups...' : 'Downloading selected packages...')}
                </span>
                <span className="font-mono shrink-0" data-testid="offline-download-progress-bytes">
                  {downloadBytes && downloadBytes.total > 0
                    ? `${formatBytes(downloadBytes.loaded)} / ${formatBytes(downloadBytes.total)} (${percentDisplay}%)`
                    : `${percentDisplay}%`}
                </span>
              </div>
              {!isCompletionNotice && (
                <div
                  role="progressbar"
                  aria-valuenow={percentDisplay}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={
                    isVerifying || statusText.startsWith('Verifying') || statusText.startsWith('Verification')
                      ? 'Offline asset verification progress'
                      : 'Offline package download progress'
                  }
                  className="w-full h-2 bg-muted rounded-full overflow-hidden"
                >
                  <div
                    className="h-full bg-primary transition-all duration-200 ease-out"
                    style={{ width: `${percentDisplay}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              data-testid="offline-download-error"
              className="text-[0.6875rem] text-destructive flex items-center gap-2 p-2.5 rounded-md border border-destructive/30 bg-destructive/10"
            >
              <AlertCircle className="size-4 shrink-0 text-destructive" />
              <span className="leading-tight font-medium">{errorMessage}</span>
            </div>
          )}
        </div>

        {/* Action Footer */}
        <DialogFooter className="p-4 sm:p-5 border-t border-border/60 shrink-0 flex-row flex-wrap items-center justify-between gap-2">
          {isDownloading ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleCancelDownload}
              className="text-xs min-h-[2.75rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
              data-testid="cancel-offline-download-btn"
            >
              Cancel Download
            </Button>
          ) : (
            <>
              {selectedUninstallableGroups.length > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleUninstallSelected}
                  disabled={isBusy}
                  className="text-xs text-destructive hover:text-destructive hover:bg-destructive/10 min-h-[2.75rem] sm:min-h-0 gap-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="uninstall-selected-btn"
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  <span>Uninstall Selected ({selectedUninstallableGroups.length})</span>
                </Button>
              ) : (
                <div />
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                  className="text-xs min-h-[2.75rem] sm:min-h-0 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  Close
                </Button>

                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  onClick={handleInstallSelected}
                  disabled={isBusy || selectedUninstalledGroups.length === 0}
                  className="text-xs min-h-[2.75rem] sm:min-h-0 gap-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                  data-testid="install-selected-btn"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>Install Selected ({selectedUninstalledGroups.length})</span>
                </Button>

                <Button
                  type="button"
                  variant={allGroupsInstalled ? 'outline' : 'secondary'}
                  size="sm"
                  onClick={handleDownloadAll}
                  className="text-xs min-h-[2.75rem] sm:min-h-0 gap-1.5 focus-visible:ring-2 focus-visible:ring-ring"
                  disabled={isBusy || allGroupsInstalled}
                  data-testid="download-full-offline-btn"
                >
                  {allGroupsInstalled ? (
                    <>
                      <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      <span>Offline Ready</span>
                    </>
                  ) : (
                    <>
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>Cache Everything</span>
                    </>
                  )}
                </Button>
              </div>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
