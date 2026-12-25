/**
 * Oh My NotepadXX — WebAssembly-ready Chunked Rope Buffer Web Worker
 *
 * Implements high-throughput chunked Rope memory buffer (64KB chunks)
 * with line boundary indexing, cross-chunk pattern searching, and non-blocking
 * manipulation for large documents (10MB - 50MB+).
 */

import type { WasmOxideBuffer } from '../../notepadxx-oxide/crates/wasm/pkg/notepadxx_wasm.js';

export const CHUNK_SIZE = 64 * 1024; // 64KB per chunk

export interface RopeSearchMatch {
  offset: number;
  length: number;
  line: number;
  column: number;
}

export interface RopeLoadResult {
  length: number;
  lineCount: number;
  chunkCount: number;
  engine?: 'oxide-wasm' | 'js-fallback';
}

export type RopeWorkerAction = 'LOAD' | 'SLICE' | 'SLICE_LINES' | 'SEARCH' | 'GET_TEXT' | 'HASH' | 'CLEAR';

export interface RopeWorkerRequestPayload {
  data?: string | ArrayBuffer | Uint8Array | Blob;
  start?: number;
  end?: number;
  startLine?: number;
  endLine?: number;
  query?: string;
  options?: { caseSensitive?: boolean; maxResults?: number };
  maxLength?: number;
}

export interface RopeWorkerRequest {
  id: string | number;
  action: RopeWorkerAction;
  payload?: RopeWorkerRequestPayload;
}

export interface RopeWorkerResponse {
  id: string | number;
  action: RopeWorkerAction;
  success: boolean;
  result?: unknown;
  error?: string;
}

function mapLowerRangeToOriginal(
  source: string,
  lowStart: number,
  lowEnd: number
): { start: number; end: number } {
  let lowIdx = 0;
  let start = source.length;
  let end = source.length;
  let foundStart = false;

  for (let i = 0; i < source.length; i++) {
    const step = source[i].toLowerCase().length;
    if (!foundStart && lowStart < lowIdx + step) {
      start = i;
      foundStart = true;
    }
    if (lowEnd <= lowIdx + step) {
      end = i + 1;
      break;
    }
    lowIdx += step;
  }

  return { start, end };
}

async function normalizeRopeData(data: string | ArrayBuffer | Uint8Array | Blob): Promise<string> {
  if (typeof data === 'string') {
    return data;
  }
  if (data instanceof ArrayBuffer || data instanceof Uint8Array) {
    const decoder = new TextDecoder('utf-8');
    return decoder.decode(data);
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return await data.text();
  }
  return String(data);
}

export class RopeBuffer {
  private chunks: string[] = [];
  private chunkOffsets: number[] = [];
  private lineStarts: number[] = [0];
  private totalLength = 0;

  /**
   * Loads string, ArrayBuffer, Uint8Array or Blob into 64KB chunks.
   */
  async load(data: string | ArrayBuffer | Uint8Array | Blob): Promise<RopeLoadResult> {
    this.clear();

    const text = await normalizeRopeData(data);

    this.totalLength = text.length;

    if (this.totalLength === 0) {
      this.chunks = [];
      this.chunkOffsets = [];
      this.lineStarts = [0];
      return { length: 0, lineCount: 1, chunkCount: 0 };
    }

    // Split into 64KB chunks
    const chunkCount = Math.ceil(this.totalLength / CHUNK_SIZE);
    this.chunks = new Array(chunkCount);
    this.chunkOffsets = new Array(chunkCount);

    for (let i = 0; i < chunkCount; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(start + CHUNK_SIZE, this.totalLength);
      this.chunks[i] = text.slice(start, end);
      this.chunkOffsets[i] = start;
    }

    // Build line starts index
    this.buildLineIndex();

    return {
      length: this.totalLength,
      lineCount: this.lineStarts.length,
      chunkCount: this.chunks.length,
    };
  }

  /**
   * Scans chunks to build 0-based character offsets for every line start.
   */
  private buildLineIndex(): void {
    const lines: number[] = [0];
    for (let c = 0; c < this.chunks.length; c++) {
      const chunk = this.chunks[c];
      const baseOffset = this.chunkOffsets[c];
      let pos = 0;
      while ((pos = chunk.indexOf('\n', pos)) !== -1) {
        lines.push(baseOffset + pos + 1);
        pos++;
      }
    }
    this.lineStarts = lines;
  }

