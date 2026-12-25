import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'react-dom/server';
import {
  WorkspaceTreeSkeleton,
  OutlinePanelSkeleton,
  DialogSkeleton,
  EditorSkeleton,
  WhiteboardSkeleton,
} from '../../src/components/ui/skeletons';
import { getTopic, TOPIC_CATEGORIES } from '../../src/help/topics';

describe('Task 1: Skeleton Loading Components', () => {
  it('WorkspaceTreeSkeleton renders with matching dimensions and structure', () => {
    const html = renderToString(<WorkspaceTreeSkeleton />);
    expect(html).toContain('data-testid="workspace-tree-skeleton"');
    expect(html).toContain('w-64');
    expect(html).toContain('lg:w-72');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading workspace..."');

    // Verify presence of child skeleton shimmers (header, inputs, nested tree items)
    const shimmerCount = (html.match(/data-slot="skeleton"/g) || []).length;
    expect(shimmerCount).toBeGreaterThanOrEqual(10);
  });

  it('OutlinePanelSkeleton renders with matching dimensions and symbol rows', () => {
    const html = renderToString(<OutlinePanelSkeleton />);
    expect(html).toContain('data-testid="outline-panel-skeleton"');
    expect(html).toContain('w-64');
    expect(html).toContain('lg:w-72');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading outline..."');

    // Verify 8-10 symbol outline row shimmers
    const shimmerCount = (html.match(/data-slot="skeleton"/g) || []).length;
    expect(shimmerCount).toBeGreaterThanOrEqual(10);
  });

  it('DialogSkeleton renders dialog container with header, cards, and footer actions', () => {
    const html = renderToString(<DialogSkeleton />);
    expect(html).toContain('data-testid="dialog-skeleton"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');

    const shimmerCount = (html.match(/data-slot="skeleton"/g) || []).length;
    // Title, description, 2 cards, 2 footer buttons => at least 6 shimmers
    expect(shimmerCount).toBeGreaterThanOrEqual(6);
  });

  it('EditorSkeleton renders wireframe with zero visible text and matching gutter/body shimmers', () => {
    const html = renderToString(<EditorSkeleton />);
    expect(html).toContain('data-testid="editor-skeleton"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading workspace..."');
    expect(html).toContain('sr-only');

    // Stripped visible text outside sr-only should be empty
    const withoutSrOnly = html.replace(/<span class="sr-only"[^>]*>[\s\S]*?<\/span>/g, '');
    const textContent = withoutSrOnly.replace(/<[^>]+>/g, '').trim();
    expect(textContent).toBe('');

    const shimmerCount = (html.match(/data-slot="skeleton"/g) || []).length;
    expect(shimmerCount).toBeGreaterThanOrEqual(20);
  });

  it('WhiteboardSkeleton renders with matching dimensions, ARIA contracts, and zero px compliance', () => {
    const html = renderToString(<WhiteboardSkeleton />);
    expect(html).toContain('data-testid="whiteboard-skeleton"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading whiteboard..."');
    expect(html).toContain('Loading Excalidraw whiteboard…');

    const shimmerCount = (html.match(/data-slot="skeleton"/g) || []).length;
    expect(shimmerCount).toBeGreaterThanOrEqual(10);

    // Hard Rule: Zero px usage
    const pxMatches = html.match(/\b[0-9]+px\b/g) || [];
    expect(pxMatches).toHaveLength(0);
  });
});

