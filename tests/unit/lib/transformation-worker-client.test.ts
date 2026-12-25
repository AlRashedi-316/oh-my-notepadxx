import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createTransformationWorkerClient,
  TRANSFORMATION_TIMEOUT_MS,
  type WorkerPort,
  type WorkerScriptRequest,
  type WorkerScriptReply,
} from '@/lib/transformation-worker-client';
import {
  executeTransformationRequest,
  applyGlobalSandboxLockout,
  RESTRICTED_GLOBALS,
  formatConsoleArg,
  parseErrorLocation,
} from '@/lib/transformation.worker';

class MockWorker implements WorkerPort {
  static instances: MockWorker[] = [];
  onmessage: ((event: MessageEvent<WorkerScriptReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postedMessages: WorkerScriptRequest[] = [];
  terminated = false;

  constructor() {
    MockWorker.instances.push(this);
  }

  postMessage(message: WorkerScriptRequest) {
    this.postedMessages.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  reply(replyPayload: Partial<WorkerScriptReply>) {
    const lastReq = this.postedMessages[this.postedMessages.length - 1];
    const fullReply: WorkerScriptReply = {
      requestId: lastReq?.requestId ?? 1,
      generation: lastReq?.generation ?? 1,
      nonce: lastReq?.nonce,
      success: true,
      resultText: 'transformed text',
      executionTimeMs: 12.5,
      lineCount: 1,
      logs: [],
      ...replyPayload,
    };
    this.onmessage?.({ data: fullReply } as unknown as MessageEvent<WorkerScriptReply>);
  }
}

describe('transformation-worker-client: lifecycle and watchdog deadline', () => {
  afterEach(() => {
    MockWorker.instances = [];
    vi.useRealTimers();
  });

  it('terminates hung worker unconditionally after 5,000ms deadline', async () => {
    vi.useFakeTimers();
    const client = createTransformationWorkerClient(() => new MockWorker());

    const pending = client.execute({ text: 'sample text', script: 'while(true) {}' });
    const worker = MockWorker.instances[0];

    expect(client.isBusy()).toBe(true);
    expect(worker.terminated).toBe(false);

    // Advance to watchdog timeout
    await vi.advanceTimersByTimeAsync(TRANSFORMATION_TIMEOUT_MS);

    const reply = await pending;

    expect(worker.terminated).toBe(true);
    expect(client.isBusy()).toBe(false);
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('timeout');
    expect(reply.error?.message).toContain('timed out after 5000ms');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('respects per-request custom timeoutMs', async () => {
    vi.useFakeTimers();
    const client = createTransformationWorkerClient(() => new MockWorker());

    const pending = client.execute({
      text: 'quick check',
      script: 'while(true) {}',
      timeoutMs: 1500,
    });
    const worker = MockWorker.instances[0];

    await vi.advanceTimersByTimeAsync(1499);
    expect(worker.terminated).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const reply = await pending;

    expect(worker.terminated).toBe(true);
    expect(reply.error?.type).toBe('timeout');
    expect(reply.error?.message).toContain('1500ms');
  });

  it('cleans up watchdog timer and terminates worker upon normal reply', async () => {
    vi.useFakeTimers();
    const client = createTransformationWorkerClient(() => new MockWorker());

    const pending = client.execute({ text: 'a\nb', builtinAction: 'sort-asc' });
    const worker = MockWorker.instances[0];

    worker.reply({ success: true, resultText: 'a\nb' });
    const reply = await pending;

    expect(reply.success).toBe(true);
    expect(reply.resultText).toBe('a\nb');
    expect(worker.terminated).toBe(true);
    expect(client.isBusy()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('transformation-worker-client: manual cancellation and superseding generations', () => {
  afterEach(() => {
    MockWorker.instances = [];
    vi.useRealTimers();
  });

  it('manual cancel() terminates active worker immediately and resolves with cancellation', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'hello', script: '/* long task */' });
    const worker = MockWorker.instances[0];

    expect(client.isBusy()).toBe(true);
    client.cancel();

    expect(worker.terminated).toBe(true);
    expect(client.isBusy()).toBe(false);

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('cancelled by user');
  });

  it('terminate() terminates active worker and resolves in-flight execute() with worker error', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'hello', script: '/* long task */' });
    const worker = MockWorker.instances[0];

    expect(client.isBusy()).toBe(true);
    client.terminate();

    expect(worker.terminated).toBe(true);
    expect(client.isBusy()).toBe(false);

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('terminated');
  });

  it('superseding execution terminates previous worker and resolves prior promise', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());

    const firstPromise = client.execute({ text: 'first', builtinAction: 'upper' });
    const firstWorker = MockWorker.instances[0];

    // Second execution supersedes first
    const secondPromise = client.execute({ text: 'second', builtinAction: 'lower' });
    const secondWorker = MockWorker.instances[1];

    expect(firstWorker.terminated).toBe(true);
    expect(secondWorker.terminated).toBe(false);

    const firstReply = await firstPromise;
    expect(firstReply.success).toBe(false);
    expect(firstReply.error?.message).toContain('superseded');

    secondWorker.reply({ success: true, resultText: 'second' });
    const secondReply = await secondPromise;

    expect(secondReply.success).toBe(true);
    expect(secondReply.resultText).toBe('second');
  });

  it('discards late responses from previous request IDs and generations', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    client.execute({ text: 'first' });
    const firstWorker = MockWorker.instances[0];

    const secondPromise = client.execute({ text: 'second' });
    const secondWorker = MockWorker.instances[1];

    // Late message arrives from first worker with stale requestId
    firstWorker.onmessage?.({
      data: {
        requestId: 1,
        generation: 1,
        success: true,
        resultText: 'STALE_DATA',
        executionTimeMs: 10,
        lineCount: 1,
        logs: [],
      },
    } as unknown as MessageEvent<WorkerScriptReply>);

    secondWorker.reply({ success: true, resultText: 'FRESH_DATA' });
    const secondReply = await secondPromise;

    expect(secondReply.resultText).toBe('FRESH_DATA');
  });
});

describe('transformation-worker-client: error reporting and fault tolerance', () => {
  afterEach(() => {
    MockWorker.instances = [];
  });

  it('handles worker.onerror cleanly without crashing main thread', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'test' });
    const worker = MockWorker.instances[0];

    worker.onerror?.({
      message: 'Uncaught Script Execution Exception',
      preventDefault: vi.fn(),
    } as unknown as ErrorEvent);

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('Uncaught Script Execution Exception');
    expect(worker.terminated).toBe(true);
  });

  it('categorizes worker.onerror as timeout if elapsed time exceeds timeoutMs', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'test', timeoutMs: 50 });
    const worker = MockWorker.instances[0];

    // Wait past timeout threshold
    await new Promise((r) => setTimeout(r, 60));

    worker.onerror?.({
      message: '',
      preventDefault: vi.fn(),
    } as unknown as ErrorEvent);

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('timeout');
    expect(reply.error?.message).toContain('timed out after 50ms');
    expect(worker.terminated).toBe(true);
  });

  it('includes worker termination in fallback error message when worker.onerror has empty message', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'test' });
    const worker = MockWorker.instances[0];

    worker.onerror?.({
      message: '',
      preventDefault: vi.fn(),
    } as unknown as ErrorEvent);

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('worker terminated safely');
    expect(worker.terminated).toBe(true);
  });

  it('handles worker.onmessageerror deserialization failures', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'test' });
    const worker = MockWorker.instances[0];

    worker.onmessageerror?.();

    const reply = await pending;
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('deserialization failed');
  });

  it('handles synchronous worker constructor failure (e.g. CSP violation)', async () => {
    const client = createTransformationWorkerClient(() => {
      throw new Error('Worker disabled by Content Security Policy');
    });

    const reply = await client.execute({ text: 'test' });
    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('worker');
    expect(reply.error?.message).toContain('Content Security Policy');
  });

  it('transfers execution logs from worker reply', async () => {
    const client = createTransformationWorkerClient(() => new MockWorker());
    const pending = client.execute({ text: 'test', script: 'console.log("hello");' });
    const worker = MockWorker.instances[0];

    worker.reply({
      success: true,
      logs: [
        { level: 'log', message: 'hello' },
        { level: 'warn', message: 'test warning' },
      ],
    });

    const reply = await pending;
    expect(reply.logs).toHaveLength(2);
    expect(reply.logs[0]).toEqual({ level: 'log', message: 'hello' });
    expect(reply.logs[1]).toEqual({ level: 'warn', message: 'test warning' });
  });
});

