import { describe, it, expect } from 'vitest';
import { validateFileName } from '@/components/new-file-dialog-helpers';

describe('NewFileDialog filename validation', () => {
  it('allows valid filenames', () => {
    expect(validateFileName('index.html')).toBeNull();
    expect(validateFileName('app.component.ts')).toBeNull();
    expect(validateFileName('main.py')).toBeNull();
    expect(validateFileName('README.md')).toBeNull();
    expect(validateFileName('My_Document-1.txt')).toBeNull();
    expect(validateFileName('')).toBeNull(); // defaults to Untitled
    expect(validateFileName('   ')).toBeNull();
  });

  it('rejects filenames containing directory traversal (..)', () => {
    expect(validateFileName('..')).toContain('directory traversal');
    expect(validateFileName('../secret.txt')).toContain('directory traversal');
    expect(validateFileName('folder/../file.txt')).toContain('directory traversal');
    expect(validateFileName('file..txt')).toContain('directory traversal');
  });

  it('rejects filenames containing path separators (/ or \\)', () => {
    expect(validateFileName('folder/file.txt')).toContain('path separators');
    expect(validateFileName('folder\\file.txt')).toContain('path separators');
    expect(validateFileName('/root.txt')).toContain('path separators');
    expect(validateFileName('C:\\file.txt')).toContain('path separators');
  });

  it('rejects filenames containing illegal characters (< > : " | ? *)', () => {
    expect(validateFileName('file<name>.txt')).toContain('illegal characters');
    expect(validateFileName('file>name.txt')).toContain('illegal characters');
    expect(validateFileName('file:name.txt')).toContain('illegal characters');
    expect(validateFileName('file"name.txt')).toContain('illegal characters');
    expect(validateFileName('file|name.txt')).toContain('illegal characters');
    expect(validateFileName('file?name.txt')).toContain('illegal characters');
    expect(validateFileName('file*name.txt')).toContain('illegal characters');
  });

  it('rejects filenames containing control characters', () => {
    expect(validateFileName('file\x00name.txt')).toContain('control characters');
    expect(validateFileName('file\x1fname.txt')).toContain('control characters');
    expect(validateFileName('file\x7fname.txt')).toContain('control characters');
  });
});
