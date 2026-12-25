/**
 * Oh My NotepadXX — Pure split pane state management and reducer.
 */

import { isPreviewableDocument } from './document-kind';

export type PaneId = 'a' | 'b';
export type SplitDirection = 'horizontal' | 'vertical';
// horizontal = side-by-side (columns); vertical = stacked (rows)

export interface PaneState {
  fileId: number;
  wrap: boolean;
  role?: 'editor' | 'preview'; // Missing legacy role means source editor.
}

export function isPreviewable(tab?: { language?: string; name?: string }): boolean {
  return Boolean(tab && isPreviewableDocument(tab.name, tab.language));
}

export function togglePreviewInLayout(layout: LayoutState, paneId: PaneId): LayoutState {
  const pane = layout.panes[paneId];
  if (!pane) return layout;
  const otherId = paneId === 'a' ? 'b' : 'a';
  const other = layout.panes[otherId];
  if (pane.role !== 'preview' && other?.fileId === pane.fileId && other.role === 'preview') {
    return { ...layout, focused: otherId };
  }
  if (pane.role === 'preview' && other?.fileId === pane.fileId && other.role !== 'preview') {
    return { ...layout, focused: otherId };
  }
  return { ...layout, panes: { ...layout.panes, [paneId]: { ...pane, role: pane.role === 'preview' ? 'editor' : 'preview' } } };
}

export interface LayoutState {
  split: boolean;
  direction: SplitDirection;
  sizes: [number, number]; // percentages, e.g. [50, 50]
  focused: PaneId;
  panes: {
    a: PaneState;
    b?: PaneState;
  };
}

/**
 * Creates the default single-pane layout for a given initial fileId.
 */
export function createInitialLayout(fileId: number = 1): LayoutState {
  return {
    split: false,
    direction: 'horizontal',
    sizes: [100, 0],
    focused: 'a',
    panes: {
      a: { fileId, wrap: false },
    },
  };
}

/**
 * Splits the editor into two panes or changes split direction if already split.
 */
export function splitPane(
  layout: LayoutState,
  direction: SplitDirection,
  availableTabs: { id: number }[],
  createFallbackTabId?: () => number
): LayoutState {
  if (layout.split) {
    if (layout.direction === direction) {
      return layout;
    }
    return {
      ...layout,
      direction,
    };
  }

  const currentFileId = layout.panes.a.fileId;
  const otherTab = availableTabs.find((t) => t.id !== currentFileId);
  const secondFileId = otherTab ? otherTab.id : (createFallbackTabId ? createFallbackTabId() : currentFileId + 1);

  return {
    ...layout,
    split: true,
    direction,
    sizes: [50, 50],
    focused: 'b',
    panes: {
      a: { ...layout.panes.a },
      b: { fileId: secondFileId, wrap: false },
    },
  };
}

/**
 * Closes one of the split panes. If closing pane 'a', pane 'b' is promoted to pane 'a'.
 */
export function closePane(layout: LayoutState, targetPane: PaneId): LayoutState {
  if (!layout.split) {
    return layout;
  }

  if (targetPane === 'b') {
    return {
      ...layout,
      split: false,
      sizes: [100, 0],
      focused: 'a',
      panes: {
        a: { ...layout.panes.a },
      },
    };
  }

  // targetPane === 'a': promote pane b to pane a
  const newPaneA = layout.panes.b ? { ...layout.panes.b } : { ...layout.panes.a };
  return {
    ...layout,
    split: false,
    sizes: [100, 0],
    focused: 'a',
    panes: {
      a: newPaneA,
    },
  };
}

/**
 * Swaps contents between pane A and pane B.
 */
export function swapPanes(layout: LayoutState): LayoutState {
  if (!layout.split || !layout.panes.b) {
    return layout;
  }

  return {
    ...layout,
    panes: {
      a: { ...layout.panes.b },
      b: { ...layout.panes.a },
    },
  };
}

/**
 * Switches the active tab in the layout.
 * Enforces the "no duplicate file" rule: if the target tab is already visible
 * in the other pane, focus transfers to that pane instead of duplicating.
 */
