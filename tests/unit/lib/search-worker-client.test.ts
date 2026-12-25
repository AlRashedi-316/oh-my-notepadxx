/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Worker as NodeWorker } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createSearchWorkerClient, type SearchRequest } from '@/lib/search-worker-client';
import { searchFiles } from '@/lib/search';

type WorkerPort = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'>;

const request: SearchRequest = {
  files: [{ id: 1, name: 'note.txt', content: 'hello' }], query: 'hello', options: {},
};

function fakeWorker(): WorkerPort {
  return { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null };
}

// Run the actual production worker entry and search engine in a disposable Node
// worker, adapting only the browser message transport (no alternate algorithm).
function realWorker(): WorkerPort {
  const compile = (path: string) => ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  const node = new NodeWorker(`
    const nativeRequire = require;
    const { parentPort } = nativeRequire('node:worker_threads');
    const searchExports = {};
    ((exports) => { ${compile('src/lib/search.ts')} })(searchExports);
    const self = { postMessage: (data) => parentPort.postMessage(data) };
    ((require, exports) => { ${compile('src/lib/search.worker.ts')} })(
      (name) => name === './search' ? searchExports : nativeRequire(name), {}
    );
    parentPort.on('message', (data) => self.onmessage({ data }));
  `, { eval: true });
  const port: WorkerPort = {
    postMessage: (data: unknown) => node.postMessage(data),
    terminate: () => { void node.terminate(); },
    onmessage: null, onerror: null, onmessageerror: null,
  };
  node.on('message', (data) => port.onmessage?.call(port as Worker, { data } as MessageEvent));
  node.on('error', (error) => port.onerror?.call(port as Worker, {
    message: error.message, preventDefault() {},
  } as ErrorEvent));
  return port;
}

