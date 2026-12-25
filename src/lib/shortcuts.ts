/**
 * Oh My NotepadXX — Keyboard shortcut definitions and matching engine.
 */

export type ShortcutOwner = 'app' | 'monaco';

/** Monaco uses a textarea too; only ordinary form inputs suppress app actions. */
export function isTypingInputOutsideEditor(target: { tagName: string; isContentEditable: boolean; closest: (selector: string) => unknown } | null): boolean {
  return Boolean(target && !target.closest('.monaco-editor') && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable));
}

export interface ShortcutDefinition {
  id: string;
  keys: string;
  label: string;
  description: string;
  group: 'File' | 'Edit' | 'View' | 'Panes' | 'Navigation' | 'Help';
  owner: ShortcutOwner;
}

export const SHORTCUTS: ShortcutDefinition[] = [
  {
    id: 'save',
    keys: 'Ctrl+S',
    label: 'Save / Download',
    description: 'Download the active file and clear its dirty state',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'saveAs',
    keys: 'Ctrl+Shift+S',
    label: 'Save As...',
    description: 'Save active file with custom name and format selection',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'open',
    keys: 'Ctrl+O',
    label: 'Open File',
    description: 'Open a local file from disk into a new tab',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'newTab',
    keys: 'Alt+N',
    label: 'New Tab',
    description: 'Quickly create a new untitled plaintext tab',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'newFile',
    keys: 'Alt+Shift+N',
    label: 'New File...',
    description: 'Create a new file with custom name and starter template',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'templates',
    keys: 'Alt+T',
    label: 'Insert Starter Template...',
    description: 'Insert a starter template or open template picker',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'closeTab',
    keys: 'Alt+W',
    label: 'Close Tab',
    description: 'Close the current active tab',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'renameTab',
    keys: 'F2',
    label: 'Rename Tab',
    description: 'Rename the active tab and adjust file language',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'nextTab',
    keys: 'Alt+]',
    label: 'Next Tab',
    description: 'Switch to the next tab in sequence',
    group: 'Navigation',
    owner: 'app',
  },
  {
    id: 'prevTab',
    keys: 'Alt+[',
    label: 'Previous Tab',
    description: 'Switch to the previous tab in sequence',
    group: 'Navigation',
    owner: 'app',
  },
  {
    id: 'splitRight',
    keys: 'Ctrl+\\',
    label: 'Split Right',
    description: 'Split editor side-by-side or switch orientation to horizontal',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'splitDown',
    keys: 'Alt+Shift+\\',
    label: 'Split Down',
    description: 'Split editor stacked or switch orientation to vertical',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'focusPane1',
    keys: 'Alt+1',
    label: 'Focus Pane 1',
    description: 'Switch keyboard focus to Pane A',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'focusPane2',
    keys: 'Alt+2',
    label: 'Focus Pane 2',
    description: 'Switch keyboard focus to Pane B',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'swapPanes',
    keys: 'Alt+Shift+S',
    label: 'Swap Panes',
    description: 'Swap contents between Pane A and Pane B',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'closeSplit',
    keys: 'Alt+Shift+W',
    label: 'Close Split Pane',
    description: 'Close the secondary pane and return to single-pane layout',
    group: 'Panes',
    owner: 'app',
  },
  {
    id: 'toggleWrap',
    keys: 'Alt+Z',
    label: 'Toggle Word Wrap',
    description: 'Toggle word wrap for the active editor pane',
    group: 'View',
    owner: 'app',
  },
  {
    id: 'zenMode',
    keys: 'Ctrl+K Z',
    label: 'Toggle Zen Mode',
    description: 'Toggle minimalist distraction-free Zen mode',
    group: 'View',
    owner: 'app',
  },
  {
    id: 'commandBar',
    keys: 'F1, Ctrl+P, Ctrl+Shift+P',
    label: 'Command Bar',
    description: 'Open the command bar and help search',
    group: 'Help',
    owner: 'app',
  },
  {
    id: 'tellMeSearch',
    keys: 'Alt+Q',
    label: 'Tell Me What You Want To Do',
    description: 'Open the unified top search bar and command palette',
    group: 'Help',
    owner: 'app',
  },
  {
    id: 'macroReplay',
    keys: 'F4, Ctrl+Shift+R',
    label: 'Replay Macro',
    description: 'Replay the recorded macro on active editor',
    group: 'Edit',
    owner: 'app',
  },
  {
    id: 'scriptRunner',
    keys: 'Alt+J, Ctrl+Shift+J',
    label: 'Script Runner',
    description: 'Open sandboxed script transformation runner',
    group: 'Edit',
    owner: 'app',
  },
  {
    id: 'formatDocument',
    keys: 'Alt+Shift+F',
    label: 'Format Document',
    description: 'Format the active document',
    group: 'Edit',
    owner: 'app',
  },
  {
    id: 'find',
    keys: 'Ctrl+F',
    label: 'Find',
    description: 'Search text within active editor',
    group: 'Edit',
    owner: 'monaco',
  },
  {
    id: 'replace',
    keys: 'Ctrl+H',
    label: 'Replace',
    description: 'Search and replace text within active editor',
    group: 'Edit',
    owner: 'monaco',
  },
  {
    id: 'search',
    keys: 'Ctrl+Shift+F',
    label: 'Search in Files',
    description: 'Search across all open tabs and files',
    group: 'Edit',
    owner: 'app',
  },
  {
    id: 'markdownPreview',
    keys: 'Ctrl+Shift+V',
    label: 'Markdown Preview',
    description: 'Toggle live markdown preview for active tab',
    group: 'View',
    owner: 'app',
  },
  {
    id: 'diff',
    keys: 'Ctrl+Shift+D',
    label: 'Compare Files (Diff)',
    description: 'Open visual diff comparison dialog',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'export',
    keys: 'Ctrl+Shift+E',
    label: 'Export / Print Document',
    description: 'Export document as HTML or print',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'workspace',
    keys: 'Ctrl+Shift+B',
    label: 'Toggle Folder Workspace',
    description: 'Toggle workspace directory tree sidebar',
    group: 'File',
    owner: 'app',
  },
  {
    id: 'outline',
    keys: 'Ctrl+Shift+O',
    label: 'Toggle Symbol Outline',
    description: 'Toggle symbol and syntax outline panel',
    group: 'View',
    owner: 'app',
  },
  {
    id: 'stencilLibrary',
    keys: 'Alt+L',
    label: 'Toggle Stencil Library',
    description: 'Toggle Excalidraw whiteboard shape and stencil library drawer',
    group: 'View',
    owner: 'app',
  },
];

