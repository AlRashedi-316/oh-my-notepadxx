// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  validateSaveAsFilename,
  replaceExtension,
  syncFilenameExtension,
  isUntitledTab,
  SAVE_AS_FORMATS,
  prepareSavePayload,
  saveFileToDisk,
} from '@/lib/save-as';
import { findShortcutConflicts } from '@/lib/shortcuts';
import { parseCommand } from '@/lib/commands';

describe('save-as library functions', () => {
  describe('SAVE_AS_FORMATS catalog', () => {
    it('contains all 8 required formats', () => {
      const ids = SAVE_AS_FORMATS.map((f) => f.id);
      expect(ids).toEqual([
        'current',
        'plaintext',
        'markdown',
        'excalidraw',
        'html',
        'json',
        'mermaid',
        'pdf',
      ]);
      expect(SAVE_AS_FORMATS).toHaveLength(8);
    });
  });

  describe('validateSaveAsFilename', () => {
    it('accepts valid filenames', () => {
      expect(validateSaveAsFilename('document.txt')).toEqual({ valid: true, error: null });
      expect(validateSaveAsFilename('notes_2026-final.md')).toEqual({ valid: true, error: null });
      expect(validateSaveAsFilename('My Whiteboard.excalidraw')).toEqual({ valid: true, error: null });
      expect(validateSaveAsFilename('data.v2.json')).toEqual({ valid: true, error: null });
    });

    it('rejects empty or whitespace-only filenames', () => {
      expect(validateSaveAsFilename('')).toEqual({
        valid: false,
        error: 'Filename cannot be empty.',
      });
      expect(validateSaveAsFilename('   ')).toEqual({
        valid: false,
        error: 'Filename cannot be empty.',
      });
    });

    it('rejects directory traversal', () => {
      expect(validateSaveAsFilename('..')).toEqual({
        valid: false,
        error: 'Filename cannot contain directory traversal ("..").',
      });
      expect(validateSaveAsFilename('my..doc.txt')).toEqual({
        valid: false,
        error: 'Filename cannot contain directory traversal ("..").',
      });
    });

    it('rejects path separators', () => {
      expect(validateSaveAsFilename('folder/file.txt')).toEqual({
        valid: false,
        error: 'Filename cannot contain path separators ("/" or "\\").',
      });
      expect(validateSaveAsFilename('folder\\file.txt')).toEqual({
        valid: false,
        error: 'Filename cannot contain path separators ("/" or "\\").',
      });
    });

    it('rejects illegal characters (< > : " | ? *)', () => {
      const illegalChars = ['<', '>', ':', '"', '|', '?', '*'];
      for (const char of illegalChars) {
        const res = validateSaveAsFilename(`file${char}test.txt`);
        expect(res.valid).toBe(false);
        expect(res.error).toBe('Filename cannot contain illegal characters (< > : " | ? *).');
      }
    });

    it('rejects control characters', () => {
      expect(validateSaveAsFilename('doc\x00name.txt')).toEqual({
        valid: false,
        error: 'Filename cannot contain control characters.',
      });
      expect(validateSaveAsFilename('doc\x1FName.txt')).toEqual({
        valid: false,
        error: 'Filename cannot contain control characters.',
      });
    });
  });

  describe('replaceExtension', () => {
    it('replaces an existing extension with a new extension', () => {
      expect(replaceExtension('example.txt', 'md')).toBe('example.md');
      expect(replaceExtension('notes.md', 'html')).toBe('notes.html');
      expect(replaceExtension('schema.json', 'excalidraw')).toBe('schema.excalidraw');
    });

    it('appends an extension when none is present', () => {
      expect(replaceExtension('Untitled-1', 'txt')).toBe('Untitled-1.txt');
      expect(replaceExtension('project_notes', 'md')).toBe('project_notes.md');
    });

    it('preserves multi-dot file stems', () => {
      expect(replaceExtension('archive.tar.gz', 'zip')).toBe('archive.tar.zip');
      expect(replaceExtension('app.test.spec.ts', 'js')).toBe('app.test.spec.js');
    });

    it('handles leading dots in the new extension cleanly', () => {
      expect(replaceExtension('sample.txt', '.pdf')).toBe('sample.pdf');
    });

    it('handles empty filename by falling back to Untitled', () => {
      expect(replaceExtension('', 'txt')).toBe('Untitled.txt');
    });
  });

  describe('syncFilenameExtension', () => {
    it('synchronizes all 8 supported formats preserving the base stem', () => {
      const stem = 'my-notes';
      const initial = `${stem}.txt`;

      expect(syncFilenameExtension(initial, 'markdown', 'txt')).toBe(`${stem}.md`);
      expect(syncFilenameExtension(initial, 'excalidraw', 'txt')).toBe(`${stem}.excalidraw`);
      expect(syncFilenameExtension(initial, 'html', 'txt')).toBe(`${stem}.html`);
      expect(syncFilenameExtension(initial, 'json', 'txt')).toBe(`${stem}.json`);
      expect(syncFilenameExtension(initial, 'mermaid', 'txt')).toBe(`${stem}.mmd`);
      expect(syncFilenameExtension(initial, 'pdf', 'txt')).toBe(`${stem}.pdf`);
      expect(syncFilenameExtension(initial, 'plaintext', 'txt')).toBe(`${stem}.txt`);
      expect(syncFilenameExtension(`${stem}.md`, 'current', 'txt')).toBe(`${stem}.txt`);
    });

    it('respects default extension when format is current', () => {
      expect(syncFilenameExtension('test.md', 'current', 'py')).toBe('test.py');
    });
  });

  describe('isUntitledTab', () => {
    it('returns true for default untitled tabs', () => {
      expect(isUntitledTab({ name: 'Untitled-1' })).toBe(true);
      expect(isUntitledTab({ name: 'Untitled-42' })).toBe(true);
      expect(isUntitledTab({ name: 'Untitled' })).toBe(true);
      expect(isUntitledTab({ name: 'Untitled.txt' })).toBe(true);
      expect(isUntitledTab({ name: 'Untitled-1.md' })).toBe(true);
    });

    it('returns false for user-named files', () => {
      expect(isUntitledTab({ name: 'index.ts' })).toBe(false);
      expect(isUntitledTab({ name: 'notes.txt' })).toBe(false);
      expect(isUntitledTab({ name: 'my-report.md' })).toBe(false);
    });

    it('returns false when tab has a workspace relativePath', () => {
      expect(isUntitledTab({ name: 'Untitled-1', relativePath: 'src/Untitled-1' })).toBe(false);
    });
  });

  describe('prepareSavePayload', () => {
    it('creates appropriate blob and filename for markdown', async () => {
      const payload = await prepareSavePayload({
        filename: 'notes.md',
        format: 'markdown',
        content: '# Hello World',
        language: 'markdown',
      });
      expect(payload.finalFilename).toBe('notes.md');
      expect(payload.blob.type).toContain('markdown');
      expect(payload.pickerTypes[0].description).toBe('Markdown Document');
    });

    it('creates appropriate blob and filename for plaintext', async () => {
      const payload = await prepareSavePayload({
        filename: 'notes.txt',
        format: 'plaintext',
        content: 'plain text content',
        language: 'plaintext',
      });
      expect(payload.finalFilename).toBe('notes.txt');
      expect(payload.blob.type).toContain('plain');
      expect(payload.pickerTypes[0].description).toBe('Plain Text');
    });

    it('creates appropriate blob and filename for json', async () => {
      const payload = await prepareSavePayload({
        filename: 'data.json',
        format: 'json',
        content: '{"key": "value"}',
        language: 'json',
      });
      expect(payload.finalFilename).toBe('data.json');
      expect(payload.blob.type).toContain('json');
      expect(payload.pickerTypes[0].description).toBe('JSON Document');
    });

    it('creates appropriate blob and filename for excalidraw', async () => {
      const payload = await prepareSavePayload({
        filename: 'diagram.excalidraw',
        format: 'excalidraw',
        content: '{"type": "excalidraw"}',
        language: 'json',
      });
      expect(payload.finalFilename).toBe('diagram.excalidraw');
      expect(payload.blob.type).toContain('excalidraw');
    });

    it('creates appropriate blob and filename for mermaid', async () => {
      const payload = await prepareSavePayload({
        filename: 'flow.mmd',
        format: 'mermaid',
        content: 'graph TD; A-->B;',
        language: 'mermaid',
      });
      expect(payload.finalFilename).toBe('flow.mmd');
      expect(payload.pickerTypes[0].description).toBe('Mermaid Diagram');
    });

    it('creates appropriate blob and filename for html', async () => {
      const payload = await prepareSavePayload({
        filename: 'page.html',
        format: 'html',
        content: '<h1>Title</h1>',
        language: 'html',
      });
      expect(payload.finalFilename).toBe('page.html');
      expect(payload.blob.type).toContain('html');
    });

    it('creates appropriate blob and filename for pdf', async () => {
      const payload = await prepareSavePayload({
        filename: 'document.pdf',
        format: 'pdf',
        content: '# PDF document title',
        language: 'markdown',
      });
      expect(payload.finalFilename).toBe('document.pdf');
      expect(payload.blob.type).toBe('application/pdf');
    });
  });

  describe('saveFileToDisk pipeline', () => {
    let originalShowSaveFilePicker: unknown;

    beforeEach(() => {
      originalShowSaveFilePicker = (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    });

    afterEach(() => {
      if (originalShowSaveFilePicker !== undefined) {
        (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = originalShowSaveFilePicker;
      } else {
        delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
      }
    });

    it('uses File System Access API when showSaveFilePicker is available', async () => {
      const mockWrite = vi.fn().mockResolvedValue(undefined);
      const mockClose = vi.fn().mockResolvedValue(undefined);
      const mockCreateWritable = vi.fn().mockResolvedValue({
        write: mockWrite,
        close: mockClose,
      });

      const mockPicker = vi.fn().mockResolvedValue({
        name: 'chosen-name.md',
        createWritable: mockCreateWritable,
      });

      (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = mockPicker;

      const result = await saveFileToDisk({
        filename: 'default.md',
        format: 'markdown',
        content: '# Heading',
        language: 'markdown',
      });

      expect(result.success).toBe(true);
      expect(result.filename).toBe('chosen-name.md');
      expect(mockPicker).toHaveBeenCalledTimes(1);
      expect(mockWrite).toHaveBeenCalledTimes(1);
      expect(mockClose).toHaveBeenCalledTimes(1);
    });

    it('handles user cancellation (AbortError) without error or fallback', async () => {
      const abortError = new Error('The user aborted a request.');
      abortError.name = 'AbortError';

      const mockPicker = vi.fn().mockRejectedValue(abortError);
      (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = mockPicker;

      const result = await saveFileToDisk({
        filename: 'default.md',
        format: 'markdown',
        content: '# Heading',
        language: 'markdown',
      });

      expect(result.success).toBe(false);
      expect(result.canceled).toBe(true);
      expect(result.filename).toBe('default.md');
    });

    it('falls back cleanly to <a download> click when showSaveFilePicker is unavailable', async () => {
      delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      const result = await saveFileToDisk({
        filename: 'fallback-file.txt',
        format: 'plaintext',
        content: 'Fallback text',
        language: 'plaintext',
      });

      expect(result.success).toBe(true);
      expect(result.filename).toBe('fallback-file.txt');
      expect(clickSpy).toHaveBeenCalledTimes(1);

      clickSpy.mockRestore();
    });
  });

  describe('Shortcuts and Commands registration', () => {
    it('has zero shortcut conflicts with Ctrl+Shift+S', () => {
      const conflicts = findShortcutConflicts();
      expect(conflicts).toEqual([]);
    });

    it('parses /saveas and /save-as command', () => {
      expect(parseCommand('/saveas')).toEqual({ kind: 'saveas' });
      expect(parseCommand('/save-as')).toEqual({ kind: 'saveas' });
      expect(parseCommand('saveas')).toEqual({ kind: 'saveas' });
      expect(parseCommand('/saveas unexpected-arg')).toEqual({
        kind: 'invalid',
        message: 'Usage: /saveas (no arguments).',
      });
    });
  });
});
