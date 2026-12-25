/**
 * Oh My NotepadXX — Transformation Diff Utility
 *
 * Computes deterministic, line-level diff summaries for script transformations.
 * Optimizations:
 * - Trims common prefix and suffix lines before running diff.
 * - Computes Myers diff on middle hunk with linear fallback for large hunks.
 * - Caps displayed diffLines at 150 for UI performance safeguards.
 * - Preserves line numbers and exact line delta / character delta.
 */

export type DiffLineType = 'added' | 'removed' | 'unchanged';

export interface DiffLine {
  type: DiffLineType;
  text: string;
  originalLineNumber?: number;
  newLineNumber?: number;
}

export interface ScriptChangeSummary {
  identical: boolean;
  originalLineCount: number;
  newLineCount: number;
  lineDelta: number;
  charDelta: number;
  addedLinesCount: number;
  removedLinesCount: number;
  diffLines: DiffLine[];
  truncated: boolean;
}

export const MAX_DISPLAY_DIFF_LINES = 150;

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  return text.split(/\r?\n/);
}

function fastLinearHunk(
  orig: string[],
  mod: string[],
  prefixCount: number
): { diffLines: DiffLine[]; addedLinesCount: number; removedLinesCount: number } {
  let addedLinesCount = 0;
  let removedLinesCount = 0;
  const diffLines: DiffLine[] = [];

  const commonLen = Math.min(orig.length, mod.length);
  for (let i = 0; i < commonLen; i++) {
    if (orig[i] === mod[i]) {
      diffLines.push({
        type: 'unchanged',
        text: orig[i],
        originalLineNumber: prefixCount + i + 1,
        newLineNumber: prefixCount + i + 1,
      });
    } else {
      removedLinesCount++;
      diffLines.push({
        type: 'removed',
        text: orig[i],
        originalLineNumber: prefixCount + i + 1,
      });
      addedLinesCount++;
      diffLines.push({
        type: 'added',
        text: mod[i],
        newLineNumber: prefixCount + i + 1,
      });
    }
  }

  for (let i = commonLen; i < orig.length; i++) {
    removedLinesCount++;
    diffLines.push({
      type: 'removed',
      text: orig[i],
      originalLineNumber: prefixCount + i + 1,
    });
  }

  for (let i = commonLen; i < mod.length; i++) {
    addedLinesCount++;
    diffLines.push({
      type: 'added',
      text: mod[i],
      newLineNumber: prefixCount + i + 1,
    });
  }

  return { diffLines, addedLinesCount, removedLinesCount };
}

