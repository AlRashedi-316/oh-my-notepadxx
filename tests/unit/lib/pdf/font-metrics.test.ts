import { describe, it, expect } from 'vitest';
import { wrapText, measureTextWidth, getCharWidth } from '@/lib/pdf/font-metrics';

describe('PDF font metrics & text wrapping', () => {
  it('measures character and text width accurately', () => {
    expect(getCharWidth('A', 'Courier')).toBe(600);
    expect(getCharWidth('A', 'Helvetica')).toBe(667);
    const width = measureTextWidth('Hello', 'Helvetica', 12);
    expect(width).toBeGreaterThan(0);
  });

  it('wrapText wraps normal prose by whitespace within maxWidth', () => {
    const text = 'The quick brown fox jumps over the lazy dog';
    const lines = wrapText(text, 100, 'Helvetica', 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(measureTextWidth(line, 'Helvetica', 10)).toBeLessThanOrEqual(100);
    }
  });

  it('wrapText splits long unbroken words across lines rather than overflowing', () => {
    // 100 character unbroken string
    const longWord = 'a'.repeat(100);
    const maxWidth = 80;
    const lines = wrapText(longWord, maxWidth, 'Courier', 10);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(measureTextWidth(line, 'Courier', 10)).toBeLessThanOrEqual(maxWidth);
    }
    // All characters preserved
    expect(lines.join('')).toBe(longWord);
  });

  it('wrapText splits long unbroken word when preceded by normal words', () => {
    const text = `Start: ${'x'.repeat(80)} End`;
    const maxWidth = 90;
    const lines = wrapText(text, maxWidth, 'Courier', 10);

    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(measureTextWidth(line, 'Courier', 10)).toBeLessThanOrEqual(maxWidth);
    }
    expect(lines[0].startsWith('Start:')).toBe(true);
  });

  it('wrapText preserves empty lines', () => {
    const text = 'Line 1\n\nLine 2';
    const lines = wrapText(text, 200, 'Helvetica', 10);
    expect(lines).toEqual(['Line 1', '', 'Line 2']);
  });
});
