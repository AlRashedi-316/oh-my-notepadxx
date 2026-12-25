import { isHtmlDocument, isMarkdownDocument } from './document-kind';
import { escapeHtml, renderMarkdown, sanitizeMarkdownHtml } from './markdown';
import { prepareSvgForExport } from './mermaid-export';

export interface ExportSource {
  name: string;
  language: string;
  content: string;
}

/** Monaco tokenize() offsets are UTF-16 positions within each line. */
export interface ExportToken {
  offset: number;
  type: string;
}

export interface MarkdownExportSnapshot {
  /** Exact source bytes used to render html. Stale snapshots are ignored. */
  content: string;
  /** Preview HTML, including rendered SVG; always sanitized again on export. */
  html: string;
  errors?: readonly string[];
}

/** A color only, never a CSS declaration, URL, variable or arbitrary stylesheet. */
export function exportCodeColor(value: string): string | undefined {
  const color = value.trim();
  if (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(color) ||
      /^rgba?\(\s*[\d.]+%?(?:\s*[, /]\s*|\s+)[\d.]+%?(?:\s*[, /]\s*|\s+)[\d.]+%?(?:\s*[,/]\s*[\d.]+%?)?\s*\)$/i.test(color)) return color;
  return undefined;
}

/** Monaco colorizeElement uses NBSP/tab expansion and appends a <br> per line.
 * Compare display-equivalent code, including whitespace, before copying colors.
 */
export function isMatchingHighlightedCode(source: string, renderedTextWithBreaks: string): boolean {
  const expand = (text: string) => text.replace(/\r\n?|\u00a0/g, (value) => value === '\u00a0' ? ' ' : '\n').split('\n').map((line) => {
    let column = 0;
    return Array.from(line, (char) => {
      if (char === '\t') {
        const spaces = 4 - (column % 4);
        column += spaces;
        return ' '.repeat(spaces);
      }
      column += char.length;
      return char;
    }).join('');
  }).join('\n');
  const rendered = renderedTextWithBreaks.endsWith('\n') ? renderedTextWithBreaks.slice(0, -1) : renderedTextWithBreaks;
  return expand(source) === expand(rendered);
}

/** Normalize browser-computed absolute SVG fragment URLs back to export-local
 * references. Never copy remote paint/marker/filter resources into the export.
 */
