// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  buildDocumentSvg,
  buildExportDocument,
  exportCodeColor,
  exportHtmlFilename,
  exportKind,
  exportSvgPresentationValue,
  isMatchingHighlightedCode,
  renderExportCode,
} from '@/lib/export';
import { prepareSvgForExport, rasterizeSvgToRgbBytes } from '@/lib/mermaid-export';
import type { ExportSource } from '@/lib/export';

const markdown: ExportSource = { name: 'Résumé.md', language: 'markdown', content: '# مرحبا 😀\n\n| A | B |\n| - | - |\n| α | β |' };

describe('styled HTML export bytes (Node formatting, not browser security acceptance)', () => {
  it('creates a standalone UTF-8 document with headings, table and inline print CSS', () => {
    const html = buildExportDocument(markdown);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<title>Résumé.md</title>');
    expect(html).toContain('<h1>مرحبا 😀</h1>');
    expect(html).toContain('<table>');
    expect(html).toContain('@page');
    expect(html).toContain('white-space:pre-wrap');
    expect(html).not.toMatch(/<script|<link|@import|@font-face/);
    expect(new TextDecoder().decode(new TextEncoder().encode(html))).toBe(html);
  });

  it('escapes titles, filenames and code, preserving Unicode and CRLF', () => {
    const html = buildExportDocument({ name: '</title><script>bad()</script>', language: 'plaintext', content: '<img onerror="bad()">\r\n😀e\u0301 &' });
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;bad()&lt;/script&gt;');
    expect(html).toContain('&lt;img onerror=&quot;bad()&quot;&gt;\r\n😀e\u0301 &amp;');
    expect(html).not.toContain('<script');
  });

  it('reuses sanitization for HTML/XSS fixtures and strips document resource URLs by default', () => {
    const html = buildExportDocument({ name: 'test.html', language: 'html', content: '<h1>Safe</h1><script>bad()</script><img src="https://example.invalid/i.png" onerror="bad()"><a href="javascript:bad()">bad</a><style>@import "https://example.invalid";</style>' });
    expect(html).toContain('<h1>Safe</h1>');
    expect(html).not.toMatch(/<script|onerror=|href="javascript:|src="https:|@import/);
    expect(html).toContain('default-src &#39;none&#39;');
    expect(html).toContain('img-src data:;');
    expect(html).toContain('connect-src &#39;none&#39;');
  });

  it('allows remote images/links only on explicit opt-in, never executable URLs', () => {
    const source = { ...markdown, content: '![remote](https://example.invalid/image.png)\n[link](https://example.invalid)\n![disk](./missing.png)' };
    expect(buildExportDocument(source)).not.toContain('src=');
    const allowed = buildExportDocument(source, { allowExternalResources: true });
    expect(allowed).toContain('src="https://example.invalid/image.png"');
    expect(allowed).toContain('href="https://example.invalid"');
    expect(allowed).not.toContain('src="./missing.png"');
    expect(allowed).toContain('img-src data: https: http:;');
    expect(allowed).toContain('script-src &#39;none&#39;');
    expect(allowed).toContain('font-src &#39;none&#39;');
  });

  it('retains embedded raster image bytes with no network dependency', () => {
    const html = buildExportDocument({ ...markdown, content: '![pixel](data:image/png;base64,AAAA)' });
    expect(html).toContain('src="data:image/png;base64,AAAA"');
  });

  it('keeps source formatting outside a browser DOM rather than injecting unrelated snapshot markup', () => {
    const snapshot = { content: markdown.content, html: '<h1>Rendered</h1><svg viewBox="0 0 10 10"><path fill="#abc" d="M0 0L10 10"/></svg><script>bad()</script>' };
    const html = buildExportDocument(markdown, { renderedMarkdown: snapshot });
    expect(html).not.toContain('<svg');
    expect(html).toContain('<h1>مرحبا 😀</h1>');
    expect(html).not.toContain('<script');
    expect(buildExportDocument(markdown, { renderedMarkdown: { ...snapshot, content: 'stale' } })).not.toContain('<svg');
    expect(buildExportDocument({ ...markdown, content: '```mermaid\ngraph TD; A-->B\n```' })).toContain('graph TD; A--&gt;B');
  });

  it('preserves local computed SVG references/colors without copying remote URLs', () => {
    const origin = 'http://127.0.0.1:4173/note?view=preview';
    expect(exportSvgPresentationValue('url("http://127.0.0.1:4173/note?view=preview#arrow")', origin)).toBe('url(#arrow)');
    expect(exportSvgPresentationValue("url('#gradient')", origin)).toBe('url(#gradient)');
    expect(exportSvgPresentationValue('rgb(12, 34, 56)', origin)).toBe('rgb(12, 34, 56)');
    expect(exportSvgPresentationValue('url(https://example.invalid/file.svg#arrow)', origin)).toBeUndefined();
    expect(exportSvgPresentationValue('url(/different.svg#arrow)', origin)).toBeUndefined();
    expect(exportSvgPresentationValue('url(#arrow) red', origin)).toBeUndefined();
    expect(exportSvgPresentationValue('u\\72l(https://example.invalid)', origin)).toBeUndefined();
  });

  it('retains source SVG marker definitions, fragment references and labels in formatting output', () => {
    const svg = '<svg viewBox="0 0 40 20"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="4" refY="4"><path fill="rgb(12, 34, 56)" d="M0 0L8 4L0 8Z"/></marker></defs><path marker-end="url(#arrow)" stroke="#123" d="M0 10L30 10"/><text x="5" y="5">مرحبا 😀</text></svg>';
    const html = buildExportDocument({ name: 'svg.html', language: 'html', content: svg });
    expect(html).toContain('<marker id="arrow"');
    expect(html).toContain('marker-end="url(#arrow)"');
    expect(html).toContain('fill="rgb(12, 34, 56)"');
    expect(html).toContain('مرحبا 😀</text>');
  });

  it('reconstructs consented images and links from source even when a completed denied snapshot stripped them', () => {
    const source = { ...markdown, content: '![remote](https://example.invalid/image.png)\n[link](https://example.invalid)' };
    const snapshot = { content: source.content, html: '<p><img alt="remote"><a>link</a></p>' };
    const denied = buildExportDocument(source, { renderedMarkdown: snapshot });
    const allowed = buildExportDocument(source, { renderedMarkdown: snapshot, allowExternalResources: true });
    expect(denied).not.toContain('src=');
    expect(denied).not.toContain('href=');
    expect(allowed).toContain('src="https://example.invalid/image.png"');
    expect(allowed).toContain('href="https://example.invalid"');
  });

  it('accepts computed color values but not arbitrary CSS/URLs/variables', () => {
    for (const value of ['rgb(12, 34, 56)', 'rgba(1,2,3,0.5)', 'rgb(12 34 56 / 50%)', '#aabbcc']) expect(exportCodeColor(value)).toBe(value);
    for (const value of ['red; background:url(https://example.invalid)', 'url(#paint)', 'var(--remote)', 'expression(alert(1))', 'rgb(1,2,3);color:red', '#abcdefg']) expect(exportCodeColor(value)).toBeUndefined();
  });

  it('compares actual Monaco display code including Unicode, spaces, tabs and line breaks', () => {
    expect(isMatchingHighlightedCode('const 😀 = "e\u0301";\n\treturn 1;', 'const\u00a0😀\u00a0=\u00a0"e\u0301";\n    return\u00a01;\n')).toBe(true);
    expect(isMatchingHighlightedCode('a  b', 'a b\n')).toBe(false);
    expect(isMatchingHighlightedCode('const a = 1;', 'const a = 2;\n')).toBe(false);
    expect(isMatchingHighlightedCode('a\n', 'a\n\n')).toBe(true);
  });

  it('surfaces completed renderer errors in exported bytes without interpreting error markup', () => {
    const html = buildExportDocument(markdown, { renderedMarkdown: { content: markdown.content, html: '', errors: ['Mermaid: <script>bad()</script>'] } });
    expect(html).toContain('Rendering warnings');
    expect(html).toContain('Mermaid: &lt;script&gt;bad()&lt;/script&gt;');
    expect(html).not.toContain('<script>');
  });

  it('maps installed Monaco token types to a fixed color palette without inserting token HTML', () => {
    expect(renderExportCode('const x = "😀";', [[{ offset: 0, type: 'keyword.ts' }, { offset: 5, type: '' }, { offset: 10, type: 'string.ts' }]])).toContain('<span class="token-keyword">const</span>');
    expect(renderExportCode('<script>', [[{ offset: 0, type: 'keyword"><script>' }]])).toBe('<pre><code>&lt;script&gt;</code></pre>');
  });

  it('rejects broken token offsets without losing source bytes', () => {
    for (const row of [[{ offset: 2, type: 'keyword' }], [{ offset: 0, type: '' }, { offset: -1, type: '' }], [{ offset: 0, type: '' }, { offset: 99, type: '' }]]) {
      expect(renderExportCode('a<&', [row])).toBe('<pre><code>a&lt;&amp;</code></pre>');
    }
  });

  it('has no source/baseline mutation side effects', () => {
    const source = { ...markdown, savedContentHash: '12345678', savedContent: 'original' };
    const before = structuredClone(source);
    buildExportDocument(source);
    expect(source).toEqual(before);
  });

  it('classifies file types consistently and produces safe download basenames', () => {
    expect(exportKind({ ...markdown, name: 'note.mdown', language: 'plaintext' })).toBe('markdown');
    expect(exportKind({ ...markdown, name: 'index.xhtml', language: 'plaintext' })).toBe('html');
    expect(exportKind({ ...markdown, name: 'app.ts', language: 'typescript' })).toBe('code');
    expect(exportHtmlFilename('../folder/a:<b>.md')).toBe('a__b_.md.export.html');
    expect(exportHtmlFilename('C:\\notes\\Résumé.md')).toBe('Résumé.md.export.html');
  });
});