  /**
   * Character slice: extracts substring from start to end offset.
   */
  slice(start: number, end?: number): string {
    if (this.chunks.length === 0) return '';

    const safeStart = Math.max(0, Math.min(start, this.totalLength));
    const safeEnd = end === undefined ? this.totalLength : Math.max(safeStart, Math.min(end, this.totalLength));

    if (safeStart >= safeEnd) return '';

    // Fast path: single chunk contains the entire range
    const startChunkIdx = this.findChunkIndex(safeStart);
    const endChunkIdx = this.findChunkIndex(safeEnd - 1);

    if (startChunkIdx === endChunkIdx) {
      const chunkStart = this.chunkOffsets[startChunkIdx];
      return this.chunks[startChunkIdx].slice(safeStart - chunkStart, safeEnd - chunkStart);
    }

    // Multi-chunk spanning slice
    const resultParts: string[] = [];
    for (let i = startChunkIdx; i <= endChunkIdx; i++) {
      const chunkStart = this.chunkOffsets[i];

      const partStart = Math.max(0, safeStart - chunkStart);
      const partEnd = Math.min(this.chunks[i].length, safeEnd - chunkStart);

      if (partStart < partEnd) {
        resultParts.push(this.chunks[i].slice(partStart, partEnd));
      }
    }

    return resultParts.join('');
  }

  /**
   * Line slice: extracts lines [startLine, endLine] (1-based, inclusive).
   */
  sliceLines(startLine: number, endLine: number): string {
    if (this.chunks.length === 0 || this.lineStarts.length === 0) return '';

    const safeStartLine = Math.max(1, startLine);
    const safeEndLine = Math.max(safeStartLine, endLine);

    const startLineIdx = safeStartLine - 1;
    if (startLineIdx >= this.lineStarts.length) return '';

    const charStart = this.lineStarts[startLineIdx];

    let charEnd = this.totalLength;
    if (safeEndLine < this.lineStarts.length) {
      charEnd = this.lineStarts[safeEndLine]; // Start of line (safeEndLine + 1)
    }

    return this.slice(charStart, charEnd);
  }

  /**
   * Search query across chunk boundaries.
   */
  search(
    query: string,
    options: { caseSensitive?: boolean; maxResults?: number } = {}
  ): RopeSearchMatch[] {
    if (!query || this.chunks.length === 0) return [];

    const caseSensitive = options.caseSensitive ?? false;
    const maxResults = options.maxResults ?? 1000;
    const matches: RopeSearchMatch[] = [];

    const queryPattern = caseSensitive ? query : query.toLowerCase();
    const queryLen = query.length;
    const overlapLen = Math.max(queryLen, queryPattern.length) - 1;

    for (let i = 0; i < this.chunks.length; i++) {
      const currentChunk = this.chunks[i];
      let searchWindow = currentChunk;

      // Overlap with subsequent chunks if needed to cover matches spanning boundary
      if (overlapLen > 0 && i < this.chunks.length - 1) {
        let overlap = '';
        let nextIdx = i + 1;
        while (overlap.length < overlapLen && nextIdx < this.chunks.length) {
          const needed = overlapLen - overlap.length;
          overlap += this.chunks[nextIdx].slice(0, needed);
          nextIdx++;
        }
        searchWindow = currentChunk + overlap;
      }

      const targetText = caseSensitive ? searchWindow : searchWindow.toLowerCase();
      const lengthChanged = targetText.length !== searchWindow.length;
      let pos = 0;

      while ((pos = targetText.indexOf(queryPattern, pos)) !== -1) {
        const { start: origStart, end: origEnd } = lengthChanged
          ? mapLowerRangeToOriginal(searchWindow, pos, pos + queryPattern.length)
          : { start: pos, end: pos + queryPattern.length };

        // Only accept match if it starts within currentChunk
        if (origStart >= currentChunk.length) {
          break; // Matches beyond currentChunk will be caught in subsequent chunk
        }

        const absoluteOffset = this.chunkOffsets[i] + origStart;
        if (matches.length === 0 || matches[matches.length - 1].offset !== absoluteOffset) {
          const linePos = this.getLineAndColumn(absoluteOffset);

          matches.push({
            offset: absoluteOffset,
            length: origEnd - origStart,
            line: linePos.line,
            column: linePos.column,
          });

          if (matches.length >= maxResults) {
            return matches;
          }
        }

        pos += 1;
      }
    }

    return matches;
  }