export function exportSvgPresentationValue(value: string, documentUrl: string): string | undefined {
  const trimmed = value.trim();
  if (/[\\]|\/\*|@/u.test(trimmed)) return undefined;
  if (!/url\s*\(/i.test(trimmed)) return trimmed || undefined;
  const match = trimmed.match(/^url\(\s*(?:"([^"]*)"|'([^']*)'|([^\s)]+))\s*\)$/i);
  if (!match) return undefined;
  const resource = match[1] ?? match[2] ?? match[3];
  try {
    const base = new URL(documentUrl);
    const url = new URL(resource, base);
    if (!/^#[\w:.-]+$/.test(url.hash)) return undefined;
    base.hash = '';
    const fragment = url.hash;
    url.hash = '';
    return url.href === base.href ? `url(${fragment})` : undefined;
  } catch { return undefined; }
}

export interface ExportOptions {
  allowExternalResources?: boolean;
  renderedMarkdown?: MarkdownExportSnapshot;
  codeTokens?: readonly (readonly ExportToken[])[];
}

const EXPORT_STYLES = `
*{box-sizing:border-box}body{margin:0;background:#fff;color:#1f2937;font:1rem/1.6 system-ui,sans-serif}
main{max-width:60rem;margin:auto;padding:2rem}h1,h2,h3,h4{line-height:1.25;break-after:avoid}
h1{border-bottom:0.0625rem solid #d1d5db;padding-bottom:0.3rem}a{color:#1d4ed8}
pre,code{font-family:ui-monospace,Consolas,monospace}pre{padding:1rem;background:#f3f4f6;border:0.0625rem solid #d1d5db;border-radius:0.375rem;white-space:pre-wrap;overflow-wrap:anywhere;tab-size:4}
:not(pre)>code{background:#f3f4f6;padding:0.15rem 0.3rem}blockquote{margin-left:0;padding-left:1rem;border-left:0.25rem solid #d1d5db}
table{width:100%;border-collapse:collapse;overflow-wrap:anywhere}th,td{border:0.0625rem solid #9ca3af;padding:0.5rem;text-align:left}thead{display:table-header-group}tr{break-inside:avoid}
img,svg{max-width:100%;height:auto}svg{overflow:visible}.mermaid-container{break-inside:avoid;padding:0.75rem}.mermaid-toolbar{display:none!important}.export-title{font-size:0.75rem;color:#6b7280;margin-bottom:1.5rem}
.token-keyword{color:#7c3aed}.token-string{color:#a31515}.token-comment{color:#386b2b}.token-number{color:#075985}.token-type{color:#795e26}
@page{margin:3.75rem}@media print{body{print-color-adjust:exact;-webkit-print-color-adjust:exact}main{max-width:none;padding:0}pre{box-decoration-break:clone}a{text-decoration:none}}
`;

function tokenClass(type: string): string {
  const part = type.split('.')[0];
  return ['keyword', 'string', 'comment', 'number', 'type'].includes(part) ? `token-${part}` : '';
}

/** Invalid/missing tokenizer output falls back to escaped plain text, never markup. */
export function renderExportCode(content: string, tokens?: ExportOptions['codeTokens']): string {
  const lines = content.split(/(\r\n|\n|\r)/);
  let lineIndex = 0;
  const html = lines.map((line, index) => {
    if (index % 2) return line;
    const row = tokens?.[lineIndex++];
    if (!row?.length || row[0].offset !== 0 || row.some((token, i) =>
      !Number.isInteger(token.offset) || token.offset < 0 || token.offset > line.length || (i > 0 && token.offset <= row[i - 1].offset),
    )) return escapeHtml(line);
    return row.map((token, i) => {
      const text = escapeHtml(line.slice(token.offset, row[i + 1]?.offset ?? line.length));
      const className = tokenClass(token.type);
      return className ? `<span class="${className}">${text}</span>` : text;
    }).join('');
  }).join('');
  return `<pre><code>${html}</code></pre>`;
}

export function exportKind(source: ExportSource): 'markdown' | 'html' | 'code' {
  if (isMarkdownDocument(source.name, source.language)) return 'markdown';
  if (isHtmlDocument(source.name, source.language)) return 'html';
  return 'code';
}

/** Capture only an already-rendered Markdown preview for these exact source bytes.
 * Convert computed SVG presentation to attributes so export needs no app CSS/fonts.
 * The resulting snapshot is still untrusted input to buildExportDocument().
 */
export function captureMarkdownExportSnapshot(content: string, preview: HTMLElement): MarkdownExportSnapshot {
  if (!preview.isConnected) throw new Error('The completed Markdown preview is no longer mounted. Reopen the preview before exporting diagrams.');
  // Existing onMountContainer provides the outer preview, including consent UI.
  const body = preview.matches('.markdown-body') ? preview : preview.querySelector<HTMLElement>('.markdown-body') ?? preview;
  const clone = body.cloneNode(true) as HTMLElement;
  const originalSvgRoots = body.querySelectorAll<SVGElement>('.mermaid-container svg:not(.mermaid-toolbar svg), svg:not(.mermaid-toolbar svg)');
  const clonedSvgRoots = clone.querySelectorAll<SVGElement>('.mermaid-container svg:not(.mermaid-toolbar svg), svg:not(.mermaid-toolbar svg)');
  originalSvgRoots.forEach((svgEl, rootIdx) => {
    const targetRoot = clonedSvgRoots[rootIdx];
    if (!targetRoot) return;
    const rect = typeof svgEl.getBoundingClientRect === 'function' ? svgEl.getBoundingClientRect() : { width: 0, height: 0 };
    let boxW = (svgEl as SVGSVGElement).viewBox?.baseVal?.width || 0;
    let boxH = (svgEl as SVGSVGElement).viewBox?.baseVal?.height || 0;
    if (!boxW || !boxH) {
      const vb = svgEl.getAttribute('viewBox');
      if (vb) {
        const parts = vb.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && !isNaN(parts[2]) && !isNaN(parts[3])) {
          boxW = parts[2];
          boxH = parts[3];
        }
      }
    }
    const w = Math.max(Math.round(boxW || rect.width || 600), 100);
    const h = Math.max(Math.round(boxH || rect.height || 400), 100);
    targetRoot.setAttribute('width', String(w));
    targetRoot.setAttribute('height', String(h));
    if (!targetRoot.getAttribute('viewBox')) {
      targetRoot.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
  });
  const originalSvg = body.querySelectorAll('svg, svg *');
  const clonedSvg = clone.querySelectorAll('svg, svg *');
  const properties = ['color', 'fill', 'fill-opacity', 'stroke', 'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'lighting-color', 'opacity', 'font-size', 'font-family', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'marker-start', 'marker-mid', 'marker-end', 'clip-path', 'mask', 'filter'];
  originalSvg.forEach((element, index) => {
    const target = clonedSvg[index];
    if (!target) return;
    const tag = element.tagName?.toLowerCase() || '';
    if (['defs', 'style', 'title', 'desc', 'metadata'].includes(tag)) return;
    const style = preview.ownerDocument.defaultView!.getComputedStyle(element);
    properties.forEach((property) => {
      if ((tag === 'svg' || tag === 'g') && (property === 'fill' || property === 'stroke') && !element.hasAttribute(property)) {
        return;
      }
      const value = exportSvgPresentationValue(style.getPropertyValue(property), preview.ownerDocument.URL);
      if (value === 'none' && /^(?:marker-|clip-path|mask|filter)/.test(property)) target.removeAttribute(property);
      else if (value !== undefined) target.setAttribute(property, value);
    });
  });
  const sourceSpans = body.querySelectorAll('pre code span');
  const copiedSpans = clone.querySelectorAll('pre code span');
  sourceSpans.forEach((span, index) => {
    const color = exportCodeColor(preview.ownerDocument.defaultView!.getComputedStyle(span).color);
    if (color) copiedSpans[index]?.setAttribute('data-export-color', color);
  });
  const sourceBlocks = body.querySelectorAll('pre, .mermaid-container');
  const copiedBlocks = clone.querySelectorAll('pre, .mermaid-container');
  sourceBlocks.forEach((block, index) => {
    let node: Element | null = block;
    while (node) {
      const color = exportCodeColor(preview.ownerDocument.defaultView!.getComputedStyle(node).backgroundColor);
      if (color && !/^rgba\([^)]*,\s*0\s*\)$/i.test(color) && !/\/\s*0(?:%|\.0+)?\s*\)$/.test(color)) {
        copiedBlocks[index]?.setAttribute('data-export-background', color);
        break;
      }
      node = node.parentElement;
    }
  });
  return { content, html: clone.innerHTML };
}

/** Source Markdown is rebuilt under EXPORT consent, not preview consent. Only
 * local renderer substitutions at the same source-tree positions are retained.
 * This deliberately requires a browser DOM; Node tests get safe source formatting.
 */
export function mergeMarkdownExportHtml(content: string, snapshot: MarkdownExportSnapshot | undefined, allowExternalResources = false): string {
  const base = renderMarkdown(content, { allowExternalResources });
  if (!snapshot || snapshot.content !== content || typeof document === 'undefined') return base;
  const output = document.createElement('template');
  output.innerHTML = base;
  const rendered = document.createElement('template');
  rendered.innerHTML = sanitizeMarkdownHtml(snapshot.html); // rendered substitutions stay local
  output.content.querySelectorAll('pre > code').forEach((code) => {
    const pre = code.parentElement!;
    const path: number[] = [];
    let node: Element = pre;
    while (node.parentNode !== output.content) {
      const parent = node.parentElement;
      if (!parent) return;
      path.unshift(Array.from(parent.children).indexOf(node));
      node = parent;
    }
    path.unshift(Array.from(output.content.children).indexOf(node));
    let candidate: Element | undefined;
    let parent: ParentNode = rendered.content;
    for (const index of path) {
      candidate = parent.children[index];
      if (!candidate) return;
      parent = candidate;
    }
    if (!candidate) return;
    if (code.classList.contains('language-mermaid')) {
      if (candidate.matches('.mermaid-container[data-testid="mermaid-diagram"]') && candidate.querySelector('svg')) {
        const diagramClone = candidate.cloneNode(true) as HTMLElement;
        diagramClone.querySelectorAll('.mermaid-toolbar').forEach((t) => t.remove());
        pre.replaceWith(diagramClone);
      }
    } else {
      const highlighted = candidate.localName === 'pre' ? candidate.querySelector('code') : null;
      if (!highlighted) return;
      const readable = highlighted.cloneNode(true) as Element;
      readable.querySelectorAll('br').forEach((br) => br.replaceWith(document.createTextNode('\n')));
      // No obsolete/unrelated code may replace source, even if token classes match.
      if (isMatchingHighlightedCode(code.textContent || '', readable.textContent || '')) {
        code.innerHTML = highlighted.innerHTML;
        const background = candidate.getAttribute('data-export-background');
        if (background) pre.setAttribute('data-export-background', background);
      }
    }
  });
  const clean = sanitizeMarkdownHtml(output.innerHTML, { allowExternalResources });
  output.innerHTML = clean;
  output.content.querySelectorAll('pre code span[data-export-color]').forEach((span) => {
    const color = exportCodeColor(span.getAttribute('data-export-color') || '');
    span.removeAttribute('data-export-color');
    // Only this validated color declaration is authored AFTER DOMPurify.
    if (color) span.setAttribute('style', `color:${color}`);
  });
  output.content.querySelectorAll('pre[data-export-background], .mermaid-container[data-export-background]').forEach((block) => {
    const background = exportCodeColor(block.getAttribute('data-export-background') || '');
    block.removeAttribute('data-export-background');
    if (background) block.setAttribute('style', `background-color:${background}`);
  });
  return output.innerHTML;
}

/** Generates UTF-8 HTML, not a PDF. Browser DOMPurify is the security boundary;
 * Node formatting tests do not prove browser sanitization/network acceptance.
 * HTML export is a static sanitized document: user scripts/styles are not retained.
 */
export function buildExportDocument(source: ExportSource, options: ExportOptions = {}): string {
  const kind = exportKind(source);
  const policy = { allowExternalResources: options.allowExternalResources === true };
  let body: string;
  if (kind === 'markdown') {
    const snapshot = options.renderedMarkdown;
    body = mergeMarkdownExportHtml(source.content, snapshot, policy.allowExternalResources);
    if (snapshot?.content === source.content && snapshot.errors?.length) {
      body += `<aside><h2>Rendering warnings</h2><ul>${snapshot.errors.map((error) => `<li>${escapeHtml(error)}</li>`).join('')}</ul></aside>`;
    }
  } else if (kind === 'html') {
    body = sanitizeMarkdownHtml(source.content, policy);
  } else {
    body = renderExportCode(source.content, options.codeTokens);
  }
  // No scripts, fonts, connections, frames or disk-relative assets even on opt-in.
  const images = policy.allowExternalResources ? 'data: https: http:' : 'data:';
  const csp = `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src ${images}; font-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}"><meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(source.name)}</title><style>${EXPORT_STYLES}</style></head><body><main><div class="export-title">${escapeHtml(source.name)}</div>${body}</main></body></html>`;
}

export function exportHtmlFilename(name: string): string {
  const basename = name.split(/[\\/]/).pop() || 'Untitled';
  const safe = Array.from(basename, (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || /[:*?"<>|]/.test(char) ? '_' : char).join('');
  return `${safe}.export.html`;
}

/**
 * Print the rendered document using the browser's native print engine.
 * Renders full markdown, SVGs, and inlined styles to print/PDF.
 */
export function printRenderedDocument(html: string): void {
  if (typeof document === 'undefined') return;
  const iframe = document.createElement('iframe');
  iframe.setAttribute(
    'style',
    'position:fixed;left:-625rem;top:0;width:49.625rem;height:70.1875rem;border:0;opacity:0;pointer-events:none;'
  );
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc) {
    iframe.remove();
    return;
  }

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    iframe.remove();
  };

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.addEventListener('afterprint', cleanup, { once: true });
        win.focus();
        win.print();
      }
    } catch (e) {
      console.warn('Document print failed:', e);
    } finally {
      setTimeout(cleanup, 60000);
    }
  };

  iframe.addEventListener('load', () => {
    setTimeout(triggerPrint, 150);
  }, { once: true });

  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(triggerPrint, 500);
}