describe('document and Mermaid SVG export', () => {
  it('prepareSvgForExport preserves viewBox, dimensions, styles, and sanitizes dangerous scripts', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 120 160');
    svg.setAttribute('width', '120');
    svg.setAttribute('height', '160');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M0 0 L120 160');
    path.setAttribute('stroke', '#3b82f6');
    svg.appendChild(path);

    const script = document.createElementNS('http://www.w3.org/2000/svg', 'script');
    script.textContent = 'window.malicious = true;';
    svg.appendChild(script);

    const lightResult = prepareSvgForExport(svg, false);
    expect(lightResult.width).toBe(120);
    expect(lightResult.height).toBe(160);
    expect(lightResult.source).toContain('viewBox="0 0 120 160"');
    expect(lightResult.source).toContain('stroke="#3b82f6"');
    expect(lightResult.source).not.toContain('<script');
    expect(lightResult.source).not.toContain('malicious');

    const darkResult = prepareSvgForExport(svg, true);
    expect(darkResult.width).toBe(120);
    expect(darkResult.height).toBe(160);
    expect(darkResult.source).toContain('<svg');
  });

  it('buildDocumentSvg wraps HTML preview content in foreignObject with accurate styling and strips insecure resources', () => {
    const container = document.createElement('div');
    container.className = 'markdown-body';
    container.innerHTML = `
      <h1>Architecture Blueprint</h1>
      <p>Clean and air-gapped text rendering</p>
      <div class="mermaid-container">
        <svg viewBox="0 0 100 50"><path d="M0 0 L100 50"/></svg>
        <div class="mermaid-toolbar"><button>Copy</button></div>
      </div>
      <img src="https://external.invalid/tracker.png" alt="tracker" />
      <img src="data:image/png;base64,AAAA" alt="embedded" />
    `;

    const light = buildDocumentSvg(container, false);
    expect(light.width).toBeGreaterThanOrEqual(448);
    expect(light.height).toBeGreaterThanOrEqual(248);
    expect(light.source).toContain('<foreignObject');
    expect(light.source).toContain('Architecture Blueprint');
    expect(light.source).toContain('Clean and air-gapped');
    expect(light.source).toContain('fill="#ffffff"');
    expect(light.source).toContain('data:image/png;base64,AAAA');
    // Insecure resources and UI buttons stripped
    expect(light.source).not.toContain('https://external.invalid/tracker.png');
    expect(light.source).not.toContain('<button');
    expect(light.source).not.toContain('<div class="mermaid-toolbar">');

    const dark = buildDocumentSvg(container, true);
    expect(dark.source).toContain('fill="#18181b"');
  });

  it('rasterizeSvgToRgbBytes rasterizes SVG elements to 24-bit RGB pixel bytes', async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 10 10');
    svg.setAttribute('width', '10');
    svg.setAttribute('height', '10');

    // Mock Image to ensure onload fires in headless test environments
    const OriginalImage = globalThis.Image;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        setTimeout(() => this.onload?.(), 0);
      }
      get src() {
        return this._src;
      }
    }

    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = function (contextId: string, ...args: unknown[]) {
      if (contextId === '2d') {
        return {
          fillStyle: '',
          fillRect: () => {},
          scale: () => {},
          drawImage: () => {},
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < data.length; i += 4) {
              data[i] = 100;     // R
              data[i + 1] = 150; // G
              data[i + 2] = 200; // B
              data[i + 3] = 255; // A (opaque)
            }
            return { data, width: w, height: h };
          },
        } as unknown as CanvasRenderingContext2D;
      }
      return Reflect.apply(originalGetContext, this, [contextId, ...args]);
    };

    (globalThis as unknown as { Image: typeof Image }).Image = MockImage as unknown as typeof Image;

    try {
      const result = await rasterizeSvgToRgbBytes(svg);
      expect(result).not.toBeNull();
      if (result) {
        expect(result.width).toBeGreaterThanOrEqual(10);
        expect(result.height).toBeGreaterThanOrEqual(10);
        expect(result.rgbBytes).toBeInstanceOf(Uint8Array);
        expect(result.rgbBytes.length).toBe(result.width * result.height * 3);
        expect(result.rgbBytes[0]).toBe(100);
        expect(result.rgbBytes[1]).toBe(150);
        expect(result.rgbBytes[2]).toBe(200);
      }
    } finally {
      (globalThis as unknown as { Image: typeof Image }).Image = OriginalImage;
      (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = originalGetContext;
    }
  });

  it('rasterizeSvgToRgbBytes returns null on load or rendering errors', async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const OriginalImage = globalThis.Image;
    class FailingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onerror?.(), 0);
      }
    }
    (globalThis as unknown as { Image: typeof Image }).Image = FailingImage as unknown as typeof Image;

    try {
      const result = await rasterizeSvgToRgbBytes(svg);
      expect(result).toBeNull();
    } finally {
      (globalThis as unknown as { Image: typeof Image }).Image = OriginalImage;
    }
  });
});