describe('Task 2: Real Technical Limitations in Help / Man Page', () => {
  const topic = getTopic('limitations');

  it('registers limitations topic with required metadata', () => {
    expect(topic).toBeDefined();
    expect(topic?.id).toBe('limitations');
    expect(topic?.name).toBe('NOTEPADXX-LIMITATIONS — System Boundaries & Technical Constraints');
    expect(topic?.synopsis).toBe('/help limitations | /man limitations | Help Dialog Topic');
    expect(topic?.description).toContain('Architectural boundaries');
    expect(topic?.description).toContain('client-side isolation invariants');
  });

  it('contains all 7 mandatory architectural boundary sections', () => {
    expect(topic?.sections.length).toBe(7);
    const titles = topic?.sections.map((s) => s.title);
    expect(titles).toContain('BROWSER SANDBOX & LOCAL DISK ISOLATION');
    expect(titles).toContain('DOCUMENT SIZE & MEMORY THRESHOLDS');
    expect(titles).toContain('TREE-SITTER AST OUTLINES VS REMOTE LSP');
    expect(titles).toContain('CLIENT-SIDE HEADLESS PDF GENERATION');
    expect(titles).toContain('SANDBOXED MACROS & SCRIPT TRANSFORMATIONS');
    expect(titles).toContain('OFFLINE PWA & PERSISTENCE LIFECYCLE');
    expect(titles).toContain('WHITEBOARD VECTOR ENGINE & CANVAS BOUNDARIES');
  });

  it('verifies content accuracy for each limitation section', () => {
    const sectionMap = new Map(topic?.sections.map((s) => [s.title, s.content]));

    // 1. Browser Sandbox
    const sandbox = sectionMap.get('BROWSER SANDBOX & LOCAL DISK ISOLATION');
    expect(sandbox).toContain('Pure Client-Side Execution');
    expect(sandbox).toContain('File System Access API');
    expect(sandbox).toContain('Images/...');

    // 2. Document Size
    const docSize = sectionMap.get('DOCUMENT SIZE & MEMORY THRESHOLDS');
    expect(docSize).toContain('2 MiB');
    expect(docSize).toContain('10 MiB');
    expect(docSize).toContain('5,000 entries');

    // 3. Tree-Sitter vs LSP
    const treeSitter = sectionMap.get('TREE-SITTER AST OUTLINES VS REMOTE LSP');
    expect(treeSitter).toContain('Tree-Sitter');
    expect(treeSitter).toContain('Language Server Protocol');

    // 4. Client-Side PDF
    const pdf = sectionMap.get('CLIENT-SIDE HEADLESS PDF GENERATION');
    expect(pdf).toContain('PDF 1.4');
    expect(pdf).toContain('Type 1');

    // 5. Script sandbox
    const script = sectionMap.get('SANDBOXED MACROS & SCRIPT TRANSFORMATIONS');
    expect(script).toContain('5000ms');
    expect(script).toContain('Web Worker');

    // 6. Persistence lifecycle
    const pwa = sectionMap.get('OFFLINE PWA & PERSISTENCE LIFECYCLE');
    expect(pwa).toContain('IndexedDB');
    expect(pwa).toContain('/backup');

    // 7. Whiteboard vector engine
    const wb = sectionMap.get('WHITEBOARD VECTOR ENGINE & CANVAS BOUNDARIES');
    expect(wb).toContain('Pure Client-Side Excalidraw Engine');
    expect(wb).toContain('Dynamic Vector Binding');
  });

  it('resolves all required aliases: limits, constraints, boundaries, limitations', () => {
    expect(getTopic('limitations')).toBe(topic);
    expect(getTopic('limits')).toBe(topic);
    expect(getTopic('constraints')).toBe(topic);
    expect(getTopic('boundaries')).toBe(topic);
  });

  it('cross-links limitations in overview seeAlso array', () => {
    const overview = getTopic('overview');
    expect(overview?.seeAlso).toContain('limitations');
  });

  it('lists limitations under System & Storage in TOPIC_CATEGORIES', () => {
    const sysStorage = TOPIC_CATEGORIES.find((c) => c.name === 'System & Storage');
    expect(sysStorage).toBeDefined();
    expect(sysStorage?.topicIds).toContain('limitations');
  });
});

describe('Task 3: Author Attribution (Ali AlRashedi)', () => {
  it('attributes primary authorship to Ali AlRashedi before Ali Almahdi in about topic', () => {
    const about = getTopic('about');
    const description = about?.description ?? '';
    expect(description).toContain('Ali AlRashedi (2026)');
    expect(description).toContain('Ali Almahdi');
    expect(description).not.toContain('BATSS');
    expect(description.indexOf('Ali AlRashedi')).toBeLessThan(description.indexOf('Ali Almahdi'));

    const attribution = about?.sections.find((s) => s.title === 'ATTRIBUTION')?.content ?? '';
    expect(attribution).toContain('Ali AlRashedi');
    expect(attribution).toContain('Ali Almahdi');
    expect(attribution.indexOf('Ali AlRashedi')).toBeLessThan(attribution.indexOf('Ali Almahdi'));
  });

  it('attributes primary authorship to Ali AlRashedi before Ali Almahdi in overview topic', () => {
    const overview = getTopic('overview');
    const description = overview?.description ?? '';
    expect(description).toContain('Ali AlRashedi');
    expect(description).toContain('Ali Almahdi');
    expect(description.indexOf('Ali AlRashedi')).toBeLessThan(description.indexOf('Ali Almahdi'));

    const originContent = overview?.sections.find((s) => s.title === 'ORIGIN & DERIVATION')?.content ?? '';
    expect(originContent).toContain('Ali AlRashedi');
    expect(originContent).toContain('Ali Almahdi');
    expect(originContent).not.toContain('BATSS');
    expect(originContent.indexOf('Ali AlRashedi')).toBeLessThan(originContent.indexOf('Ali Almahdi'));
  });

  it('attributes primary authorship to Ali AlRashedi before Ali Almahdi in privacy topic', () => {
    const privacy = getTopic('privacy');
    const licenseContent =
      privacy?.sections.find((s) => s.title === 'OPEN SOURCE & MIT LICENSE')?.content ?? '';
    expect(licenseContent).toContain('Ali AlRashedi');
    expect(licenseContent).toContain('Ali Almahdi');
    expect(licenseContent.indexOf('Ali AlRashedi')).toBeLessThan(licenseContent.indexOf('Ali Almahdi'));
  });

  it('orders Ali AlRashedi before Ali Almahdi in NOTICE.md', () => {
    const noticeContent = readFileSync(resolve(__dirname, '../../NOTICE.md'), 'utf-8');
    expect(noticeContent).toContain('Ali AlRashedi');
    expect(noticeContent).toContain('Ali Almahdi');
    expect(noticeContent).toContain('MIT License');
    expect(noticeContent.indexOf('Ali AlRashedi')).toBeLessThan(noticeContent.indexOf('Ali Almahdi'));
  });
});
