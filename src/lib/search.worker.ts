import { searchFiles } from './search';
import type { SearchWorkerRequest, SearchWorkerReply } from './search-worker-client';

self.onmessage = (event: MessageEvent<SearchWorkerRequest>) => {
  const { generation, files, query, options } = event.data;
  let reply: SearchWorkerReply;
  try {
    reply = { generation, result: searchFiles(files, query, options) };
  } catch (error) {
    reply = { generation, error: `Search failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  self.postMessage(reply);
};
