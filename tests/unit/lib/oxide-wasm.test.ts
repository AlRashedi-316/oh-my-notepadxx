/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getOxideWasmStatus,
  initOxideWasm,
  resetOxideWasmForTests,
  setOxideWasmLoaderForTests,
  type OxideWasmModule,
} from '@/lib/oxide-wasm';
import * as wasmPkg from '../../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm.js';

let wasmInitialized = false;
function getRealOxideWasmModule(): OxideWasmModule {
  if (!wasmInitialized) {
    const wasmPath = path.resolve(
      process.cwd(),
      'notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm_bg.wasm'
    );
    wasmPkg.initSync({ module: fs.readFileSync(wasmPath) });
    wasmInitialized = true;
  }
  return wasmPkg;
}

afterEach(() => {
  resetOxideWasmForTests();
});

describe('oxide-wasm lazy loader', () => {
  it('starts unloaded and resets cleanly', () => {
    expect(getOxideWasmStatus()).toBe('unloaded');
  });

  it('falls back cleanly when default browser fetch fails before WASM is initialized', async () => {
    resetOxideWasmForTests();
    await expect(initOxideWasm()).resolves.toBeNull();
    expect(getOxideWasmStatus()).toBe('fallback');
  });

  it('memoizes successful initialization and deduplicates concurrent calls', async () => {
    const loader = vi.fn(async () => getRealOxideWasmModule());
    setOxideWasmLoaderForTests(loader);

    const [first, second] = await Promise.all([initOxideWasm(), initOxideWasm()]);
    const third = await initOxideWasm();

    expect(loader).toHaveBeenCalledTimes(1);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(getOxideWasmStatus()).toBe('ready');

    resetOxideWasmForTests();
    expect(getOxideWasmStatus()).toBe('unloaded');
  });

  it('falls back gracefully to null without throwing when initialization fails or returns null', async () => {
    const throwingLoader = vi.fn(async () => {
      throw new Error('WASM fetch failed offline');
    });
    setOxideWasmLoaderForTests(throwingLoader);

    await expect(initOxideWasm()).resolves.toBeNull();
    expect(getOxideWasmStatus()).toBe('fallback');
    // Cached fallback state does not retry the failing loader.
    await expect(initOxideWasm()).resolves.toBeNull();
    expect(throwingLoader).toHaveBeenCalledTimes(1);

    const nullLoader = vi.fn(async () => null);
    setOxideWasmLoaderForTests(nullLoader);
    await expect(initOxideWasm()).resolves.toBeNull();
    expect(getOxideWasmStatus()).toBe('fallback');
    expect(nullLoader).toHaveBeenCalledTimes(1);
  });

  it('falls back cleanly when WebAssembly is unavailable', async () => {
    vi.stubGlobal('WebAssembly', undefined);
    try {
      resetOxideWasmForTests();
      await expect(initOxideWasm()).resolves.toBeNull();
      expect(getOxideWasmStatus()).toBe('fallback');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
