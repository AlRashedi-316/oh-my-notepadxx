import { describe, it, expect } from 'vitest';
import { validateTabRename } from '@/lib/tab-rename';
import type { Tab } from '@/hooks/useTabOperations';

describe('validateTabRename', () => {
  const tabs: Tab[] = [
    { id: 1, name: 'Untitled-1', content: '', language: 'plaintext' },
    { id: 2, name: 'index.ts', content: '', language: 'typescript' },
    { id: 3, name: 'styles.css', content: '', language: 'css' },
  ];

  it('rejects empty or whitespace-only filenames', () => {
    expect(validateTabRename('', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot be empty.',
    });
    expect(validateTabRename('   ', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot be empty.',
    });
    expect(validateTabRename('\t\n', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot be empty.',
    });
  });

  it('allows keeping the same filename for current tab', () => {
    expect(validateTabRename('Untitled-1', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
    expect(validateTabRename('  Untitled-1  ', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
  });

  it('allows case change for the current tab if no other tab conflicts', () => {
    expect(validateTabRename('untitled-1', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
    expect(validateTabRename('INDEX.TS', 2, tabs)).toEqual({
      valid: true,
      error: null,
    });
  });

  it('rejects directory traversal (..)', () => {
    expect(validateTabRename('..', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain directory traversal ("..").',
    });
    expect(validateTabRename('../test.txt', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain directory traversal ("..").',
    });
    expect(validateTabRename('foo..bar', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain directory traversal ("..").',
    });
  });

  it('rejects path separators (/ or \\)', () => {
    expect(validateTabRename('folder/file.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain path separators ("/" or "\\").',
    });
    expect(validateTabRename('folder\\file.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain path separators ("/" or "\\").',
    });
    expect(validateTabRename('/root.txt', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain path separators ("/" or "\\").',
    });
  });

  it('rejects illegal characters (< > : " | ? *)', () => {
    const illegalChars = ['<', '>', ':', '"', '|', '?', '*'];
    for (const char of illegalChars) {
      expect(validateTabRename(`file${char}name.ts`, 1, tabs)).toEqual({
        valid: false,
        error: 'Filename cannot contain illegal characters (< > : " | ? *).',
      });
    }
  });

  it('rejects control characters (0-31, 127)', () => {
    expect(validateTabRename('file\x00name.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain control characters.',
    });
    expect(validateTabRename('file\x1fname.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain control characters.',
    });
    expect(validateTabRename('file\x7fname.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'Filename cannot contain control characters.',
    });
  });

  it('rejects duplicate active tab names (case-insensitive) against other tabs', () => {
    // Tab 1 trying to rename to index.ts (which belongs to tab 2)
    expect(validateTabRename('index.ts', 1, tabs)).toEqual({
      valid: false,
      error: 'A tab with this name already exists.',
    });
    expect(validateTabRename('INDEX.TS', 1, tabs)).toEqual({
      valid: false,
      error: 'A tab with this name already exists.',
    });
    expect(validateTabRename('styles.CSS', 1, tabs)).toEqual({
      valid: false,
      error: 'A tab with this name already exists.',
    });
  });

  it('accepts valid new filenames', () => {
    expect(validateTabRename('new-file.py', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
    expect(validateTabRename('App.test.tsx', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
    expect(validateTabRename('document.notes', 1, tabs)).toEqual({
      valid: true,
      error: null,
    });
  });
});
