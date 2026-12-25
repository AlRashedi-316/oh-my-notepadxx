import type { SearchableFile, SearchOptions, SearchResult } from './search';

// Includes worker startup/transfer time; unlike the engine's line checks, this
// deadline can interrupt one catastrophic RegExp.exec by terminating its worker.
export const SEARCH_WORKER_TIMEOUT_MS = 2000;

export interface SearchRequest {
  files: SearchableFile[];
  query: string;
  options: SearchOptions;
}

export interface SearchWorkerRequest extends SearchRequest {
  generation: number;
}

export interface SearchWorkerReply {
  generation: number;
  result?: SearchResult;
  error?: string;
}

type SearchWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

export interface SearchSnapshot {
  request: SearchRequest | null;
  result: SearchResult | null;
  error?: string;
  pending: boolean;
  unavailable: boolean;
}

export function createSearchWorkerClient(
  createWorker: () => SearchWorker,
  timeoutMs = SEARCH_WORKER_TIMEOUT_MS,
) {
  let generation = 0;
  let worker: SearchWorker | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let snapshot: SearchSnapshot = { request: null, result: null, pending: false, unavailable: false };
  const listeners = new Set<() => void>();

  const publish = (next: SearchSnapshot) => {
    snapshot = next;
    listeners.forEach((listener) => listener());
  };
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    if (worker) {
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      worker = null;
    }
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    start(request: SearchRequest | null) {
      stop();
      const currentGeneration = ++generation;
      if (!request) {
        publish({ request, result: null, pending: false, unavailable: false });
        return;
      }
      publish({ request, result: null, pending: true, unavailable: false });
      const fail = (error: string, unavailable: boolean) => {
        stop();
        publish({ request, result: null, error, pending: false, unavailable });
      };
      try {
        const currentWorker = createWorker();
        worker = currentWorker;
        const isCurrent = () => worker === currentWorker && generation === currentGeneration;
        currentWorker.onmessage = (event: MessageEvent<SearchWorkerReply>) => {
          if (!isCurrent() || event.data.generation !== currentGeneration) return;
          const { result, error } = event.data;
          stop();
          publish({ request, result: result ?? null, error: error ?? result?.error,
            pending: false, unavailable: false });
        };
        const workerFailed = () => {
          if (isCurrent()) fail('Search worker unavailable. Search is disabled; no regular expression was run on the main thread. Change the query to retry.', true);
        };
        currentWorker.onerror = (event) => {
          event.preventDefault();
          workerFailed();
        };
        currentWorker.onmessageerror = workerFailed;
        timer = setTimeout(() => {
          if (isCurrent()) fail(`Search timed out after ${timeoutMs}ms. Refine your query and try again.`, false);
        }, timeoutMs);
        currentWorker.postMessage({ ...request, generation: currentGeneration } satisfies SearchWorkerRequest);
      } catch {
        fail('Search worker unavailable. Search is disabled; no regular expression was run on the main thread. Change the query to retry.', true);
      }
    },
    cancel() {
      ++generation;
      stop();
    },
  };
}
