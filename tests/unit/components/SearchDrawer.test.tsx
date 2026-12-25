// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import type { SearchResult } from '@/lib/search';

const mockUseSearchWorker = vi.fn();
vi.mock('@/hooks/useSearchWorker', () => ({
  useSearchWorker: (...args: unknown[]) => mockUseSearchWorker(...args),
}));

import { SearchDrawer } from '@/components/SearchDrawer';

describe('SearchDrawer Component - Truncation Badge', () => {
  it('displays truncated badge when searchResult.truncated is true', () => {
    const mockResult: SearchResult = {
      query: 'error',
      options: {},
      totalMatches: 5000,
      fileCount: 3,
      results: [],
      truncated: true,
      executionTimeMs: 42,
    };

    mockUseSearchWorker.mockReturnValue({
      result: mockResult,
      error: undefined,
      pending: false,
      unavailable: false,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <SearchDrawer
          open={true}
          onClose={vi.fn()}
          files={[]}
          onSelectMatch={vi.fn()}
          initialQuery="error"
        />
      );
    });

    const countBadge = container.querySelector('[data-testid="search-count-badge"]');
    expect(countBadge).not.toBeNull();
    expect(countBadge?.textContent).toContain('5000 matches across 3 files');

    const truncatedBadge = container.querySelector('[data-testid="search-truncated-badge"]');
    expect(truncatedBadge).not.toBeNull();
    expect(truncatedBadge?.textContent).toContain('(truncated at 5,000 matches)');

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('does not display truncated badge when searchResult.truncated is false', () => {
    const mockResult: SearchResult = {
      query: 'error',
      options: {},
      totalMatches: 5,
      fileCount: 1,
      results: [],
      truncated: false,
      executionTimeMs: 10,
    };

    mockUseSearchWorker.mockReturnValue({
      result: mockResult,
      error: undefined,
      pending: false,
      unavailable: false,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <SearchDrawer
          open={true}
          onClose={vi.fn()}
          files={[]}
          onSelectMatch={vi.fn()}
          initialQuery="error"
        />
      );
    });

    const countBadge = container.querySelector('[data-testid="search-count-badge"]');
    expect(countBadge).not.toBeNull();
    expect(countBadge?.textContent).toContain('5 matches across 1 file');

    const truncatedBadge = container.querySelector('[data-testid="search-truncated-badge"]');
    expect(truncatedBadge).toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });
});
