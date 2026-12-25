import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import searchWorkerUrl from '../lib/search.worker?worker&url';
import { createSearchWorkerClient } from '../lib/search-worker-client';
import type { SearchableFile, SearchOptions } from '../lib/search';

export function useSearchWorker(open: boolean, files: SearchableFile[], query: string, options: SearchOptions) {
  const [client] = useState(() => createSearchWorkerClient(() => new Worker(searchWorkerUrl, { type: 'module' })));
  const request = useMemo(() => open && query.trim() ? { files, query, options } : null,
    [open, files, query, options]);
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    if (!request && client.getSnapshot().request === null) return;
    client.start(request);
    return () => client.cancel();
  }, [client, request]);

  // Hide obsolete matches immediately, before the effect starts the new request.
  return snapshot.request === request ? snapshot : {
    request, result: null, pending: request !== null, unavailable: false,
  };
}
