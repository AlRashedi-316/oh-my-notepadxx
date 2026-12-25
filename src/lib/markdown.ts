/**
 * Oh My NotepadXX — Markdown parsing and security sanitization engine.
 */

import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { filterPreviewResources, isExternalDocumentUrl, isLocalFragment, isRasterImageData } from './preview-policy';
import type { PreviewPolicyOptions } from './preview-policy';

/**
 * Escapes HTML characters for safe insertion inside <pre><code> blocks.
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Configure marked with GitHub Flavored Markdown (GFM)
marked.setOptions({
  gfm: true,
  breaks: true,
});

marked.use({
  renderer: {
    link(token) {
      const { href, title, tokens } = token;
      const cleanHref = href.trim();
      const sanitizedHref = cleanHref
        .split('')
        .filter((ch) => ch.charCodeAt(0) > 32)
        .join('');
      const renderedText = this.parser.parseInline(tokens || []);
      // Guard against javascript:, vbscript:, and dangerous data: URLs
      if (/^(?:javascript|vbscript|data):/i.test(sanitizedHref)) {
        return `<span>${renderedText}</span>`;
      }
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(cleanHref)}"${titleAttr} target="_blank" rel="noopener noreferrer">${renderedText}</a>`;
    },
    code(token) {
      const { text, lang } = token;
      const cleanLang = (lang || '').trim().split(/\s+/)[0].replace(/[^a-zA-Z0-9_-]/g, '');
      const langClass = cleanLang ? ` class="language-${cleanLang}"` : '';
      const dataLang = cleanLang ? ` data-lang="${cleanLang}"` : '';
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      return `<pre${lineAttr}><code${langClass}${dataLang}>${escapeHtml(text)}</code></pre>\n`;
    },
    checkbox(token) {
      return `<input type="checkbox"${token.checked ? ' checked=""' : ''} class="task-list-item-checkbox cursor-pointer mr-2"> `;
    },
    heading(token) {
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      return `<h${token.depth}${lineAttr}>${this.parser.parseInline(token.tokens)}</h${token.depth}>\n`;
    },
    paragraph(token) {
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      return `<p${lineAttr}>${this.parser.parseInline(token.tokens)}</p>\n`;
    },
    blockquote(token) {
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      return `<blockquote${lineAttr}>\n${this.parser.parse(token.tokens)}</blockquote>\n`;
    },
    listitem(token) {
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      return `<li${lineAttr}>${this.parser.parse(token.tokens)}</li>\n`;
    },
    table(token) {
      const lineAttr = (token as unknown as { sourceLine?: number }).sourceLine
        ? ` data-source-line="${(token as unknown as { sourceLine: number }).sourceLine}"`
        : '';
      let header = '';
      for (let r = 0; r < token.header.length; r++) {
        header += this.tablecell(token.header[r]);
      }
      const headRow = this.tablerow({ text: header });
      let body = '';
      for (let r = 0; r < token.rows.length; r++) {
        const row = token.rows[r];
        let rowCells = '';
        for (let i = 0; i < row.length; i++) {
          rowCells += this.tablecell(row[i]);
        }
        body += this.tablerow({ text: rowCells });
      }
      if (body) body = `<tbody>${body}</tbody>`;
      return `<table${lineAttr}>\n<thead>\n${headRow}</thead>\n${body}</table>\n`;
    },
  },
});

/**
 * Sanitizes raw HTML using DOMPurify with strict XSS protections,
 * Node fallback exists only for formatting tests, not as a browser security boundary.
 */
