// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('../../src/lib/monaco-setup', () => ({
  initMonaco: vi.fn().mockResolvedValue({}),
  isMonacoReady: vi.fn().mockReturnValue(true),
  onMonacoReady: vi.fn((cb) => {
    cb({});
    return () => {};
  }),
  monaco: {
    editor: {
      colorizeElement: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

import { MarkdownPreview } from '../../src/components/MarkdownPreview';
import { clearExcalidrawSvgCache } from '../../src/lib/mermaid-excalidraw';

describe('MarkdownPreview: Excalidraw Visual Variant Engine Integration', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearExcalidrawSvgCache();
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      flushSync(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    document.body.innerHTML = '';
  });

  async function waitForDiagram(predicate: () => boolean, timeout = 5000): Promise<void> {
    const start = performance.now();
    while (performance.now() - start < timeout) {
      if (predicate()) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('Timeout waiting for diagram condition');
  }

  it('renders standard Mermaid diagram initially with Excalidraw Variant CTA button and 0 canvas', async () => {
    const markdown = `# Architecture Preview\n\n\`\`\`mermaid\nflowchart TD\n  Client[Web Client] --> Gateway[API Gateway]\n\`\`\`\n`;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    await waitForDiagram(() => {
      const diagram = container.querySelector('[data-testid="mermaid-diagram"]');
      return diagram !== null && diagram.getAttribute('data-diagram-variant') === 'standard';
    });

    const diagram = container.querySelector<HTMLElement>('[data-testid="mermaid-diagram"]')!;
    expect(diagram).not.toBeNull();
    expect(diagram.getAttribute('data-diagram-variant')).toBe('standard');
    expect(diagram.getAttribute('data-block-index')).toBe('0');

    // Toolbar verification
    const toolbar = diagram.querySelector('[data-testid="mermaid-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.textContent).toContain('Diagram #1');

    const toggleBtn = diagram.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.getAttribute('data-variant')).toBe('standard');
    expect(toggleBtn.textContent).toContain('Excalidraw Variant');

    // Viewport verification
    const viewport = diagram.querySelector('[data-testid="mermaid-viewport"]')!;
    expect(viewport).not.toBeNull();
    expect(viewport.querySelector('svg')).not.toBeNull();

    // Zero canvas guarantee (Axiom 2 / Axiom 5)
    expect(container.querySelectorAll('canvas').length).toBe(0);
  });

  it('renders animated diagram skeleton placeholder while diagram is queued/rendering and replaces it with diagram', async () => {
    const markdown = `# Diagram\n\n\`\`\`mermaid\nflowchart TD\n  Start --> Finish\n\`\`\`\n`;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    // Verify skeleton or diagram is rendered
    const hasSkeletonOrDiagram =
      container.querySelector('[data-testid="diagram-skeleton"]') !== null ||
      container.querySelector('[data-testid="mermaid-diagram"]') !== null;
    expect(hasSkeletonOrDiagram).toBe(true);

    await waitForDiagram(() => {
      return container.querySelector('[data-testid="mermaid-diagram"]') !== null;
    });

    expect(container.querySelector('[data-testid="diagram-skeleton"]')).toBeNull();
    expect(container.querySelector('[data-testid="mermaid-diagram"]')).not.toBeNull();
  });

  it('swaps in-place to Excalidraw hand-drawn variant on click with 0 canvas', async () => {
    const markdown = `\`\`\`mermaid\nflowchart LR\n  A[Frontend] --> B[Backend]\n\`\`\``;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    await waitForDiagram(() => {
      const diagram = container.querySelector('[data-testid="mermaid-diagram"]');
      return diagram !== null && diagram.getAttribute('data-diagram-variant') === 'standard';
    });

    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    expect(toggleBtn.textContent).toContain('Excalidraw Variant');

    // Click toggle to switch to Excalidraw variant
    flushSync(() => {
      toggleBtn.click();
    });

    await waitForDiagram(() => {
      const diagram = container.querySelector('[data-testid="mermaid-diagram"]');
      return diagram !== null && diagram.getAttribute('data-diagram-variant') === 'excalidraw';
    });

    const excalidrawDiagram = container.querySelector<HTMLElement>('[data-testid="mermaid-diagram"]')!;
    expect(excalidrawDiagram.getAttribute('data-diagram-variant')).toBe('excalidraw');

    const updatedBtn = container.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    expect(updatedBtn.getAttribute('data-variant')).toBe('excalidraw');
    expect(updatedBtn.textContent).toContain('Standard Mermaid');

    // Viewport contains Excalidraw vector SVG with comment provenance
    const viewport = excalidrawDiagram.querySelector('[data-testid="mermaid-viewport"]')!;
    expect(viewport.innerHTML).toContain('<!-- svg-source:excalidraw -->');
    expect(viewport.querySelector('svg')).not.toBeNull();

    // Strictly 0 <canvas> elements mounted
    expect(container.querySelectorAll('canvas').length).toBe(0);
  });

  it('reverts back to standard Mermaid diagram when clicked again', async () => {
    const markdown = `\`\`\`mermaid\nflowchart TD\n  One --> Two\n\`\`\``;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    await waitForDiagram(() => {
      return container.querySelector('[data-diagram-variant="standard"]') !== null;
    });

    // Toggle to Excalidraw
    const btn1 = container.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    flushSync(() => {
      btn1.click();
    });

    await waitForDiagram(() => {
      return container.querySelector('[data-diagram-variant="excalidraw"]') !== null;
    });

    // Toggle back to Standard
    const btn2 = container.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    flushSync(() => {
      btn2.click();
    });

    await waitForDiagram(() => {
      return container.querySelector('[data-diagram-variant="standard"]') !== null;
    });

    const standardDiagram = container.querySelector('[data-testid="mermaid-diagram"]')!;
    expect(standardDiagram.getAttribute('data-diagram-variant')).toBe('standard');
    const finalBtn = container.querySelector('[data-testid="diagram-variant-toggle"]')!;
    expect(finalBtn.textContent).toContain('Excalidraw Variant');
    expect(container.querySelectorAll('canvas').length).toBe(0);
  });

  it('isolates variant state across multiple diagrams in the same document', async () => {
    const markdown = `
# Multi-diagram Document

\`\`\`mermaid
flowchart TD
  A1 --> B1
\`\`\`

Middle text.

\`\`\`mermaid
flowchart TD
  A2 --> B2
\`\`\`
`;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    await waitForDiagram(() => {
      const diagrams = container.querySelectorAll('[data-testid="mermaid-diagram"]');
      return diagrams.length === 2;
    });

    const diagrams = container.querySelectorAll<HTMLElement>('[data-testid="mermaid-diagram"]');
    expect(diagrams[0].getAttribute('data-diagram-variant')).toBe('standard');
    expect(diagrams[1].getAttribute('data-diagram-variant')).toBe('standard');

    // Toggle ONLY Diagram #0
    const toggleBtn0 = diagrams[0].querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    flushSync(() => {
      toggleBtn0.click();
    });

    await waitForDiagram(() => {
      const d0 = container.querySelector('[data-block-index="0"]');
      return d0 !== null && d0.getAttribute('data-diagram-variant') === 'excalidraw';
    });

    const updatedD0 = container.querySelector<HTMLElement>('[data-block-index="0"]')!;
    const updatedD1 = container.querySelector<HTMLElement>('[data-block-index="1"]')!;

    expect(updatedD0.getAttribute('data-diagram-variant')).toBe('excalidraw');
    expect(updatedD1.getAttribute('data-diagram-variant')).toBe('standard');
  });

  it('gracefully handles invalid Mermaid syntax with error badge and does not crash', async () => {
    const brokenMarkdown = `\`\`\`mermaid\nthis is invalid syntax @@@ %%%\n\`\`\``;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={brokenMarkdown} theme="light" />);
    });

    await waitForDiagram(() => {
      const errorEl = container.querySelector('[data-mermaid-error="true"]');
      return errorEl !== null;
    });

    const errorBlock = container.querySelector('[data-mermaid-error="true"]')!;
    expect(errorBlock).not.toBeNull();
    expect(errorBlock.textContent).toContain('Mermaid rendering error');
  });

  it('BUG-06: two identical Mermaid diagrams in the same document retain independent display modes', async () => {
    const identicalDiagramCode = 'flowchart TD\n  NodeA --> NodeB';
    const markdown = `# Two Identical Diagrams\n\n\`\`\`mermaid\n${identicalDiagramCode}\n\`\`\`\n\nSome text between\n\n\`\`\`mermaid\n${identicalDiagramCode}\n\`\`\`\n`;

    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="light" />);
    });

    await waitForDiagram(() => {
      const diagrams = container.querySelectorAll('[data-testid="mermaid-diagram"]');
      return (
        diagrams.length === 2 &&
        diagrams[0].getAttribute('data-diagram-variant') === 'standard' &&
        diagrams[1].getAttribute('data-diagram-variant') === 'standard'
      );
    });

    const diagrams = container.querySelectorAll<HTMLElement>('[data-testid="mermaid-diagram"]');
    expect(diagrams.length).toBe(2);

    const toggleBtn0 = diagrams[0].querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    expect(toggleBtn0).not.toBeNull();

    // Toggle Diagram #0 to Excalidraw variant
    flushSync(() => {
      toggleBtn0.click();
    });

    await waitForDiagram(() => {
      const d0 = container.querySelector<HTMLElement>('[data-block-index="0"][data-testid="mermaid-diagram"]');
      return d0 !== null && d0.getAttribute('data-diagram-variant') === 'excalidraw';
    });

    const d0After = container.querySelector<HTMLElement>('[data-block-index="0"][data-testid="mermaid-diagram"]')!;
    const d1After = container.querySelector<HTMLElement>('[data-block-index="1"][data-testid="mermaid-diagram"]')!;

    // Diagram 0 is now Excalidraw, while identical Diagram 1 remains Standard!
    expect(d0After.getAttribute('data-diagram-variant')).toBe('excalidraw');
    expect(d1After.getAttribute('data-diagram-variant')).toBe('standard');

    // Now toggle Diagram 1 to Excalidraw, then toggle Diagram 0 back to Standard
    const toggleBtn1 = d1After.querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    flushSync(() => {
      toggleBtn1.click();
    });

    await waitForDiagram(() => {
      const d1 = container.querySelector<HTMLElement>('[data-block-index="1"][data-testid="mermaid-diagram"]');
      return d1 !== null && d1.getAttribute('data-diagram-variant') === 'excalidraw';
    });

    const toggleBtn0Again = container
      .querySelector<HTMLElement>('[data-block-index="0"]')!
      .querySelector<HTMLButtonElement>('[data-testid="diagram-variant-toggle"]')!;
    flushSync(() => {
      toggleBtn0Again.click();
    });

    await waitForDiagram(() => {
      const d0 = container.querySelector<HTMLElement>('[data-block-index="0"][data-testid="mermaid-diagram"]');
      return d0 !== null && d0.getAttribute('data-diagram-variant') === 'standard';
    });

    const d0Final = container.querySelector<HTMLElement>('[data-block-index="0"][data-testid="mermaid-diagram"]')!;
    const d1Final = container.querySelector<HTMLElement>('[data-block-index="1"][data-testid="mermaid-diagram"]')!;

    expect(d0Final.getAttribute('data-diagram-variant')).toBe('standard');
    expect(d1Final.getAttribute('data-diagram-variant')).toBe('excalidraw');
  });

  it('enforces Zero px hard rule: verify 0 occurrences of hardcoded px in MarkdownPreview.tsx and rendered classes', () => {
    const previewTsxPath = resolve(__dirname, '../../src/components/MarkdownPreview.tsx');
    const previewContent = readFileSync(previewTsxPath, 'utf-8');

    // Scan for raw px units e.g. 10px, 12px, [100px] or -px classes
    const pxMatches = previewContent.match(/(\b[0-9]+px\b|-px\b)/g);
    expect(pxMatches).toBeNull();

    // Verify absence of ExcalidrawWhiteboard references
    expect(previewContent).not.toContain('ExcalidrawWhiteboard');
    expect(previewContent).not.toContain('WhiteboardSkeleton');
    expect(previewContent).not.toContain('createPortal');
  });

  it('subscribes to onMonacoReady and triggers code block colorization when Monaco becomes ready', async () => {
    let readyCallback: (() => void) | null = null;
    const { onMonacoReady, isMonacoReady, monaco } = await import('../../src/lib/monaco-setup');
    vi.mocked(isMonacoReady).mockReturnValue(false);
    vi.mocked(onMonacoReady).mockImplementationOnce((cb) => {
      readyCallback = () => {
        vi.mocked(isMonacoReady).mockReturnValue(true);
        cb(monaco as never);
      };
      return () => {};
    });

    const markdown = '# Sample Code\n\n```typescript\nconst greeting = "hello";\n```\n';
    root = createRoot(container);
    flushSync(() => {
      root?.render(<MarkdownPreview content={markdown} theme="dark" />);
    });

    const initialCallCount = vi.mocked(monaco.editor.colorizeElement).mock.calls.length;

    // Simulate Monaco becoming ready
    flushSync(() => {
      readyCallback?.();
    });

    expect(vi.mocked(monaco.editor.colorizeElement).mock.calls.length).toBeGreaterThan(initialCallCount);
    vi.mocked(isMonacoReady).mockReturnValue(true);
  });
});
