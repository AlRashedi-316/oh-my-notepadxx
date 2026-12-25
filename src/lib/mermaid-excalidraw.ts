/**
 * Oh My NotepadXX — Offline Mermaid-to-Excalidraw Whiteboard Engine
 *
 * Converts Mermaid diagrams (flowcharts, sequence diagrams, class models, etc.)
 * from Markdown files or standalone .mermaid/.mmd files into interactive Excalidraw elements.
 * Multi-diagrams are stacked vertically with deterministic offsets and error isolation.
 * Provides 4 offline export formats: PNG, SVG, JSON (.excalidraw), and Clipboard copy.
 */

import {
  convertToExcalidrawElements,
  getCommonBounds,
  exportToBlob,
  exportToSvg,
  serializeAsJSON,
  exportToClipboard,
} from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import type { BinaryFiles } from '@excalidraw/excalidraw/types';
import { parseMermaidToExcalidraw } from '@excalidraw/mermaid-to-excalidraw';
import { prepareMermaidSource, sanitizeMermaidSvg } from './preview-policy';
import { fnv1a } from './hash';

export interface MermaidBlock {
  source: string;
  index: number;
  startLine?: number;
}

export interface DiagramConversionResult {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  errors: Array<{ blockIndex: number; error: string }>;
}

export interface ParseOptions {
  verticalSpacing?: number;
  fontSize?: number;
}

export interface ExcalidrawSvgOptions {
  isDark?: boolean;
  bypassCache?: boolean;
  fontSize?: number;
}

export interface ExcalidrawSvgCacheStats {
  size: number;
  maxSize: number;
  hits: number;
  misses: number;
}

/**
 * Extracts Mermaid diagram blocks from document content.
 * Supports Markdown ```mermaid / ~~~mermaid code fences,
 * as well as raw content for .mermaid / .mmd files.
 */