describe('production search worker client', () => {
  afterEach(() => vi.useRealTimers());

  it('terminates timed-out work, exposes an error without a successful result, and recovers', () => {
    vi.useFakeTimers();
    const workers = [fakeWorker(), fakeWorker()];
    const client = createSearchWorkerClient(() => workers.shift()!, 2000);
    const first = workers[0];
    const second = workers[1];
    client.start(request);
    const obsoleteReply = first.onmessage!;
    vi.advanceTimersByTime(2000);
    expect(first.terminate).toHaveBeenCalledOnce();
    expect(client.getSnapshot()).toMatchObject({ result: null, pending: false, error: expect.stringContaining('timed out') });
    const next = { ...request, query: 'world' };
    client.start(next);
    obsoleteReply.call(first as Worker, { data: { generation: 1, result: searchFiles(request.files, request.query) } } as MessageEvent);
    expect(client.getSnapshot()).toMatchObject({ request: next, result: null, pending: true });
    second.onmessage!.call(second as Worker, { data: { generation: 2, result: searchFiles(next.files, next.query) } } as MessageEvent);
    expect(client.getSnapshot()).toMatchObject({ request: next, pending: false, result: { query: 'world' } });
    expect(second.terminate).toHaveBeenCalledOnce();
    client.cancel();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('invalidates query, file and option generations, ignores wrong IDs, and cancels close/unmount work', () => {
    const workers: WorkerPort[] = [];
    const client = createSearchWorkerClient(() => {
      const worker = fakeWorker(); workers.push(worker); return worker;
    });
    client.start(request);
    const oldReply = workers[0].onmessage!;
    const changed = { ...request, files: [{ ...request.files[0], content: 'Hello' }], options: { matchCase: true } };
    client.start(changed);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    oldReply.call(workers[0] as Worker, { data: { generation: 1, result: searchFiles(request.files, request.query) } } as MessageEvent);
    const reply = workers[1].onmessage!;
    reply.call(workers[1] as Worker, { data: { generation: 1, result: searchFiles(request.files, request.query) } } as MessageEvent);
    expect(client.getSnapshot()).toMatchObject({ request: changed, result: null, pending: true });
    client.start(null);
    reply.call(workers[1] as Worker, { data: { generation: 2, result: searchFiles(changed.files, changed.query) } } as MessageEvent);
    expect(client.getSnapshot()).toMatchObject({ request: null, result: null, pending: false });
    expect(workers[1].terminate).toHaveBeenCalledOnce();
    client.cancel();
  });

  it.each(['construction', 'posting', 'error', 'messageerror'])(
    'reports %s failure honestly and never executes user regex locally', (failure) => {
      const worker = fakeWorker();
      if (failure === 'posting') worker.postMessage = () => { throw new Error('clone failed'); };
      const client = createSearchWorkerClient(() => {
        if (failure === 'construction') throw new Error('unsupported Worker');
        return worker;
      });
      client.start({ ...request, query: '(a+)+$', options: { useRegex: true } });
      if (failure === 'error') worker.onerror!.call(worker as Worker, { preventDefault() {} } as ErrorEvent);
      if (failure === 'messageerror') worker.onmessageerror!.call(worker as Worker, {} as MessageEvent);
      expect(client.getSnapshot()).toMatchObject({ result: null, pending: false, unavailable: true, error: expect.stringContaining('Search is disabled') });
      client.cancel();
    },
  );

  it.each([
    { query: '$state', options: { matchWholeWord: true } },
    { query: 'c++', options: { matchWholeWord: true } },
    { query: 'hello', options: { matchCase: true, includePattern: '*.ts, .md' } },
    { query: 'h[a-z]+', options: { useRegex: true, matchWholeWord: true } },
    { query: '(', options: { useRegex: true } },
    { query: '\\b', options: { useRegex: true } },
    { query: 'x', options: {} },
  ])('actual worker preserves pure search semantics for $query', async ({ query, options }) => {
    const files = [
      { id: 1, name: 'note.ts', content: 'Hello hello\r\n$state $states c++ c+++\n' + 'x'.repeat(6000) },
      { id: 2, name: 'note.md', content: 'hello world' },
      { id: 3, name: 'note.txt', content: 'hello $state c++' },
    ];
    const client = createSearchWorkerClient(realWorker, 3000);
    const actual = await new Promise<ReturnType<typeof client.getSnapshot>>((resolve) => {
      client.subscribe(() => { if (!client.getSnapshot().pending) resolve(client.getSnapshot()); });
      client.start({ files, query, options });
    });
    client.cancel();
    expect(actual.error).toBe(searchFiles(files, query, options).error);
    expect(actual.result).toEqual({ ...searchFiles(files, query, options), executionTimeMs: expect.any(Number) });
  });

  it('production worker is interruptible during catastrophic exec and a fresh worker recovers', async () => {
    const client = createSearchWorkerClient(realWorker, 800);
    const run = (next: SearchRequest) => new Promise<ReturnType<typeof client.getSnapshot>>((resolve) => {
      const unsubscribe = client.subscribe(() => {
        if (!client.getSnapshot().pending) { unsubscribe(); resolve(client.getSnapshot()); }
      });
      client.start(next);
    });
    let heartbeats = 0;
    const heartbeat = setInterval(() => heartbeats++, 20);
    try {
      const timedOut = await run({ ...request, query: '(a+)+$', options: { useRegex: true },
        files: [{ id: 1, name: 'large.txt', content: 'a'.repeat(30000) + '!' }] });
      expect(timedOut).toMatchObject({ result: null, pending: false, error: expect.stringContaining('timed out') });
      expect(heartbeats).toBeGreaterThan(3);
      const recovered = await run(request);
      expect(recovered.error).toBeUndefined();
      expect(recovered.result?.totalMatches).toBe(1);
    } finally {
      clearInterval(heartbeat);
      client.cancel();
    }
  });
});

describe('search responsiveness evidence gate', () => {
  it('a single catastrophic line outlives the pure engine deadline in a disposable worker', async () => {
    const source = ts.transpileModule(readFileSync('src/lib/search.ts', 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS },
    }).outputText;
    const worker = new NodeWorker(`
      const { parentPort } = require('node:worker_threads');
      ${source}
      parentPort.postMessage('started');
      exports.searchFiles([{ id: 1, name: 'large.txt', content: 'a'.repeat(30000) + '!' }], '(a+)+$', { useRegex: true });
      parentPort.postMessage('completed');
    `, { eval: true });
    let started = false;
    let completed = false;
    let ticks = 0;
    worker.on('message', (message) => {
      if (message === 'started') started = true;
      if (message === 'completed') completed = true;
    });
    const heartbeat = setInterval(() => ticks++, 50);
    try {
      await new Promise((resolve) => setTimeout(resolve, 1700));
      expect(started).toBe(true);
      expect(completed).toBe(false);
      expect(ticks).toBeGreaterThan(20);
    } finally {
      clearInterval(heartbeat);
      await worker.terminate();
    }
  });
});
