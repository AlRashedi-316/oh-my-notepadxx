import { describe, it, expect } from 'vitest';
import { layoutDocument } from '@/lib/pdf/document-layout';
import type { ExportSource } from '@/lib/export';
import type { PdfDiagramImage } from '@/lib/pdf/types';

describe('PDF document layout', () => {
  it('wraps long code block lines in Markdown so they do not run off page edge', () => {
    const longLine = 'const veryLongIdentifierName = "' + 'a'.repeat(200) + '";';
    const markdownContent = [
      '# Code Example',
      'Here is some code:',
      '```typescript',
      longLine,
      'const shortLine = 42;',
      '```',
    ].join('\n');

    const source: ExportSource = {
      name: 'example.md',
      content: markdownContent,
      language: 'markdown',
    };

    const pages = layoutDocument(source);
    expect(pages.length).toBeGreaterThanOrEqual(1);

    // Verify stream commands contain wrapped segments of the long line
    const stream = pages[0].streamCommands;
    expect(stream).toContain('const veryLongIdentifierName');
    // It should have multiple Tj text commands inside the code block
    const tjMatches = stream.match(/\((.*?)\) Tj/g) || [];
    expect(tjMatches.length).toBeGreaterThan(4);
  });

  it('QA-11: multi-line markdown paragraph (>60 lines) paginates correctly without overflowing past contentBottomY', () => {
    const longParagraph = Array.from({ length: 70 }, (_, i) => `Line ${i + 1} of this extremely long continuous paragraph text that spans multiple pages and requires clean pagination.`).join(' ');

    const source: ExportSource = {
      name: 'long-para.md',
      content: longParagraph,
      language: 'markdown',
    };

    const pages = layoutDocument(source);
    expect(pages.length).toBeGreaterThanOrEqual(2);

    for (let p = 0; p < pages.length; p++) {
      const stream = pages[p].streamCommands;
      const matches = stream.matchAll(/1 0 0 1 [0-9.-]+ ([0-9.-]+) Tm \((.*?)\) Tj/g);
      for (const m of matches) {
        const y = parseFloat(m[1]);
        const text = m[2];
        if (text.includes('Line')) {
          expect(y).toBeGreaterThanOrEqual(52);
        }
      }
    }
  });

  it('QA-11: long bullet list (>60 items) paginates across pages with bullets rendered on each page', () => {
    const bulletLines = Array.from({ length: 70 }, (_, i) => `- Bullet item number ${i + 1} with descriptive text.`).join('\n');

    const source: ExportSource = {
      name: 'bullets.md',
      content: bulletLines,
      language: 'markdown',
    };

    const pages = layoutDocument(source);
    expect(pages.length).toBeGreaterThanOrEqual(2);

    for (let p = 0; p < pages.length; p++) {
      const stream = pages[p].streamCommands;
      expect(stream).toContain('\x95');

      const matches = stream.matchAll(/1 0 0 1 [0-9.-]+ ([0-9.-]+) Tm \((.*?)\) Tj/g);
      for (const m of matches) {
        const y = parseFloat(m[1]);
        const text = m[2];
        if (text.includes('Bullet item')) {
          expect(y).toBeGreaterThanOrEqual(52);
        }
      }
    }
  });

  it('QA-11: multi-line HTML source paginates across pages without overflowing past contentBottomY', () => {
    const htmlParas = Array.from({ length: 70 }, (_, i) => `<p>HTML paragraph item ${i + 1} explaining document contents in detail.</p>`).join('\n');

    const source: ExportSource = {
      name: 'index.html',
      content: htmlParas,
      language: 'html',
    };

    const pages = layoutDocument(source);
    expect(pages.length).toBeGreaterThanOrEqual(2);

    for (let p = 0; p < pages.length; p++) {
      const stream = pages[p].streamCommands;
      const matches = stream.matchAll(/1 0 0 1 [0-9.-]+ ([0-9.-]+) Tm \((.*?)\) Tj/g);
      for (const m of matches) {
        const y = parseFloat(m[1]);
        const text = m[2];
        if (text.includes('HTML paragraph item')) {
          expect(y).toBeGreaterThanOrEqual(52);
        }
      }
    }
  });

  describe('Mermaid block-index alignment', () => {
    const validImage: PdfDiagramImage = {
      width: 100,
      height: 50,
      rgbBytes: new Uint8Array(100 * 50 * 3),
    };

    const twoBlockMarkdown: ExportSource = {
      name: 'diagrams.md',
      language: 'markdown',
      content: [
        '# Document with Mermaid Blocks',
        'First diagram (fails to render):',
        '```mermaid',
        'graph TD',
        '  INVALID_SYNTAX--->???',
        '```',
        'Second diagram (renders successfully):',
        '```mermaid',
        'graph LR',
        '  A[Start] --> B[End]',
        '```',
      ].join('\n'),
    };

    it('falls back to codebox for block 0 and binds block 1 to /Im2 when using Map', () => {
      const diagramImages = new Map<number, PdfDiagramImage>([[1, validImage]]);
      const pages = layoutDocument(twoBlockMarkdown, { diagramImages });
      expect(pages.length).toBeGreaterThanOrEqual(1);

      const stream = pages.map((p) => p.streamCommands).join('\n');
      // Block 0 was not in the map, so it falls back to renderCodeBox with its source lines
      expect(stream).toContain('INVALID_SYNTAX');
      // Block 0 should NOT be assigned an image command (/Im1 should NOT exist)
      expect(stream).not.toContain('/Im1');
      // Block 1 was index 1 in diagramImages, so it must render as /Im2
      expect(stream).toContain('/Im2');
    });

    it('falls back to codebox for block 0 and binds block 1 to /Im2 when using sparse array', () => {
      const diagramImages: (PdfDiagramImage | undefined)[] = [];
      diagramImages[1] = validImage;

      const pages = layoutDocument(twoBlockMarkdown, { diagramImages });
      const stream = pages.map((p) => p.streamCommands).join('\n');

      expect(stream).toContain('INVALID_SYNTAX');
      expect(stream).not.toContain('/Im1');
      expect(stream).toContain('/Im2');
    });

    it('falls back to codebox for block 0 and binds block 1 to /Im2 when using Record', () => {
      const diagramImages: Record<number, PdfDiagramImage> = { 1: validImage };

      const pages = layoutDocument(twoBlockMarkdown, { diagramImages });
      const stream = pages.map((p) => p.streamCommands).join('\n');

      expect(stream).toContain('INVALID_SYNTAX');
      expect(stream).not.toContain('/Im1');
      expect(stream).toContain('/Im2');
    });

    it('binds both block 0 to /Im1 and block 1 to /Im2 when both are valid', () => {
      const diagramImages = new Map<number, PdfDiagramImage>([
        [0, validImage],
        [1, validImage],
      ]);
      const pages = layoutDocument(twoBlockMarkdown, { diagramImages });
      const stream = pages.map((p) => p.streamCommands).join('\n');

      expect(stream).toContain('/Im1');
      expect(stream).toContain('/Im2');
    });
  });
});
