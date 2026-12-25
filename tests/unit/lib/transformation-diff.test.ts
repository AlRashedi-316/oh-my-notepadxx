import { describe, expect, it } from 'vitest';
import {
  computeScriptDiff,
  MAX_DISPLAY_DIFF_LINES,
} from '@/lib/transformation-diff';

describe('computeScriptDiff', () => {
  it('returns identical summary when text is unmodified', () => {
    const text = 'line 1\nline 2\nline 3';
    const result = computeScriptDiff(text, text);

    expect(result).toEqual({
      identical: true,
      originalLineCount: 3,
      newLineCount: 3,
      lineDelta: 0,
      charDelta: 0,
      addedLinesCount: 0,
      removedLinesCount: 0,
      diffLines: [],
      truncated: false,
    });
  });

  it('handles empty strings correctly', () => {
    const emptyResult = computeScriptDiff('', '');
    expect(emptyResult).toEqual({
      identical: true,
      originalLineCount: 0,
      newLineCount: 0,
      lineDelta: 0,
      charDelta: 0,
      addedLinesCount: 0,
      removedLinesCount: 0,
      diffLines: [],
      truncated: false,
    });

    // Empty to non-empty
    const emptyToText = computeScriptDiff('', 'first line\nsecond line');
    expect(emptyToText.identical).toBe(false);
    expect(emptyToText.originalLineCount).toBe(0);
    expect(emptyToText.newLineCount).toBe(2);
    expect(emptyToText.lineDelta).toBe(2);
    expect(emptyToText.charDelta).toBe('first line\nsecond line'.length);
    expect(emptyToText.addedLinesCount).toBe(2);
    expect(emptyToText.removedLinesCount).toBe(0);
    expect(emptyToText.diffLines).toEqual([
      { type: 'added', text: 'first line', newLineNumber: 1 },
      { type: 'added', text: 'second line', newLineNumber: 2 },
    ]);

    // Non-empty to empty
    const textToEmpty = computeScriptDiff('foo\nbar', '');
    expect(textToEmpty.identical).toBe(false);
    expect(textToEmpty.originalLineCount).toBe(2);
    expect(textToEmpty.newLineCount).toBe(0);
    expect(textToEmpty.lineDelta).toBe(-2);
    expect(textToEmpty.addedLinesCount).toBe(0);
    expect(textToEmpty.removedLinesCount).toBe(2);
    expect(textToEmpty.diffLines).toEqual([
      { type: 'removed', text: 'foo', originalLineNumber: 1 },
      { type: 'removed', text: 'bar', originalLineNumber: 2 },
    ]);
  });

  it('handles single-line changes', () => {
    const result = computeScriptDiff('hello', 'world');
    expect(result.identical).toBe(false);
    expect(result.originalLineCount).toBe(1);
    expect(result.newLineCount).toBe(1);
    expect(result.lineDelta).toBe(0);
    expect(result.charDelta).toBe(0);
    expect(result.addedLinesCount).toBe(1);
    expect(result.removedLinesCount).toBe(1);
    expect(result.diffLines).toEqual([
      { type: 'removed', text: 'hello', originalLineNumber: 1 },
      { type: 'added', text: 'world', newLineNumber: 1 },
    ]);
  });

  it('handles line additions at end and middle', () => {
    // Add lines at end
    const orig = 'alpha\nbravo';
    const withEndAdditions = 'alpha\nbravo\ncharlie\ndelta';
    const endResult = computeScriptDiff(orig, withEndAdditions);

    expect(endResult.identical).toBe(false);
    expect(endResult.originalLineCount).toBe(2);
    expect(endResult.newLineCount).toBe(4);
    expect(endResult.lineDelta).toBe(2);
    expect(endResult.addedLinesCount).toBe(2);
    expect(endResult.removedLinesCount).toBe(0);
    expect(endResult.diffLines).toEqual([
      { type: 'added', text: 'charlie', newLineNumber: 3 },
      { type: 'added', text: 'delta', newLineNumber: 4 },
    ]);

    // Add lines in middle
    const withMiddleAdditions = 'alpha\ninserted-1\ninserted-2\nbravo';
    const middleResult = computeScriptDiff(orig, withMiddleAdditions);

    expect(middleResult.identical).toBe(false);
    expect(middleResult.originalLineCount).toBe(2);
    expect(middleResult.newLineCount).toBe(4);
    expect(middleResult.lineDelta).toBe(2);
    expect(middleResult.addedLinesCount).toBe(2);
    expect(middleResult.removedLinesCount).toBe(0);
    expect(middleResult.diffLines).toEqual([
      { type: 'added', text: 'inserted-1', newLineNumber: 2 },
      { type: 'added', text: 'inserted-2', newLineNumber: 3 },
    ]);
  });

  it('handles line removals from beginning, middle, and end', () => {
    const base = 'line1\nline2\nline3\nline4\nline5';

    // Remove middle lines
    const removedMiddle = 'line1\nline5';
    const midResult = computeScriptDiff(base, removedMiddle);
    expect(midResult.originalLineCount).toBe(5);
    expect(midResult.newLineCount).toBe(2);
    expect(midResult.lineDelta).toBe(-3);
    expect(midResult.addedLinesCount).toBe(0);
    expect(midResult.removedLinesCount).toBe(3);
    expect(midResult.diffLines).toEqual([
      { type: 'removed', text: 'line2', originalLineNumber: 2 },
      { type: 'removed', text: 'line3', originalLineNumber: 3 },
      { type: 'removed', text: 'line4', originalLineNumber: 4 },
    ]);

    // Remove end lines
    const removedEnd = 'line1\nline2';
    const endResult = computeScriptDiff(base, removedEnd);
    expect(endResult.lineDelta).toBe(-3);
    expect(endResult.removedLinesCount).toBe(3);
    expect(endResult.diffLines).toEqual([
      { type: 'removed', text: 'line3', originalLineNumber: 3 },
      { type: 'removed', text: 'line4', originalLineNumber: 4 },
      { type: 'removed', text: 'line5', originalLineNumber: 5 },
    ]);
  });

  it('handles uppercase text transformation', () => {
    const orig = 'apple\nbanana\ncherry';
    const upper = 'APPLE\nBANANA\nCHERRY';
    const result = computeScriptDiff(orig, upper);

    expect(result.identical).toBe(false);
    expect(result.lineDelta).toBe(0);
    expect(result.charDelta).toBe(0);
    expect(result.addedLinesCount).toBe(3);
    expect(result.removedLinesCount).toBe(3);
    expect(result.diffLines.length).toBe(6);
  });

  it('handles line sorting transformation', () => {
    const unsorted = 'cherry\napple\nbanana';
    const sorted = 'apple\nbanana\ncherry';
    const result = computeScriptDiff(unsorted, sorted);

    expect(result.identical).toBe(false);
    expect(result.lineDelta).toBe(0);
    expect(result.addedLinesCount).toBeGreaterThan(0);
    expect(result.removedLinesCount).toBeGreaterThan(0);
    expect(result.diffLines.some((d) => d.type === 'added' && d.text === 'cherry')).toBe(true);
  });

  it('caps diffLines at 150 and sets truncated to true for large edits', () => {
    const origLines: string[] = [];
    const newLines: string[] = [];

    for (let i = 0; i < 300; i++) {
      origLines.push(`original line ${i}`);
      newLines.push(`transformed line ${i}`);
    }

    const result = computeScriptDiff(origLines.join('\n'), newLines.join('\n'));

    expect(result.identical).toBe(false);
    expect(result.truncated).toBe(true);
    expect(result.diffLines.length).toBe(MAX_DISPLAY_DIFF_LINES);
    expect(result.removedLinesCount).toBe(300);
    expect(result.addedLinesCount).toBe(300);
  });

  it('supports CRLF newlines without corruption', () => {
    const orig = 'item1\r\nitem2\r\nitem3';
    const modified = 'item1\r\nitem2_changed\r\nitem3';
    const result = computeScriptDiff(orig, modified);

    expect(result.identical).toBe(false);
    expect(result.addedLinesCount).toBe(1);
    expect(result.removedLinesCount).toBe(1);
    expect(result.diffLines).toEqual([
      { type: 'removed', text: 'item2', originalLineNumber: 2 },
      { type: 'added', text: 'item2_changed', newLineNumber: 2 },
    ]);
  });
});