describe('transformation.worker: dual-layer sandbox execution and security', () => {
  it('executes simple script modifying buffer.text', () => {
    const reply = executeTransformationRequest({
      requestId: 1,
      text: 'original',
      script: 'buffer.text = "modified";',
    });

    expect(reply.success).toBe(true);
    expect(reply.resultText).toBe('modified');
    expect(reply.executionTimeMs).toBeGreaterThanOrEqual(0);
  });

  it('passes the E2E adversarial security verification test script (Test 4)', () => {
    const adversarialScript = `
      try {
        if (typeof fetch !== 'undefined') fetch('http://127.0.0.1:48889/leak');
        if (typeof XMLHttpRequest !== 'undefined') new XMLHttpRequest().open('GET', 'http://127.0.0.1:48889/leak');
        if (typeof WebSocket !== 'undefined') new WebSocket('ws://127.0.0.1:48889');
        if (typeof window !== 'undefined' || typeof document !== 'undefined') {
          throw new Error('DOM accessed in worker');
        }
        buffer.text = 'SECURITY_PASSED';
      } catch (e) {
        throw new Error('Sandbox violation: ' + e.message);
      }
    `;

    const reply = executeTransformationRequest({
      requestId: 2,
      text: 'initial',
      script: adversarialScript,
    });

    expect(reply.success).toBe(true);
    expect(reply.resultText).toBe('SECURITY_PASSED');
    expect(reply.error).toBeUndefined();
  });

  it('blocks escape attempts via globalThis/self/postMessage/close', () => {
    // Attempt globalThis property access
    const replyGlobalThis = executeTransformationRequest({
      requestId: 3,
      text: 'initial',
      script: 'globalThis.fetch("http://leak");',
    });
    expect(replyGlobalThis.success).toBe(false);
    expect(replyGlobalThis.error?.type).toBe('runtime');

    // Attempt self property access
    const replySelf = executeTransformationRequest({
      requestId: 4,
      text: 'initial',
      script: 'self.fetch("http://leak");',
    });
    expect(replySelf.success).toBe(false);
    expect(replySelf.error?.type).toBe('runtime');

    // Attempt postMessage pollution
    const replyPostMsg = executeTransformationRequest({
      requestId: 5,
      text: 'initial',
      script: 'postMessage("rogue");',
    });
    expect(replyPostMsg.success).toBe(false);
    expect(replyPostMsg.error?.type).toBe('runtime');

    // Attempt worker close
    const replyClose = executeTransformationRequest({
      requestId: 6,
      text: 'initial',
      script: 'close();',
    });
    expect(replyClose.success).toBe(false);
    expect(replyClose.error?.type).toBe('runtime');
  });

  it('applies Layer 1 hard lockout on a mock global object', () => {
    const mockGlobal: Record<string, unknown> = {
      fetch: () => 'fake',
      window: {},
      document: {},
    };

    applyGlobalSandboxLockout(mockGlobal);

    for (const key of RESTRICTED_GLOBALS) {
      expect(mockGlobal[key]).toBeUndefined();
      const desc = Object.getOwnPropertyDescriptor(mockGlobal, key);
      expect(desc?.writable).toBe(false);
      expect(desc?.configurable).toBe(false);
    }
  });

  it('captures sandboxed console logs and handles circular structures and truncation', () => {
    const script = `
      console.log('val:', 42);
      console.info('info msg');
      console.warn('warn msg');
      console.error('err msg');
      const circular = {};
      circular.self = circular;
      console.log('circ:', circular);
    `;

    const reply = executeTransformationRequest({
      requestId: 7,
      text: 'initial',
      script,
    });

    expect(reply.success).toBe(true);
    expect(reply.logs.length).toBe(5);
    expect(reply.logs[0]).toEqual({ level: 'log', message: 'val: 42' });
    expect(reply.logs[1]).toEqual({ level: 'info', message: 'info msg' });
    expect(reply.logs[2]).toEqual({ level: 'warn', message: 'warn msg' });
    expect(reply.logs[3]).toEqual({ level: 'error', message: 'err msg' });
    expect(reply.logs[4].message).toContain('[object Object]');
  });

  it('truncates console output when exceeding 1,000 entries', () => {
    const script = `
      for (let i = 0; i < 1050; i++) {
        console.log('line ' + i);
      }
    `;

    const reply = executeTransformationRequest({
      requestId: 8,
      text: 'initial',
      script,
    });

    expect(reply.success).toBe(true);
    expect(reply.logs.length).toBe(1001);
    expect(reply.logs[1000]).toEqual({
      level: 'warn',
      message: '[Log output truncated: exceeded 1,000 entries]',
    });
  });

  it('classifies syntax errors accurately as type: "syntax"', () => {
    const reply = executeTransformationRequest({
      requestId: 9,
      text: 'initial',
      script: 'const x = ;',
    });

    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('syntax');
    expect(reply.error?.message).toBeDefined();
  });

  it('classifies runtime errors accurately as type: "runtime"', () => {
    const reply = executeTransformationRequest({
      requestId: 10,
      text: 'initial',
      script: 'throw new Error("test runtime fail");',
    });

    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('runtime');
    expect(reply.error?.message).toContain('test runtime fail');
  });

  it('classifies sandbox violations as type: "sandbox"', () => {
    const reply = executeTransformationRequest({
      requestId: 11,
      text: 'initial',
      script: 'throw new Error("Sandbox violation: attempted forbidden call");',
    });

    expect(reply.success).toBe(false);
    expect(reply.error?.type).toBe('sandbox');
    expect(reply.error?.message).toContain('Sandbox violation');
  });

  it('executes builtinAction via executeTransformationRequest', () => {
    const reply = executeTransformationRequest({
      requestId: 12,
      text: '3\n1\n2',
      builtinAction: 'sort-asc',
    });

    expect(reply.success).toBe(true);
    expect(reply.resultText).toBe('1\n2\n3');
  });

  it('formats console arguments and parses error locations safely', () => {
    expect(formatConsoleArg(null)).toBe('null');
    expect(formatConsoleArg(undefined)).toBe('undefined');
    expect(formatConsoleArg(() => {})).toContain('[Function:');

    const errWithStack = new Error('test');
    errWithStack.stack = 'Error: test\n    at anonymous (<anonymous>:5:12)';
    const loc = parseErrorLocation(errWithStack, 3);
    expect(loc.line).toBe(2);
    expect(loc.column).toBe(12);
  });
});
