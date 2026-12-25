import { useCallback, useEffect, useRef, useState } from 'react';
import { loader } from '@monaco-editor/react';
import { AlertTriangle, Download, RefreshCw, Wrench } from 'lucide-react';
import { monaco } from '../lib/monaco-setup';
import {
  inspectAssetGroup,
  markAssetStateError,
  repairOfflineAssets,
  type AssetDiagnosticState,
} from '../lib/offline-manager';
import { createOutlineController, navigationTreeOutline, outlineLabel, outlineMode } from '../lib/outline';
import type { OutlineMode, OutlineNode, OutlineRequest, OutlineResult } from '../lib/outline';
import { classifyAssetLoadError } from '../lib/preload-helper';

const TREE_SITTER_MODES = new Set<OutlineMode>(['python', 'go', 'rust', 'cpp', 'java']);

type OutlineAlertState = {
  state: Exclude<AssetDiagnosticState, 'installed'>;
  reason: string;
};

let snapshotId = 0;
async function monacoOutline(request: OutlineRequest, mode: OutlineMode, isCurrent: () => boolean): Promise<OutlineNode[]> {
  await loader.init();
  if (!isCurrent()) return [];
  const javascript = mode === 'javascript' || mode === 'jsx';
  const extension = mode === 'jsx' || mode === 'tsx' ? mode : javascript ? 'js' : 'ts';
  // Independent snapshots preserve file:///{id}, while the suffix selects JSX/TSX ScriptKind.
  const uri = monaco.Uri.parse(`file:///__outline_snapshot_${++snapshotId}.${extension}`);
  const model = monaco.editor.createModel(request.content, javascript ? 'javascript' : 'typescript', uri);
  try {
    const factory = await (javascript ? monaco.languages.typescript.getJavaScriptWorker() : monaco.languages.typescript.getTypeScriptWorker());
    if (!isCurrent()) return [];
    const worker = await factory(uri);
    if (!isCurrent()) return [];
    const tree: unknown = await worker.getNavigationTree(uri.toString());
    return navigationTreeOutline(tree, request.content);
  } finally {
    model.dispose();
  }
}

export interface OutlinePanelProps extends OutlineRequest {
  onNavigate: (position: { fileId: number | string; line: number; column: number; length: number }) => void;
  onOpenOfflineCache?: () => void;
}

function OutlineItems({ nodes, onSelect }: { nodes: OutlineNode[]; onSelect: (node: OutlineNode) => void }) {
  return <ul className="pl-3 space-y-1">
    {nodes.map((node, index) => <li key={`${node.start.line}:${node.start.column}:${index}`}>
      <button type="button" className="text-left w-full rounded px-1 hover:bg-muted focus-visible:outline focus-visible:outline-2" onClick={() => onSelect(node)} title={`${node.kind} · ${node.start.line}:${node.start.column}`}>
        <span className="break-all">{node.name}</span>{' '}<span className="text-muted-foreground text-xs">{node.kind}</span>
      </button>
      {node.children.length > 0 && <OutlineItems nodes={node.children} onSelect={onSelect} />}
    </li>)}
  </ul>;
}

function openOfflineCacheManager(onOpenOfflineCache?: () => void): void {
  if (onOpenOfflineCache) {
    onOpenOfflineCache();
    return;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('notepadxx:open-offline-cache'));
  }
}

function normalizeAlertState(
  rawState: OutlineResult['diagnosticState'] | undefined,
  message: string,
  isOffline: boolean
): Exclude<AssetDiagnosticState, 'installed'> {
  if (
    rawState === 'not-installed' ||
    rawState === 'corrupted' ||
    rawState === 'incompatible' ||
    rawState === 'download-failed' ||
    rawState === 'init-failed'
  ) {
    return rawState;
  }
  const classified = classifyAssetLoadError(message, isOffline);
  if (classified !== 'unknown') {
    return classified;
  }
  return isOffline ? 'not-installed' : 'init-failed';
}