/**
 * Serializes a live rendered document preview element to a standalone SVG string.
 */
export function buildDocumentSvg(previewElement: HTMLElement, isDark: boolean = false): { source: string; width: number; height: number } {
  const body = previewElement.matches('.markdown-body')
    ? previewElement
    : previewElement.querySelector<HTMLElement>('.markdown-body') ?? previewElement;

  const clone = body.cloneNode(true) as HTMLElement;

  // Replace live Mermaid SVGs with fully style-inlined, dimension-explicit SVGs before removing toolbars
  const liveMermaidSvgs = body.querySelectorAll<SVGElement>('.mermaid-viewport svg, .mermaid-container svg:not(.mermaid-toolbar svg)');
  const cloneMermaidSvgs = clone.querySelectorAll<SVGElement>('.mermaid-viewport svg, .mermaid-container svg:not(.mermaid-toolbar svg)');
  liveMermaidSvgs.forEach((liveSvg, idx) => {
    const cloneSvg = cloneMermaidSvgs[idx];
    if (!cloneSvg) return;
    try {
      const { source } = prepareSvgForExport(liveSvg, isDark);
      const parsedDoc = new DOMParser().parseFromString(source, 'image/svg+xml');
      const preparedNode =
        parsedDoc.documentElement && parsedDoc.documentElement.tagName.toLowerCase() === 'svg'
          ? parsedDoc.documentElement
          : null;
      if (preparedNode) {
        cloneSvg.replaceWith(document.importNode(preparedNode, true));
      }
    } catch {
      // keep existing cloneSvg on fallback
    }
  });

  // Strip interactive UI toolbars and external images that could taint canvas rasterization
  clone.querySelectorAll('.mermaid-toolbar, button').forEach((el) => el.remove());
  clone.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!src.startsWith('data:image/')) {
      img.removeAttribute('src');
    }
  });

  const padding = 24;
  const rect = typeof body.getBoundingClientRect === 'function' ? body.getBoundingClientRect() : { width: 0, height: 0 };
  const innerWidth = Math.max(Math.round(body.scrollWidth || body.offsetWidth || rect.width || 800), 400);
  const innerHeight = Math.max(Math.round(body.scrollHeight || body.offsetHeight || rect.height || 600), 200);
  const width = innerWidth + padding * 2;
  const height = innerHeight + padding * 2;

  const bgColor = isDark ? '#18181b' : '#ffffff';
  const textColor = isDark ? '#f4f4f5' : '#1f2937';

  const serializer = new XMLSerializer();
  let contentXml = '';
  try {
    contentXml = serializer.serializeToString(clone);
  } catch {
    contentXml = clone.innerHTML;
  }

  const svgSource = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${bgColor}" />
  <style>
    ${EXPORT_STYLES}
    body, .markdown-body {
      background: ${bgColor} !important;
      color: ${textColor} !important;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      margin: 0;
      padding: 0;
      width: 100%;
      box-sizing: border-box;
    }
    .mermaid-toolbar { display: none !important; }
  </style>
  <foreignObject x="0" y="0" width="${width}" height="${height}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="markdown-export-wrapper" style="background:${bgColor};color:${textColor};padding:${padding / 16}rem;width:${width / 16}rem;min-height:${height / 16}rem;box-sizing:border-box;">
      ${contentXml}
    </div>
  </foreignObject>
