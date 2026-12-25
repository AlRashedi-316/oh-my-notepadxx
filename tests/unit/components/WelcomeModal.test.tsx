// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WelcomeModal } from '@/components/WelcomeModal';

describe('WelcomeModal Component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
  });

  it('renders with comfortable responsive scroll container classes for constrained screens', () => {
    flushSync(() => {
      root.render(
        <WelcomeModal
          open={true}
          onOpenChange={vi.fn()}
          onOpenHelp={vi.fn()}
        />
      );
    });

    const modal = document.querySelector('[data-testid="welcome-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.className).toContain('max-h-[min(42rem,calc(100%-2rem))]');
    expect(modal?.className).toContain('overflow-y-auto');
    expect(modal?.className).toContain('scroll-smooth');
    expect(modal?.className).toContain('overscroll-contain');

    const getStartedBtn = document.querySelector('[data-testid="welcome-get-started-btn"]');
    expect(getStartedBtn).not.toBeNull();

    const openHelpBtn = document.querySelector('[data-testid="welcome-open-help-btn"]');
    expect(openHelpBtn).not.toBeNull();
  });
});
