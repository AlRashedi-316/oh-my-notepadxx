/**
 * Oh My NotepadXX — Save As & Download Pipeline
 *
 * Supports File System Access API (window.showSaveFilePicker) with
 * universal fallback to Blob + <a download> click.
 */

import { extensionOf } from './languages';

export type SaveAsFormat =
  | 'current'
  | 'plaintext'
  | 'markdown'
  | 'excalidraw'
  | 'html'
  | 'json'
  | 'mermaid'
  | 'pdf';

export interface SaveAsFormatOption {
  id: SaveAsFormat;
  label: string;
  extension: string;
  mimeType: string;
  description: string;
  accept: Record<string, string[]>;
}

export const SAVE_AS_FORMATS: readonly SaveAsFormatOption[] = [
  {
    id: 'current',
    label: 'Current / Default Format',
    extension: '',
    mimeType: 'text/plain',
    description: 'Current file format based on language/extension',
    accept: { 'text/plain': ['.txt'] },
  },
  {
    id: 'plaintext',
    label: 'Plain Text (.txt)',
    extension: 'txt',
    mimeType: 'text/plain',
    description: 'Plain Text document',
    accept: { 'text/plain': ['.txt'] },
  },
  {
    id: 'markdown',
    label: 'Markdown (.md)',
    extension: 'md',
    mimeType: 'text/markdown',
    description: 'Markdown document',
    accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.md'] },
  },
  {
    id: 'excalidraw',
    label: 'Excalidraw Whiteboard (.excalidraw)',
    extension: 'excalidraw',
    mimeType: 'application/vnd.excalidraw+json',
    description: 'Excalidraw diagram scene JSON',
    accept: {
      'application/vnd.excalidraw+json': ['.excalidraw'],
      'application/json': ['.excalidraw', '.json'],
    },
  },
  {
    id: 'html',
    label: 'HTML (.html)',
    extension: 'html',
    mimeType: 'text/html',
    description: 'HTML webpage document',
    accept: { 'text/html': ['.html', '.htm'] },
  },
  {
    id: 'json',
    label: 'JSON (.json)',
    extension: 'json',
    mimeType: 'application/json',
    description: 'JavaScript Object Notation data',
    accept: { 'application/json': ['.json'] },
  },
  {
    id: 'mermaid',
    label: 'Mermaid (.mmd)',
    extension: 'mmd',
    mimeType: 'text/vnd.mermaid',
    description: 'Mermaid diagram source',
    accept: { 'text/vnd.mermaid': ['.mmd', '.mermaid'], 'text/plain': ['.mmd'] },
  },
  {
    id: 'pdf',
    label: 'PDF Export (.pdf)',
    extension: 'pdf',
    mimeType: 'application/pdf',
    description: 'Portable Document Format',
    accept: { 'application/pdf': ['.pdf'] },
  },
] as const;

export interface SaveAsValidationResult {
  valid: boolean;
  error: string | null;
}

/**
 * Validates a candidate filename for Save As.
 *
 * Rules:
 * - Rejects empty or whitespace-only names.
 * - Rejects directory traversal ("..").
 * - Rejects path separators ("/" or "\").
 * - Rejects illegal characters (< > : " | ? *).
 * - Rejects control characters (0-31, 127).
 */
export function validateSaveAsFilename(name: string): SaveAsValidationResult {
  const trimmed = name.trim();
  if (!trimmed) {
    return { valid: false, error: 'Filename cannot be empty.' };
  }

  if (trimmed.includes('..')) {
    return { valid: false, error: 'Filename cannot contain directory traversal ("..").' };
  }

  if (/[/\\]/.test(trimmed)) {
    return { valid: false, error: 'Filename cannot contain path separators ("/" or "\\").' };
  }

  if (/[<>:"|?*]/.test(trimmed)) {
    return { valid: false, error: 'Filename cannot contain illegal characters (< > : " | ? *).' };
  }

  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      return { valid: false, error: 'Filename cannot contain control characters.' };
    }
  }

  return { valid: true, error: null };
}

/**
 * Replaces or appends the file extension on a filename while preserving its base stem.
 */
export function replaceExtension(filename: string, newExt: string): string {
  const trimmed = filename.trim();
  const cleanExt = newExt.replace(/^\.+/, '').trim();
  const ext = extensionOf(trimmed);

  if (ext) {
    const dotIndex = trimmed.lastIndexOf('.');
    const stem = trimmed.slice(0, dotIndex);
    return cleanExt ? `${stem}.${cleanExt}` : stem;
  }

  const stem = trimmed.replace(/\.+$/, '');
  return cleanExt ? `${stem || 'Untitled'}.${cleanExt}` : stem || 'Untitled';
}

/**
 * Synchronizes the filename's extension dynamically when the user switches format.
 */
export function syncFilenameExtension(
  filename: string,
  format: SaveAsFormat,
  defaultExtension: string = 'txt'
): string {
  let targetExt = defaultExtension.replace(/^\.+/, '').trim();
  if (format !== 'current') {
    const opt = SAVE_AS_FORMATS.find((f) => f.id === format);
    if (opt && opt.extension) {
      targetExt = opt.extension;
    }
  }
  return replaceExtension(filename, targetExt);
}

/**
 * Checks whether a tab is an untitled/new tab that should trigger "Save As" on first save.
 */
export function isUntitledTab(tab: {
  name: string;
  relativePath?: string;
  savedContent?: string;
  savedContentHash?: string;
}): boolean {
  if (tab.relativePath) return false;
  return /^untitled(-\d+)?(\.[a-z0-9]+)?$/i.test(tab.name.trim());
}

export interface SaveFileOptions {
  filename: string;
  format: SaveAsFormat;
  content: string;
  language: string;
  tabId?: number;
  previewContainer?: HTMLElement | null;
}

