import { DIRECTORY_LIMITS, validateWorkspacePath, type DirectoryWorkspace } from './directory-workspace';
import { MAX_REPOSITORY_PATH_CHARACTERS, type LocalRepositoryStatus } from './repository-status';
import type { RepositorySnapshot } from './repository-fs';

export const REPOSITORY_STATUS_TIMEOUT_MS = 15000;
export interface RepositoryStatusRequest { requestId: number; workspace: RepositorySnapshot }
export interface RepositoryStatusReply { requestId: number; status?: LocalRepositoryStatus; error?: string }

/** One immutable snapshot ID = one clone/computation. Never transfer/detach original bytes.
 * Reimports need a new ID; restores must stop/remount the client via App's generation key.
 */
export function createRepositoryStatusClient() {
  let sequence = 0;
  let cached: { id: string; promise: Promise<LocalRepositoryStatus> } | undefined;
  let cancel: ((reason: string) => void) | undefined;
  function stop(reason = 'Repository status cancelled; no status was computed'): void {
    cached = undefined;
    cancel?.(reason);
  }
  function compute(workspace: DirectoryWorkspace): Promise<LocalRepositoryStatus> {
    if (cached?.id === workspace.id) return cached.promise;
    stop('Repository snapshot replaced; stale status discarded');
    const requestId = ++sequence;
    const promise = new Promise<LocalRepositoryStatus>((resolve, reject) => {
      let worker: Worker | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let finished = false;
      const finish = (status?: LocalRepositoryStatus, error?: string) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (worker) {
          worker.onmessage = null;
          worker.onerror = null;
          worker.onmessageerror = null;
          worker.terminate();
        }
        cancel = undefined;
        if (error) reject(new Error(error));
        else resolve(status!);
      };
      cancel = reason => finish(undefined, reason);
      try {
        if (workspace.files.length + workspace.directories.length > DIRECTORY_LIMITS.maxEntries ||
            workspace.files.some(file => file.bytes && file.bytes.length > DIRECTORY_LIMITS.maxFileBytes) ||
            workspace.files.reduce((total, file) => total + (file.bytes?.length ?? 0), 0) > DIRECTORY_LIMITS.maxTotalBytes) {
          throw new Error('Repository snapshot exceeds 5,000 entries / 16 MiB per file / 128 MiB total');
        }
        if ([...workspace.files.map(file => file.path), ...workspace.directories].reduce((sum, path) => sum + path.length, 0) > MAX_REPOSITORY_PATH_CHARACTERS) {
          throw new Error('Repository path metadata exceeds 1,048,576 characters; status unavailable');
        }
        for (const path of [...workspace.files.map(file => file.path), ...workspace.directories]) validateWorkspacePath(path);
        worker = new Worker(new URL('./repository-status.worker.ts', import.meta.url), { type: 'module', name: 'local-repository-status' });
        worker.onmessage = (event: MessageEvent<RepositoryStatusReply>) => {
          if (event.data?.requestId !== requestId) return;
          if (event.data.error) { finish(undefined, event.data.error); return; }
          const status = event.data.status;
          if (!status || !['ready', 'unavailable', 'incomplete', 'unsupported'].includes(status.state) || !Array.isArray(status.changes) || !Array.isArray(status.diagnostics)) {
            finish(undefined, 'Invalid repository worker response; status unavailable');
          } else finish(status);
        };
        worker.onerror = event => { event.preventDefault(); finish(undefined, `Repository worker failed: ${event.message || 'startup/runtime error'}`); };
        worker.onmessageerror = () => finish(undefined, 'Repository worker message could not be decoded');
        timer = setTimeout(() => finish(undefined, `Repository status exceeded ${REPOSITORY_STATUS_TIMEOUT_MS / 1000}s; worker terminated. No status was computed.`), REPOSITORY_STATUS_TIMEOUT_MS);
        // Exclude text, diagnostics, labels and other arbitrary backup strings entirely.
        // A structured clone preserves parent's original bytes without transferring ownership.
        worker.postMessage({ requestId, workspace: {
          coverage: workspace.coverage, directories: workspace.directories,
          files: workspace.files.map(({ path, bytes }) => ({ path, bytes })),
        } } satisfies RepositoryStatusRequest);
      } catch (error) { finish(undefined, `Repository worker could not start: ${error instanceof Error ? error.message : String(error)}`); }
    });
    cached = { id: workspace.id, promise };
    return promise;
  }
  return { compute, stop };
}
