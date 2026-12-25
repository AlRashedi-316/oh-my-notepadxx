/**
 * Oh My NotepadXX — Sandboxed Script Runner Modal (Milestone 4)
 *
 * Dedicated modal for authoring, selecting presets, testing, and executing
 * batch text transformations inside an isolated Web Worker environment.
 *
 * Invariants:
 * - Axiom 1 (Zero CDN Leaks): Local module worker bundled via Vite.
 * - Axiom 3 & 5: Radix UI pointer event safeguards, explicit type="button",
 *   onCloseAutoFocus prevention with editor focus restoration.
 */

import { useState, useEffect, useRef } from 'react';
import type * as monacoType from 'monaco-editor';
import {
  createTransformationWorkerClient,
  type TransformationWorkerClient,
  type WorkerScriptReply,
  type CapturedLog,
} from '../lib/transformation-worker-client';
import {
  computeScriptDiff,
  type ScriptChangeSummary,
} from '../lib/transformation-diff';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Badge } from './ui/badge';
import {
  Play,
  Square,
  Terminal,
  Clock,
  Sparkles,
  FileCode,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Undo2,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';

export interface ScriptRunnerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: monacoType.editor.IStandaloneCodeEditor | null;
}

const PRESET_OPTIONS = [
  { value: 'sort-asc', label: 'Sort Lines (Ascending)' },
  { value: 'sort-desc', label: 'Sort Lines (Descending)' },
  { value: 'dedupe', label: 'Remove Duplicate Lines' },
  { value: 'format-json', label: 'Format JSON' },
  { value: 'camel-words', label: 'Convert Words to camelCase' },
  { value: 'camel-identifiers', label: 'Convert Identifiers to camelCase' },
  { value: 'title', label: 'Convert to Title Case' },
  { value: 'trim', label: 'Trim Whitespace' },
  { value: 'upper', label: 'Convert to Uppercase' },
  { value: 'lower', label: 'Convert to Lowercase' },
  { value: 'reverse', label: 'Reverse Lines' },
] as const;

const DEFAULT_SCRIPT_TEMPLATE = `// Sandboxed Buffer Transformation Script
// Available API: buffer.text, buffer.lines, buffer.sortLines(), buffer.deduplicateLines(), buffer.trimLines()
// Example:
buffer.lines = buffer.lines.map((line, idx) => \`\${idx + 1}. \${line.trim()}\`);
console.log('Processed', buffer.lineCount, 'lines');
`;

