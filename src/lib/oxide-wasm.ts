/**
 * Lazy, worker-only loader for the compiled `notepadxx-oxide` WebAssembly module.
 *
 * Keep this module out of static main-bundle imports so the initial blocking
 * preload payload stays well below 1024 KB. Only Web Workers (`rope-buffer.worker.ts`,
 * `outline.worker.ts`) should invoke `initOxideWasm()`.
 */

export type OxideWasmModule = typeof import('../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm.js');
export type OxideWasmStatus = 'unloaded' | 'ready' | 'fallback';
export type OxideWasmTestLoader = () => Promise<OxideWasmModule | null>;

let cachedModule: OxideWasmModule | null = null;
let inflightInit: Promise<OxideWasmModule | null> | null = null;
let status: OxideWasmStatus = 'unloaded';
let testLoaderOverride: OxideWasmTestLoader | null = null;
let loadGeneration = 0;

async function defaultLoadOxideWasm(): Promise<OxideWasmModule | null> {
  if (typeof WebAssembly === 'undefined') {
    return null;
  }
  const [wasmModule, wasmUrlModule] = await Promise.all([
    import('../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm.js'),
    import('../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm_bg.wasm?url'),
  ]);
  await wasmModule.default({ module_or_path: wasmUrlModule.default });
  return wasmModule;
}

/**
 * Initialize and memoize the Oxide WASM module, or return `null` on fallback.
 * Never throws or produces unhandled rejections when WASM is unavailable.
 */
export function initOxideWasm(): Promise<OxideWasmModule | null> {
  if (status === 'ready') {
    return Promise.resolve(cachedModule);
  }
  if (status === 'fallback') {
    return Promise.resolve(null);
  }
  if (inflightInit) {
    return inflightInit;
  }

  const currentGen = loadGeneration;
  const loader = testLoaderOverride ?? defaultLoadOxideWasm;
  inflightInit = (async () => {
    try {
      const mod = await loader();
      if (currentGen !== loadGeneration) {
        return null;
      }
      if (mod) {
        cachedModule = mod;
        status = 'ready';
        return mod;
      }
      cachedModule = null;
      status = 'fallback';
      return null;
    } catch {
      if (currentGen !== loadGeneration) {
        return null;
      }
      cachedModule = null;
      status = 'fallback';
      return null;
    } finally {
      if (currentGen === loadGeneration) {
        inflightInit = null;
      }
    }
  })();

  return inflightInit;
}

export function getOxideWasmStatus(): OxideWasmStatus {
  return status;
}

export function resetOxideWasmForTests(): void {
  loadGeneration++;
  cachedModule = null;
  inflightInit = null;
  status = 'unloaded';
  testLoaderOverride = null;
}

export function setOxideWasmLoaderForTests(loader: OxideWasmTestLoader | null): void {
  loadGeneration++;
  cachedModule = null;
  inflightInit = null;
  status = 'unloaded';
  testLoaderOverride = loader;
}