export function extractMermaidBlocks(content: string, isMermaidFile: boolean): MermaidBlock[] {
  if (!content || !content.trim()) {
    return [];
  }

  const lines = content.split(/\r?\n/);
  const blocks: MermaidBlock[] = [];

  let inBlock = false;
  let fenceChar = '';
  let fenceLength = 0;
  let blockLines: string[] = [];
  let blockStartLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;

    if (!inBlock) {
      const match = line.match(/^\s*(`{3,}|~{3,})\s*mermaid\b/i);
      if (match) {
        inBlock = true;
        fenceChar = match[1][0];
        fenceLength = match[1].length;
        blockLines = [];
        blockStartLine = lineNumber;
      }
    } else {
      const closeRegex = new RegExp(`^\\s*\\${fenceChar}{${fenceLength},}\\s*$`);
      if (closeRegex.test(line)) {
        blocks.push({
          source: blockLines.join('\n').trim(),
          index: blocks.length,
          startLine: blockStartLine,
        });
        inBlock = false;
        blockLines = [];
      } else {
        blockLines.push(line);
      }
    }
  }

  // If unclosed fence at EOF, capture what was parsed
  if (inBlock && blockLines.length > 0) {
    blocks.push({
      source: blockLines.join('\n').trim(),
      index: blocks.length,
      startLine: blockStartLine,
    });
  }

  if (isMermaidFile && blocks.length === 0 && content.trim().length > 0) {
    return [
      {
        source: content.trim(),
        index: 0,
        startLine: 1,
      },
    ];
  }

  return blocks;
}

/**
 * Sanitizes Excalidraw elements converted from Mermaid diagrams:
 * 1. For linear elements (arrows, lines):
 *    - Guarantees at least 2 points (fallback [[0, 0], [width || 100, height || 0]]).
 *    - Normalizes points[0] to [0, 0], shifting origin (x, y) by [ox, oy] and offsetting all points.
 *    - Cleans startBinding / endBinding pointing to non-existent element IDs (sets to null).
 *    - When an arrow has startBinding or endBinding, enforces exactly 2 points:
 *      [[0, 0], points[points.length - 1]], ensuring isLinearElementSimple(element) is true
 *      in Excalidraw, so both endpoints dynamically track connected boxes during drag.
 * 2. For shapes:
 *    - Cleans boundElements pointing to non-existent element IDs.
 *    - Enforces bidirectional consistency: ensures shape.boundElements contains reciprocal
 *      { id: arrow.id, type: 'arrow' } references for all bound arrows.
 */
export function sanitizeConvertedElements(elements: ExcalidrawElement[]): ExcalidrawElement[] {
  if (!elements || elements.length === 0) {
    return [];
  }

  const validIds = new Set(elements.map((el) => el.id));
  const shapeBoundArrows = new Map<string, Set<string>>();

  // First pass: sanitize linear elements, normalize origins & points, and track bindings
  const sanitizedLinearElements = elements.map((el) => {
    let updated = { ...el };

    if (updated.type === 'arrow' || updated.type === 'line') {
      const linear = updated as unknown as {
        width?: number;
        height?: number;
        points?: [number, number][];
        startBinding?: { elementId: string } | null;
        endBinding?: { elementId: string } | null;
      };

      let points: [number, number][] = Array.isArray(linear.points)
        ? linear.points.map((pt) => [pt[0], pt[1]] as [number, number])
        : [];

      if (points.length < 2) {
        points = [
          [0, 0],
          [linear.width || 100, linear.height || 0],
        ];
      }

      const [ox, oy] = points[0];
      if (ox !== 0 || oy !== 0) {
        updated.x += ox;
        updated.y += oy;
        points = points.map(([px, py]) => [px - ox, py - oy]);
      }
      points[0] = [0, 0];

      let startBinding = linear.startBinding ?? null;
      if (startBinding && !validIds.has(startBinding.elementId)) {
        startBinding = null;
      }

      let endBinding = linear.endBinding ?? null;
      if (endBinding && !validIds.has(endBinding.elementId)) {
        endBinding = null;
      }

      if (updated.type === 'arrow' && (startBinding || endBinding)) {
        const lastPoint = points[points.length - 1] || [linear.width || 100, linear.height || 0];
        points = [
          [0, 0],
          [lastPoint[0], lastPoint[1]],
        ];
      }

      if (startBinding?.elementId) {
        let arrowSet = shapeBoundArrows.get(startBinding.elementId);
        if (!arrowSet) {
          arrowSet = new Set();
          shapeBoundArrows.set(startBinding.elementId, arrowSet);
        }
        arrowSet.add(updated.id);
      }

      if (endBinding?.elementId) {
        let arrowSet = shapeBoundArrows.get(endBinding.elementId);
        if (!arrowSet) {
          arrowSet = new Set();
          shapeBoundArrows.set(endBinding.elementId, arrowSet);
        }
        arrowSet.add(updated.id);
      }

      updated = {
        ...updated,
        points: points as unknown as typeof updated extends { points: infer P } ? P : never,
        startBinding: startBinding as unknown as typeof updated extends { startBinding: infer S } ? S : never,
        endBinding: endBinding as unknown as typeof updated extends { endBinding: infer E } ? E : never,
      };
    }

    return updated as ExcalidrawElement;
  });

  // Second pass: sanitize and enforce bidirectional consistency on shape.boundElements
  return sanitizedLinearElements.map((el) => {
    let updated = { ...el };
    const withBound = updated as unknown as {
      boundElements?: Array<{ id: string; type: string }> | null;
    };

    let boundList: Array<{ id: string; type: string }> = [];
    if (withBound.boundElements && Array.isArray(withBound.boundElements)) {
      boundList = withBound.boundElements.filter((b) => b && validIds.has(b.id));
    }

    const boundArrowIds = shapeBoundArrows.get(updated.id);
    if (boundArrowIds) {
      for (const arrowId of boundArrowIds) {
        if (!boundList.some((b) => b.id === arrowId)) {
          boundList.push({ id: arrowId, type: 'arrow' });
        }
      }
    }

    updated = {
      ...updated,
      boundElements:
        boundList.length > 0
          ? (boundList as unknown as typeof updated extends { boundElements: infer B } ? B : never)
          : null,
    };

    return updated as ExcalidrawElement;
  });
}

/**
 * Parses Mermaid diagrams from Markdown or raw source into Excalidraw elements.
 * Multi-diagrams are stacked vertically with configurable spacing (default 120).
 * Errors in individual blocks are isolated so other valid blocks succeed.
 */
export async function parseMarkdownToExcalidrawElements(
  content: string,
  isMermaidFile: boolean,
  options?: ParseOptions
): Promise<DiagramConversionResult> {
  const blocks = extractMermaidBlocks(content, isMermaidFile);

  if (blocks.length === 0) {
    return {
      elements: [],
      files: {},
      errors: [],
    };
  }

  const allElements: ExcalidrawElement[] = [];
  let allFiles: BinaryFiles = {};
  const errors: Array<{ blockIndex: number; error: string }> = [];

  const verticalSpacing = options?.verticalSpacing ?? 120;
  let currentYOffset = 0;

  for (const block of blocks) {
    if (!block.source.trim()) {
      continue;
    }

    try {
      const config = options?.fontSize
        ? { themeVariables: { fontSize: `${options.fontSize}` } }
        : undefined;

      const cleanSource = prepareMermaidSource(block.source);
      const result = await parseMermaidToExcalidraw(cleanSource, config);

      if (result.files) {
        allFiles = { ...allFiles, ...result.files };
      }

      const rawElements =
        result.elements && result.elements.length > 0
          ? convertToExcalidrawElements(result.elements, { regenerateIds: true })
          : [];

      const elements = sanitizeConvertedElements(rawElements as ExcalidrawElement[]);

      if (elements.length > 0) {
        const [, minY, , maxY] = getCommonBounds(elements);
        const diagramHeight = maxY - minY;
        const shiftY = currentYOffset - minY;

        const shiftedElements = elements.map((el) => ({
          ...el,
          y: el.y + shiftY,
        }));

        allElements.push(...(shiftedElements as ExcalidrawElement[]));
        currentYOffset += diagramHeight + verticalSpacing;
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push({ blockIndex: block.index, error: message });
    }
  }

  return {
    elements: allElements,
    files: allFiles,
    errors,
  };
}

/**
 * Downloads the current Excalidraw whiteboard scene as a raster PNG.
 */
export async function downloadWhiteboardPng(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  fileName: string = 'whiteboard.png',
  isDark: boolean = false
): Promise<void> {
  const blob = await exportToBlob({
    elements: elements as unknown as NonNullable<Parameters<typeof exportToBlob>[0]>['elements'],
    files,
    appState: {
      exportWithDarkMode: Boolean(isDark),
      exportBackground: true,
    },
    mimeType: 'image/png',
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Downloads the current Excalidraw whiteboard scene as a vector SVG.
 */
export async function downloadWhiteboardSvg(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  fileName: string = 'whiteboard.svg',
  isDark: boolean = false
): Promise<void> {
  const svg = await exportToSvg({
    elements: elements as unknown as NonNullable<Parameters<typeof exportToSvg>[0]>['elements'],
    files,
    appState: {
      exportWithDarkMode: Boolean(isDark),
      exportBackground: true,
    },
  });

  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(svg);
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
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
 * Downloads the current Excalidraw whiteboard scene as a native .excalidraw JSON file.
 */
export function downloadWhiteboardJson(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  fileName: string = 'whiteboard.excalidraw'
): void {
  const json = serializeAsJSON(
    elements as unknown as Parameters<typeof serializeAsJSON>[0],
    { exportWithDarkMode: false, viewBackgroundColor: '#ffffff' } as unknown as Parameters<typeof serializeAsJSON>[1],
    files,
    'local'
  );

  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const name =
    fileName.endsWith('.excalidraw') || fileName.endsWith('.json')
      ? fileName
      : `${fileName}.excalidraw`;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Copies the current Excalidraw whiteboard scene to the system clipboard as a PNG image.
 */
export async function copyWhiteboardToClipboard(
  elements: readonly ExcalidrawElement[],
  files: BinaryFiles,
  isDark: boolean = false
): Promise<boolean> {
  try {
    await exportToClipboard({
      elements: elements as unknown as NonNullable<Parameters<typeof exportToClipboard>[0]>['elements'],
      files,
      appState: {
        exportWithDarkMode: Boolean(isDark),
        exportBackground: true,
      },
      type: 'png',
    });
    return true;
  } catch (err) {
    console.warn('Failed to copy whiteboard to clipboard:', err);
    return false;
  }
}

/**
 * Converts Excalidraw vector shapes, text elements, and arrows back into clean Mermaid flowchart code.
 */
export function exportWhiteboardToMermaid(elements: readonly ExcalidrawElement[]): string {
  if (!elements || elements.length === 0) {
    return `flowchart TD\n    Start["Start"] --> End["End"]`;
  }

  // Extract text map for container-bound text or coordinate proximity
  const textElements = elements.filter((el) => el.type === 'text' && !el.isDeleted);
  const textByContainerId = new Map<string, string>();
  for (const t of textElements) {
    const containerId = (t as unknown as { containerId?: string }).containerId;
    const textVal = (t as unknown as { text?: string }).text?.trim();
    if (containerId && textVal) {
      textByContainerId.set(containerId, textVal);
    }
  }

  // Find all shapes
  const shapeTypes = new Set(['rectangle', 'diamond', 'ellipse']);
  const shapes = elements.filter((el) => shapeTypes.has(el.type) && !el.isDeleted);

  // If no shapes, check if there are standalone text or arrows
  if (shapes.length === 0) {
    if (textElements.length > 0) {
      const lines = ['flowchart TD'];
      textElements.forEach((t, i) => {
        const textVal = (t as unknown as { text?: string }).text?.trim() || `Node_${i + 1}`;
        const safeId = `node_${i + 1}`;
        lines.push(`    ${safeId}["${textVal.replace(/"/g, '#quot;')}"]`);
      });
      return lines.join('\n');
    }
    return `flowchart TD\n    Start["Start"] --> End["End"]`;
  }

  // Map each shape to a clean Mermaid node ID and formatted label
  const shapeNodeMap = new Map<string, { id: string; label: string; declaration: string }>();

  shapes.forEach((shape, idx) => {
    const rawId = shape.id;
    const cleanId = `node_${idx + 1}`;

    // Determine label
    let label = textByContainerId.get(rawId);
    if (!label) {
      // Find text element inside or overlapping shape bounds
      const matchingText = textElements.find((t) => {
        const tx = t.x;
        const ty = t.y;
        return (
          tx >= shape.x &&
          tx <= shape.x + shape.width &&
          ty >= shape.y &&
          ty <= shape.y + shape.height
        );
      });
      if (matchingText) {
        label = (matchingText as unknown as { text?: string }).text?.trim();
      }
    }
    if (!label) {
      label = `Node ${idx + 1}`;
    }

    const safeLabel = label.replace(/"/g, '#quot;').replace(/\n/g, '<br/>');

    let declaration = '';
    if (shape.type === 'diamond') {
      declaration = `${cleanId}{"${safeLabel}"}`;
    } else if (shape.type === 'ellipse') {
      declaration = `${cleanId}(["${safeLabel}"])`;
    } else {
      declaration = `${cleanId}["${safeLabel}"]`;
    }

    shapeNodeMap.set(rawId, { id: cleanId, label, declaration });
  });

  // Find all arrows
  const arrows = elements.filter((el) => el.type === 'arrow' && !el.isDeleted);
  const connections: string[] = [];

  for (const arrow of arrows) {
    const linear = arrow as unknown as {
      startBinding?: { elementId: string } | null;
      endBinding?: { elementId: string } | null;
    };

    const startNode = linear.startBinding?.elementId
      ? shapeNodeMap.get(linear.startBinding.elementId)
      : null;
    const endNode = linear.endBinding?.elementId
      ? shapeNodeMap.get(linear.endBinding.elementId)
      : null;

    if (startNode && endNode) {
      // Check for arrow label
      const arrowText = textByContainerId.get(arrow.id);
      if (arrowText) {
        connections.push(
          `    ${startNode.id} -->|"${arrowText.replace(/"/g, '#quot;')}"| ${endNode.id}`
        );
      } else {
        connections.push(`    ${startNode.id} --> ${endNode.id}`);
      }
    }
  }

  const lines = ['flowchart TD'];

  // Declare all nodes
  for (const node of shapeNodeMap.values()) {
    lines.push(`    ${node.declaration}`);
  }

  // Declare all connections
  for (const conn of connections) {
    lines.push(conn);
  }

  return lines.join('\n');
}

