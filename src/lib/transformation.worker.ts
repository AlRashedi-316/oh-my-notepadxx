/**
 * Oh My NotepadXX — Sandboxed Web Worker Transformation Runner
 *
 * Executes user scripts and built-in text transforms in a background thread
 * with dual-layer sandbox isolation, console capture, and error mapping.
 *
 * Architectural Invariants:
 * - Axiom 1 (Zero CDN Leaks): Local Web Worker module.
 * - Dual-layer isolation: Hard Object.defineProperty lockout on globalThis + strict parameter shadowing.
 * - Non-blocking execution for documents up to 50,000 lines.
 */

import {
  createBufferApi,
  runBuiltinTransform,
  type BufferApi,
  type SelectionRange,
} from './transformation-buffer';

/**
 * Bind function constructors privately at module scope so the host runner
 * can safely compile scripts even after globals and prototype constructors are locked down.
 */
const OriginalFunction = Function;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
const AsyncGeneratorFunction = Object.getPrototypeOf(async function* () {}).constructor;

/**
 * Capture native postMessage reference privately before globalThis.postMessage
 * is locked down to undefined by applyGlobalSandboxLockout.
 */
const nativePostMessage =
  typeof self !== 'undefined' && typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function'
    ? (self as unknown as { postMessage: (data: unknown) => void }).postMessage.bind(self)
    : null;

/**
 * Restricted global APIs that must be rendered unreachable in the worker sandbox.
 */
export const RESTRICTED_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'BroadcastChannel',
  'importScripts',
  'indexedDB',
  'openDatabase',
  'window',
  'document',
  'navigator',
  'Worker',
  'SharedWorker',
  'caches',
  'WebAssembly',
  'Atomics',
  'SharedArrayBuffer',
  'WebTransport',
  'FontFace',
  'location',
  'Function',
  'eval',
  'postMessage',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'queueMicrotask',
] as const;

/**
 * Parameters shadowed to undefined inside the strict Function execution context.
 */
export const SHADOW_KEYS = [
  ...RESTRICTED_GLOBALS,
  'globalThis',
  'self',
  'top',
  'parent',
  'frames',
  'close',
] as const;

/**
 * Strict mode forbids 'eval' as a parameter name; eval is locked on globalThis in Layer 1.
 */
const OUTER_SHADOW_KEYS = SHADOW_KEYS.filter((key) => key !== 'eval');

/**
 * Neuters prototype constructors to prevent dynamic code compilation escapes.
 */
export function neuterPrototypeConstructors(): void {
  const FUNCTION_PROTOTYPES = [
    OriginalFunction.prototype,
    AsyncFunction ? AsyncFunction.prototype : Object.getPrototypeOf(async function () {}),
    GeneratorFunction ? GeneratorFunction.prototype : Object.getPrototypeOf(function* () {}),
    AsyncGeneratorFunction ? AsyncGeneratorFunction.prototype : Object.getPrototypeOf(async function* () {}),
  ];

  for (const proto of FUNCTION_PROTOTYPES) {
    if (!proto) continue;
    try {
      Object.defineProperty(proto, 'constructor', {
        get() {
          throw new Error('Sandbox violation: Dynamic code compilation via Function constructor is forbidden.');
        },
        set() {
          throw new Error('Sandbox violation: Dynamic code compilation via Function constructor is forbidden.');
        },
        configurable: false,
        enumerable: false,
      });
    } catch {
      // Ignore if host environment prevents redefinition of a non-configurable property
    }
  }
}

/**
 * Layer 1: Applies hard Object.defineProperty lockout on the specified global scope
 * and neuters Function/AsyncFunction/GeneratorFunction prototype constructors.
 */
export function applyGlobalSandboxLockout(
  target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>
): void {
  neuterPrototypeConstructors();

  let current: object | null = target;
  while (current && current !== Object.prototype) {
    for (const key of RESTRICTED_GLOBALS) {
      // In host Node/test environments, avoid overriding Node's process global timers on globalThis
      if (
        (target === globalThis || current === globalThis) &&
        typeof process !== 'undefined' &&
        process.versions?.node &&
        (key === 'setTimeout' || key === 'setInterval' || key === 'clearTimeout' || key === 'clearInterval' || key === 'queueMicrotask')
      ) {
        continue;
      }
      try {
        Object.defineProperty(current, key, {
          value: undefined,
          writable: false,
          configurable: false,
        });
      } catch {
        // Ignore if host environment prevents redefinition of a non-configurable property
      }
    }
    current = Object.getPrototypeOf(current);
  }
}

// Automatically apply Layer 1 lockout when running inside a dedicated Web Worker environment
const isDedicatedWorkerScope =
  typeof window === 'undefined' &&
  typeof self !== 'undefined' &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function';

