import { jsonOutline, markdownOutline, outlineLabel } from './outline';
import type { OutlineResult, OutlineWorkerRequest, OutlineWorkerResponse } from './outline';
import { classifyOutlineGrammarError, cppOutline, goOutline, javaOutline, pythonOutline, rustOutline } from './outline-grammars';
import { initOxideWasm } from './oxide-wasm';

function isValidOutlineResult(value: unknown): value is OutlineResult {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    (candidate.status === 'ready' || candidate.status === 'unsupported' || candidate.status === 'error') &&
    typeof candidate.label === 'string' &&
    Array.isArray(candidate.nodes)
  );
}

export async function structuralOutline(mode: 'markdown' | 'json', content: string): Promise<OutlineResult> {
  try {
    const wasm = await initOxideWasm();
    if (wasm) {
      const raw = wasm.extract_structural_outline_json(content, mode, '');
      const parsed = JSON.parse(raw) as unknown;
      if (isValidOutlineResult(parsed)) {
        return parsed;
      }
    }
  } catch {
    // Transparently fall back to the JS structural outline implementation.
  }

  return {
    status: 'ready',
    label: outlineLabel(mode),
    nodes: mode === 'markdown' ? markdownOutline(content) : jsonOutline(content),
  };
}

export async function handleOutlineRequest(request: OutlineWorkerRequest): Promise<OutlineWorkerResponse['result']> {
  const { mode, content } = request;
  try {
    if (mode === 'python') {
      return await pythonOutline(content);
    }
    if (mode === 'go') {
      return await goOutline(content);
    }
    if (mode === 'rust') {
      return await rustOutline(content);
    }
    if (mode === 'cpp') {
      return await cppOutline(content);
    }
    if (mode === 'java') {
      return await javaOutline(content);
    }
    return await structuralOutline(mode, content);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Outline parsing failed.';
    const diagnosticState = classifyOutlineGrammarError(error);
    return {
      status: 'error',
      label: outlineLabel(mode),
      nodes: [],
      message,
      diagnosticState,
      diagnosticReason: message,
    };
  }
}

// Serialized work avoids racing shared WASM parser initialization on concurrent messages.
let queue = Promise.resolve();
if (
  typeof self !== 'undefined' &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function' &&
  typeof window === 'undefined'
) {
  self.onmessage = (event: MessageEvent<OutlineWorkerRequest>) => {
    const request = event.data;
    queue = queue.then(async () => {
      const result = await handleOutlineRequest(request);
      try {
        self.postMessage({ generation: request.generation, result } satisfies OutlineWorkerResponse);
      } catch {
        // Ignore postMessage transmission failures (e.g. worker terminated or channel closed)
      }
    }).catch(() => {});
  };
}