/**
 * Downloads a Mermaid syntax string as an offline .mmd file.
 */
export function downloadMermaidMmd(code: string, fileName: string = 'diagram.mmd'): void {
  const cleanName =
    fileName.endsWith('.mmd') || fileName.endsWith('.mermaid') ? fileName : `${fileName}.mmd`;
  const blob = new Blob([code], { type: 'text/vnd.mermaid;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = cleanName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export class ExcalidrawSvgLruCache {
  private readonly maxEntries: number;
  private readonly cache = new Map<string, string>();
  private hitCount = 0;
  private missCount = 0;

  constructor(maxEntries = 100) {
    this.maxEntries = maxEntries;
  }

  get(key: string): string | undefined {
    const val = this.cache.get(key);
    if (val !== undefined) {
      this.hitCount++;
      // Re-insert to mark as most recently used (LRU)
      this.cache.delete(key);
      this.cache.set(key, val);
      return val;
    }
    this.missCount++;
    return undefined;
  }

  set(key: string, val: string): void {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxEntries) {
      // Evict oldest entry (first item in Map iterator)
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, val);
  }

  clear(): void {
    this.cache.clear();
    this.hitCount = 0;
    this.missCount = 0;
  }

  stats(): ExcalidrawSvgCacheStats {
    return {
      size: this.cache.size,
      maxSize: this.maxEntries,
      hits: this.hitCount,
      misses: this.missCount,
    };
  }
}

function parseHexColor(color: string): [number, number, number] | null {
  const c = color.trim().toLowerCase();
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
  if (m3) return [parseInt(m3[1] + m3[1], 16), parseInt(m3[2] + m3[2], 16), parseInt(m3[3] + m3[3], 16)];
  const m6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?$/.exec(c);
  if (m6) return [parseInt(m6[1], 16), parseInt(m6[2], 16), parseInt(m6[3], 16)];
  return null;
}

function luminance(color: string): number | null {
  if (color.trim().toLowerCase() === 'black') return 0;
  if (color.trim().toLowerCase() === 'white') return 1;
  const rgb = parseHexColor(color);
  if (!rgb) return null;
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

function isTransparentColor(color: string | undefined): boolean {
  const c = (color ?? '').trim().toLowerCase();
  return c === '' || c === 'transparent' || c === 'none';
}

/** True for black / near-black / dark-gray colors that are unreadable on a dark canvas. */
function isDarkColor(color: string | undefined): boolean {
  if (isTransparentColor(color)) return false;
  const l = luminance(color as string);
  return l !== null && l < 0.4;
}

/** True for white / near-white fills that would glare on a dark canvas. */
function isLightFill(color: string | undefined): boolean {
  if (isTransparentColor(color)) return false;
  const l = luminance(color as string);
  return l !== null && l > 0.85;
}

/**
 * Re-colors converted Mermaid elements for dark surfaces. Mermaid's default (light) palette emits
 * near-black strokes/text which are invisible on the dark preview container.
 */
export function adaptElementsForTheme(
  elements: ExcalidrawElement[],
  isDark: boolean
): ExcalidrawElement[] {
  if (!isDark) return elements;

  return elements.map((el) => {
    const overrides: { strokeColor?: string; backgroundColor?: string } = {};
    const needsStroke = !el.strokeColor || isDarkColor(el.strokeColor);
    if (el.type === 'text') {
      if (needsStroke) overrides.strokeColor = '#f4f4f5';
    } else if (el.type === 'arrow' || el.type === 'line') {
      if (needsStroke) overrides.strokeColor = '#e4e4e7';
    } else {
      if (needsStroke) overrides.strokeColor = '#d4d4d8';
      if (isLightFill(el.backgroundColor)) overrides.backgroundColor = '#27272a';
    }
    return Object.keys(overrides).length > 0 ? ({ ...el, ...overrides } as ExcalidrawElement) : el;
  });
}

// Module-level singleton instance (max 100 entries)
const globalExcalidrawSvgCache = new ExcalidrawSvgLruCache(100);

export function clearExcalidrawSvgCache(): void {
  globalExcalidrawSvgCache.clear();
}

export function getExcalidrawSvgCacheStats(): ExcalidrawSvgCacheStats {
  return globalExcalidrawSvgCache.stats();
}

/**
 * Converts Mermaid diagram source into an offline, sanitized Excalidraw hand-drawn SVG string.
 * Uses in-memory LRU caching, fnv1a hashing, and skipInliningFonts.
 */
export async function renderMermaidToExcalidrawSvg(
  source: string,
  options?: ExcalidrawSvgOptions
): Promise<string> {
  const cleanCode = prepareMermaidSource(source);
  const isDark = Boolean(options?.isDark);
  const cacheKey = `${fnv1a(cleanCode)}:${isDark ? 'dark' : 'light'}${options?.fontSize ? `:${options.fontSize}` : ''}`;

  if (!options?.bypassCache) {
    const cached = globalExcalidrawSvgCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }
  }

  const config = {
    theme: isDark ? ('dark' as const) : ('default' as const),
    themeVariables: {
      darkMode: isDark,
      ...(options?.fontSize ? { fontSize: `${options.fontSize}` } : {}),
    },
  };

  const result = await parseMermaidToExcalidraw(cleanCode, config);

  const rawElements =
    result.elements && result.elements.length > 0
      ? convertToExcalidrawElements(result.elements, { regenerateIds: true })
      : [];

  const elements = adaptElementsForTheme(
    sanitizeConvertedElements(rawElements as ExcalidrawElement[]),
    isDark
  );

  const svg = await exportToSvg({
    elements: elements as unknown as NonNullable<Parameters<typeof exportToSvg>[0]>['elements'],
    files: result.files || {},
    appState: {
      // Dark colors are applied explicitly by adaptElementsForTheme. Excalidraw's
      // exportWithDarkMode emits a CSS `filter="invert(...)"` attribute on <svg>, which is not
      // reliably honored once the SVG is sanitized and injected into the preview via innerHTML
      // (and would double-invert our explicit light colors where it is honored).
      exportWithDarkMode: false,
      exportBackground: false,
    },
    skipInliningFonts: true,
  });

  const serializer = new XMLSerializer();
  const rawSvg = serializer.serializeToString(svg);
  const cleanSvg = sanitizeMermaidSvg(rawSvg, { allowExternalResources: false });

  if (!cleanSvg.includes('<svg')) {
    throw new Error('SVG sanitizer unavailable.');
  }

  if (!options?.bypassCache) {
    globalExcalidrawSvgCache.set(cacheKey, cleanSvg);
  }

  return cleanSvg;
}