export interface SaveFileResult {
  success: boolean;
  canceled?: boolean;
  filename: string;
  error?: string;
}

/**
 * Resolves the Blob and File System Access picker options for a given format and content.
 */
export async function prepareSavePayload(
  options: SaveFileOptions
): Promise<{ blob: Blob; finalFilename: string; pickerTypes: Array<{ description: string; accept: Record<string, string[]> }> }> {
  const { filename, format, content, language, previewContainer } = options;
  const ext = extensionOf(filename) || 'txt';

  let blob: Blob;
  let finalFilename = filename;
  let pickerTypes: Array<{ description: string; accept: Record<string, string[]> }> = [];

  switch (format) {
    case 'pdf': {
      const { generatePdfBlob } = await import('./pdf');
      blob = await generatePdfBlob(
        { name: filename, language, content },
        { previewContainer: previewContainer ?? undefined }
      );
      finalFilename = filename.toLowerCase().endsWith('.pdf') ? filename : `${filename}.pdf`;
      pickerTypes = [{ description: 'PDF Document', accept: { 'application/pdf': ['.pdf'] } }];
      break;
    }

    case 'html': {
      if (language === 'html' || filename.toLowerCase().endsWith('.html')) {
        blob = new Blob([content], { type: 'text/html;charset=utf-8' });
      } else {
        const { buildExportDocument } = await import('./export');
        const rendered = buildExportDocument({ name: filename, language, content });
        blob = new Blob([rendered], { type: 'text/html;charset=utf-8' });
      }
      finalFilename = filename.toLowerCase().endsWith('.html') || filename.toLowerCase().endsWith('.htm')
        ? filename
        : `${filename}.html`;
      pickerTypes = [{ description: 'HTML Document', accept: { 'text/html': ['.html', '.htm'] } }];
      break;
    }

    case 'excalidraw': {
      finalFilename = filename.toLowerCase().endsWith('.excalidraw') ? filename : `${filename}.excalidraw`;
      blob = new Blob([content], { type: 'application/vnd.excalidraw+json;charset=utf-8' });
      pickerTypes = [
        {
          description: 'Excalidraw Whiteboard',
          accept: {
            'application/vnd.excalidraw+json': ['.excalidraw'],
            'application/json': ['.excalidraw', '.json'],
          },
        },
      ];
      break;
    }

    case 'markdown': {
      finalFilename = filename.toLowerCase().endsWith('.md') ? filename : `${filename}.md`;
      blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      pickerTypes = [
        {
          description: 'Markdown Document',
          accept: { 'text/markdown': ['.md', '.markdown'], 'text/plain': ['.md'] },
        },
      ];
      break;
    }

    case 'json': {
      finalFilename = filename.toLowerCase().endsWith('.json') ? filename : `${filename}.json`;
      blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      pickerTypes = [{ description: 'JSON Document', accept: { 'application/json': ['.json'] } }];
      break;
    }

    case 'mermaid': {
      finalFilename = filename.toLowerCase().endsWith('.mmd') ? filename : `${filename}.mmd`;
      blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      pickerTypes = [
        {
          description: 'Mermaid Diagram',
          accept: { 'text/vnd.mermaid': ['.mmd', '.mermaid'], 'text/plain': ['.mmd'] },
        },
      ];
      break;
    }

    case 'plaintext': {
      finalFilename = filename.toLowerCase().endsWith('.txt') ? filename : `${filename}.txt`;
      blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      pickerTypes = [{ description: 'Plain Text', accept: { 'text/plain': ['.txt'] } }];
      break;
    }

    case 'current':
    default: {
      if (ext === 'pdf') {
        const { generatePdfBlob } = await import('./pdf');
        blob = await generatePdfBlob(
          { name: filename, language, content },
          { previewContainer: previewContainer ?? undefined }
        );
        pickerTypes = [{ description: 'PDF Document', accept: { 'application/pdf': ['.pdf'] } }];
      } else {
        const mime = ext === 'json' ? 'application/json' : ext === 'html' ? 'text/html' : 'text/plain';
        blob = new Blob([content], { type: `${mime};charset=utf-8` });
        pickerTypes = [{ description: 'Document', accept: { [mime]: [`.${ext}`] } }];
      }
      break;
    }
  }

  return { blob, finalFilename, pickerTypes };
}

/**
 * Saves a file to disk using the File System Access API when available,
 * falling back cleanly to Blob + <a download> click.
 */
export async function saveFileToDisk(options: SaveFileOptions): Promise<SaveFileResult> {
  const { blob, finalFilename, pickerTypes } = await prepareSavePayload(options);

  // Modern Browser File System Access API
  if (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function'
  ) {
    try {
      const picker = (window as unknown as {
        showSaveFilePicker: (opts: {
          suggestedName: string;
          types: Array<{ description: string; accept: Record<string, string[]> }>;
        }) => Promise<{
          name?: string;
          createWritable: () => Promise<{
            write: (data: Blob) => Promise<void>;
            close: () => Promise<void>;
          }>;
        }>;
      }).showSaveFilePicker;

      const handle = await picker({
        suggestedName: finalFilename,
        types: pickerTypes,
      });

      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();

      return {
        success: true,
        filename: handle.name || finalFilename,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { success: false, canceled: true, filename: finalFilename };
      }
      // If permission or security error, gracefully proceed to fallback
      console.warn('[saveFileToDisk] showSaveFilePicker threw error, falling back to download:', err);
    }
  }

  // Universal Fallback: Blob + <a download>
  if (typeof document !== 'undefined') {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = finalFilename;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      link.addEventListener('click', (e) => e.preventDefault(), { once: true });
    }
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { success: true, filename: finalFilename };
  }

  return { success: true, filename: finalFilename };
}