export function switchTabInLayout(
  layout: LayoutState,
  fileId: number
): { layout: LayoutState; redirected: boolean } {
  // Selecting a document always targets its existing source before its preview.
  for (const paneId of ['a', 'b'] as PaneId[]) {
    if ((paneId === 'a' || layout.split) && layout.panes[paneId]?.fileId === fileId && layout.panes[paneId]?.role !== 'preview') {
      if (paneId === layout.focused) return { layout, redirected: false };
      return { layout: { ...layout, focused: paneId }, redirected: paneId !== layout.focused };
    }
  }
  if (layout.split) {
    if (layout.panes[layout.focused]?.fileId === fileId && layout.panes[layout.focused]?.role !== 'preview') {
      return { layout, redirected: false };
    }

    const otherPaneId: PaneId = layout.focused === 'a' ? 'b' : 'a';
    if (layout.panes[otherPaneId]?.fileId === fileId && layout.panes[otherPaneId]?.role !== 'preview') {
      return {
        layout: {
          ...layout,
          focused: otherPaneId,
        },
        redirected: true,
      };
    }

    return {
      layout: {
        ...layout,
        panes: {
          ...layout.panes,
          [layout.focused]: {
            ...layout.panes[layout.focused]!,
            fileId,
            role: 'editor',
          },
        },
      },
      redirected: false,
    };
  }

  // Single pane
  if (layout.panes.a.fileId === fileId && layout.panes.a.role !== 'preview') {
    return { layout, redirected: false };
  }

  return {
    layout: {
      ...layout,
      panes: {
        a: {
          ...layout.panes.a,
          fileId,
          role: 'editor',
        },
      },
    },
    redirected: false,
  };
}

/**
 * Opens a tab in the other pane. Splits if currently single-pane.
 * Guarantees Pane A and Pane B never display the same fileId.
 */
export function openInOtherPane(
  layout: LayoutState,
  fileId: number,
  defaultDirection: SplitDirection = 'horizontal',
  availableTabs?: { id: number }[],
  createFallbackTabId?: () => number
): LayoutState {
  if (layout.split) {
    const existing = (['a', 'b'] as PaneId[]).find((id) => layout.panes[id]?.fileId === fileId && layout.panes[id]?.role !== 'preview');
    if (existing) return { ...layout, focused: existing };
  }
  if (!layout.split) {
    let paneAFileId = layout.panes.a.fileId;
    if (paneAFileId === fileId) {
      const altTab = availableTabs?.find((t) => t.id !== fileId);
      if (altTab) {
        paneAFileId = altTab.id;
      } else if (createFallbackTabId) {
        paneAFileId = createFallbackTabId();
      } else {
        paneAFileId = fileId + 1;
      }
    }

    return {
      ...layout,
      split: true,
      direction: defaultDirection,
      sizes: [50, 50],
      focused: 'b',
      panes: {
        a: { ...layout.panes.a, fileId: paneAFileId },
        b: { fileId, wrap: false },
      },
    };
  }

  const targetPane: PaneId = layout.focused === 'a' ? 'b' : 'a';
  const otherPane: PaneId = layout.focused;

  if (layout.panes[targetPane]?.fileId === fileId) {
    return {
      ...layout,
      focused: targetPane,
      panes: { ...layout.panes, [targetPane]: { ...layout.panes[targetPane]!, role: 'editor' } },
    };
  }

  let otherPaneFileId = layout.panes[otherPane]?.fileId;
  if (otherPaneFileId === fileId) {
    otherPaneFileId = layout.panes[targetPane]?.fileId;
    if (otherPaneFileId === fileId && availableTabs) {
      const altTab = availableTabs.find((t) => t.id !== fileId);
      if (altTab) {
        otherPaneFileId = altTab.id;
      }
    }
  }

  return {
    ...layout,
    focused: targetPane,
    panes: {
      ...layout.panes,
      [targetPane]: {
        ...layout.panes[targetPane]!,
        fileId,
        role: 'editor',
      },
      ...(otherPaneFileId !== undefined
        ? {
            [otherPane]: {
              ...layout.panes[otherPane]!,
              fileId: otherPaneFileId,
            },
          }
        : {}),
    },
  };
}

/**
 * Handles tab closure, adjusting panes if the closed file was visible.
 */
export function onTabClosedInLayout(
  layout: LayoutState,
  closedFileId: number,
  remainingTabs: { id: number }[]
): LayoutState {
  if (remainingTabs.length === 0) {
    return layout;
  }

  if (!layout.split) {
    if (layout.panes.a.fileId === closedFileId) {
      return {
        ...layout,
        panes: {
          a: { ...layout.panes.a, fileId: remainingTabs[0].id },
        },
      };
    }
    return layout;
  }

  // Split active
  const paneAHasClosed = layout.panes.a.fileId === closedFileId;
  const paneBHasClosed = layout.panes.b?.fileId === closedFileId;

  if (paneAHasClosed && paneBHasClosed) return createInitialLayout(remainingTabs[0].id);

  if (!paneAHasClosed && !paneBHasClosed) {
    return layout;
  }

  if (paneAHasClosed) {
    const candidateTab = remainingTabs.find((t) => t.id !== layout.panes.b?.fileId);
    if (candidateTab) {
      return {
        ...layout,
        panes: {
          ...layout.panes,
          a: { ...layout.panes.a, fileId: candidateTab.id },
        },
      };
    }
    // Only one tab left (which is open in pane B) -> collapse split to pane B
    return closePane(layout, 'a');
  }

  if (paneBHasClosed) {
    const candidateTab = remainingTabs.find((t) => t.id !== layout.panes.a.fileId);
    if (candidateTab) {
      return {
        ...layout,
        panes: {
          ...layout.panes,
          b: { ...layout.panes.b!, fileId: candidateTab.id },
        },
      };
    }
    // Only one tab left (which is open in pane A) -> collapse split to pane A
    return closePane(layout, 'b');
  }

  return layout;
}

