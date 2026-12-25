/**
 * Oh My NotepadXX — Web Worker Transformation Client
 *
 * Provides a resilient main-thread client for executing offline batch text
 * transformations in a dedicated, sandboxed Web Worker.
 *
 * Invariants:
 * - Axiom 1 (Zero CDN Leaks): Local module worker bundled via Vite ES module syntax.
 * - 5,000ms deadline watchdog: Terminates runaway or hung workers unconditionally.
 * - Monotonic generation counters: Discards stale replies from superseded executions.
 * - Non-blocking cancellation: Immediately aborts in-flight execution and reclaims CPU.
 */

import type { SelectionRange } from './transformation-buffer';
import type {
  CapturedLog,
  WorkerScriptRequest,
  WorkerScriptReply,
} from './transformation.worker';

export const TRANSFORMATION_TIMEOUT_MS = 5000;

export type { SelectionRange, CapturedLog, WorkerScriptRequest, WorkerScriptReply };

export interface TransformationClientRequest {
  text: string;
  selections?: SelectionRange[];
  script?: string;
  builtinAction?: string;
  options?: Record<string, unknown>;
  timeoutMs?: number;
}

export type WorkerPort = Pick<
  Worker,
  'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'
>;

export type WorkerFactory = () => WorkerPort;

export const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL('./transformation.worker.ts', import.meta.url), {
    type: 'module',
    name: 'macro-transformation-worker',
  });

export interface TransformationWorkerClient {
  execute(request: TransformationClientRequest): Promise<WorkerScriptReply>;
  cancel(): void;
  isBusy(): boolean;
  getGeneration(): number;
  terminate(): void;
}

export function createTransformationWorkerClient(
  createWorker: WorkerFactory = defaultWorkerFactory,
  defaultTimeoutMs: number = TRANSFORMATION_TIMEOUT_MS
): TransformationWorkerClient {
  let generation = 0;
  let activeRequestId = 0;
  let activeWorker: WorkerPort | null = null;
  let activeTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingRejectOrResolve: ((reply: WorkerScriptReply) => void) | null = null;

  const terminateActiveWorker = () => {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (activeWorker) {
      activeWorker.onmessage = null;
      activeWorker.onerror = null;
      activeWorker.onmessageerror = null;
      activeWorker.terminate();
      activeWorker = null;
    }
  };

  const cancelInternal = (reason = 'Transformation cancelled by user.') => {
    const prevResolve = pendingRejectOrResolve;
    const reqId = activeRequestId;
    pendingRejectOrResolve = null;

    ++generation;
    terminateActiveWorker();

    if (prevResolve) {
      prevResolve({
        requestId: reqId,
        generation,
        success: false,
        executionTimeMs: 0,
        lineCount: 0,
        logs: [],
        error: {
          type: 'worker',
          message: reason,
        },
      });
    }
  };

  return {
    isBusy(): boolean {
      return activeWorker !== null;
    },

    getGeneration(): number {
      return generation;
    },

    cancel(): void {
      cancelInternal('Transformation cancelled by user.');
    },

    terminate(): void {
      cancelInternal('Transformation worker terminated.');
    },

    execute(request: TransformationClientRequest): Promise<WorkerScriptReply> {
      // Cancel and terminate any active in-flight worker before starting a new one
      if (activeWorker) {
        cancelInternal('Cancelled: superseded by newer transformation request.');
      }

      const currentGeneration = ++generation;
      const currentRequestId = ++activeRequestId;
      const currentNonce = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : (Math.random().toString(36).slice(2) + Date.now().toString(36));
      const timeoutMs = request.timeoutMs ?? defaultTimeoutMs;
      const startTime = performance.now();
      const inputLineCount = request.text.split(/\r?\n/).length;

      return new Promise<WorkerScriptReply>((resolve) => {
        pendingRejectOrResolve = resolve;

        const finish = (reply: WorkerScriptReply) => {
          if (generation !== currentGeneration) return;
          terminateActiveWorker();
          pendingRejectOrResolve = null;
          resolve(reply);
        };

        try {
          const worker = createWorker();
          activeWorker = worker;

          // Arm watchdog deadline timer
          activeTimer = setTimeout(() => {
            if (generation !== currentGeneration) return;
            terminateActiveWorker();
            finish({
              requestId: currentRequestId,
              generation: currentGeneration,
              nonce: currentNonce,
              success: false,
              executionTimeMs: timeoutMs,
              lineCount: inputLineCount,
              logs: [],
              error: {
                type: 'timeout',
                message: `Transformation script timed out after ${timeoutMs}ms. Worker terminated safely.`,
              },
            });
          }, timeoutMs);

          worker.onmessage = (event: MessageEvent<WorkerScriptReply>) => {
            if (generation !== currentGeneration) return;
            const data = event.data;
            if (!data || data.requestId !== currentRequestId || data.nonce !== currentNonce) return;
            finish(data);
          };

          worker.onerror = (event: ErrorEvent) => {
            if (generation !== currentGeneration) return;
            event.preventDefault?.();
            const elapsed = Math.round((performance.now() - startTime) * 100) / 100;
            const isAborted = Boolean(event.message && (event.message.includes('Script execution') || event.message.includes('terminated')));
            const isTimeout = elapsed >= timeoutMs || isAborted;
            finish({
              requestId: currentRequestId,
              generation: currentGeneration,
              nonce: currentNonce,
              success: false,
              executionTimeMs: elapsed,
              lineCount: inputLineCount,
              logs: [],
              error: {
                type: isTimeout ? 'timeout' : 'worker',
                message: isTimeout
                  ? `Transformation script timed out after ${timeoutMs}ms. Worker terminated safely.`
                  : (event.message || 'Web Worker runtime failure occurred; worker terminated safely.'),
              },
            });
          };

          worker.onmessageerror = () => {
            if (generation !== currentGeneration) return;
            finish({
              requestId: currentRequestId,
              generation: currentGeneration,
              nonce: currentNonce,
              success: false,
              executionTimeMs: 0,
              lineCount: inputLineCount,
              logs: [],
              error: {
                type: 'worker',
                message: 'Worker message deserialization failed.',
              },
            });
          };

          const payload: WorkerScriptRequest = {
            requestId: currentRequestId,
            generation: currentGeneration,
            nonce: currentNonce,
            text: request.text,
            selections: request.selections ?? [],
            script: request.script,
            builtinAction: request.builtinAction,
            options: request.options,
          };

          worker.postMessage(payload);
        } catch (error) {
          terminateActiveWorker();
          pendingRejectOrResolve = null;
          resolve({
            requestId: currentRequestId,
            generation: currentGeneration,
            nonce: currentNonce,
            success: false,
            executionTimeMs: 0,
            lineCount: inputLineCount,
            logs: [],
            error: {
              type: 'worker',
              message: `Failed to initialize Web Worker: ${error instanceof Error ? error.message : String(error)}`,
            },
          });
        }
      });
    },
  };
}