</svg>`;

  return { source: svgSource, width, height };
}

/**
 * Exports the live rendered preview element directly as an SVG vector file.
 */
export function exportDocumentAsSvg(previewElement: HTMLElement, fileName: string = 'document.svg', isDark: boolean = false): void {
  const { source } = buildDocumentSvg(previewElement, isDark);
  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.svg') ? fileName : `${fileName}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Renders the live rendered preview element to an offline raster PNG image.
 */
export function exportDocumentAsPng(previewElement: HTMLElement, fileName: string = 'document.png', isDark: boolean = false): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const { source, width, height } = buildDocumentSvg(previewElement, isDark);
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
      const img = new Image();

      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const rawDpr =
            typeof window !== 'undefined' && window.devicePixelRatio
              ? Math.max(window.devicePixelRatio, 2)
              : 2;
          const maxScale = Math.min(rawDpr, Math.floor(16384 / Math.max(width, height, 1)) || 1);
          const dpr = Math.max(1, maxScale);
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve();
            return;
          }
          ctx.fillStyle = isDark ? '#18181b' : '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(dpr, dpr);
          ctx.drawImage(img, 0, 0, width, height);

          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob((pngBlob) => {
              if (!pngBlob) {
                resolve();
                return;
              }
              const pngUrl = URL.createObjectURL(pngBlob);
              const a = document.createElement('a');
              a.href = pngUrl;
              a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => {
                URL.revokeObjectURL(pngUrl);
                resolve();
              }, 1000);
            }, 'image/png');
          } else {
            resolve();
          }
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = (err) => {
        reject(err);
      };

      img.src = dataUrl;
    } catch (err) {
      reject(err);
    }
  });
}
