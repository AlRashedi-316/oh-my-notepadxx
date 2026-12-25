// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import {
  adaptElementsForTheme,
  renderMermaidToExcalidrawSvg,
  clearExcalidrawSvgCache,
} from '@/lib/mermaid-excalidraw';

const el = (partial: Record<string, unknown>) =>
  ({ id: 'x', strokeColor: '#000000', backgroundColor: 'transparent', ...partial }) as unknown as ExcalidrawElement;

describe('Issue 1: Excalidraw variant dark-mode contrast', () => {
  beforeEach(() => clearExcalidrawSvgCache());

  describe('adaptElementsForTheme', () => {
    it('returns elements untouched in light mode', () => {
      const input = [el({ type: 'text' })];
      expect(adaptElementsForTheme(input, false)).toBe(input);
    });

    it('lightens dark text, connectors and shape strokes in dark mode', () => {
      const out = adaptElementsForTheme(
        [
          el({ type: 'text', strokeColor: '#000000' }),
          el({ type: 'arrow', strokeColor: '#1e1e1e' }),
          el({ type: 'rectangle', strokeColor: '#333' }),
        ],
        true
      );
      expect(out.map((e) => e.strokeColor)).toEqual(['#f4f4f5', '#e4e4e7', '#d4d4d8']);
    });

    it('darkens near-white fills but keeps transparent fills and already-light strokes', () => {
      const out = adaptElementsForTheme(
        [
          el({ type: 'rectangle', strokeColor: '#ffffff', backgroundColor: '#ececff' }),
          el({ type: 'ellipse', strokeColor: '#ffffff', backgroundColor: 'transparent' }),
        ],
        true
      );
      expect(out[0].backgroundColor).toBe('#27272a');
      expect(out[0].strokeColor).toBe('#ffffff');
      expect(out[1].backgroundColor).toBe('transparent');
    });

    it('does not mutate the input elements', () => {
      const input = el({ type: 'text' });
      adaptElementsForTheme([input], true);
      expect(input.strokeColor).toBe('#000000');
    });
  });

  describe('renderMermaidToExcalidrawSvg', () => {
    const code = 'flowchart TD\n  A[Web Client] --> B[Monaco Editor]';

    it('dark SVG has no black text and no invalid CSS filter attribute', async () => {
      const svg = await renderMermaidToExcalidrawSvg(code, { isDark: true });
      expect(svg).not.toMatch(/filter="invert/);
      expect(svg).not.toMatch(/<text[^>]*fill="#000000"/);
      expect(svg).toMatch(/<text[^>]*fill="#f4f4f5"/);
    });

    it('light SVG keeps dark text', async () => {
      const svg = await renderMermaidToExcalidrawSvg(code, { isDark: false });
      expect(svg).not.toMatch(/#f4f4f5/);
      expect(svg).toMatch(/<text[^>]*fill="#1e1e1e"|<text[^>]*fill="#000000"/);
    });
  });
});
