/**
 * Oh My NotepadXX — Release Highlights ("What's New") data and auto-open logic.
 * Copy is kept in short, plain English for everyday users.
 */

export type PatchNotesIconId = 'eye' | 'refresh' | 'wand' | 'undo' | 'zap' | 'plug';

export interface PatchNotesHighlight {
  id: string;
  title: string;
  description: string;
  icon: PatchNotesIconId;
}

export interface PatchNotesRelease {
  version: string;
  releaseDate: string;
  subtitle: string;
  highlights: PatchNotesHighlight[];
}

export interface EarlierHighlight {
  version: string;
  summary: string;
}

export interface ShouldAutoOpenPatchNotesInput {
  welcomeDismissed: boolean;
  lastSeenVersion: string | null;
  currentVersion: string;
  muted: boolean;
  isWebdriver: boolean;
}

export const CURRENT_PATCH_NOTES: PatchNotesRelease = {
  version: '1.4.1',
  releaseDate: 'Dec 19, 2026',
  subtitle: 'Guided Local MCP setup, live browser sync, and whiteboard fixes.',
  highlights: [
    {
      id: 'guided-mcp-setup',
      title: '4-Step Local MCP Setup & AI Prompt',
      description:
        'Connect any local AI tool with copyable configs, a universal agent setup prompt, and a direct link to the full step-by-step website guide.',
      icon: 'plug',
    },
    {
      id: 'live-refresh-safe-sync',
      title: 'Live & Refresh-Safe Sync',
      description:
        'Files, renamed tabs, and Excalidraw diagrams created by your local AI appear right away and stay visible after refreshing the page.',
      icon: 'refresh',
    },
    {
      id: 'marketplace-and-library-fix',
      title: 'Whiteboard Marketplace & Library Close Fix',
      description:
        'Browse and install Excalidraw stencil packs through MCP, and close the Library panel directly with the new X button.',
      icon: 'wand',
    },
    {
      id: 'diagram-theme-consistency',
      title: 'Dark & Light Diagram Consistency',
      description:
        'Diagrams opened from MCP match your active Dark or Light theme with no white flash when you click the canvas.',
      icon: 'eye',
    },
  ],
};

export const EARLIER_HIGHLIGHTS: EarlierHighlight[] = [
  {
    version: 'v1.4.0',
    summary: 'Faster large-file editing, clearer update checks, and the local MCP foundation.',
  },
  {
    version: 'v1.3.1',
    summary: "Plain-English What's New popup, reliable offline previews, and cleaner app updates.",
  },
  {
    version: 'v1.2',
    summary: 'Tab renaming (F2), Save As format picker, and reliable offline startup.',
  },
  {
    version: 'v1.1',
    summary: 'Side-by-side split view, starter templates, and built-in Help manual.',
  },
  {
    version: 'v1.0',
    summary: 'Fast local tab editor with automatic browser saving and zero sign-in required.',
  },
];

export function shouldAutoOpenPatchNotes({
  welcomeDismissed,
  lastSeenVersion,
  currentVersion,
  muted,
  isWebdriver,
}: ShouldAutoOpenPatchNotesInput): boolean {
  return welcomeDismissed && !muted && !isWebdriver && lastSeenVersion !== currentVersion;
}
