// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  prepareSvgForExport,
  exportMermaidSvg,
  exportMermaidPng,
} from '@/lib/mermaid-export';

describe('Issue 13: Mermaid SVG & PNG export utility', () => {
  it('inlines explicit dimensions, xmlns, and computed presentation styles', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 500 300');
    svg.setAttribute('id', 'mermaid-test');

    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '10');
    rect.setAttribute('y', '10');
    rect.setAttribute('width', '100');
    rect.setAttribute('height', '50');
    rect.style.fill = 'rgb(39, 39, 42)';
    rect.style.stroke = 'rgb(82, 82, 91)';
    svg.appendChild(rect);

    document.body.appendChild(svg);

    try {
      const prepared = prepareSvgForExport(svg);
      expect(prepared.width).toBe(500);
      expect(prepared.height).toBe(300);
      expect(prepared.source).toContain('width="500"');
      expect(prepared.source).toContain('height="300"');
      expect(prepared.source).toContain('xmlns="http://www.w3.org/2000/svg"');
      // Must never emit duplicate xmlns attributes (Issue 14)
      expect(prepared.source.match(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g)).toHaveLength(1);
      expect(prepared.source).toContain('fill');
    } finally {
      svg.remove();
    }
  });

  it('strips on* event handlers and unsafe href/xlink:href while preserving foreignObject labels', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 320 180');
    const a = document.createElementNS('http://www.w3.org/2000/svg', 'a');
    a.setAttribute('href', 'javascript:alert(1)');
    a.setAttribute('xlink:href', 'vbscript:msgbox(1)');
    a.setAttribute('onclick', 'alert(1)');
    const fo = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
    const div = document.createElement('div');
    div.textContent = 'Safe Label';
    fo.appendChild(div);
    a.appendChild(fo);
    svg.appendChild(a);
    document.body.appendChild(svg);

    try {
      const prepared = prepareSvgForExport(svg, false);
      expect(prepared.source).not.toContain('onclick');
      expect(prepared.source).not.toContain('javascript:');
      expect(prepared.source).not.toContain('vbscript:');
      expect(prepared.source).toContain('Safe Label');
    } finally {
      svg.remove();
    }
  });

  it('inlines HTMLElement computed typography inside foreignObject (Issue 14)', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 320 180');
    const fo = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
    fo.setAttribute('width', '200');
    fo.setAttribute('height', '60');
    const div = document.createElement('div');
    div.style.color = 'rgb(24, 24, 27)';
    div.style.fontWeight = '600';
    div.textContent = 'Architecture Node';
    fo.appendChild(div);
    svg.appendChild(fo);
    document.body.appendChild(svg);

    try {
      const prepared = prepareSvgForExport(svg, false);
      expect(prepared.source).toContain('Architecture Node');
      expect(prepared.source).toContain('color: rgb(24, 24, 27)');
      expect(prepared.source).toContain('data-export-bg="true"');
    } finally {
      svg.remove();
    }
  });

  it('exports SVG without throwing in a browser-like environment', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 400 200');
    document.body.appendChild(svg);

    const clickSpy = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName);
      if (tagName === 'a') {
        el.click = clickSpy;
      }
      return el;
    });

    try {
      exportMermaidSvg(svg, 'test-export.svg');
      expect(clickSpy).toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      svg.remove();
    }
  });

  it('handles raster PNG export pipeline gracefully', async () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 400 200');
    document.body.appendChild(svg);

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const originalImage = window.Image;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: ((err: unknown) => void) | null = null;
      set src(_val: string) {
        setTimeout(() => this.onload?.(), 10);
      }
    }
    // @ts-expect-error Mocking Image for jsdom test
    window.Image = MockImage;

    try {
      const prepared = prepareSvgForExport(svg);
      expect(prepared.width).toBe(400);
      expect(prepared.height).toBe(200);
      expect(prepared.source).toBeTruthy();

      await expect(exportMermaidPng(svg, 'test.png', false)).resolves.toBeUndefined();
    } finally {
      clickSpy.mockRestore();
      window.Image = originalImage;
      svg.remove();
    }
  });
});
