import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRepositoryStatusClient, REPOSITORY_STATUS_TIMEOUT_MS, type RepositoryStatusReply, type RepositoryStatusRequest } from '@/lib/repository-status-client';
import type { DirectoryWorkspace } from '@/lib/directory-workspace';
import type { LocalRepositoryStatus } from '@/lib/repository-status';

const result: LocalRepositoryStatus = { state: 'ready', changes: [], diagnostics: [] };
function snapshot(id = 'one'): DirectoryWorkspace {
  return { id, name: 'fixture', source: 'native', coverage: 'complete', directories: [], diagnostics: [], files: [{ path: 'a.txt', size: 1, bytes: new Uint8Array([97]), text: 'a', state: 'text', language: 'plaintext' }] };
}
class TestWorker {
  static instances: TestWorker[] = [];
  onmessage: ((event: MessageEvent<RepositoryStatusReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  request?: RepositoryStatusRequest;
  terminated = false;
  readonly url: URL;
  readonly options: WorkerOptions;
  constructor(url: URL, options: WorkerOptions) { this.url = url; this.options = options; TestWorker.instances.push(this); }
  postMessage(request: RepositoryStatusRequest) { this.request = request; }
  terminate() { this.terminated = true; }
  reply(status = result) { this.onmessage?.({ data: { requestId: this.request!.requestId, status } } as MessageEvent<RepositoryStatusReply>); }
}
function start() {
  TestWorker.instances = [];
  vi.stubGlobal('Worker', TestWorker);
  return createRepositoryStatusClient();
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('production worker client lifecycle (browser computation covered separately)', () => {
  it('uses a local module worker, strips text, preserves original bytes and caches immutable snapshot IDs', async () => {
    const client = start();
    const workspace = snapshot();
    const promise = client.compute(workspace);
    const worker = TestWorker.instances[0];
    expect(worker.url.pathname).toContain('repository-status.worker.ts');
    expect(worker.options.type).toBe('module');
    expect('text' in worker.request!.workspace.files[0]).toBe(false);
    expect('diagnostics' in worker.request!.workspace).toBe(false);
    expect('name' in worker.request!.workspace).toBe(false);
    expect(workspace.files[0].bytes![0]).toBe(97);
    worker.reply();
    expect(await promise).toEqual(result);
    expect(worker.terminated).toBe(true);
    expect(client.compute({ ...workspace, files: [{ ...workspace.files[0], text: 'ordinary typing' }] })).toBe(promise);
    expect(TestWorker.instances).toHaveLength(1);
    client.stop();
  });
  it('terminates replaced generations and ignores late replies', async () => {
    const client = start();
    const old = client.compute(snapshot('old'));
    const rejected = expect(old).rejects.toThrow('replaced');
    const first = TestWorker.instances[0];
    const late = first.onmessage!;
    const next = client.compute(snapshot('next'));
    await rejected;
    expect(first.terminated).toBe(true);
    late({ data: { requestId: first.request!.requestId, status: result } } as MessageEvent<RepositoryStatusReply>);
    TestWorker.instances[1].reply({ ...result, branch: 'next' });
    expect((await next).branch).toBe('next');
  });
  it('terminates timeout failures without reporting a clean repository and can run the next request', async () => {
    vi.useFakeTimers();
    const client = start();
    const pending = client.compute(snapshot());
    const rejected = expect(pending).rejects.toThrow('worker terminated');
    await vi.advanceTimersByTimeAsync(REPOSITORY_STATUS_TIMEOUT_MS);
    await rejected;
    expect(TestWorker.instances[0].terminated).toBe(true);
    const next = client.compute(snapshot('next'));
    TestWorker.instances[1].reply();
    expect(await next).toEqual(result);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('PWA/unmount stop synchronously terminates and rejects active work', async () => {
    const client = start();
    const pending = client.compute(snapshot());
    const rejected = expect(pending).rejects.toThrow('cancelled');
    client.stop();
    expect(TestWorker.instances[0].terminated).toBe(true);
    await rejected;
  });
  it('reports worker runtime/message failures and allows a fresh request', async () => {
    const client = start();
    const pending = client.compute(snapshot());
    const rejected = expect(pending).rejects.toThrow('Buffer is not defined');
    TestWorker.instances[0].onerror!({ message: 'Buffer is not defined', preventDefault() {} } as ErrorEvent);
    await rejected;
    expect(TestWorker.instances[0].terminated).toBe(true);
    const next = client.compute(snapshot('next'));
    const rejectedNext = expect(next).rejects.toThrow('decoded');
    TestWorker.instances[1].onmessageerror!();
    await rejectedNext;
  });
  it('fails closed on malformed replies, startup failure and oversized snapshots', async () => {
    const client = start();
    const pending = client.compute(snapshot());
    const rejected = expect(pending).rejects.toThrow('Invalid');
    TestWorker.instances[0].onmessage!({ data: { requestId: 1, status: {} } } as MessageEvent<RepositoryStatusReply>);
    await rejected;
    vi.stubGlobal('Worker', class { constructor() { throw new Error('workers denied'); } });
    await expect(client.compute(snapshot('denied'))).rejects.toThrow('workers denied');
    const large = snapshot('large');
    large.files = Array.from({ length: 5001 }, () => large.files[0]);
    await expect(client.compute(large)).rejects.toThrow('5,000');
  });
  it('rejects excessive path metadata before starting or cloning a worker', async () => {
    const client = start();
    const workspace = snapshot();
    const prefix = Array.from({ length: 16 }, () => 'a'.repeat(240)).join('/');
    workspace.files = Array.from({ length: 300 }, (_, index) => ({ ...workspace.files[0], path: `${prefix}/${index}` }));
    await expect(client.compute(workspace)).rejects.toThrow('path metadata');
    expect(TestWorker.instances).toHaveLength(0);
  });
});
