import { describe, expect, it } from 'vitest';
import { resolveDiffComparison, isBinaryContent, isBinary } from '@/lib/diff';
import type { DiffFile } from '@/lib/diff';

const files: DiffFile[] = [
  { id: 1, name: 'one.ts', language: 'typescript', content: 'new\nمرحبا 😀\n', savedContent: 'old\nمرحبا 😀\n' },
  { id: 2, name: 'two.txt', language: 'plaintext', content: 'new\nمرحبا 😀\n' },
];

/** Browser acceptance fixture handoff (QA owns the later browser harness).
 * Mount the real DiffDialog under React.StrictMode alongside the real App; seed
 * files above, retaining actual monaco.editor.getModels() file:/// references,
 * their contents and savedContentHash before opening. Do NOT mock Monaco here.
 *
 * Run these gestures with Playwright, using the dialog's accessible labels:
 *  - open, select Current file=1, Compare against=2, then Compare against=saved;
 *  - toggle Inline diff both ways, select Current file=2 (missing baseline);
 *  - select Compare against=1, close, immediately reopen; repeat ten times;
 *  - close before the first editor mount, then reopen and select both tabs;
 *  - change current source/theme while open, then close/unmount the whole fixture.
 * After every settled close (expect.poll, no sleeps), assert no models with
 * scheme notepadxx-diff remain. Assert the captured file:/// objects are still
 * the same objects, not disposed, with unchanged bytes/hash. Edit then undo in
 * the App to verify retained editor binding/undo history. Fail on page errors,
 * unhandled rejections, disposed-model diagnostics or trapped pointer events.
 *
 * This is an unexecuted fixture specification, not browser regression evidence:
 * there is no authorized integration/harness route in this six-file workstream.
 */

describe('diff comparison inputs', () => {
  it('compares actual saved bytes without mutating source or baseline', () => {
    const before = structuredClone(files);
    expect(resolveDiffComparison(files, 1, { kind: 'saved' })).toMatchObject({
      available: true, original: files[0].savedContent, modified: files[0].content, identical: false,
      originalLanguage: 'typescript', modifiedLanguage: 'typescript',
    });
    expect(files).toEqual(before);
  });

  it('recognizes equal tabs and same-file comparisons without hashes', () => {
    expect(resolveDiffComparison(files, 1, { kind: 'file', fileId: 2 })).toMatchObject({ available: true, identical: true, originalLanguage: 'plaintext' });
    expect(resolveDiffComparison(files, 1, { kind: 'file', fileId: 1 })).toMatchObject({ available: true, identical: true });
  });

  it('preserves additions, deletions, Unicode and original newline bytes', () => {
    const changes = [{ ...files[0], content: '追加\r\n😀e\u0301\r\n', savedContent: 'deleted\n' }];
    expect(resolveDiffComparison(changes, 1, { kind: 'saved' })).toMatchObject({ original: 'deleted\n', modified: '追加\r\n😀e\u0301\r\n', identical: false });
  });

  it('does not treat an empty saved file as a missing baseline', () => {
    expect(resolveDiffComparison([{ ...files[0], savedContent: '' }], 1, { kind: 'saved' })).toMatchObject({ available: true, original: '' });
  });

  it('labels unavailable baselines rather than inventing bytes', () => {
    expect(resolveDiffComparison(files, 2, { kind: 'saved' })).toMatchObject({ available: false, reason: expect.stringContaining('Saved baseline unavailable') });
  });

  it('handles closed current/comparison tabs', () => {
    expect(resolveDiffComparison(files, 99, { kind: 'saved' }).available).toBe(false);
    expect(resolveDiffComparison(files, 1, { kind: 'file', fileId: 99 }).available).toBe(false);
  });

  describe('BUG-08: Binary content detection in diff', () => {
    it('identifies plain text files and unicode as non-binary', () => {
      expect(isBinaryContent('Hello world!\nThis is a standard text file.\r\nWith some symbols: ©™✓')).toBe(false);
      expect(isBinaryContent('function main() {\n  console.log("Arabic: مرحبا, Japanese: 日本語, Emoji: 😀");\n}')).toBe(false);
      expect(isBinaryContent('')).toBe(false);
      expect(isBinary('Simple ASCII text')).toBe(false);
    });

    it('detects binary files containing null bytes anywhere in initial 8KB', () => {
      const binarySample = 'ELF' + '\0' + 'some-binary-data';
      expect(isBinaryContent(binarySample)).toBe(true);
      expect(isBinary(binarySample)).toBe(true);

      const filesWithBinary: DiffFile[] = [
        { id: 10, name: 'app.bin', language: 'plaintext', content: binarySample, savedContent: 'clean' },
      ];
      const res = resolveDiffComparison(filesWithBinary, 10, { kind: 'saved' });
      expect(res.available).toBe(false);
      if (!res.available) {
        expect(res.reason).toContain('Binary file comparison is not supported');
      }
    });

    it('detects binary files without null bytes in initial 8KB (null byte past 8KB)', () => {
      // 8,192 bytes of plain spaces followed by a null byte
      const padding = ' '.repeat(8192);
      const binaryPast8K = padding + '\0' + 'hidden-binary';
      expect(isBinaryContent(binaryPast8K)).toBe(true);

      const filesWithBinary: DiffFile[] = [
        { id: 20, name: 'large.bin', language: 'plaintext', content: 'clean', savedContent: binaryPast8K },
      ];
      const res = resolveDiffComparison(filesWithBinary, 20, { kind: 'saved' });
      expect(res.available).toBe(false);
      if (!res.available) {
        expect(res.reason).toContain('Binary file comparison is not supported');
      }
    });

    it('detects binary files without null bytes in initial 8KB via high non-printable byte distribution past 8KB', () => {
      // 8,192 bytes of text followed by 2,000 bytes of non-printable control chars
      const padding = 'A'.repeat(8192);
      const controlChars = String.fromCharCode(1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14, 15).repeat(200);
      const binarySample = padding + controlChars;
      expect(isBinaryContent(binarySample)).toBe(true);
    });

    it('detects binary files with high non-printable byte distribution within initial 8KB', () => {
      // High non-printable character ratio (>10%) without null byte
      const controlChars = String.fromCharCode(1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14, 15).repeat(50);
      expect(isBinaryContent(controlChars)).toBe(true);
    });
  });
});
