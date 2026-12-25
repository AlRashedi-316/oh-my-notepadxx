/// <reference types="node" />
import { afterEach, describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { RopeBuffer, CHUNK_SIZE, handleRopeMessage, type RopeLoadResult, type RopeSearchMatch } from '@/workers/rope-buffer.worker';
import { createRopeBufferClient } from '@/lib/rope-buffer-client';
import { fnv1a } from '@/lib/hash';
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

describe('Rope Buffer Web Worker (Chunked 64KB Buffer Engine)', () => {
  describe('Chunked Loading & Data Types', () => {
    it('loads small string within a single chunk', async () => {
      const rope = new RopeBuffer();
      const content = 'Line 1: Hello World\nLine 2: Second line\nLine 3: Final';
      const result = await rope.load(content);

      expect(result.length).toBe(content.length);
      expect(result.chunkCount).toBe(1);
      expect(result.lineCount).toBe(3);
      expect(rope.getText()).toBe(content);
    });

    it('splits large documents exceeding 64KB into multiple chunks', async () => {
      const rope = new RopeBuffer();
      // Generate 200KB content (~3-4 chunks of 64KB)
      const lineUnit = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ\n'; // 63 chars + \n = 64 bytes
      const lineCount = 3200; // ~204,800 bytes
      let largeContent = '';
      for (let i = 0; i < lineCount; i++) {
        largeContent += lineUnit;
      }

      const result = await rope.load(largeContent);
      expect(result.length).toBe(largeContent.length);
      expect(result.chunkCount).toBeGreaterThan(3);
      expect(result.lineCount).toBe(lineCount + 1); // lines + trailing empty line
      expect(rope.getChunkCount()).toBe(Math.ceil(largeContent.length / CHUNK_SIZE));
    });

    it('loads binary ArrayBuffer and Uint8Array correctly', async () => {
      const rope = new RopeBuffer();
      const text = 'Buffer data from ArrayBuffer\nSecond binary line\n';
      const encoder = new TextEncoder();
      const uint8 = encoder.encode(text);

      const resUint8 = await rope.load(uint8);
      expect(resUint8.length).toBe(text.length);
      expect(rope.getText()).toBe(text);

      const arrayBuffer = uint8.buffer;
      const resBuf = await rope.load(arrayBuffer);
      expect(resBuf.length).toBe(text.length);
      expect(rope.getText()).toBe(text);
    });

    it('handles empty data gracefully', async () => {
      const rope = new RopeBuffer();
      const result = await rope.load('');
      expect(result.length).toBe(0);
      expect(result.chunkCount).toBe(0);
      expect(result.lineCount).toBe(1);
      expect(rope.getText()).toBe('');
      expect(rope.slice(0, 10)).toBe('');
    });
  });

  describe('Character Slicing (slice)', () => {
    it('slices within a single chunk', async () => {
      const rope = new RopeBuffer();
      const text = 'The quick brown fox jumps over the lazy dog';
      await rope.load(text);

      expect(rope.slice(4, 9)).toBe('quick');
      expect(rope.slice(0, 3)).toBe('The');
      expect(rope.slice(35)).toBe('lazy dog');
    });

    it('slices across multiple 64KB chunk boundaries seamlessly', async () => {
      const rope = new RopeBuffer();
      const chunk1 = 'A'.repeat(CHUNK_SIZE);
      const chunk2 = 'B'.repeat(CHUNK_SIZE);
      const chunk3 = 'C'.repeat(CHUNK_SIZE);
      const fullText = chunk1 + chunk2 + chunk3;
      await rope.load(fullText);

      expect(rope.getChunkCount()).toBe(3);

      // Slice spanning chunk 1 and chunk 2
      const span12 = rope.slice(CHUNK_SIZE - 5, CHUNK_SIZE + 5);
      expect(span12).toBe('AAAAABBBBB');

      // Slice spanning chunk 1, chunk 2, and chunk 3
      const span123 = rope.slice(CHUNK_SIZE - 3, 2 * CHUNK_SIZE + 3);
      expect(span123).toBe('AAA' + 'B'.repeat(CHUNK_SIZE) + 'CCC');
    });

    it('handles out of bounds slice indices gracefully', async () => {
      const rope = new RopeBuffer();
      await rope.load('Short content');

      expect(rope.slice(-5, 5)).toBe('Short');
      expect(rope.slice(6, 100)).toBe('content');
      expect(rope.slice(5, 5)).toBe('');
      expect(rope.slice(10, 5)).toBe('');
    });
  });

  describe('Line Slicing (sliceLines)', () => {
    it('slices specific line ranges (1-based, inclusive)', async () => {
      const rope = new RopeBuffer();
      const lines = [
        'Line 1: Alpha',
        'Line 2: Beta',
        'Line 3: Gamma',
        'Line 4: Delta',
        'Line 5: Epsilon',
      ];
      await rope.load(lines.join('\n'));

      expect(rope.sliceLines(1, 1)).toBe('Line 1: Alpha\n');
      expect(rope.sliceLines(2, 3)).toBe('Line 2: Beta\nLine 3: Gamma\n');
      expect(rope.sliceLines(4, 5)).toBe('Line 4: Delta\nLine 5: Epsilon');
    });

    it('slices line ranges spanning across chunk boundaries', async () => {
      const rope = new RopeBuffer();
      // Create lines near the 64KB boundary
      const prefix = 'X'.repeat(CHUNK_SIZE - 10) + '\n'; // Line 1 ends right before boundary
      const boundaryLine = 'BOUNDARY_LINE\n'; // Crosses boundary
      const suffix = 'Y'.repeat(50) + '\n'; // Line 3
      await rope.load(prefix + boundaryLine + suffix);

      expect(rope.getChunkCount()).toBeGreaterThan(1);
      expect(rope.sliceLines(2, 2)).toBe('BOUNDARY_LINE\n');
      expect(rope.sliceLines(2, 3)).toBe('BOUNDARY_LINE\n' + suffix);
    });
  });

  describe('Pattern Search Across Chunk Boundaries', () => {
    it('finds patterns located within chunks', async () => {
      const rope = new RopeBuffer();
      await rope.load('First match\nSecond match here\nNo match\n');

      const matches = rope.search('match');
      expect(matches.length).toBe(3);
      expect(matches[0].line).toBe(1);
      expect(matches[1].line).toBe(2);
      expect(matches[2].line).toBe(3);
    });

    it('finds pattern spanning across 64KB chunk boundaries', async () => {
      const rope = new RopeBuffer();
      const secret = 'SECRET_NEEDLE_SPANNING_CHUNKS';
      const half1 = secret.slice(0, 10);
      const half2 = secret.slice(10);

      // Place half1 at the very end of chunk 0, half2 at the start of chunk 1
      const padLen = CHUNK_SIZE - half1.length;
      const content = 'Z'.repeat(padLen) + half1 + half2 + 'Z'.repeat(100);
      await rope.load(content);

      expect(rope.getChunkCount()).toBe(2);

      const matches = rope.search(secret);
      expect(matches.length).toBe(1);
      expect(matches[0].offset).toBe(padLen);
      expect(matches[0].length).toBe(secret.length);
      expect(rope.slice(matches[0].offset, matches[0].offset + matches[0].length)).toBe(secret);
    });

    it('supports case-insensitive search and maxResults limit', async () => {
      const rope = new RopeBuffer();
      await rope.load('Target target TARGET TaRgEt other target');

      const caseInsensitive = rope.search('target', { caseSensitive: false, maxResults: 3 });
      expect(caseInsensitive.length).toBe(3);

      const caseSensitive = rope.search('target', { caseSensitive: true });
      expect(caseSensitive.length).toBe(2);
    });

    it('maps case-insensitive offsets and lengths back to original code units when toLowerCase changes length', async () => {
      const rope = new RopeBuffer();
      await rope.load('İx');

      const matchesX = rope.search('x', { caseSensitive: false });
      expect(matchesX).toEqual([{ offset: 1, length: 1, line: 1, column: 2 }]);
      expect(rope.slice(matchesX[0].offset, matchesX[0].offset + matchesX[0].length)).toBe('x');

      const matchesDotI = rope.search('İ', { caseSensitive: false });
      expect(matchesDotI).toEqual([{ offset: 0, length: 1, line: 1, column: 1 }]);
      expect(rope.slice(matchesDotI[0].offset, matchesDotI[0].offset + matchesDotI[0].length)).toBe('İ');

      const matchesDecomposed = rope.search('i\u0307x', { caseSensitive: false });
      expect(matchesDecomposed).toEqual([{ offset: 0, length: 2, line: 1, column: 1 }]);
      expect(rope.slice(matchesDecomposed[0].offset, matchesDecomposed[0].offset + matchesDecomposed[0].length)).toBe('İx');

      // Across 64KB chunk boundary
      const boundaryRope = new RopeBuffer();
      const pad = 'A'.repeat(CHUNK_SIZE - 1);
      await boundaryRope.load(pad + 'İx');
      const boundaryMatches = boundaryRope.search('i\u0307x', { caseSensitive: false });
      expect(boundaryMatches).toEqual([{ offset: CHUNK_SIZE - 1, length: 2, line: 1, column: CHUNK_SIZE }]);
      expect(
        boundaryRope.slice(boundaryMatches[0].offset, boundaryMatches[0].offset + boundaryMatches[0].length)
      ).toBe('İx');
    });
  });

  describe('Memory Cleanup (clear)', () => {
    it('resets all chunks, offsets, and line starts on clear', async () => {
      const rope = new RopeBuffer();
      await rope.load('Important text to be purged\nSecond line\n');
      expect(rope.getLength()).toBeGreaterThan(0);

      rope.clear();
      expect(rope.getLength()).toBe(0);
      expect(rope.getChunkCount()).toBe(0);
      expect(rope.getText()).toBe('');
      expect(rope.search('text')).toEqual([]);
    });
  });

  describe('RopeBufferClient Promise-Based RPC Wrapper', () => {
    it('executes client operations smoothly', async () => {
      const client = createRopeBufferClient();

      const loadResult = await client.load('RPC Line 1\nRPC Line 2\nRPC Line 3');
      expect(loadResult.lineCount).toBe(3);
      expect(loadResult.length).toBeGreaterThan(0);

      const sliced = await client.slice(0, 3);
      expect(sliced).toBe('RPC');

      const lines = await client.sliceLines(1, 2);
      expect(lines).toBe('RPC Line 1\nRPC Line 2\n');

      const matches = await client.search('Line 2');
      expect(matches.length).toBe(1);
      expect(matches[0].line).toBe(2);

      const allText = await client.getText();
      expect(allText).toBe('RPC Line 1\nRPC Line 2\nRPC Line 3');

      const hash = await client.computeHash();
      expect(hash).toBe(fnv1a('RPC Line 1\nRPC Line 2\nRPC Line 3'));

      const clearResult = await client.clear();
      expect(clearResult.cleared).toBe(true);

      client.terminate();
    });
  });

  describe('Oxide WASM Worker Parity & Fallback', () => {
    afterEach(async () => {
      await handleRopeMessage({ id: 'cleanup', action: 'CLEAR' });
      resetOxideWasmForTests();
      vi.restoreAllMocks();
    });

    it('uses oxide-wasm for BMP documents and matches JS RopeBuffer across all actions', async () => {
      setOxideWasmLoaderForTests(async () => loadRealWasm());

      const jsRope = new RopeBuffer();
      const secret = 'SECRET_NEEDLE_SPANNING_CHUNKS';
      const prefix = 'Line1\r\n' + 'A'.repeat(CHUNK_SIZE - 10) + '\r\n';
      const content = prefix + secret + '\r\nTarget target TARGET\r\nİx last line';

      const expectedLoad = await jsRope.load(content);
      const wasmLoadRes = await handleRopeMessage({
        id: 1,
        action: 'LOAD',
        payload: { data: content },
      });

      expect(wasmLoadRes.success).toBe(true);
      expect(wasmLoadRes.result).toEqual({
        ...expectedLoad,
        engine: 'oxide-wasm',
      } satisfies RopeLoadResult);

      // SLICE parity (within chunk, cross-chunk, clamping, reversed)
      for (const [start, end] of [
        [0, 5],
        [CHUNK_SIZE - 5, CHUNK_SIZE + 10],
        [-5, 5],
        [content.length - 4, 999999],
        [10, 5],
        [undefined, undefined],
      ] as Array<[number | undefined, number | undefined]>) {
        const res = await handleRopeMessage({
          id: 'slice',
          action: 'SLICE',
          payload: { start, end },
        });
        expect(res.success).toBe(true);
        expect(res.result).toBe(jsRope.slice(start ?? 0, end));
      }

      // SLICE_LINES parity (1-based inclusive, CRLF, out-of-bounds)
      for (const [startLine, endLine] of [
        [1, 1],
        [2, 3],
        [4, 5],
        [1, 99],
        [99, 100],
      ]) {
        const res = await handleRopeMessage({
          id: 'lines',
          action: 'SLICE_LINES',
          payload: { startLine, endLine },
        });
        expect(res.success).toBe(true);
        expect(res.result).toBe(jsRope.sliceLines(startLine, endLine));
      }

      // SEARCH parity (case-insensitive, case-sensitive, maxResults, Unicode İ/x)
      const ciMatches = await handleRopeMessage({
        id: 'search-ci',
        action: 'SEARCH',
        payload: { query: 'target', options: { caseSensitive: false, maxResults: 2 } },
      });
      expect(ciMatches.result).toEqual(jsRope.search('target', { caseSensitive: false, maxResults: 2 }));

      const csMatches = await handleRopeMessage({
        id: 'search-cs',
        action: 'SEARCH',
        payload: { query: 'TARGET', options: { caseSensitive: true } },
      });
      expect(csMatches.result).toEqual(jsRope.search('TARGET', { caseSensitive: true }));

      const zeroLimit = await handleRopeMessage({
        id: 'search-zero',
        action: 'SEARCH',
        payload: { query: 'target', options: { maxResults: 0 } },
      });
      expect(zeroLimit.result).toEqual([]);

      const unicodeMatches = await handleRopeMessage({
        id: 'search-unicode',
        action: 'SEARCH',
        payload: { query: 'i\u0307x', options: { caseSensitive: false } },
      });
      expect(unicodeMatches.result).toEqual(jsRope.search('i\u0307x', { caseSensitive: false }) as RopeSearchMatch[]);

      // GET_TEXT parity (full + maxLength)
      const fullText = await handleRopeMessage({ id: 'text-all', action: 'GET_TEXT' });
      expect(fullText.result).toBe(jsRope.getText());
      const partialText = await handleRopeMessage({
        id: 'text-part',
        action: 'GET_TEXT',
        payload: { maxLength: 12 },
      });
      expect(partialText.result).toBe(jsRope.getText(12));

      // HASH parity
      const hashRes = await handleRopeMessage({ id: 'hash', action: 'HASH' });
      expect(hashRes.result).toBe(jsRope.computeHash());
      expect(hashRes.result).toBe(fnv1a(content));
    });

    it('handles empty buffers and frees WASM linear memory on reload and CLEAR', async () => {
      const wasm = loadRealWasm();
      setOxideWasmLoaderForTests(async () => wasm);
      const freeSpy = vi.spyOn(wasm.WasmOxideBuffer.prototype, 'free');

      const emptyRes = await handleRopeMessage({
        id: 'empty',
        action: 'LOAD',
        payload: { data: '' },
      });
      expect(emptyRes.result).toEqual({
        length: 0,
        lineCount: 1,
        chunkCount: 0,
        engine: 'oxide-wasm',
      });
      expect((await handleRopeMessage({ id: 'e-slice', action: 'SLICE', payload: { start: 0, end: 5 } })).result).toBe('');
      expect((await handleRopeMessage({ id: 'e-lines', action: 'SLICE_LINES', payload: { startLine: 1, endLine: 2 } })).result).toBe('');
      expect((await handleRopeMessage({ id: 'e-search', action: 'SEARCH', payload: { query: 'a' } })).result).toEqual([]);
      expect((await handleRopeMessage({ id: 'e-hash', action: 'HASH' })).result).toBe(fnv1a(''));

      // Reloading frees the previous WasmOxideBuffer
      await handleRopeMessage({ id: 'reload', action: 'LOAD', payload: { data: 'abc' } });
      expect(freeSpy).toHaveBeenCalledTimes(1);

      // CLEAR frees the active WasmOxideBuffer and resets state
      const clearRes = await handleRopeMessage({ id: 'clear', action: 'CLEAR' });
      expect(clearRes.result).toEqual({ cleared: true });
      expect(freeSpy).toHaveBeenCalledTimes(2);
      expect((await handleRopeMessage({ id: 'after-clear', action: 'GET_TEXT' })).result).toBe('');
    });

    it('falls back to js-fallback for non-BMP emoji text for exact UTF-16 indices', async () => {
      const wasm = loadRealWasm();
      setOxideWasmLoaderForTests(async () => wasm);
      const freeSpy = vi.spyOn(wasm.WasmOxideBuffer.prototype, 'free');

      const emojiText = 'Hello 🐍 World\nLine 2 🚀 match';
      const jsRope = new RopeBuffer();
      const expectedLoad = await jsRope.load(emojiText);

      const loadRes = await handleRopeMessage({
        id: 'emoji-load',
        action: 'LOAD',
        payload: { data: emojiText },
      });
      expect(loadRes.result).toEqual({
        ...expectedLoad,
        engine: 'js-fallback',
      });
      // Temporary WASM buffer was freed immediately after detecting non-BMP chars.
      expect(freeSpy).toHaveBeenCalledTimes(1);

      expect((await handleRopeMessage({ id: 'emoji-slice', action: 'SLICE', payload: { start: 6, end: 14 } })).result)
        .toBe(jsRope.slice(6, 14));
      expect((await handleRopeMessage({ id: 'emoji-search', action: 'SEARCH', payload: { query: 'match' } })).result)
        .toEqual(jsRope.search('match'));
      expect((await handleRopeMessage({ id: 'emoji-hash', action: 'HASH' })).result)
        .toBe(jsRope.computeHash());
    });

    it('falls back to js-fallback when WASM is unavailable', async () => {
      setOxideWasmLoaderForTests(async () => null);
      const encoded = new TextEncoder().encode('Fallback line 1\nFallback line 2');

      const loadRes = await handleRopeMessage({
        id: 'fb-load',
        action: 'LOAD',
        payload: { data: encoded },
      });
      expect(loadRes.success).toBe(true);
      expect(loadRes.result).toMatchObject({
        length: encoded.length,
        lineCount: 2,
        engine: 'js-fallback',
      });

      const matchesRes = await handleRopeMessage({
        id: 'fb-search',
        action: 'SEARCH',
        payload: { query: 'Fallback' },
      });
      expect(matchesRes.result).toHaveLength(2);
    });
  });
});