export function sanitizeMarkdownHtml(rawHtml: string, options: PreviewPolicyOptions = {}): string {
  if (typeof window !== 'undefined' && DOMPurify && DOMPurify.isSupported) {
    const clean = DOMPurify.sanitize(rawHtml, {
      ADD_TAGS: ['img', 'input'],
      ADD_ATTR: [
        'src',
        'alt',
        'title',
        'width',
        'height',
        'loading',
        'class',
        'target',
        'rel',
        'data-lang',
        'type',
        'checked',
        'disabled',
        'data-source-line',
      ],
      ADD_DATA_URI_TAGS: ['img'],
      FORBID_TAGS: [
        'script',
        'style',
        'iframe',
        'object',
        'embed',
        'base',
        'link',
        'meta',
        'form',
        'video',
        'audio',
        'source',
        'foreignObject',
        'animate',
        'animateMotion',
        'animateTransform',
        'set',
      ],
      FORBID_ATTR: [
        'onerror',
        'onload',
        'onclick',
        'onmouseover',
        'onfocus',
        'onblur',
        'onkeydown',
        'onkeyup',
        'style',
        'srcset',
        'ping',
      ],
    });

    const template = document.createElement('template');
    template.innerHTML = clean;
    filterPreviewResources(template.content, options);

    // Permissive for task checkboxes only; strip arbitrary input elements
    const inputs = template.content.querySelectorAll('input');
    inputs.forEach((input) => {
      if (input.getAttribute('type') !== 'checkbox') {
        input.remove();
      } else {
        input.removeAttribute('disabled');
        input.classList.add('task-list-item-checkbox', 'cursor-pointer', 'mr-2');
      }
    });

    return template.innerHTML;
  }

  // A real browser without a working sanitizer must fail closed.
  if (typeof window !== 'undefined') return escapeHtml(rawHtml);

  // Formatting-only fallback for Node tests. Browser acceptance uses actual DOMPurify.
  let sanitized = rawHtml
    // Strip <script>...</script>
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    // Strip <style>...</style>
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
    // Strip <iframe>...</iframe>
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    // Strip <object>...</object>
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    // Strip <embed...>
    .replace(/<embed\b[^>]*>/gi, '')
    // Strip <base...>
    .replace(/<base\b[^>]*>/gi, '')
    // Strip inline on* event handlers
    .replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/\son\w+\s*=\s*[^>\s]+/gi, '')
    // Strip dangerous protocol URLs
    .replace(/href\s*=\s*(['"])\s*(?:javascript|vbscript|data):[^'"]*\1/gi, 'href="#"')
    .replace(/src\s*=\s*(['"])\s*(?:javascript:|vbscript:|data:(?!image\/))[^'"]*\1/gi, 'src=""');

  // Strip arbitrary input elements in node fallback, allowing only checkboxes
  sanitized = sanitized.replace(/<input\b([^>]*)>/gi, (match, attrs) => {
    if (/type\s*=\s*(["'])?checkbox\b/i.test(attrs)) {
      return match.replace(/\bdisabled\b(=(["'])?[^"'\s]*\2)?/gi, '');
    }
    return '';
  });

  // Ensure external links have target="_blank" and rel="noopener noreferrer"
  sanitized = sanitized.replace(/<a\b([^>]*)>/gi, (_, attrs) => {
    let updated = attrs;
    if (!/\btarget\s*=/i.test(updated)) {
      updated += ' target="_blank"';
    }
    if (!/\brel\s*=/i.test(updated)) {
      updated += ' rel="noopener noreferrer"';
    }
    return `<a${updated}>`;
  });

  sanitized = sanitized.replace(/\s(?:srcset|ping|style)\s*=\s*(["']).*?\1/gi, '');
  sanitized = sanitized.replace(/\s(src|href|xlink:href)\s*=\s*(["'])(.*?)\2/gi, (_match, name: string, quote: string, value: string) => {
    const allowed = (name.toLowerCase() !== 'src' && isLocalFragment(value)) || (name.toLowerCase() === 'src' && isRasterImageData(value)) ||
      (options.allowExternalResources && isExternalDocumentUrl(value));
    return allowed ? ` ${name}=${quote}${value}${quote}` : '';
  });

  return sanitized;
}

/**
 * Parses markdown to secure, sanitized HTML string.
 */
export function renderMarkdown(markdown: string, options: PreviewPolicyOptions = {}): string {
  if (!markdown || !markdown.trim()) {
    return '';
  }

  let rawHtml: string;
  if (options.sourceLines) {
    const tokens = marked.lexer(markdown);
    let currentLine = 1;
    for (const token of tokens) {
      (token as unknown as { sourceLine?: number }).sourceLine = currentLine;
      if (token.type === 'list' && Array.isArray((token as unknown as { items?: { raw: string; sourceLine?: number }[] }).items)) {
        let itemLine = currentLine;
        for (const item of (token as unknown as { items: { raw: string; sourceLine?: number }[] }).items) {
          item.sourceLine = itemLine;
          const itemBreaks = (item.raw.match(/\n/g) || []).length;
          itemLine += itemBreaks;
        }
      }
      const breaks = (token.raw.match(/\n/g) || []).length;
      currentLine += breaks;
    }
    rawHtml = marked.parser(tokens);
  } else {
    rawHtml = marked.parse(markdown, { async: false }) as string;
  }

  return sanitizeMarkdownHtml(rawHtml, options);
}