if (isDedicatedWorkerScope) {
  applyGlobalSandboxLockout(globalThis as unknown as Record<string, unknown>);
}

export type ConsoleLogLevel = 'log' | 'info' | 'warn' | 'error';

export interface CapturedLog {
  level: ConsoleLogLevel;
  message: string;
}

export interface WorkerScriptRequest {
  requestId: number;
  generation?: number;
  nonce?: string;
  text: string;
  selections?: SelectionRange[];
  script?: string;
  builtinAction?: string;
  options?: Record<string, unknown>;
}

export interface WorkerScriptReply {
  requestId: number;
  generation?: number;
  nonce?: string;
  success: boolean;
  resultText?: string;
  executionTimeMs: number;
  lineCount: number;
  logs: CapturedLog[];
  error?: {
    type: 'syntax' | 'runtime' | 'sandbox' | 'timeout' | 'worker';
    message: string;
    line?: number;
    column?: number;
  };
}

/**
 * Formats arbitrary console arguments safely into strings without throwing on circular structures.
 */
export function formatConsoleArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (typeof arg === 'undefined') return 'undefined';
  if (arg === null) return 'null';
  if (typeof arg === 'function') return `[Function: ${arg.name || 'anonymous'}]`;
  if (arg instanceof Error) return arg.stack || `${arg.name}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

/**
 * Extracts line and column numbers from Error stack traces where available,
 * adjusting for the 3-line wrapper header introduced by strict new Function.
 */
export function parseErrorLocation(
  err: unknown,
  headerOffset = 3
): { line?: number; column?: number } {
  if (typeof err === 'object' && err !== null) {
    // Check Firefox/WebKit direct properties
    const lineNum = (err as { lineNumber?: unknown }).lineNumber;
    const colNum = (err as { columnNumber?: unknown }).columnNumber;
    if (typeof lineNum === 'number') {
      const adjLine = lineNum > headerOffset ? lineNum - headerOffset : lineNum;
      return { line: adjLine, column: typeof colNum === 'number' ? colNum : undefined };
    }
  }

  if (err instanceof Error && typeof err.stack === 'string') {
    // V8 pattern: <anonymous>:LINE:COL
    const match = err.stack.match(/<anonymous>:(\d+):(\d+)/);
    if (match) {
      const rawLine = parseInt(match[1], 10);
      const col = parseInt(match[2], 10);
      const adjLine = rawLine > headerOffset ? rawLine - headerOffset : rawLine;
      return { line: adjLine, column: col };
    }
  }

  return {};
}

/**
 * Pure execution function for processing a transformation request inside the dual-layer sandbox.
 */
export function executeTransformationRequest(
  request: WorkerScriptRequest,
  bufferFactory: (text: string, selections?: SelectionRange[]) => BufferApi = createBufferApi,
  builtinRunner: (buffer: BufferApi, action: string, options?: Record<string, unknown>) => void = runBuiltinTransform
): WorkerScriptReply {
  const { requestId, generation, nonce, text, selections = [], script, builtinAction, options } = request;
  const startTime = performance.now();
  const logs: CapturedLog[] = [];

  const maxLogs = 1000;
  let logLimitReached = false;
  const appendLog = (level: ConsoleLogLevel, args: unknown[]) => {
    if (logs.length >= maxLogs) {
      if (!logLimitReached) {
        logLimitReached = true;
        logs.push({ level: 'warn', message: '[Log output truncated: exceeded 1,000 entries]' });
      }
      return;
    }
    const message = args.map(formatConsoleArg).join(' ');
    logs.push({ level, message });
  };

  const sandboxedConsole = {
    log: (...args: unknown[]) => appendLog('log', args),
    info: (...args: unknown[]) => appendLog('info', args),
    warn: (...args: unknown[]) => appendLog('warn', args),
    error: (...args: unknown[]) => appendLog('error', args),
    debug: (...args: unknown[]) => appendLog('log', args),
    clear: () => {
      logs.length = 0;
    },
  };

  let buffer: BufferApi;
  try {
    buffer = bufferFactory(text, selections);
  } catch (err: unknown) {
    const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
    const errorObj = err instanceof Error ? err : new Error(String(err));
    return {
      requestId,
      generation,
      nonce,
      success: false,
      executionTimeMs,
      lineCount: text.split(/\r?\n/).length,
      logs,
      error: {
        type: 'runtime',
        message: `Failed to initialize transformation buffer: ${errorObj.message}`,
      },
    };
  }

  // Path 1: Builtin Transformation Action
  if (builtinAction) {
    try {
      builtinRunner(buffer, builtinAction, options);
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      return {
        requestId,
        generation,
        nonce,
        success: true,
        resultText: buffer.text,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
      };
    } catch (err: unknown) {
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      const errorObj = err instanceof Error ? err : new Error(String(err));
      return {
        requestId,
        generation,
        nonce,
        success: false,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
        error: {
          type: 'runtime',
          message: errorObj.message,
        },
      };
    }
  }

  // Path 2: Custom User Script Execution
  if (typeof script === 'string') {
    // 2.0 Dynamic import inspection
    const DYNAMIC_IMPORT_PATTERN = /\bimport(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)*[('"`.]/;
    if (DYNAMIC_IMPORT_PATTERN.test(script)) {
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      return {
        requestId,
        generation,
        nonce,
        success: false,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
        error: {
          type: 'syntax',
          message: 'Dynamic imports and network access are forbidden in the transformation sandbox.',
        },
      };
    }

    // 2.0.1 Constructor chaining inspection
    const CONSTRUCTOR_CHAIN_PATTERN =
      /\bconstructor\s*(?:\.\s*constructor|\[\s*['"`]constructor['"`]\s*\])|(?:\.\s*constructor|\[\s*['"`]constructor['"`]\s*\])\s*(?:\.\s*constructor|\[\s*['"`]constructor['"`]\s*\])/;
    if (CONSTRUCTOR_CHAIN_PATTERN.test(script)) {
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      return {
        requestId,
        generation,
        nonce,
        success: false,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
        error: {
          type: 'sandbox',
          message: 'Sandbox violation: Dynamic code compilation via constructor chaining is forbidden.',
        },
      };
    }

    // 2.1 Compilation Phase: detects syntax errors before execution
    // Defense-in-depth for same-origin user scripts, not a hard multi-tenant boundary.
    let runner: (...args: unknown[]) => unknown;
    try {
      runner = new OriginalFunction(
        'buffer',
        'console',
        ...OUTER_SHADOW_KEYS,
        `"use strict"; return (function() { "use strict";\n${script}\n}).call(undefined);`
      ) as (...args: unknown[]) => unknown;
    } catch (compileErr: unknown) {
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      const errorObj = compileErr instanceof Error ? compileErr : new Error(String(compileErr));
      const loc = parseErrorLocation(errorObj);
      return {
        requestId,
        generation,
        nonce,
        success: false,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
        error: {
          type: 'syntax',
          message: errorObj.message,
          line: loc.line,
          column: loc.column,
        },
      };
    }

    // 2.2 Execution Phase: executes in dual-layer sandbox
    try {
      const shadowValues = OUTER_SHADOW_KEYS.map(() => undefined);
      runner.call(undefined, buffer, sandboxedConsole, ...shadowValues);

      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      return {
        requestId,
        generation,
        nonce,
        success: true,
        resultText: buffer.text,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
      };
    } catch (runtimeErr: unknown) {
      const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
      const errorObj = runtimeErr instanceof Error ? runtimeErr : new Error(String(runtimeErr));
      const loc = parseErrorLocation(errorObj);
      const isSandboxViolation =
        errorObj.message.toLowerCase().includes('sandbox violation') ||
        errorObj.message.toLowerCase().includes('constructor is forbidden');

      return {
        requestId,
        generation,
        nonce,
        success: false,
        executionTimeMs,
        lineCount: buffer.lineCount,
        logs,
        error: {
          type: isSandboxViolation ? 'sandbox' : 'runtime',
          message: errorObj.message,
          line: loc.line,
          column: loc.column,
        },
      };
    }
  }

  // Path 3: Empty / Missing Request Content
  const executionTimeMs = Math.round((performance.now() - startTime) * 100) / 100;
  return {
    requestId,
    generation,
    nonce,
    success: false,
    executionTimeMs,
    lineCount: buffer.lineCount,
    logs,
    error: {
      type: 'runtime',
      message: 'Invalid request: neither script nor builtinAction was provided.',
    },
  };
}

// Attach worker message listener
if (isDedicatedWorkerScope) {
  const scope = globalThis as unknown as {
    onmessage: ((event: MessageEvent<WorkerScriptRequest>) => void) | null;
    postMessage(reply: WorkerScriptReply): void;
  };

  const sendReply = (reply: WorkerScriptReply) => {
    if (nativePostMessage) {
      nativePostMessage(reply);
    } else if (typeof scope.postMessage === 'function') {
      scope.postMessage(reply);
    }
  };

  scope.onmessage = (event: MessageEvent<WorkerScriptRequest>) => {
    if (!event || !event.data || typeof event.data.requestId !== 'number') {
      return;
    }
    try {
      const reply = executeTransformationRequest(event.data);
      sendReply(reply);
    } catch (err: unknown) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      sendReply({
        requestId: event.data.requestId,
        generation: event.data.generation,
        nonce: event.data.nonce,
        success: false,
        executionTimeMs: 0,
        lineCount: 0,
        logs: [],
        error: {
          type: 'worker',
          message: `Worker fatal error: ${errorObj.message}`,
        },
      });
    }
  };
}
