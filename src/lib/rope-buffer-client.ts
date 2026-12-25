/**
 * Oh My NotepadXX — Promise-based RPC Client for Rope Buffer Web Worker
 *
 * Provides asynchronous, non-blocking off-thread document operations
 * for handling large files without freezing the main UI thread.
 */

import type {
  RopeLoadResult,
  RopeSearchMatch,
  RopeWorkerAction,
  RopeWorkerRequest,
  RopeWorkerResponse,
} from '../workers/rope-buffer.worker';
import { RopeBuffer } from '../workers/rope-buffer.worker';

export interface RopeBufferClient {
  load(data: string | ArrayBuffer | Uint8Array | Blob): Promise<RopeLoadResult>;
  slice(start: number, end?: number): Promise<string>;
  sliceLines(startLine: number, endLine: number): Promise<string>;
  search(
    query: string,
    options?: { caseSensitive?: boolean; maxResults?: number }
  ): Promise<RopeSearchMatch[]>;
  getText(maxLength?: number): Promise<string>;
  computeHash(): Promise<string>;
  clear(): Promise<{ cleared: boolean }>;
  terminate(): void;
}

export function createRopeBufferClient(
  workerFactory?: Worker | (() => Worker)
): RopeBufferClient {
  let worker: Worker | null = null;
  let inMemoryFallback: RopeBuffer | null = null;
  let requestIdCounter = 0;
  const pendingRequests = new Map<
    string | number,
    {
      resolve: (value: unknown) => void;
      reject: (reason: unknown) => void;
    }
  >();

  // Initialize Worker or in-memory fallback
  try {
    if (typeof workerFactory === 'function') {
      worker = workerFactory();
    } else if (workerFactory instanceof Object && 'postMessage' in workerFactory) {
      worker = workerFactory;
    } else if (typeof Worker !== 'undefined') {
      worker = new Worker(new URL('../workers/rope-buffer.worker.ts', import.meta.url), {
        type: 'module',
      });
    } else {
      inMemoryFallback = new RopeBuffer();
    }
  } catch {
    inMemoryFallback = new RopeBuffer();
  }

  if (worker) {
    worker.onmessage = (event: MessageEvent<RopeWorkerResponse>) => {
      const { id, success, result, error } = event.data;
      const pending = pendingRequests.get(id);
      if (pending) {
        pendingRequests.delete(id);
        if (success) {
          pending.resolve(result);
        } else {
          pending.reject(new Error(error || 'Rope worker request failed'));
        }
      }
    };

    worker.onerror = (err) => {
      // Reject all pending requests on worker crash
      const error = new Error(`Rope worker error: ${err.message || 'Worker error'}`);
      for (const [, pending] of pendingRequests) {
        pending.reject(error);
      }
      pendingRequests.clear();
    };
  }

  function callWorker<T>(action: RopeWorkerAction, payload?: Record<string, unknown>): Promise<T> {
    if (inMemoryFallback || !worker) {
      if (!inMemoryFallback) inMemoryFallback = new RopeBuffer();
      // Execute via in-memory instance
      switch (action) {
        case 'LOAD':
          return inMemoryFallback.load(payload?.data as string | ArrayBuffer | Uint8Array | Blob) as Promise<T>;
        case 'SLICE':
          return Promise.resolve(inMemoryFallback.slice(payload?.start as number, payload?.end as number | undefined) as T);
        case 'SLICE_LINES':
          return Promise.resolve(inMemoryFallback.sliceLines(payload?.startLine as number, payload?.endLine as number) as T);
        case 'SEARCH':
          return Promise.resolve(inMemoryFallback.search(payload?.query as string, payload?.options as { caseSensitive?: boolean; maxResults?: number } | undefined) as T);
        case 'GET_TEXT':
          return Promise.resolve(inMemoryFallback.getText(payload?.maxLength as number | undefined) as T);
        case 'HASH':
          return Promise.resolve(inMemoryFallback.computeHash() as T);
        case 'CLEAR':
          inMemoryFallback.clear();
          return Promise.resolve({ cleared: true } as T);
        default:
          return Promise.reject(new Error(`Unknown action: ${action}`));
      }
    }

    const id = ++requestIdCounter;
    return new Promise<T>((resolve, reject) => {
      pendingRequests.set(id, { resolve: resolve as (val: unknown) => void, reject });
      const request: RopeWorkerRequest = { id, action, payload };
      worker!.postMessage(request);
    });
  }

  return {
    load(data: string | ArrayBuffer | Uint8Array | Blob): Promise<RopeLoadResult> {
      return callWorker<RopeLoadResult>('LOAD', { data });
    },
    slice(start: number, end?: number): Promise<string> {
      return callWorker<string>('SLICE', { start, end });
    },
    sliceLines(startLine: number, endLine: number): Promise<string> {
      return callWorker<string>('SLICE_LINES', { startLine, endLine });
    },
    search(
      query: string,
      options?: { caseSensitive?: boolean; maxResults?: number }
    ): Promise<RopeSearchMatch[]> {
      return callWorker<RopeSearchMatch[]>('SEARCH', { query, options });
    },
    getText(maxLength?: number): Promise<string> {
      return callWorker<string>('GET_TEXT', { maxLength });
    },
    computeHash(): Promise<string> {
      return callWorker<string>('HASH');
    },
    clear(): Promise<{ cleared: boolean }> {
      return callWorker<{ cleared: boolean }>('CLEAR');
    },
    terminate(): void {
      for (const [, pending] of pendingRequests) {
        pending.reject(new Error('Rope worker client terminated'));
      }
      pendingRequests.clear();
      if (worker) {
        worker.terminate();
        worker = null;
      }
      if (inMemoryFallback) {
        inMemoryFallback.clear();
        inMemoryFallback = null;
      }
    },
  };
}
