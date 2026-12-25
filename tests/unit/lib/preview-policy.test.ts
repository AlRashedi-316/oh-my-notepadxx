import { describe, expect, it } from 'vitest';
import { assertMermaidImagePolicy, clearCompletedMarkdownPreviewSnapshot, filterPreviewResources, getCompletedMarkdownPreviewSnapshot, HTML_SCROLL_BRIDGE, HTML_SCROLL_BRIDGE_HASH, htmlPreviewCsp, isExternalDocumentUrl, isLocalFragment, isRasterImageData, isSafeCss, matchesPreviewWorkspaceFile, prepareMermaidSource, publishCompletedMarkdownPreviewSnapshot, sanitizeMermaidSvg } from '@/lib/preview-policy';

describe('preview resource policy', () => {
  it('denies connections, nested documents, workers and external resource loads by default', () => {
    const policy = htmlPreviewCsp();
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).toContain(`script-src '${HTML_SCROLL_BRIDGE_HASH}'`);
    expect(policy).not.toContain("script-src 'unsafe-inline'");
    expect(policy).toContain('img-src data:');
    expect(policy).not.toContain('https:');
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toContain("worker-src 'none'");
    expect(policy).toContain("form-action 'none'");
  });
  it('opt-in permits resources but never relaxes document/frame isolation', () => {
    const policy = htmlPreviewCsp({ allowExternalResources: true });
    expect(policy).toContain('https: http:');
    expect(policy).toContain("frame-src 'none'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("base-uri 'none'");
    expect(policy).not.toContain('unsafe-eval');
    expect(policy).toContain(`script-src '${HTML_SCROLL_BRIDGE_HASH}'`);
    expect(htmlPreviewCsp({ allowExternalResources: true, allowScripts: true })).toContain("script-src 'unsafe-inline' https: http:");
  });
  it('pins the immutable scroll bridge hash, without authorizing unsafe-inline event handlers', async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(HTML_SCROLL_BRIDGE));
    expect(`sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`).toBe(HTML_SCROLL_BRIDGE_HASH);
    expect(HTML_SCROLL_BRIDGE).not.toMatch(/\beval\b|\bfetch\b|RTCPeerConnection|innerHTML/);
    expect(htmlPreviewCsp()).not.toContain('unsafe-hashes');
  });
  it('exports only completed matching snapshots, with immutable diagnostics and generation', () => {
    const container = { isConnected: true } as HTMLElement;
    const expected = { content: '# source', theme: 'dark', allowExternalResources: false };
    expect(getCompletedMarkdownPreviewSnapshot(container, expected)).toBeUndefined();
    publishCompletedMarkdownPreviewSnapshot(container, { ...expected, generation: 3, html: '<svg></svg>', errors: [] });
    const snapshot = getCompletedMarkdownPreviewSnapshot(container, { ...expected, generation: 3 });
    expect(snapshot?.html).toBe('<svg></svg>');
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot?.errors)).toBe(true);
    expect(getCompletedMarkdownPreviewSnapshot(container, { ...expected, content: 'different' })).toBeUndefined();
    expect(getCompletedMarkdownPreviewSnapshot(container, { ...expected, theme: 'light' })).toBeUndefined();
    expect(getCompletedMarkdownPreviewSnapshot(container, { ...expected, allowExternalResources: true })).toBeUndefined();
    expect(getCompletedMarkdownPreviewSnapshot(container, { ...expected, generation: 2 })).toBeUndefined();
    clearCompletedMarkdownPreviewSnapshot(container);
    expect(getCompletedMarkdownPreviewSnapshot(container, expected)).toBeUndefined();
  });
  it('permits only explicit http(s), fragments and embedded raster MIME types', () => {
    for (const url of ['/relative.png', '//host/image', 'file:///x', 'javascript:evil()', 'data:text/html,evil']) {
      expect(isExternalDocumentUrl(url)).toBe(false);
      expect(isRasterImageData(url)).toBe(false);
    }
    expect(isExternalDocumentUrl('http://127.0.0.1:4174/image')).toBe(true);
    expect(isExternalDocumentUrl('mailto:developer@notepadxx.org')).toBe(true);
    expect(isExternalDocumentUrl('tel:+1234567890')).toBe(true);
    expect(isLocalFragment('#arrow-1')).toBe(true);
    expect(isLocalFragment('#space bad')).toBe(false);
    expect(isRasterImageData('data:image/png;base64,AA==')).toBe(true);
    expect(isRasterImageData('data:image/svg+xml;base64,AA==')).toBe(false);
    expect(isRasterImageData('data:image/not-real;base64,AA==')).toBe(false);
  });
  it('does not pretend the Node environment is an SVG sanitizer', () => {
    expect(sanitizeMermaidSvg('<svg onload="evil()"></svg>')).toBe('');
  });
  it('ignores per-document Mermaid security/CSS config before rendering', () => {
    expect(prepareMermaidSource('---\nconfig:\n  securityLevel: loose\n---\n%%{init: {"themeCSS":"bad"}}%%\ngraph TD; A-->B')).toBe('\ngraph TD; A-->B');
    expect(() => prepareMermaidSource('graph TD; A-->B\nclassDef bad fill:url(http://127.0.0.1/x)')).toThrow();
    expect(() => prepareMermaidSource('graph TD; A-->B\nstyle A fill:u\\72l(x)')).toThrow();
    expect(prepareMermaidSource('graph TD; A[Safe label]-->B\nstyle A fill:rgb(1,2,3)')).toContain('Safe label');
  });
  it('blocks Mermaid pre-render image loads, including relative and non-raster data images', () => {
    expect(() => assertMermaidImagePolicy([{ img: 'http://127.0.0.1/image' }])).toThrow('blocked');
    expect(() => assertMermaidImagePolicy([{ img: './image.png' }], { allowExternalResources: true })).toThrow('blocked');
    expect(() => assertMermaidImagePolicy([{ img: 'data:image/svg+xml,<svg/>' }])).toThrow('blocked');
    expect(() => assertMermaidImagePolicy([{ img: 'data:image/png;base64,AA==' }])).not.toThrow();
    expect(() => assertMermaidImagePolicy([{ img: 'http://127.0.0.1/image' }], { allowExternalResources: true })).not.toThrow();
    expect(() => prepareMermaidSource('graph TD; A-->B; style A fill:u\\72l(x)')).toThrow();
  });
  it('preserves safe local SVG fragment references in CSS while stripping external URLs and escapes', () => {
    // Direct CSS helper validation
    expect(isSafeCss('stroke: url(#mermaid-svg-1-gradient); fill: url("#local-gradient");')).toBe(true);
    expect(isSafeCss("fill: url('#local-def'); color: #f4f4f5;")).toBe(true);
    expect(isSafeCss('color: #27272a; stroke: #52525b;')).toBe(true);
    expect(isSafeCss('background: url(https://evil.com/leak.png)')).toBe(false);
    expect(isSafeCss('background: url(http://evil.com/leak.png)')).toBe(false);
    expect(isSafeCss('background: url(//evil.com/leak.png)')).toBe(false);
    expect(isSafeCss('background: url(data:image/svg+xml,<svg/>)')).toBe(false);
    expect(isSafeCss('background: url(javascript:alert(1))')).toBe(false);
    expect(isSafeCss('@import "https://evil.com/style.css";')).toBe(false);
    expect(isSafeCss('/* comment */ fill: url(#local);')).toBe(false);
    expect(isSafeCss('fill: u\\72l(#local);')).toBe(false);

    // Mock ParentNode validation for filterPreviewResources
    const createMockRoot = (styleContent: string, divStyle?: string) => {
      let styleRemoved = false;
      let divStyleRemoved = false;
      const styleEl = {
        localName: 'style',
        attributes: [],
        textContent: styleContent,
        remove() { styleRemoved = true; },
      };
      const divEl = {
        localName: 'div',
        attributes: divStyle !== undefined ? [{ name: 'style', value: divStyle }] : [],
        removeAttribute(name: string) { if (name === 'style') divStyleRemoved = true; },
        getAttribute(name: string) { return name === 'style' && !divStyleRemoved ? divStyle : null; },
      };
      const root = {
        querySelectorAll(selector: string) {
          if (selector === '*') return [divEl, ...(styleRemoved ? [] : [styleEl])];
          if (selector === 'style') return styleRemoved ? [] : [styleEl];
          return [];
        },
      } as unknown as ParentNode;
      return {
        root,
        isStyleRemoved: () => styleRemoved,
        isDivStyleRemoved: () => divStyleRemoved,
      };
    };

    // Safe fragment: preserved
    const safeMock = createMockRoot('path { stroke: url(#mermaid-gradient); }', 'fill: url(#local-def);');
    filterPreviewResources(safeMock.root);
    expect(safeMock.isStyleRemoved()).toBe(false);
    expect(safeMock.isDivStyleRemoved()).toBe(false);

    // Hostile URL: stripped
    const hostileMock = createMockRoot('path { stroke: url(https://evil.com); }', 'fill: url(https://evil.com);');
    filterPreviewResources(hostileMock.root);
    expect(hostileMock.isStyleRemoved()).toBe(true);
    expect(hostileMock.isDivStyleRemoved()).toBe(true);
  });
});

describe('matchesPreviewWorkspaceFile', () => {
  const files = ['readme.md', 'secret-notes', 'docs/guide.md'];
  const findMatch = (href: string) => files.find((f) => matchesPreviewWorkspaceFile(f, href));

  it('rejects partial suffix substrings and bare slashes', () => {
    expect(findMatch('d')).toBeUndefined();
    expect(findMatch('me.md')).toBeUndefined();
    expect(findMatch('notes')).toBeUndefined();
    expect(findMatch('/')).toBeUndefined();
  });

  it('matches exact paths, exact top-level filenames, and slash-bounded nested filenames', () => {
    expect(findMatch('readme.md')).toBe('readme.md');
    expect(findMatch('secret-notes')).toBe('secret-notes');
    expect(findMatch('guide.md')).toBe('docs/guide.md');
    expect(findMatch('docs/guide.md')).toBe('docs/guide.md');
  });
});
