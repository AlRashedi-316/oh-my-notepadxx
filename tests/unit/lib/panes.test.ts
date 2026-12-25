import { describe, it, expect } from 'vitest';
import {
  createInitialLayout,
  splitPane,
  closePane,
  swapPanes,
  switchTabInLayout,
  openInOtherPane,
  onTabClosedInLayout,
  toggleWrapInLayout,
  setPaneWrap,
  sanitizeLayout,
  togglePreviewInLayout,
} from '@/lib/panes';

describe('panes reducer', () => {
  it('persists a single document source plus preview without duplicating editors', () => {
    const saved = { ...createInitialLayout(10), split: true, panes: {
      a: { fileId: 10, wrap: false, role: 'editor' },
      b: { fileId: 10, wrap: true, role: 'preview' },
    }};
    const restored = sanitizeLayout(saved, [{ id: 10, language: 'markdown', name: 'note.md' }]);
    expect(restored.split).toBe(true);
    expect(restored.panes.b?.role).toBe('preview');
    expect(switchTabInLayout({ ...restored, focused: 'b' }, 10).layout.focused).toBe('a');
    expect(togglePreviewInLayout(restored, 'a').focused).toBe('b');
    expect(togglePreviewInLayout(restored, 'b').focused).toBe('a');
    expect(togglePreviewInLayout(restored, 'a').panes.a.role).toBe('editor');
  });

  it('closing a source+preview document repairs both references', () => {
    const layout = { ...createInitialLayout(10), split: true, panes: {
      a: { fileId: 10, wrap: false, role: 'editor' as const },
      b: { fileId: 10, wrap: false, role: 'preview' as const },
    }};
    const repaired = onTabClosedInLayout(layout, 10, [{ id: 20 }]);
    expect(repaired.panes.a.fileId).toBe(20);
    expect(repaired.split).toBe(false);
  });
  it('creates initial layout correctly', () => {
    const layout = createInitialLayout(1);
    expect(layout.split).toBe(false);
    expect(layout.focused).toBe('a');
    expect(layout.panes.a.fileId).toBe(1);
    expect(layout.panes.b).toBeUndefined();
  });

  it('splits pane and selects an alternative tab for pane B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs);

    expect(split.split).toBe(true);
    expect(split.direction).toBe('horizontal');
    expect(split.focused).toBe('b');
    expect(split.panes.a.fileId).toBe(1);
    expect(split.panes.b?.fileId).toBe(2);
  });

  it('switches direction if already split', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const splitHoriz = splitPane(initial, 'horizontal', tabs);
    const splitVert = splitPane(splitHoriz, 'vertical', tabs);

    expect(splitVert.split).toBe(true);
    expect(splitVert.direction).toBe('vertical');
    expect(splitVert.panes.a.fileId).toBe(1);
    expect(splitVert.panes.b?.fileId).toBe(2);
  });

  it('closes pane B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const closed = closePane(split, 'b');

    expect(closed.split).toBe(false);
    expect(closed.focused).toBe('a');
    expect(closed.panes.a.fileId).toBe(1);
    expect(closed.panes.b).toBeUndefined();
  });

  it('closes pane A and promotes pane B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const closed = closePane(split, 'a');

    expect(closed.split).toBe(false);
    expect(closed.focused).toBe('a');
    expect(closed.panes.a.fileId).toBe(2);
    expect(closed.panes.b).toBeUndefined();
  });

  it('swaps panes', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const swapped = swapPanes(split);

    expect(swapped.panes.a.fileId).toBe(2);
    expect(swapped.panes.b?.fileId).toBe(1);
  });

  it('enforces no-duplicate-file rule by redirecting focus', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // pane A: 1, pane B: 2, focused: b

    // Focusing pane A
    const paneAFocused = { ...split, focused: 'a' as const };

    // User clicks tab 2 while pane A is focused -> redirects focus to pane B!
    const res = switchTabInLayout(paneAFocused, 2);
    expect(res.redirected).toBe(true);
    expect(res.layout.focused).toBe('b');
    expect(res.layout.panes.a.fileId).toBe(1);
    expect(res.layout.panes.b?.fileId).toBe(2);

    // User clicks tab 3 while pane A is focused -> switches pane A to file 3
    const res2 = switchTabInLayout(paneAFocused, 3);
    expect(res2.redirected).toBe(false);
    expect(res2.layout.focused).toBe('a');
    expect(res2.layout.panes.a.fileId).toBe(3);
  });

  it('openInOtherPane opens tab in other pane or splits if single-pane', () => {
    const initial = createInitialLayout(1);
    const opened = openInOtherPane(initial, 2);

    expect(opened.split).toBe(true);
    expect(opened.panes.a.fileId).toBe(1);
    expect(opened.panes.b?.fileId).toBe(2);
    expect(opened.focused).toBe('b');

    // If already split, opens in the other pane
    const opened3 = openInOtherPane(opened, 3);
    expect(opened3.focused).toBe('a');
    expect(opened3.panes.a.fileId).toBe(3);
    expect(opened3.panes.b?.fileId).toBe(2);
  });

  it('openInOtherPane ensures Pane A and Pane B never have the same fileId', () => {
    // Initial layout with tab 2 active in Pane A
    const initialWithTab2 = createInitialLayout(2);
    const tabs = [{ id: 1 }, { id: 2 }];

    // User calls openInOtherPane with tab 2 while pane A is also on tab 2
    const opened = openInOtherPane(initialWithTab2, 2, 'horizontal', tabs);
    expect(opened.split).toBe(true);
    // Pane B must have tab 2, and Pane A must have switched to tab 1!
    expect(opened.panes.b?.fileId).toBe(2);
    expect(opened.panes.a.fileId).toBe(1);
    expect(opened.panes.a.fileId).not.toBe(opened.panes.b?.fileId);

    // If already split and user opens file 1 into other pane when other pane already has file 1:
    const reOpened = openInOtherPane(opened, 1, 'horizontal', tabs);
    // Target pane was Pane B (since focused was B, target is A): A already had 1, so focus shifts to A
    expect(reOpened.focused).toBe('a');
    expect(reOpened.panes.a.fileId).not.toBe(reOpened.panes.b?.fileId);
  });

  it('handles tab close and collapses split if only one tab remains', () => {
    const initial = createInitialLayout(1);
    const split = splitPane(initial, 'horizontal', [{ id: 1 }, { id: 2 }]); // A: 1, B: 2

    // Closing tab 1 when only tab 2 remains -> collapses split to tab 2
    const afterClose1 = onTabClosedInLayout(split, 1, [{ id: 2 }]);
    expect(afterClose1.split).toBe(false);
    expect(afterClose1.panes.a.fileId).toBe(2);

    // Closing tab 2 when tabs [1, 3] remain -> pane B switches to tab 3
    const split3 = splitPane(initial, 'horizontal', [{ id: 1 }, { id: 2 }, { id: 3 }]);
    const afterClose2 = onTabClosedInLayout(split3, 2, [{ id: 1 }, { id: 3 }]);
    expect(afterClose2.split).toBe(true);
    expect(afterClose2.panes.b?.fileId).toBe(3);
  });

  it('manages word wrap per pane', () => {
    const initial = createInitialLayout(1);
    const wrapped = toggleWrapInLayout(initial, 'a');
    expect(wrapped.panes.a.wrap).toBe(true);

    const unwrapped = setPaneWrap(wrapped, 'a', false);
    expect(unwrapped.panes.a.wrap).toBe(false);
  });

  it('sanitizes invalid or corrupted layout states', () => {
    const validTabs = [{ id: 10 }, { id: 20 }];

    // Null/undefined state
    expect(sanitizeLayout(null, validTabs).panes.a.fileId).toBe(10);

    // State with non-existent file IDs
    const corrupt = {
      split: true,
      panes: {
        a: { fileId: 999 },
        b: { fileId: 888 },
      },
    };
    const sanitized = sanitizeLayout(corrupt, validTabs);
    expect(sanitized.panes.a.fileId).toBe(10);
    expect(sanitized.panes.b?.fileId).toBe(20);

    // Duplicate files between pane A and B
    const duplicate = {
      split: true,
      panes: {
        a: { fileId: 10 },
        b: { fileId: 10 },
      },
    };
    const sanitizedDup = sanitizeLayout(duplicate, validTabs);
    expect(sanitizedDup.panes.a.fileId).toBe(10);
    expect(sanitizedDup.panes.b?.fileId).toBe(20);

    // Only 1 tab available -> cannot be split
    const singleTab = [{ id: 10 }];
    const sanitizedSingle = sanitizeLayout(duplicate, singleTab);
    expect(sanitizedSingle.split).toBe(false);
    expect(sanitizedSingle.panes.a.fileId).toBe(10);

    // Non-finite or out-of-bound sizes fallback to [50, 50]
    const invalidSizes = {
      split: true,
      sizes: [NaN, 50],
      panes: {
        a: { fileId: 10 },
        b: { fileId: 20 },
      },
    };
    expect(sanitizeLayout(invalidSizes, validTabs).sizes).toEqual([50, 50]);

    const outOfBoundsSizes = {
      split: true,
      sizes: [-10, 110],
      panes: {
        a: { fileId: 10 },
        b: { fileId: 20 },
      },
    };
    expect(sanitizeLayout(outOfBoundsSizes, validTabs).sizes).toEqual([50, 50]);

    // Sizes that do not sum to ~100% fallback to [50, 50]
    const nonSummingSizes = {
      split: true,
      sizes: [30, 30],
      panes: {
        a: { fileId: 10 },
        b: { fileId: 20 },
      },
    };
    expect(sanitizeLayout(nonSummingSizes, validTabs).sizes).toEqual([50, 50]);

    // Sizes that sum to ~100% within tolerance are preserved
    const validSummingSizes = {
      split: true,
      sizes: [49.8, 50.2],
      panes: {
        a: { fileId: 10 },
        b: { fileId: 20 },
      },
    };
    expect(sanitizeLayout(validSummingSizes, validTabs).sizes).toEqual([49.8, 50.2]);
  });
});