/**
 * Normalizes a single combo string like "Ctrl+Shift+P" into a canonical representation.
 */
function normalizeCombo(comboStr: string): {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
} {
  const parts = comboStr.trim().split('+').map((p) => p.trim().toLowerCase());
  let ctrl = false;
  let alt = false;
  let shift = false;
  let meta = false;
  let key = '';

  for (const p of parts) {
    if (p === 'ctrl' || p === 'control') {
      ctrl = true;
    } else if (p === 'alt' || p === 'option') {
      alt = true;
    } else if (p === 'shift') {
      shift = true;
    } else if (p === 'cmd' || p === 'meta' || p === 'command') {
      meta = true;
    } else {
      key = p;
    }
  }

  return { ctrl, alt, shift, meta, key };
}

export interface ShortcutEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

/**
 * Evaluates whether a KeyboardEvent matches a given shortcut keys string.
 * Supports comma-separated alternatives (e.g. "F1, Ctrl+Shift+P").
 */
export function matchesShortcut(event: KeyboardEvent | ShortcutEventLike, keysString: string): boolean {
  const combos = keysString.split(',').map((c) => c.trim());

  for (const combo of combos) {
    const norm = normalizeCombo(combo);

    // Ctrl or Meta (on Mac, users often use Cmd interchangeably with Ctrl)
    const ctrlMatches = norm.ctrl
      ? event.ctrlKey || event.metaKey
      : norm.meta
      ? event.metaKey
      : !event.ctrlKey && !event.metaKey;

    const altMatches = norm.alt ? event.altKey : !event.altKey;
    const shiftMatches = norm.shift ? event.shiftKey : !event.shiftKey;

    if (!ctrlMatches || !altMatches || !shiftMatches) {
      continue;
    }

    const eventKey = (event.key || '').toLowerCase();
    const eventCode = (event.code || '').toLowerCase();

    // Key match
    if (norm.key === 'f1' && eventKey === 'f1') return true;
    if (norm.key === 'f2' && (eventKey === 'f2' || eventCode === 'f2')) return true;
    if (norm.key === '\\' && (eventKey === '\\' || eventKey === '|' || eventCode === 'backslash')) return true;
    if (norm.key === '[' && (eventKey === '[' || eventCode === 'bracketleft')) return true;
    if (norm.key === ']' && (eventKey === ']' || eventCode === 'bracketright')) return true;
    if (norm.key === '1' && (eventKey === '1' || eventCode === 'digit1')) return true;
    if (norm.key === '2' && (eventKey === '2' || eventCode === 'digit2')) return true;
    if (norm.key === 'f' && (eventKey === 'f' || eventCode === 'keyf')) return true;
    if (eventKey === norm.key) return true;
  }

  return false;
}

/**
 * Detects conflicting shortcut keys among registered app shortcuts.
 * Returns an array of human-readable conflict descriptions (should be empty []).
 */
export function findShortcutConflicts(shortcuts: ShortcutDefinition[] = SHORTCUTS): string[] {
  const appShortcuts = shortcuts.filter((s) => s.owner === 'app');
  const seen = new Map<string, string>();
  const conflicts: string[] = [];

  for (const s of appShortcuts) {
    const combos = s.keys.split(',').map((c) => c.trim());
    for (const combo of combos) {
      const norm = normalizeCombo(combo);
      const signature = `ctrl:${norm.ctrl || norm.meta}|alt:${norm.alt}|shift:${norm.shift}|key:${norm.key}`;
      if (seen.has(signature)) {
        conflicts.push(`Conflict: "${s.id}" and "${seen.get(signature)}" share keys "${combo}"`);
      } else {
        seen.set(signature, s.id);
      }
    }
  }

  return conflicts;
}
