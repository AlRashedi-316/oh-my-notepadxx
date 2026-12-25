/**
 * Oh My NotepadXX — Canonical Document Kind and Classification
 * Single source of truth for document categorization across preview, export, and editing.
 */

import { detectLanguage } from './languages';

export type DocumentKind = 'markdown' | 'html' | 'mermaid' | 'code' | 'plaintext';

export const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx']);
export const HTML_EXTENSIONS = new Set(['html', 'htm', 'xhtml']);
export const MERMAID_EXTENSIONS = new Set(['mermaid', 'mmd']);
export const PLAINTEXT_EXTENSIONS = new Set(['txt', 'text', 'log']);

const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'tiff', 'svgz',
  'pdf', 'zip', 'tar', 'gz', '7z', 'rar', 'bz2', 'xz',
  'exe', 'dll', 'so', 'dylib', 'bin', 'iso', 'dmg',
  'mp3', 'mp4', 'wav', 'ogg', 'webm', 'avi', 'mov', 'flv',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
]);

const ADDITIONAL_CODE_EXTENSIONS = new Set([
  'scss', 'sass', 'less', 'toml', 'ini', 'lua', 'swift', 'kt', 'kts',
  'scala', 'r', 'dart', 'graphql', 'gql', 'proto', 'diff', 'patch',
]);

/**
 * Extracts a normalized, lower-case extension without the dot.
 * Returns empty string for files without an extension, leading dot files (.env),
 * trailing dots (file.), or path-embedded dots.
 */
export function extractFileExtension(filename?: string): string {
  if (!filename) return '';
  const trimmed = filename.trim();
  const basename = trimmed.split(/[/\\]/).pop() ?? '';
  const dot = basename.lastIndexOf('.');
  if (dot <= 0 || dot === basename.length - 1) return '';
  const ext = basename.slice(dot + 1).toLowerCase();
  return /^[a-z0-9_+-]+$/.test(ext) ? ext : '';
}

/**
 * Checks if a document is a Markdown document by language ID or filename extension.
 */
export function isMarkdownDocument(filename?: string, languageId?: string): boolean {
  const lang = languageId?.trim().toLowerCase();
  if (lang === 'markdown' || lang === 'md') return true;
  const ext = extractFileExtension(filename);
  return MARKDOWN_EXTENSIONS.has(ext);
}

/**
 * Checks if a document is an HTML document by language ID or filename extension.
 */
export function isHtmlDocument(filename?: string, languageId?: string): boolean {
  const lang = languageId?.trim().toLowerCase();
  if (lang === 'html' || lang === 'htm' || lang === 'xhtml') return true;
  const ext = extractFileExtension(filename);
  return HTML_EXTENSIONS.has(ext);
}

/**
 * Checks if a document is a Mermaid document by language ID or filename extension.
 */
export function isMermaidDocument(filename?: string, languageId?: string): boolean {
  const lang = languageId?.trim().toLowerCase();
  if (lang === 'mermaid') return true;
  const ext = extractFileExtension(filename);
  return MERMAID_EXTENSIONS.has(ext);
}

/**
 * Checks if a document can be rendered in the Live Preview pane (Markdown, HTML, or Mermaid).
 */
export function isPreviewableDocument(filename?: string, languageId?: string): boolean {
  return (
    isMarkdownDocument(filename, languageId) ||
    isHtmlDocument(filename, languageId) ||
    isMermaidDocument(filename, languageId)
  );
}

/**
 * Checks if a document can be exported via the document export engine (HTML/PDF export).
 * Whiteboards and raw binary files are excluded.
 */
export function isExportableDocument(filename?: string, languageId?: string): boolean {
  const lang = languageId?.trim().toLowerCase();
  if (lang === 'excalidraw' || lang === 'binary') return false;
  const ext = extractFileExtension(filename);
  if (ext === 'excalidraw' || ext === 'excalidrawlib') return false;
  if (BINARY_EXTENSIONS.has(ext)) return false;
  return true;
}

/**
 * Determines the canonical DocumentKind for a file given its name and optional language ID.
 */
export function getDocumentKind(filename?: string, languageId?: string): DocumentKind {
  if (isMarkdownDocument(filename, languageId)) return 'markdown';
  if (isHtmlDocument(filename, languageId)) return 'html';
  if (isMermaidDocument(filename, languageId)) return 'mermaid';

  const lang = languageId?.trim().toLowerCase();
  const ext = extractFileExtension(filename);

  // If languageId is explicitly provided and not plaintext
  if (lang && !['plaintext', 'text', 'txt'].includes(lang)) {
    return 'code';
  }

  // Check filename extension for recognized code formats
  if (ext) {
    if (PLAINTEXT_EXTENSIONS.has(ext)) {
      return 'plaintext';
    }
    const detected = detectLanguage(filename ?? '');
    if (detected && detected !== 'plaintext' && detected !== 'markdown' && detected !== 'html' && detected !== 'mermaid') {
      return 'code';
    }
    if (ADDITIONAL_CODE_EXTENSIONS.has(ext)) {
      return 'code';
    }
  }

  return 'plaintext';
}
