/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { jsonOutline, markdownOutline, outlineLabel } from '@/lib/outline';
import { handleOutlineRequest, structuralOutline } from '@/lib/outline.worker';
import {
  resetOxideWasmForTests,
  setOxideWasmLoaderForTests,
  type OxideWasmModule,
} from '@/lib/oxide-wasm';
import * as wasmPkg from '../../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm.js';

let wasmInitialized = false;
function loadRealWasm(): OxideWasmModule {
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

describe('outline.worker Oxide WASM integration & JS fallback', () => {
  it('matches JS markdownOutline 1:1 when Oxide WASM is active', async () => {
    setOxideWasmLoaderForTests(async () => loadRealWasm());

    const source = [
      '# Café 🐍',
      '## Child ##',
      '```python',
      '# Fake inside fence',
      '```',
      '<!--',
      '# Hidden comment heading',
      '-->',
      'Next Setext',
      '===========',
      '    # Indented code',
      '"# string"',
    ].join('\r\n');

    const wasmResult = await handleOutlineRequest({
      generation: 1,
      mode: 'markdown',
      content: source,
    });

    expect(wasmResult).toEqual({
      status: 'ready',
      label: outlineLabel('markdown'),
      nodes: markdownOutline(source),
    });
  });

  it('matches JS jsonOutline 1:1 when Oxide WASM is active', async () => {
    setOxideWasmLoaderForTests(async () => loadRealWasm());

    const source = '{\n  "🐍": {"quote\\"": [true, null, "class Fake:"]},\n  "x": 1, "x": 2\n}';
    const wasmResult = await handleOutlineRequest({
      generation: 2,
      mode: 'json',
      content: source,
    });

    expect(wasmResult).toEqual({
      status: 'ready',
      label: outlineLabel('json'),
      nodes: jsonOutline(source),
    });
  });

  it('reports syntax errors cleanly on invalid JSON via Oxide WASM', async () => {
    setOxideWasmLoaderForTests(async () => loadRealWasm());

    const wasmResult = await handleOutlineRequest({
      generation: 3,
      mode: 'json',
      content: '{"unfinished":',
    });

    expect(wasmResult.status).toBe('error');
    expect(wasmResult.label).toBe(outlineLabel('json'));
    expect(wasmResult.nodes).toEqual([]);
    expect(wasmResult.message).toBeTruthy();
  });

  it('falls back transparently to JS structural outline when WASM is unavailable or returns invalid JSON', async () => {
    setOxideWasmLoaderForTests(async () => null);

    const md = '# Fallback Title\n## Subtitle\n';
    const mdRes = await structuralOutline('markdown', md);
    expect(mdRes).toEqual({
      status: 'ready',
      label: outlineLabel('markdown'),
      nodes: markdownOutline(md),
    });

    // Broken WASM output triggers fallback without failing valid JSON
    const brokenModule = {
      extract_structural_outline_json: vi.fn(() => 'not-valid-json{'),
    } as unknown as OxideWasmModule;
    setOxideWasmLoaderForTests(async () => brokenModule);

    const json = '{"alpha": [1, 2]}';
    const jsonRes = await structuralOutline('json', json);
    expect(brokenModule.extract_structural_outline_json).toHaveBeenCalledOnce();
    expect(jsonRes).toEqual({
      status: 'ready',
      label: outlineLabel('json'),
      nodes: jsonOutline(json),
    });
  });
});