export function ScriptRunnerModal({
  open,
  onOpenChange,
  editor,
}: ScriptRunnerModalProps) {
  const [activeTab, setActiveTab] = useState<'builtin' | 'custom'>('builtin');
  const [selectedBuiltin, setSelectedBuiltin] = useState<string>('sort-asc');
  const [scriptCode, setScriptCode] = useState<string>(DEFAULT_SCRIPT_TEMPLATE);
  const [timeoutMs, setTimeoutMs] = useState<number>(5000);
  const [isExecuting, setIsExecuting] = useState<boolean>(false);
  const [lastReply, setLastReply] = useState<WorkerScriptReply | null>(null);
  const [logs, setLogs] = useState<CapturedLog[]>([]);
  const [changeSummary, setChangeSummary] = useState<ScriptChangeSummary | null>(null);
  const [previousText, setPreviousText] = useState<string | null>(null);
  const [showDiffDetails, setShowDiffDetails] = useState<boolean>(true);

  const clientRef = useRef<TransformationWorkerClient | null>(null);

  if (!clientRef.current) {
    clientRef.current = createTransformationWorkerClient();
  }

  // Ensure body pointer events are never left trapped
  useEffect(() => {
    if (!open) {
      setChangeSummary(null);
      setPreviousText(null);
      if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
    }
  }, [open]);

  useEffect(() => {
    return () => {
      clientRef.current?.cancel();
      if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
    };
  }, []);

  const handleRun = async () => {
    if (!editor || isExecuting) return;

    const model = editor.getModel();
    if (!model) return;

    const currentText = model.getValue();
    setIsExecuting(true);
    setLastReply(null);
    setLogs([]);
    setChangeSummary(null);

    try {
      const requestPayload =
        activeTab === 'builtin'
          ? {
              text: currentText,
              builtinAction: selectedBuiltin,
              timeoutMs,
            }
          : {
              text: currentText,
              script: scriptCode,
              timeoutMs,
            };

      const reply = await clientRef.current!.execute(requestPayload);
      setLastReply(reply);
      setLogs(reply.logs || []);

      if (reply.success && reply.resultText !== undefined) {
        const summary = computeScriptDiff(currentText, reply.resultText);
        setChangeSummary(summary);
        setPreviousText(currentText);
        setShowDiffDetails(!summary.identical);

        // Atomically update editor model content with undo boundary
        if (typeof editor.pushUndoStop === 'function') {
          editor.pushUndoStop();
        }
        if (typeof editor.executeEdits === 'function') {
          editor.executeEdits('script-runner', [
            {
              range: model.getFullModelRange(),
              text: reply.resultText,
            },
          ]);
        } else if (typeof model.setValue === 'function') {
          model.setValue(reply.resultText);
        }
        if (typeof editor.pushUndoStop === 'function') {
          editor.pushUndoStop();
        }
      }
    } catch (err) {
      setLastReply({
        requestId: 0,
        success: false,
        executionTimeMs: 0,
        lineCount: 0,
        logs: [],
        error: {
          type: 'worker',
          message: err instanceof Error ? err.message : String(err),
        },
      });
    } finally {
      setIsExecuting(false);
    }
  };

  const handleUndo = () => {
    if (previousText === null || !editor) return;

    const model = editor.getModel();
    if (!model) return;

    if (typeof editor.pushUndoStop === 'function') {
      editor.pushUndoStop();
    }
    if (typeof editor.executeEdits === 'function') {
      editor.executeEdits('script-runner-undo', [
        {
          range: model.getFullModelRange(),
          text: previousText,
        },
      ]);
    } else if (typeof model.setValue === 'function') {
      model.setValue(previousText);
    }
    if (typeof editor.pushUndoStop === 'function') {
      editor.pushUndoStop();
    }

    setChangeSummary(null);
    setPreviousText(null);
    setLastReply({
      requestId: 0,
      success: true,
      executionTimeMs: 0,
      lineCount: previousText.length === 0 ? 0 : previousText.split(/\r?\n/).length,
      logs: [
        ...logs,
        {
          level: 'info',
          message: 'Transformation undone. Buffer restored to previous content.',
        },
      ],
    });
  };

  const handleCancel = () => {
    clientRef.current?.cancel();
    setIsExecuting(false);
    setLastReply({
      requestId: 0,
      success: false,
      executionTimeMs: 0,
      lineCount: 0,
      logs: [],
      error: {
        type: 'worker',
        message: 'Transformation cancelled by user.',
      },
    });
  };

  const handleClose = () => {
    if (isExecuting) {
      clientRef.current?.cancel();
      setIsExecuting(false);
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[43.75rem] max-h-[min(42rem,calc(100%-2rem))] flex flex-col p-6 overflow-hidden"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          editor?.focus();
          if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
            document.body.style.pointerEvents = '';
          }
        }}
      >
        <DialogHeader className="shrink-0 space-y-1">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg font-bold">Script Runner</DialogTitle>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant={activeTab === 'builtin' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setActiveTab('builtin')}
                data-testid="script-tab-builtin"
                className="h-7 text-xs font-medium"
              >
                <Sparkles className="h-3 w-3 mr-1 text-primary" />
                Presets
              </Button>
              <Button
                type="button"
                variant={activeTab === 'custom' ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setActiveTab('custom')}
                data-testid="script-tab-custom"
                className="h-7 text-xs font-medium"
              >
                <FileCode className="h-3 w-3 mr-1 text-sky-500" />
                Custom Script
              </Button>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Execute batch text transformations inside an isolated, non-blocking Web Worker sandbox.
          </DialogDescription>
        </DialogHeader>

        {/* Configuration Area */}
        <div className="shrink-0 space-y-3 py-1">
          {activeTab === 'builtin' ? (
            <div className="space-y-1.5">
              <Label htmlFor="script-builtin-select" className="text-xs font-semibold">
                Preset Transformation
              </Label>
              <select
                id="script-builtin-select"
                value={selectedBuiltin}
                onChange={(e) => setSelectedBuiltin(e.target.value)}
                data-testid="script-builtin-select"
                className="w-full h-9 px-2 text-xs rounded-md border bg-background text-foreground"
              >
                {PRESET_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="script-code-input" className="text-xs font-semibold">
                  Custom JavaScript Transformation Script
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setScriptCode(DEFAULT_SCRIPT_TEMPLATE)}
                  className="h-6 text-[0.6875rem] px-1 text-muted-foreground"
                  title="Reset to template"
                >
                  <RotateCcw className="h-2.5 w-2.5 mr-1" />
                  Reset
                </Button>
              </div>
              <textarea
                id="script-code-input"
                value={scriptCode}
                onChange={(e) => setScriptCode(e.target.value)}
                placeholder="buffer.text = buffer.text.toUpperCase();"
                data-testid="script-code-input"
                className="w-full h-36 p-2.5 text-xs font-mono bg-muted/30 text-foreground rounded-md border resize-none focus:outline-none focus:ring-1 focus:ring-primary"
                spellCheck={false}
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-1">
            <div className="flex items-center gap-2">
              <Label htmlFor="script-timeout" className="text-xs text-muted-foreground whitespace-nowrap">
                Timeout (ms):
              </Label>
              <Input
                id="script-timeout"
                type="number"
                min={100}
                max={60000}
                step={500}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Math.max(100, Math.min(60000, Number(e.target.value) || 5000)))}
                data-testid="script-timeout-input"
                className="w-24 h-7 text-xs font-mono"
              />
            </div>

            <div className="flex items-center gap-2">
              {isExecuting && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleCancel}
                  data-testid="script-cancel-btn"
                  className="h-8 text-xs text-destructive border-destructive/30 hover:bg-destructive/10"
                >
                  <Square className="h-3 w-3 mr-1" />
                  Cancel
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                onClick={handleRun}
                disabled={isExecuting || !editor}
                data-testid="script-run-btn"
                className="h-8 text-xs font-medium px-4"
              >
                <Play className="h-3.5 w-3.5 mr-1 fill-current" />
                {isExecuting ? 'Running...' : 'Run Transformation'}
              </Button>
            </div>
          </div>
        </div>

        {/* Execution Status Badge / Output */}
        <div className="shrink-0 pt-2 pb-1">
          {isExecuting ? (
            <div
              data-testid="script-status"
              className="p-2 text-xs rounded-md bg-sky-500/10 text-sky-600 border border-sky-500/20 flex items-center gap-2 animate-pulse"
            >
              <Clock className="h-3.5 w-3.5 shrink-0" />
              <span>Executing transformation in sandboxed Web Worker...</span>
            </div>
          ) : lastReply ? (
            lastReply.success ? (
              changeSummary ? (
                <div
                  data-testid="script-status"
                  className="p-2.5 text-xs rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="font-semibold text-xs">
                        {changeSummary.identical
                          ? 'Transformation Completed (No Changes)'
                          : 'Transformation Applied Successfully'}
                      </span>
                      <span className="text-[0.6875rem] opacity-80">
                        • Success • Completed in {lastReply.executionTimeMs}ms
                      </span>
                    </div>

                    {!changeSummary.identical && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleUndo}
                        data-testid="script-undo-btn"
                        className="h-6 text-xs px-2 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 flex items-center gap-1 shrink-0"
                      >
                        <Undo2 className="h-3 w-3" />
                        Undo
                      </Button>
                    )}
                  </div>

                  {/* Delta statistics */}
                  <div
                    data-testid="script-diff-summary"
                    className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[0.6875rem]"
                  >
                    <Badge variant="outline" className="text-[0.625rem] font-mono h-5 bg-background/50">
                      Lines: {changeSummary.lineDelta > 0 ? `+${changeSummary.lineDelta}` : changeSummary.lineDelta} ({changeSummary.newLineCount} total)
                    </Badge>
                    <Badge variant="outline" className="text-[0.625rem] font-mono h-5 bg-background/50">
                      Chars: {changeSummary.charDelta > 0 ? `+${changeSummary.charDelta}` : changeSummary.charDelta}
                    </Badge>
                    <Badge
                      variant="outline"
                      className="text-[0.625rem] font-mono h-5 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                    >
                      +{changeSummary.addedLinesCount} added
                    </Badge>
                    <Badge
                      variant="outline"
                      className="text-[0.625rem] font-mono h-5 text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10"
                    >
                      -{changeSummary.removedLinesCount} removed
                    </Badge>
                    <Badge variant="outline" className="text-[0.625rem] font-mono h-5 bg-background/50 ml-auto">
                      <Clock className="h-2.5 w-2.5 mr-1" />
                      {lastReply.executionTimeMs}ms
                    </Badge>
                  </div>

                  {/* Change Diff Preview */}
                  {!changeSummary.identical && changeSummary.diffLines.length > 0 && (
                    <div className="pt-1 border-t border-emerald-500/20">
                      <button
                        type="button"
                        onClick={() => setShowDiffDetails((prev) => !prev)}
                        className="flex items-center justify-between w-full text-[0.6875rem] font-semibold text-emerald-700 dark:text-emerald-300 hover:opacity-80 py-0.5 cursor-pointer"
                      >
                        <span className="flex items-center gap-1">
                          {showDiffDetails ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3" />
                          )}
                          Change Diff Preview ({changeSummary.diffLines.length}{' '}
                          {changeSummary.truncated ? 'lines, truncated' : 'lines'})
                        </span>
                        <span className="text-[0.625rem] font-normal text-muted-foreground">
                          {showDiffDetails ? 'Click to collapse' : 'Click to expand'}
                        </span>
                      </button>

                      {showDiffDetails && (
                        <div
                          data-testid="script-diff-lines"
                          className="mt-1 max-h-36 overflow-y-auto overflow-x-auto rounded bg-zinc-950 text-zinc-100 p-2 font-mono text-[0.625rem] leading-relaxed border border-zinc-800 space-y-0.5"
                        >
                          {changeSummary.diffLines.map((line, idx) => {
                            if (line.type === 'added') {
                              return (
                                <div
                                  key={idx}
                                  className="flex items-start text-emerald-400 bg-emerald-950/40 px-1.5 py-0.5 rounded-sm"
                                >
                                  <span className="w-5 shrink-0 select-none font-bold text-emerald-500">
                                    +
                                  </span>
                                  {line.newLineNumber !== undefined && (
                                    <span className="w-8 shrink-0 select-none text-zinc-500 text-right pr-2">
                                      {line.newLineNumber}
                                    </span>
                                  )}
                                  <span className="break-all whitespace-pre-wrap">{line.text || ' '}</span>
                                </div>
                              );
                            }
                            if (line.type === 'removed') {
                              return (
                                <div
                                  key={idx}
                                  className="flex items-start text-rose-400 bg-rose-950/40 line-through px-1.5 py-0.5 rounded-sm opacity-80"
                                >
                                  <span className="w-5 shrink-0 select-none font-bold text-rose-500">
                                    -
                                  </span>
                                  {line.originalLineNumber !== undefined && (
                                    <span className="w-8 shrink-0 select-none text-zinc-500 text-right pr-2">
                                      {line.originalLineNumber}
                                    </span>
                                  )}
                                  <span className="break-all whitespace-pre-wrap">{line.text || ' '}</span>
                                </div>
                              );
                            }
                            return (
                              <div
                                key={idx}
                                className="flex items-start text-zinc-400 px-1.5 py-0.5"
                              >
                                <span className="w-5 shrink-0 select-none opacity-40">&nbsp;</span>
                                {line.originalLineNumber !== undefined && (
                                  <span className="w-8 shrink-0 select-none text-zinc-600 text-right pr-2">
                                    {line.originalLineNumber}
                                  </span>
                                )}
                                <span className="break-all whitespace-pre-wrap">{line.text || ' '}</span>
                              </div>
                            );
                          })}
                          {changeSummary.truncated && (
                            <div className="text-[0.625rem] text-zinc-500 italic pt-1 text-center">
                              ... remaining lines truncated for preview performance ...
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  data-testid="script-status"
                  className="p-2 text-xs rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 flex items-center justify-between"
                >
                  <div className="flex items-center gap-1.5">
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-medium">
                      Transformation undone • Buffer restored to original state
                    </span>
                  </div>
                  <Badge variant="outline" className="text-[0.625rem] h-4">
                    {lastReply.lineCount} lines restored
                  </Badge>
                </div>
              )
            ) : (
              <div
                data-testid="script-status"
                role="alert"
                className="p-2 text-xs rounded-md bg-destructive/10 text-destructive border border-destructive/20 flex items-start gap-2"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">
                    {lastReply.error?.type === 'timeout'
                      ? 'Execution Timed Out'
                      : lastReply.error?.type === 'syntax'
                      ? 'Syntax Error'
                      : lastReply.error?.type === 'worker'
                      ? 'Worker Terminated'
                      : 'Runtime Error'}
                    :{' '}
                  </span>
                  <span>{lastReply.error?.message}</span>
                  {lastReply.error?.line && (
                    <span className="text-[0.625rem] opacity-80 block">
                      Line {lastReply.error.line}
                      {lastReply.error.column ? `, Column ${lastReply.error.column}` : ''}
                    </span>
                  )}
                </div>
              </div>
            )
          ) : (
            <div
              data-testid="script-status"
              className="p-2 text-xs rounded-md bg-muted/40 text-muted-foreground border flex items-center gap-2"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Ready to transform active editor buffer.</span>
            </div>
          )}
        </div>

        {/* Live Console Output Viewer */}
        <div className="flex-1 min-h-[6.25rem] flex flex-col overflow-hidden bg-zinc-950 text-zinc-100 rounded-md border p-2.5 font-mono text-[0.6875rem]">
          <div className="flex items-center justify-between pb-1.5 border-b border-zinc-800 text-zinc-400 text-[0.625rem] uppercase tracking-wider shrink-0">
            <span>Worker Console Output</span>
            <span>{logs.length} entry{logs.length === 1 ? '' : 's'}</span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-1 pt-1.5" data-testid="script-console-logs">
            {logs.length === 0 ? (
              <div className="text-zinc-500 italic py-2">
                Console output from transformation scripts will appear here.
              </div>
            ) : (
              logs.map((log, idx) => {
                const colorClass =
                  log.level === 'error'
                    ? 'text-red-400'
                    : log.level === 'warn'
                    ? 'text-amber-400'
                    : log.level === 'info'
                    ? 'text-sky-400'
                    : 'text-zinc-200';

                return (
                  <div key={idx} className={`flex items-start gap-2 ${colorClass}`}>
                    <span className="text-[0.625rem] opacity-60 shrink-0 uppercase">
                      [{log.level}]
                    </span>
                    <span className="break-all whitespace-pre-wrap">{log.message}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter className="shrink-0 pt-3 border-t flex items-center justify-between">
          <div className="text-[0.6875rem] text-muted-foreground">
            Sandboxed worker with strict isolation (no network or DOM access).
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            data-testid="script-modal-close-btn"
            className="h-8 text-xs"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
