// The upstream UMD bundles stream/crypto dependencies but still expects global Buffer.
// Build owner must alias `buffer` to the EXISTING isomorphic-git -> readable-stream
// -> buffer browser package. No network, main-window globals, or new dependencies.
import { Buffer } from 'buffer';
import browserGit from '../../node_modules/isomorphic-git/index.umd.min.js';
import { computeRepositoryStatus } from './repository-status';
import type { RepositoryStatusReply, RepositoryStatusRequest } from './repository-status-client';

(globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<RepositoryStatusRequest>) => void) | null;
  postMessage(reply: RepositoryStatusReply): void;
};
scope.onmessage = event => {
  scope.onmessage = null; // One request per worker; client terminates on completion.
  const { requestId, workspace } = event.data;
  void computeRepositoryStatus(workspace, browserGit).then(status => {
    scope.postMessage({ requestId, status });
  }).catch(error => {
    scope.postMessage({ requestId, error: `Repository computation failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 2048)}` });
  });
};
