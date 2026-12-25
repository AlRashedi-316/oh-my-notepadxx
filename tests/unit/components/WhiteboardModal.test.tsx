// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WhiteboardModal } from '@/components/WhiteboardModal';

vi.mock('@/components/ExcalidrawWhiteboard', () => ({
  ExcalidrawWhiteboard: () => (
    <div data-testid="mock-inner-whiteboard">Mock Whiteboard</div>
  ),
}));

describe('WhiteboardModal: Fullscreen Lifecycle & Pointer Safeguards', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.style.pointerEvents = '';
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

  const defaultProps = {
    open: true,
    onOpenChange: vi.fn(),
    fileId: 1,
    content: 'graph TD\n  A --> B',
    isMermaid: true,
    theme: 'dark' as const,
    tabName: 'architecture.mermaid',
  };

  it('renders expansive calc-bounded modal container when open=true', () => {
    root = createRoot(container);
    flushSync(() => {
      root?.render(<WhiteboardModal {...defaultProps} portalContainer={container} />);
    });

    const modalContent = container.querySelector('[data-testid="whiteboard-modal-content"]');
    expect(modalContent).not.toBeNull();
    expect(modalContent?.className).toContain('w-[calc(100%-1rem)]');
    expect(modalContent?.className).toContain('h-[calc(100%-2rem)]');
    expect(modalContent?.className).toContain('max-w-[calc(100%-1rem)]');
    expect(modalContent?.className).toContain('max-h-[calc(100%-2rem)]');
    expect(modalContent?.className).toContain('rounded-xl');
  });

  it('ensures all interactive buttons in the modal explicitly declare type="button"', () => {
    root = createRoot(container);
    flushSync(() => {
      root?.render(<WhiteboardModal {...defaultProps} portalContainer={container} />);
    });

    const buttons = container.querySelectorAll('button');
    expect(buttons.length).toBeGreaterThan(0);

    for (const btn of Array.from(buttons)) {
      expect(btn.getAttribute('type')).toBe('button');
    }
  });

  it('cleans up document.body.style.pointerEvents on close and unmount (Axiom 3)', () => {
    root = createRoot(container);
    flushSync(() => {
      root?.render(<WhiteboardModal {...defaultProps} portalContainer={container} open={true} />);
    });
    expect(document.body.style.pointerEvents).toBe('none');

    // Close the modal
    flushSync(() => {
      root?.render(<WhiteboardModal {...defaultProps} portalContainer={container} open={false} />);
    });
    expect(document.body.style.pointerEvents).toBe('');

    // Re-lock and unmount
    flushSync(() => {
      root?.render(<WhiteboardModal {...defaultProps} portalContainer={container} open={true} />);
    });
    expect(document.body.style.pointerEvents).toBe('none');

    flushSync(() => {
      root?.unmount();
      root = null;
    });
    expect(document.body.style.pointerEvents).toBe('');
  });

  it('handles close buttons and minimize triggers correctly', async () => {
    const onOpenChange = vi.fn();
    root = createRoot(container);
    flushSync(() => {
      root?.render(
        <WhiteboardModal
          {...defaultProps}
          portalContainer={container}
          onOpenChange={onOpenChange}
        />
      );
    });

    const closeBtn = container.querySelector('[data-testid="modal-close-btn"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    closeBtn.click();
    expect(onOpenChange).toHaveBeenCalledWith(false);

    const minimizeBtn = container.querySelector('[data-testid="modal-minimize-btn"]') as HTMLButtonElement;
    expect(minimizeBtn).not.toBeNull();
    minimizeBtn.click();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