function diffHunk(
  orig: string[],
  mod: string[],
  prefixCount: number
): { diffLines: DiffLine[]; addedLinesCount: number; removedLinesCount: number } {
  const n = orig.length;
  const m = mod.length;

  if (n === 0 && m === 0) {
    return { diffLines: [], addedLinesCount: 0, removedLinesCount: 0 };
  }

  if (n === 0) {
    const diffLines: DiffLine[] = mod.map((text, i) => ({
      type: 'added',
      text,
      newLineNumber: prefixCount + i + 1,
    }));
    return { diffLines, addedLinesCount: m, removedLinesCount: 0 };
  }

  if (m === 0) {
    const diffLines: DiffLine[] = orig.map((text, i) => ({
      type: 'removed',
      text,
      originalLineNumber: prefixCount + i + 1,
    }));
    return { diffLines, addedLinesCount: 0, removedLinesCount: n };
  }

  // shortcut: linear hunk fallback when middle hunk lines exceed 2,000, upgrade to divide-and-conquer linear-space Myers if huge hunk optimal alignment is required
  if (n + m > 2000) {
    return fastLinearHunk(orig, mod, prefixCount);
  }

  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 1);
  const trace: Int32Array[] = [];

  v[offset + 1] = 0;

  let foundD = -1;
  for (let d = 0; d <= max; d++) {
    trace.push(new Int32Array(v));

    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;

      while (x < n && y < m && orig[x] === mod[y]) {
        x++;
        y++;
      }

      v[offset + k] = x;

      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }

    if (foundD !== -1) break;
  }

  if (foundD === -1) {
    return fastLinearHunk(orig, mod, prefixCount);
  }

  // Backtrack optimal edit graph path
  let x = n;
  let y = m;
  const ops: Array<{ type: 'added' | 'removed' | 'unchanged'; origIdx?: number; modIdx?: number }> = [];

  for (let d = foundD; d > 0; d--) {
    const prevV = trace[d];
    const k = x - y;

    let prevK: number;
    if (k === -d || (k !== d && prevV[offset + k - 1] < prevV[offset + k + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    const prevX = prevV[offset + prevK];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({ type: 'unchanged', origIdx: x, modIdx: y });
    }

    if (d > 0) {
      if (x === prevX) {
        y--;
        ops.push({ type: 'added', modIdx: y });
      } else {
        x--;
        ops.push({ type: 'removed', origIdx: x });
      }
    }
  }

  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ type: 'unchanged', origIdx: x, modIdx: y });
  }

  ops.reverse();

  let addedLinesCount = 0;
  let removedLinesCount = 0;
  const diffLines: DiffLine[] = [];

  for (const op of ops) {
    if (op.type === 'unchanged') {
      diffLines.push({
        type: 'unchanged',
        text: orig[op.origIdx!],
        originalLineNumber: prefixCount + op.origIdx! + 1,
        newLineNumber: prefixCount + op.modIdx! + 1,
      });
    } else if (op.type === 'removed') {
      removedLinesCount++;
      diffLines.push({
        type: 'removed',
        text: orig[op.origIdx!],
        originalLineNumber: prefixCount + op.origIdx! + 1,
      });
    } else if (op.type === 'added') {
      addedLinesCount++;
      diffLines.push({
        type: 'added',
        text: mod[op.modIdx!],
        newLineNumber: prefixCount + op.modIdx! + 1,
      });
    }
  }

  return { diffLines, addedLinesCount, removedLinesCount };
}

/**
 * Computes a detailed summary of changes made by a transformation script.
 */
export function computeScriptDiff(
  originalText: string,
  newText: string,
  maxDisplayLines: number = MAX_DISPLAY_DIFF_LINES
): ScriptChangeSummary {
  const origLines = splitLines(originalText);
  const newLines = splitLines(newText);

  const originalLineCount = origLines.length;
  const newLineCount = newLines.length;
  const lineDelta = newLineCount - originalLineCount;
  const charDelta = newText.length - originalText.length;

  if (originalText === newText) {
    return {
      identical: true,
      originalLineCount,
      newLineCount,
      lineDelta: 0,
      charDelta: 0,
      addedLinesCount: 0,
      removedLinesCount: 0,
      diffLines: [],
      truncated: false,
    };
  }

  // 1. Trim common prefix lines
  let prefixCount = 0;
  while (
    prefixCount < origLines.length &&
    prefixCount < newLines.length &&
    origLines[prefixCount] === newLines[prefixCount]
  ) {
    prefixCount++;
  }

  // 2. Trim common suffix lines
  let suffixCount = 0;
  while (
    suffixCount < origLines.length - prefixCount &&
    suffixCount < newLines.length - prefixCount &&
    origLines[origLines.length - 1 - suffixCount] === newLines[newLines.length - 1 - suffixCount]
  ) {
    suffixCount++;
  }

  // 3. Extract middle hunks
  const middleOrig = origLines.slice(prefixCount, origLines.length - suffixCount);
  const middleNew = newLines.slice(prefixCount, newLines.length - suffixCount);

  // 4. Compute diff on middle hunk
  const hunkResult = diffHunk(middleOrig, middleNew, prefixCount);

  // 5. Cap diffLines at maxDisplayLines for UI performance
  const truncated = hunkResult.diffLines.length > maxDisplayLines;
  const diffLines = truncated
    ? hunkResult.diffLines.slice(0, maxDisplayLines)
    : hunkResult.diffLines;

  return {
    identical: false,
    originalLineCount,
    newLineCount,
    lineDelta,
    charDelta,
    addedLinesCount: hunkResult.addedLinesCount,
    removedLinesCount: hunkResult.removedLinesCount,
    diffLines,
    truncated,
  };
}