/** Integration remains external: toggle/layout/palette/help and source navigation are caller-owned. */
export function OutlinePanel({ fileId, fileName, language, content, onNavigate, onOpenOfflineCache }: OutlinePanelProps) {
  const [output, setOutput] = useState<{ request: OutlineRequest; result: OutlineResult }>();
  const [diagnosticAlert, setDiagnosticAlert] = useState<OutlineAlertState | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const controller = useRef<ReturnType<typeof createOutlineController> | null>(null);
  const mode = outlineMode(language, fileName);
  const isTreeSitter = TREE_SITTER_MODES.has(mode);

  useEffect(() => {
    const instance = createOutlineController((request, result) => {
      setOutput({ request, result });
      const requestMode = outlineMode(request.language, request.fileName);
      if (result.status === 'error' && TREE_SITTER_MODES.has(requestMode)) {
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const reason = result.diagnosticReason ?? result.message ?? 'Syntax highlighter WASM failed to initialize.';
        const state = normalizeAlertState(result.diagnosticState, reason, isOffline);
        if (state !== 'not-installed') {
          markAssetStateError('syntax-highlighters', state, reason);
        }
        setDiagnosticAlert({ state, reason });
      } else if (result.status === 'ready') {
        setDiagnosticAlert(null);
      }
    }, {
      syntax: monacoOutline,
      worker: () => new Worker(new URL('../lib/outline.worker.ts', import.meta.url), { type: 'module' }),
    });
    controller.current = instance;
    return () => { instance.dispose(); controller.current = null; };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const dispatchOutline = async () => {
      if (!isTreeSitter) {
        setDiagnosticAlert(null);
        controller.current?.update({ fileId, fileName, language, content });
        return;
      }

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      try {
        const diagnostic = await inspectAssetGroup('syntax-highlighters');
        if (cancelled) return;

        if (diagnostic.state === 'corrupted' || diagnostic.state === 'incompatible') {
          const reason = diagnostic.reason ?? 'Cached syntax highlighter WASM assets failed verification.';
          setDiagnosticAlert({ state: diagnostic.state, reason });
          return;
        }

        if (isOffline && diagnostic.state !== 'installed') {
          const reason = diagnostic.reason ?? 'Syntax Highlighters are not cached for offline use.';
          setDiagnosticAlert({ state: diagnostic.state, reason });
          return;
        }
      } catch {
        // Proceed to worker parse if asset inspection itself fails unexpectedly.
      }

      if (!cancelled) {
        setDiagnosticAlert(null);
        controller.current?.update({ fileId, fileName, language, content });
      }
    };

    void dispatchOutline();
    return () => {
      cancelled = true;
    };
  }, [fileId, fileName, language, content, isTreeSitter, retryToken]);

  const handleRepairAndRetry = useCallback(async () => {
    setIsRepairing(true);
    try {
      await repairOfflineAssets();
    } finally {
      setIsRepairing(false);
      setDiagnosticAlert(null);
      setRetryToken((prev) => prev + 1);
    }
  }, []);

  const handleRetry = useCallback(() => {
    setDiagnosticAlert(null);
    setRetryToken((prev) => prev + 1);
  }, []);

  // Old nodes disappear immediately on any edit/switch, even before the effect invalidates work.
  const result = output?.request.fileId === fileId && output.request.fileName === fileName && output.request.language === language && output.request.content === content ? output.result : undefined;

  return <aside aria-label="Document outline" className="h-full overflow-auto bg-background text-foreground p-3 text-sm" data-testid="outline-panel">
    <h2 className="font-medium">Outline</h2>
    <p className="text-xs text-muted-foreground mb-3">{result?.label ?? outlineLabel(mode)}</p>
    {diagnosticAlert && (
      <div
        role="alert"
        data-testid="outline-diagnostic-alert"
        className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground space-y-2"
      >
        <div className="flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-destructive mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium">
              {diagnosticAlert.state === 'not-installed'
                ? 'Syntax Highlighters unavailable offline'
                : diagnosticAlert.state === 'corrupted'
                  ? 'Syntax Highlighters cache corrupted'
                  : diagnosticAlert.state === 'incompatible'
                    ? 'Syntax Highlighters version mismatch'
                    : diagnosticAlert.state === 'download-failed'
                      ? 'Syntax Highlighters download failed'
                      : 'Syntax Highlighters initialization failed'}
            </p>
            <p className="text-muted-foreground">{diagnosticAlert.reason}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {diagnosticAlert.state === 'not-installed' ? (
            <button
              type="button"
              onClick={() => openOfflineCacheManager(onOpenOfflineCache)}
              className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 min-h-[2.75rem] sm:min-h-0 focus-visible:outline focus-visible:outline-2"
              data-testid="outline-install-assets-btn"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Install Syntax Highlighters
            </button>
          ) : (diagnosticAlert.state === 'corrupted' || diagnosticAlert.state === 'incompatible' || diagnosticAlert.state === 'init-failed') && (
            <button
              type="button"
              disabled={isRepairing}
              onClick={() => void handleRepairAndRetry()}
              className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 min-h-[2.75rem] sm:min-h-0 focus-visible:outline focus-visible:outline-2"
              data-testid="outline-repair-retry-btn"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              {isRepairing ? 'Repairing…' : 'Repair Cache & Retry'}
            </button>
          )}
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1 rounded border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted min-h-[2.75rem] sm:min-h-0 focus-visible:outline focus-visible:outline-2"
            data-testid="outline-retry-btn"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
          {diagnosticAlert.state !== 'not-installed' && (
            <button
              type="button"
              onClick={() => openOfflineCacheManager(onOpenOfflineCache)}
              className="inline-flex items-center gap-1 rounded border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted min-h-[2.75rem] sm:min-h-0 focus-visible:outline focus-visible:outline-2"
              data-testid="outline-open-cache-btn"
            >
              Open Offline Cache Manager
            </button>
          )}
        </div>
      </div>
    )}
    <div role="status" aria-live="polite">
      {!result && !diagnosticAlert && <p>Updating outline…</p>}
      {result?.message && !diagnosticAlert && <p>{result.message}</p>}
      {result?.status === 'ready' && result.nodes.length === 0 && <p>No outline entries.</p>}
    </div>
    {result?.status === 'ready' && <OutlineItems nodes={result.nodes} onSelect={(node) => onNavigate({ fileId, line: node.start.line, column: node.start.column, length: 0 })} />}
  </aside>;
}