  /**
   * Returns line number (1-based) and column number (1-based) for an offset.
   */
  getLineAndColumn(offset: number): { line: number; column: number } {
    if (this.lineStarts.length === 0) return { line: 1, column: 1 };

    let low = 0;
    let high = this.lineStarts.length - 1;
    let lineIdx = 0;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (this.lineStarts[mid] <= offset) {
        lineIdx = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    const column = offset - this.lineStarts[lineIdx] + 1;
    return { line: lineIdx + 1, column };
  }

  /**
   * Computes a 32-bit FNV-1a hash over all chunks streamingly without concatenating large strings.
   * Returns an 8-character zero-padded lowercase hex string.
   */
  computeHash(): string {
    let hash = 0x811c9dc5;
    const prime = 0x01000193;
    for (let c = 0; c < this.chunks.length; c++) {
      const chunk = this.chunks[c];
      for (let i = 0; i < chunk.length; i++) {
        hash ^= chunk.charCodeAt(i);
        hash = Math.imul(hash, prime);
      }
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  /**
   * Returns the entire text or up to maxLength.
   */
  getText(maxLength?: number): string {
    if (maxLength === undefined || maxLength >= this.totalLength) {
      return this.chunks.join('');
    }
    return this.slice(0, maxLength);
  }

  /**
   * Clears buffer and releases memory.
   */
  clear(): void {
    this.chunks = [];
    this.chunkOffsets = [];
    this.lineStarts = [0];
    this.totalLength = 0;
  }

  getLength(): number {
    return this.totalLength;
  }

  getLineCount(): number {
    return this.lineStarts.length;
  }

  getChunkCount(): number {
    return this.chunks.length;
  }

  private findChunkIndex(offset: number): number {
    let low = 0;
    let high = this.chunkOffsets.length - 1;
    let index = 0;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (this.chunkOffsets[mid] <= offset) {
        index = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return index;
  }
}

interface WasmSearchMatch {
  start_char: number;
  end_char: number;
  start_line: number;
  start_col: number;
}

// Instance for the worker environment (JS fallback + active Oxide WASM buffer).
const workerBuffer = new RopeBuffer();
let wasmBuffer: WasmOxideBuffer | null = null;
let wasmLength = 0;

function releaseWasmBuffer(): void {
  if (wasmBuffer) {
    wasmBuffer.free();
    wasmBuffer = null;
  }
  wasmLength = 0;
}

/**
 * Handle worker incoming requests.
 */
export async function handleRopeMessage(request: RopeWorkerRequest): Promise<RopeWorkerResponse> {
  const { id, action, payload } = request;
  try {
    switch (action) {
      case 'LOAD': {
        const text = await normalizeRopeData(payload?.data ?? '');
        releaseWasmBuffer();
        workerBuffer.clear();

        try {
          const { initOxideWasm } = await import('../lib/oxide-wasm');
          const wasm = await initOxideWasm();
          if (wasm) {
            const candidate = wasm.WasmOxideBuffer.from_str(text);
            const charCount = candidate.char_count();
            if (text.length === charCount) {
              wasmBuffer = candidate;
              wasmLength = charCount;
              const result: RopeLoadResult = {
                length: wasmLength,
                lineCount: candidate.line_count(),
                chunkCount: wasmLength === 0 ? 0 : Math.ceil(wasmLength / CHUNK_SIZE),
                engine: 'oxide-wasm',
              };
              return { id, action, success: true, result };
            }
            // Non-BMP UTF-16 surrogate pairs: use JS RopeBuffer for exact UTF-16 offsets.
            candidate.free();
          }
        } catch {
          releaseWasmBuffer();
        }

        const fallbackResult = await workerBuffer.load(text);
        return {
          id,
          action,
          success: true,
          result: { ...fallbackResult, engine: 'js-fallback' } satisfies RopeLoadResult,
        };
      }
      case 'SLICE': {
        if (wasmBuffer) {
          if (wasmLength === 0) {
            return { id, action, success: true, result: '' };
          }
          const rawStart = payload?.start ?? 0;
          const finiteStart = Number.isFinite(rawStart) ? Math.trunc(rawStart) : 0;
          const safeStart = Math.max(0, Math.min(finiteStart, wasmLength));
          const rawEnd = payload?.end;
          const safeEnd = rawEnd === undefined
            ? wasmLength
            : Math.max(safeStart, Math.min(Number.isFinite(rawEnd) ? Math.trunc(rawEnd) : wasmLength, wasmLength));
          const result = safeStart >= safeEnd ? '' : wasmBuffer.slice(safeStart, safeEnd);
          return { id, action, success: true, result };
        }
        const result = workerBuffer.slice(payload?.start ?? 0, payload?.end);
        return { id, action, success: true, result };
      }
      case 'SLICE_LINES': {
        if (wasmBuffer) {
          if (wasmLength === 0) {
            return { id, action, success: true, result: '' };
          }
          const lineCount = wasmBuffer.line_count();
          const rawStartLine = payload?.startLine ?? 1;
          const rawEndLine = payload?.endLine ?? 1;
          const safeStartLine = Math.max(1, Number.isFinite(rawStartLine) ? Math.trunc(rawStartLine) : 1);
          const safeEndLine = Math.max(safeStartLine, Number.isFinite(rawEndLine) ? Math.trunc(rawEndLine) : safeStartLine);
          const startLineIdx = safeStartLine - 1;
          if (startLineIdx >= lineCount) {
            return { id, action, success: true, result: '' };
          }
          const charStart = wasmBuffer.line_to_char(startLineIdx);
          const charEnd = safeEndLine < lineCount ? wasmBuffer.line_to_char(safeEndLine) : wasmLength;
          const result = charStart >= charEnd ? '' : wasmBuffer.slice(charStart, charEnd);
          return { id, action, success: true, result };
        }
        const result = workerBuffer.sliceLines(payload?.startLine ?? 1, payload?.endLine ?? 1);
        return { id, action, success: true, result };
      }
      case 'SEARCH': {
        if (wasmBuffer) {
          const query = payload?.query ?? '';
          if (!query || wasmLength === 0) {
            return { id, action, success: true, result: [] };
          }
          const caseSensitive = payload?.options?.caseSensitive ?? false;
          const maxResults = payload?.options?.maxResults ?? 1000;
          if (maxResults <= 0) {
            return { id, action, success: true, result: [] };
          }
          const raw = wasmBuffer.search(query, false, caseSensitive);
          const parsed = JSON.parse(raw) as WasmSearchMatch[];
          const limit = Math.min(parsed.length, maxResults);
          const matches: RopeSearchMatch[] = new Array(limit);
          for (let i = 0; i < limit; i++) {
            const m = parsed[i];
            matches[i] = {
              offset: m.start_char,
              length: m.end_char - m.start_char,
              line: m.start_line + 1,
              column: m.start_col + 1,
            };
          }
          return { id, action, success: true, result: matches };
        }
        const result = workerBuffer.search(payload?.query || '', payload?.options);
        return { id, action, success: true, result };
      }
      case 'GET_TEXT': {
        if (wasmBuffer) {
          const maxLength = payload?.maxLength;
          if (maxLength === undefined || maxLength >= wasmLength) {
            return { id, action, success: true, result: wasmBuffer.get_text() };
          }
          const safeEnd = Math.max(0, Math.min(Number.isFinite(maxLength) ? Math.trunc(maxLength) : 0, wasmLength));
          return { id, action, success: true, result: safeEnd === 0 ? '' : wasmBuffer.slice(0, safeEnd) };
        }
        const result = workerBuffer.getText(payload?.maxLength);
        return { id, action, success: true, result };
      }
      case 'HASH': {
        if (wasmBuffer) {
          return { id, action, success: true, result: wasmBuffer.compute_hash() };
        }
        const result = workerBuffer.computeHash();
        return { id, action, success: true, result };
      }
      case 'CLEAR': {
        releaseWasmBuffer();
        workerBuffer.clear();
        return { id, action, success: true, result: { cleared: true } };
      }
      default:
        return { id, action, success: false, error: `Unknown action: ${action}` };
    }
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { id, action, success: false, error: errorMsg };
  }
}

// Attach worker message handler if executing in dedicated worker environment
if (
  typeof self !== 'undefined' &&
  typeof (self as unknown as { postMessage?: unknown }).postMessage === 'function' &&
  typeof window === 'undefined'
) {
  self.onmessage = async (event: MessageEvent<RopeWorkerRequest>) => {
    const response = await handleRopeMessage(event.data);
    (self as unknown as { postMessage: (data: unknown) => void }).postMessage(response);
  };
}