/**
 * Toggles word wrap on the specified or currently focused pane.
 */
export function toggleWrapInLayout(layout: LayoutState, targetPane?: PaneId): LayoutState {
  const pId = targetPane ?? layout.focused;
  const currentPane = layout.panes[pId];
  if (!currentPane) return layout;

  return {
    ...layout,
    panes: {
      ...layout.panes,
      [pId]: {
        ...currentPane,
        wrap: !currentPane.wrap,
      },
    },
  };
}

/**
 * Explicitly sets word wrap on a pane.
 */
export function setPaneWrap(layout: LayoutState, paneId: PaneId, wrap: boolean): LayoutState {
  const currentPane = layout.panes[paneId];
  if (!currentPane) return layout;

  return {
    ...layout,
    panes: {
      ...layout.panes,
      [paneId]: {
        ...currentPane,
        wrap,
      },
    },
  };
}

/**
 * Sanitizes layout loaded from storage against the currently valid tabs.
 */
export function sanitizeLayout(saved: unknown, validTabs: { id: number; language?: string; name?: string }[]): LayoutState {
  const fallbackId = validTabs[0]?.id ?? 1;
  const defaultLayout = createInitialLayout(fallbackId);

  if (!saved || typeof saved !== 'object') {
    return defaultLayout;
  }

  const s = saved as Partial<LayoutState>;
  const validIds = new Set(validTabs.map((t) => t.id));

  // Sanitize pane A
  let paneAFileId = s.panes?.a?.fileId;
  if (typeof paneAFileId !== 'number' || !validIds.has(paneAFileId)) {
    paneAFileId = fallbackId;
  }
  const paneAWrap = Boolean(s.panes?.a?.wrap);
  const paneARole = s.panes?.a?.role === 'preview' && isPreviewable(validTabs.find((t) => t.id === paneAFileId)) ? 'preview' : 'editor';

  const direction: SplitDirection = s.direction === 'vertical' ? 'vertical' : 'horizontal';
  const focused: PaneId = s.focused === 'b' ? 'b' : 'a';

  if (!s.split || !s.panes?.b) {
    return {
      split: false,
      direction,
      sizes: [100, 0],
      focused: 'a',
      panes: {
        a: { fileId: paneAFileId, wrap: paneAWrap, role: paneARole },
      },
    };
  }

  // Split requested
  let paneBFileId = s.panes.b.fileId;
  let paneBRole = s.panes.b.role === 'preview' && isPreviewable(validTabs.find((t) => t.id === paneBFileId)) ? 'preview' as const : 'editor' as const;
  if (typeof paneBFileId !== 'number' || !validIds.has(paneBFileId) || (paneBFileId === paneAFileId && paneBRole === paneARole)) {
    // Find alternative tab for pane B
    const altTab = validTabs.find((t) => t.id !== paneAFileId);
    if (!altTab) {
      // Cannot split with only 1 tab available
      return {
        split: false,
        direction,
        sizes: [100, 0],
        focused: 'a',
        panes: {
          a: { fileId: paneAFileId, wrap: paneAWrap, role: paneARole },
        },
      };
    }
    paneBFileId = altTab.id;
    paneBRole = 'editor';
  }

  const paneBWrap = Boolean(s.panes.b.wrap);
  const validSizes =
    Array.isArray(s.sizes) &&
    s.sizes.length === 2 &&
    typeof s.sizes[0] === 'number' &&
    Number.isFinite(s.sizes[0]) &&
    s.sizes[0] > 0 &&
    s.sizes[0] < 100 &&
    typeof s.sizes[1] === 'number' &&
    Number.isFinite(s.sizes[1]) &&
    s.sizes[1] > 0 &&
    s.sizes[1] < 100 &&
    Math.abs(s.sizes[0] + s.sizes[1] - 100) < 1.0;

  const sizes: [number, number] = validSizes
    ? [s.sizes![0], s.sizes![1]]
    : [50, 50];

  return {
    split: true,
    direction,
    sizes,
    focused,
    panes: {
      a: { fileId: paneAFileId, wrap: paneAWrap, role: paneARole },
      b: { fileId: paneBFileId, wrap: paneBWrap, role: paneBRole },
    },
  };
}
