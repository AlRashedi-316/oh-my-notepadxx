// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  extractMermaidBlocks,
  parseMarkdownToExcalidrawElements,
  sanitizeConvertedElements,
  downloadWhiteboardPng,
  downloadWhiteboardSvg,
  downloadWhiteboardJson,
  copyWhiteboardToClipboard,
  exportWhiteboardToMermaid,
  downloadMermaidMmd,
  renderMermaidToExcalidrawSvg,
  clearExcalidrawSvgCache,
  getExcalidrawSvgCacheStats,
  ExcalidrawSvgLruCache,
} from '@/lib/mermaid-excalidraw';
import * as excalidraw from '@excalidraw/excalidraw';

describe('mermaid-excalidraw: Parser, Layout & Export Engine', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('extractMermaidBlocks', () => {
    it('extracts single and multiple ```mermaid blocks from Markdown', () => {
      const markdown = `
# System Architecture

Here is the primary workflow:
\`\`\`mermaid
flowchart TD
  A[Start] --> B[Process]
\`\`\`

Some intermediate documentation text.

\`\`\`mermaid
sequenceDiagram
  Alice->>Bob: Hello Bob
\`\`\`
`;
      const blocks = extractMermaidBlocks(markdown, false);
      expect(blocks).toHaveLength(2);
      expect(blocks[0].index).toBe(0);
      expect(blocks[0].source).toContain('flowchart TD');
      expect(blocks[0].startLine).toBe(5);

      expect(blocks[1].index).toBe(1);
      expect(blocks[1].source).toContain('sequenceDiagram');
      expect(blocks[1].startLine).toBe(12);
    });

    it('extracts raw diagram code from .mermaid and .mmd files', () => {
      const rawDiagram = `flowchart LR\n  X --> Y --> Z`;
      const blocks = extractMermaidBlocks(rawDiagram, true);
      expect(blocks).toHaveLength(1);
      expect(blocks[0].index).toBe(0);
      expect(blocks[0].source).toBe(rawDiagram);
      expect(blocks[0].startLine).toBe(1);
    });

    it('extracts fenced blocks inside .mermaid files if present', () => {
      const fencedMermaid = `\`\`\`mermaid\ngraph TD\n  One --> Two\n\`\`\``;
      const blocks = extractMermaidBlocks(fencedMermaid, true);
      expect(blocks).toHaveLength(1);
      expect(blocks[0].source).toBe('graph TD\n  One --> Two');
    });

    it('returns empty array for empty or whitespace content', () => {
      expect(extractMermaidBlocks('', false)).toEqual([]);
      expect(extractMermaidBlocks('   \n  \t  ', true)).toEqual([]);
    });
  });

  describe('sanitizeConvertedElements', () => {
    interface MockTestElement {
      id: string;
      type: string;
      x: number;
      y: number;
      width?: number;
      height?: number;
      points?: [number, number][];
      startBinding?: { elementId: string; focus?: number; gap?: number } | null;
      endBinding?: { elementId: string; focus?: number; gap?: number } | null;
      boundElements?: Array<{ id: string; type: string }>;
    }

    it('returns empty array when given empty input', () => {
      expect(sanitizeConvertedElements([])).toEqual([]);
    });

    it('ensures linear elements have at least two points fallback', () => {
      const arrowElement = {
        id: 'arrow-1',
        type: 'arrow',
        x: 10,
        y: 20,
        width: 150,
        height: 50,
        points: [[0, 0]],
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const sanitized = sanitizeConvertedElements([arrowElement]);
      expect(sanitized).toHaveLength(1);
      const res = sanitized[0] as unknown as MockTestElement;
      expect(res.points).toEqual([
        [0, 0],
        [150, 50],
      ]);
    });

    it('normalizes offset origin when points[0] is not [0, 0]', () => {
      const arrowElement = {
        id: 'arrow-2',
        type: 'arrow',
        x: 100,
        y: 200,
        width: 80,
        height: 40,
        points: [
          [20, 30],
          [70, 90],
        ],
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const sanitized = sanitizeConvertedElements([arrowElement]);
      const res = sanitized[0] as unknown as MockTestElement;
      expect(res.x).toBe(120);
      expect(res.y).toBe(230);
      expect(res.points).toEqual([
        [0, 0],
        [50, 60],
      ]);
    });

    it('nullifies invalid startBinding and endBinding referencing missing element IDs', () => {
      const validNode = {
        id: 'node-A',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 60,
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const arrow = {
        id: 'arrow-binding',
        type: 'arrow',
        x: 100,
        y: 30,
        width: 100,
        height: 0,
        points: [
          [0, 0],
          [100, 0],
        ],
        startBinding: { elementId: 'node-A', focus: 0.1, gap: 1 },
        endBinding: { elementId: 'missing-node-B', focus: 0.1, gap: 1 },
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const sanitized = sanitizeConvertedElements([validNode, arrow]);
      const sanitizedArrow = sanitized.find((el) => el.id === 'arrow-binding') as unknown as MockTestElement;

      expect(sanitizedArrow.startBinding).toEqual({ elementId: 'node-A', focus: 0.1, gap: 1 });
      expect(sanitizedArrow.endBinding).toBeNull();
    });

    it('cleans boundElements on shapes to retain only valid element IDs', () => {
      const shape = {
        id: 'shape-1',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        boundElements: [
          { id: 'valid-arrow', type: 'arrow' },
          { id: 'deleted-arrow', type: 'arrow' },
        ],
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const validArrow = {
        id: 'valid-arrow',
        type: 'arrow',
        x: 50,
        y: 50,
        width: 50,
        height: 50,
        points: [
          [0, 0],
          [50, 50],
        ],
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const sanitized = sanitizeConvertedElements([shape, validArrow]);
      const sanitizedShape = sanitized.find((el) => el.id === 'shape-1') as unknown as MockTestElement;

      expect(sanitizedShape.boundElements).toEqual([{ id: 'valid-arrow', type: 'arrow' }]);
    });

    it('enforces 2 points for bound arrows and bidirectional boundElements on shapes', () => {
      const nodeA = {
        id: 'node-A',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const nodeB = {
        id: 'node-B',
        type: 'rectangle',
        x: 200,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const multiPointArrow = {
        id: 'arrow-multi',
        type: 'arrow',
        x: 100,
        y: 25,
        width: 100,
        height: 0,
        points: [
          [0, 0],
          [25, 10],
          [50, -10],
          [75, 10],
          [100, 0],
        ],
        startBinding: { elementId: 'node-A', focus: 0.1, gap: 1 },
        endBinding: { elementId: 'node-B', focus: -0.1, gap: 1 },
      } as unknown as Parameters<typeof sanitizeConvertedElements>[0][0];

      const sanitized = sanitizeConvertedElements([nodeA, nodeB, multiPointArrow]);
      const resArrow = sanitized.find((el) => el.id === 'arrow-multi') as unknown as MockTestElement;
      expect(resArrow.points).toEqual([
        [0, 0],
        [100, 0],
      ]);
      expect(resArrow.points?.length).toBe(2);

      const resNodeA = sanitized.find((el) => el.id === 'node-A') as unknown as MockTestElement;
      const resNodeB = sanitized.find((el) => el.id === 'node-B') as unknown as MockTestElement;

      expect(resNodeA.boundElements).toEqual([{ id: 'arrow-multi', type: 'arrow' }]);
      expect(resNodeB.boundElements).toEqual([{ id: 'arrow-multi', type: 'arrow' }]);
    });
  });

  describe('parseMarkdownToExcalidrawElements', () => {
    it('generates Excalidraw elements with unique regenerated IDs', async () => {
      const markdown = `
\`\`\`mermaid
flowchart TD
  Node1 --> Node2
\`\`\`
`;
      const result = await parseMarkdownToExcalidrawElements(markdown, false);
      expect(result.errors).toHaveLength(0);
      expect(result.elements.length).toBeGreaterThan(0);

      // Verify all IDs are unique strings
      const ids = result.elements.map((el) => el.id);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });

    it('stacks multiple diagrams vertically with second diagram minY >= first maxY + 120', async () => {
      const single1 = await parseMarkdownToExcalidrawElements(
        '```mermaid\nflowchart TD\n  TopA --> TopB\n```',
        false
      );
      const count1 = single1.elements.length;

      const markdown = `
\`\`\`mermaid
flowchart TD
  TopA --> TopB
\`\`\`

\`\`\`mermaid
flowchart TD
  BottomA --> BottomB
\`\`\`
`;
      const result = await parseMarkdownToExcalidrawElements(markdown, false);
      expect(result.errors).toHaveLength(0);
      expect(result.elements.length).toBeGreaterThanOrEqual(4);

      const firstDiagramElements = result.elements.slice(0, count1);
      const secondDiagramElements = result.elements.slice(count1);

      const firstBounds = excalidraw.getCommonBounds(
        firstDiagramElements as unknown as Parameters<typeof excalidraw.getCommonBounds>[0]
      );
      const secondBounds = excalidraw.getCommonBounds(
        secondDiagramElements as unknown as Parameters<typeof excalidraw.getCommonBounds>[0]
      );

      const firstMaxY = firstBounds[3];
      const secondMinY = secondBounds[1];

      expect(secondMinY).toBeGreaterThanOrEqual(firstMaxY + 120);
    });

    it('captures single-block syntax errors in errors array while allowing valid blocks to parse', async () => {
      const markdown = `
\`\`\`mermaid
flowchart TD
  ValidA --> ValidB
\`\`\`

\`\`\`mermaid
this is completely invalid mermaid syntax 9999 $$$$
\`\`\`
`;
      const result = await parseMarkdownToExcalidrawElements(markdown, false);
      expect(result.elements.length).toBeGreaterThan(0);
      expect(result.errors.length).toBe(1);
      expect(result.errors[0].blockIndex).toBe(1);
      expect(result.errors[0].error).toBeTruthy();
    });

    it('QA-09: parseMarkdownToExcalidrawElements parses diagram with YAML frontmatter and directives without syntax errors', async () => {
      const markdownWithFrontmatter = `
\`\`\`mermaid
---
title: Simple Process
config:
  theme: neutral
---
%%{init: {"theme": "base"}}%%
flowchart TD
  A[Start] --> B[Finish]
\`\`\`
`;
      const result = await parseMarkdownToExcalidrawElements(markdownWithFrontmatter, false);
      expect(result.errors).toHaveLength(0);
      expect(result.elements.length).toBeGreaterThan(0);
    });
  });

  describe('Export Engine (PNG, SVG, JSON, Clipboard)', () => {
    const mockElements = [
      { id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 100 },
    ] as unknown as Parameters<typeof downloadWhiteboardPng>[0];
    const mockFiles = {};

    it('downloadWhiteboardPng triggers a blob download without network requests', async () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-png-url');
      const revokeObjectURLMock = vi.fn();
      global.URL.createObjectURL = createObjectURLMock;
      global.URL.revokeObjectURL = revokeObjectURLMock;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      await downloadWhiteboardPng(mockElements, mockFiles, 'my-diagram.png', false);

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('downloadWhiteboardSvg serializes SVG and triggers download', async () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-svg-url');
      const revokeObjectURLMock = vi.fn();
      global.URL.createObjectURL = createObjectURLMock;
      global.URL.revokeObjectURL = revokeObjectURLMock;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      await downloadWhiteboardSvg(mockElements, mockFiles, 'my-diagram.svg', true);

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('downloadWhiteboardJson produces an .excalidraw file download', () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-json-url');
      const revokeObjectURLMock = vi.fn();
      global.URL.createObjectURL = createObjectURLMock;
      global.URL.revokeObjectURL = revokeObjectURLMock;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      downloadWhiteboardJson(mockElements, mockFiles, 'custom-whiteboard');

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });

    it('copyWhiteboardToClipboard calls exportToClipboard with png type', async () => {
      const exportSpy = vi.spyOn(excalidraw, 'exportToClipboard').mockResolvedValue();

      const success = await copyWhiteboardToClipboard(mockElements, mockFiles, false);

      expect(success).toBe(true);
      expect(exportSpy).toHaveBeenCalledTimes(1);
      expect(exportSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'png',
        })
      );
    });

    it('exportWhiteboardToMermaid parses shapes and arrows back into Mermaid syntax', () => {
      const nodeA = {
        id: 'node-1',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const nodeB = {
        id: 'node-2',
        type: 'diamond',
        x: 200,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const textA = {
        id: 'text-1',
        type: 'text',
        x: 10,
        y: 10,
        width: 80,
        height: 20,
        text: 'First Step',
        containerId: 'node-1',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const textB = {
        id: 'text-2',
        type: 'text',
        x: 210,
        y: 10,
        width: 80,
        height: 20,
        text: 'Decision?',
        containerId: 'node-2',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const arrow = {
        id: 'arrow-1',
        type: 'arrow',
        x: 100,
        y: 25,
        width: 100,
        height: 0,
        points: [
          [0, 0],
          [100, 0],
        ],
        startBinding: { elementId: 'node-1' },
        endBinding: { elementId: 'node-2' },
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const mermaidCode = exportWhiteboardToMermaid([nodeA, nodeB, textA, textB, arrow]);
      expect(mermaidCode).toContain('flowchart TD');
      expect(mermaidCode).toContain('node_1["First Step"]');
      expect(mermaidCode).toContain('node_2{"Decision?"}');
      expect(mermaidCode).toContain('node_1 --> node_2');
    });

    it('QA-09: exportWhiteboardToMermaid encodes quotes as #quot; in node labels, arrow labels, and standalone text', () => {
      const nodeA = {
        id: 'node-1',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const textA = {
        id: 'text-1',
        type: 'text',
        x: 10,
        y: 10,
        width: 80,
        height: 20,
        text: 'Hello "World"',
        containerId: 'node-1',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const nodeB = {
        id: 'node-2',
        type: 'diamond',
        x: 200,
        y: 0,
        width: 100,
        height: 50,
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const textB = {
        id: 'text-2',
        type: 'text',
        x: 210,
        y: 10,
        width: 80,
        height: 20,
        text: 'Check "Condition"',
        containerId: 'node-2',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const arrow = {
        id: 'arrow-1',
        type: 'arrow',
        x: 100,
        y: 25,
        width: 100,
        height: 0,
        points: [[0, 0], [100, 0]],
        startBinding: { elementId: 'node-1' },
        endBinding: { elementId: 'node-2' },
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const arrowText = {
        id: 'text-arrow',
        type: 'text',
        x: 150,
        y: 20,
        width: 50,
        height: 20,
        text: 'Says "Yes"',
        containerId: 'arrow-1',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];

      const mermaidCode = exportWhiteboardToMermaid([nodeA, nodeB, textA, textB, arrow, arrowText]);
      expect(mermaidCode).toContain('node_1["Hello #quot;World#quot;"]');
      expect(mermaidCode).toContain('node_2{"Check #quot;Condition#quot;"}');
      expect(mermaidCode).toContain('-->|"Says #quot;Yes#quot;"| node_2');
      expect(mermaidCode).not.toContain('\\"');

      // Standalone text nodes
      const standaloneText = {
        id: 'text-standalone',
        type: 'text',
        x: 0,
        y: 0,
        text: 'Standalone "Quoted"',
      } as unknown as Parameters<typeof exportWhiteboardToMermaid>[0][0];
      const standaloneMermaid = exportWhiteboardToMermaid([standaloneText]);
      expect(standaloneMermaid).toContain('["Standalone #quot;Quoted#quot;"]');
      expect(standaloneMermaid).not.toContain('\\"');
    });

    it('downloadMermaidMmd downloads diagram as an .mmd file', () => {
      const createObjectURLMock = vi.fn().mockReturnValue('blob:mock-mmd-url');
      const revokeObjectURLMock = vi.fn();
      global.URL.createObjectURL = createObjectURLMock;
      global.URL.revokeObjectURL = revokeObjectURLMock;

      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      downloadMermaidMmd('flowchart TD\n  A --> B', 'my-flowchart');

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('renderMermaidToExcalidrawSvg & ExcalidrawSvgLruCache', () => {
    beforeEach(() => {
      clearExcalidrawSvgCache();
    });

    it('converts flowchart to valid, sanitized SVG with comment provenance, no canvas, no foreignObject', async () => {
      const code = 'flowchart TD\n  Start[Start Node] --> Stop[Stop Node]';
      const svg = await renderMermaidToExcalidrawSvg(code);

      expect(svg).toContain('<svg');
      expect(svg).toContain('<!-- svg-source:excalidraw -->');
      expect(svg).not.toContain('<canvas');
      expect(svg).not.toContain('<foreignObject');
      expect(svg).not.toContain('<script');
    });

    it('caches generated SVG and achieves warm lookup with hits/misses telemetry', async () => {
      const code = 'flowchart LR\n  Alpha --> Beta';

      const statsBefore = getExcalidrawSvgCacheStats();
      expect(statsBefore.hits).toBe(0);
      expect(statsBefore.misses).toBe(0);

      const firstSvg = await renderMermaidToExcalidrawSvg(code);

      const statsMid = getExcalidrawSvgCacheStats();
      expect(statsMid.hits).toBe(0);
      expect(statsMid.misses).toBe(1);
      expect(statsMid.size).toBe(1);

      const warmStart = performance.now();
      const secondSvg = await renderMermaidToExcalidrawSvg(code);
      const warmDuration = performance.now() - warmStart;

      const statsAfter = getExcalidrawSvgCacheStats();
      expect(statsAfter.hits).toBe(1);
      expect(statsAfter.misses).toBe(1);
      expect(secondSvg).toBe(firstSvg);
      expect(warmDuration).toBeLessThan(10);
    });

    it('separates cache keys and generates distinct outputs for dark mode vs light mode', async () => {
      const code = 'flowchart TD\n  DarkLight[Theme Test]';

      const lightSvg = await renderMermaidToExcalidrawSvg(code, { isDark: false });
      const darkSvg = await renderMermaidToExcalidrawSvg(code, { isDark: true });

      expect(lightSvg).toContain('<svg');
      expect(darkSvg).toContain('<svg');
      expect(lightSvg).not.toBe(darkSvg);

      const stats = getExcalidrawSvgCacheStats();
      expect(stats.size).toBe(2);
      expect(stats.hits).toBe(0);
      expect(stats.misses).toBe(2);

      // Verify warm hits for both
      await renderMermaidToExcalidrawSvg(code, { isDark: false });
      await renderMermaidToExcalidrawSvg(code, { isDark: true });

      const statsAfter = getExcalidrawSvgCacheStats();
      expect(statsAfter.hits).toBe(2);
    });

    it('bypasses cache when bypassCache option is true', async () => {
      const code = 'flowchart TD\n  Bypass[Bypass Cache]';
      await renderMermaidToExcalidrawSvg(code);
      const initialStats = getExcalidrawSvgCacheStats();
      expect(initialStats.hits).toBe(0);

      await renderMermaidToExcalidrawSvg(code, { bypassCache: true });
      const bypassedStats = getExcalidrawSvgCacheStats();
      expect(bypassedStats.hits).toBe(0);
    });

    it('enforces LRU eviction capping at maxEntries', () => {
      const lru = new ExcalidrawSvgLruCache(3);
      lru.set('a', 'val_a');
      lru.set('b', 'val_b');
      lru.set('c', 'val_c');
      expect(lru.stats().size).toBe(3);

      // Access 'a' to make it most recently used; oldest becomes 'b'
      expect(lru.get('a')).toBe('val_a');

      // Add 'd' which should evict 'b'
      lru.set('d', 'val_d');
      expect(lru.stats().size).toBe(3);
      expect(lru.get('b')).toBeUndefined();
      expect(lru.get('a')).toBe('val_a');
      expect(lru.get('c')).toBe('val_c');
      expect(lru.get('d')).toBe('val_d');

      // Test 100-entry capacity eviction
      const lru100 = new ExcalidrawSvgLruCache(100);
      for (let i = 0; i < 110; i++) {
        lru100.set(`key-${i}`, `val-${i}`);
      }
      expect(lru100.stats().size).toBe(100);
      expect(lru100.get('key-0')).toBeUndefined();
      expect(lru100.get('key-9')).toBeUndefined();
      expect(lru100.get('key-10')).toBe('val-10');
      expect(lru100.get('key-109')).toBe('val-109');
    });

    it('rejects on invalid Mermaid syntax', async () => {
      await expect(
        renderMermaidToExcalidrawSvg('this is completely invalid mermaid syntax 12345')
      ).rejects.toThrow();
    });
  });
});
