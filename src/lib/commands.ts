/**
 * Oh My NotepadXX — Command palette parser and command list.
 */

import { ALL_LANGUAGES, normalizeLanguageId } from './languages';
import { getMarkdownVariantMeta } from '../templates/metadata';

export type ParsedCommand =
  | { kind: 'help'; topic?: string }
  | { kind: 'man'; topic?: string }
  | { kind: 'new'; language?: string }
  | { kind: 'rename'; name?: string }
  | { kind: 'close' }
  | { kind: 'slash'; action: 'search' | 'commandBar' | 'disabled' }
  | { kind: 'invalid'; message: string }
  | { kind: 'newfile' }
  | { kind: 'open' }
  | { kind: 'save' }
  | { kind: 'saveas' }
  | { kind: 'split'; direction: 'horizontal' | 'vertical' }
  | { kind: 'close-split' }
  | { kind: 'swap' }
  | { kind: 'wrap' }
  | { kind: 'monaco' }
  | { kind: 'scripts' }
  | { kind: 'about' }
  | { kind: 'backup' }
  | { kind: 'restore' }
  | { kind: 'diff' }
  | { kind: 'export' }
  | { kind: 'workspace' }
  | { kind: 'clear-workspace' }
  | { kind: 'outline' }
  | { kind: 'template'; templateId?: string }
  | { kind: 'search'; query?: string }
  | { kind: 'preview'; side?: boolean }
  | { kind: 'welcome' }
  | { kind: 'whatsnew' }
  | { kind: 'install' }
  | { kind: 'download' }
  | { kind: 'whiteboard' }
  | { kind: 'unknown'; raw: string };

export interface CommandItem {
  id: string;
  title: string;
  command: string;
  category: string;
  shortcut?: string;
}

export const AVAILABLE_COMMANDS: CommandItem[] = [
  { id: 'new', title: 'New Tab', command: '/new', category: 'File', shortcut: 'Alt+N' },
  { id: 'newfile', title: 'New File...', command: '/newfile', category: 'File', shortcut: 'Alt+Shift+N' },
  { id: 'open', title: 'Open File', command: '/open', category: 'File', shortcut: 'Ctrl+O' },
  { id: 'save', title: 'Save / Download', command: '/save', category: 'File', shortcut: 'Ctrl+S' },
  { id: 'saveas', title: 'Save As... (Format Selection)', command: '/saveas', category: 'File', shortcut: 'Ctrl+Shift+S' },
  { id: 'diff', title: 'Compare Files (Diff)', command: '/diff', category: 'File', shortcut: 'Ctrl+Shift+D' },
  { id: 'export', title: 'Export / Print Document', command: '/export', category: 'File', shortcut: 'Ctrl+Shift+E' },
  { id: 'workspace', title: 'Toggle Folder Workspace Explorer', command: '/workspace', category: 'File', shortcut: 'Ctrl+Shift+B' },
  { id: 'clear-workspace', title: 'Clear & Close Workspace', command: '/clear-workspace', category: 'File' },
  { id: 'close', title: 'Close Tab', command: '/close', category: 'File', shortcut: 'Alt+W' },
  { id: 'rename', title: 'Rename Tab', command: '/rename', category: 'File', shortcut: 'F2' },
  { id: 'slash-search', title: 'Quick Slash: Search', command: '/slash search', category: 'Settings' },
  { id: 'slash-command', title: 'Quick Slash: Command Palette', command: '/slash commandbar', category: 'Settings' },
  { id: 'slash-disabled', title: 'Quick Slash: Disabled', command: '/slash disabled', category: 'Settings' },
  { id: 'split-right', title: 'Split Right (Side-by-Side)', command: '/split right', category: 'Panes', shortcut: 'Ctrl+\\' },
  { id: 'split-down', title: 'Split Down (Stacked)', command: '/split down', category: 'Panes', shortcut: 'Alt+Shift+\\' },
  { id: 'swap', title: 'Swap Panes', command: '/swap', category: 'Panes', shortcut: 'Alt+Shift+S' },
  { id: 'close-split', title: 'Close Split Pane', command: '/close-split', category: 'Panes', shortcut: 'Alt+Shift+W' },
  { id: 'wrap', title: 'Toggle Word Wrap', command: '/wrap', category: 'View', shortcut: 'Alt+Z' },
  { id: 'outline', title: 'Toggle Symbol Outline', command: '/outline', category: 'View', shortcut: 'Ctrl+Shift+O' },
  { id: 'help', title: 'Help & Manual', command: '/help', category: 'Help', shortcut: 'F1' },
  { id: 'templates', title: 'Insert Starter Template...', command: '/template', category: 'File', shortcut: 'Alt+T' },
  { id: 'search', title: 'Search in Files', command: '/search', category: 'Edit', shortcut: 'Ctrl+Shift+F' },
  { id: 'preview', title: 'Toggle Markdown / HTML Preview', command: '/preview', category: 'View', shortcut: 'Ctrl+Shift+V' },
  { id: 'preview-side', title: 'Markdown / HTML Preview (Side-by-Side)', command: '/preview side', category: 'View' },
  { id: 'monaco', title: 'Monaco Command Palette', command: '/monaco', category: 'Editor' },
  { id: 'scripts', title: 'Sandboxed Script Runner', command: '/scripts', category: 'Tools', shortcut: 'Alt+J' },
  { id: 'whiteboard', title: 'New Excalidraw Whiteboard', command: '/whiteboard', category: 'Tools' },
  { id: 'backup', title: 'Backup Tabs to File', command: '/backup', category: 'Data' },
  { id: 'restore', title: 'Restore Tabs from File', command: '/restore', category: 'Data' },
  { id: 'about', title: 'About Oh My NotepadXX', command: '/about', category: 'Help' },
  { id: 'welcome', title: 'Welcome & Onboarding Guide', command: '/welcome', category: 'Help' },
  { id: 'whatsnew', title: "What's New (Release Highlights)", command: '/whatsnew', category: 'Help' },
  { id: 'install', title: 'Install / Download App (PWA)', command: '/install', category: 'Help' },
  { id: 'download-app', title: 'Install / Download App (PWA)', command: '/download', category: 'Help' },
];

/**
 * Parses user input from the command bar.
 */
export function parseCommand(input: string): ParsedCommand {
  const trimmed = input.trim();
  if (!trimmed) {
    return { kind: 'unknown', raw: '' };
  }

  const parts = trimmed.split(/\s+/);
  const rawHead = parts[0].toLowerCase();
  const head = rawHead.startsWith('/') ? rawHead.slice(1) : rawHead;
  const rest = parts.slice(1).join(' ').trim();
  if (rest && ['newfile', 'new-file', 'open', 'save', 'saveas', 'save-as', 'swap', 'wrap', 'monaco', 'about', 'backup', 'restore', 'close-split', 'unsplit', 'closesplit', 'diff', 'export', 'workspace', 'clear-workspace', 'close-workspace', 'outline', 'welcome', 'whatsnew', 'whats-new', 'changelog', 'patchnotes', 'install', 'download', 'scripts', 'script', 'whiteboard'].includes(head)) {
    return { kind: 'invalid', message: `Usage: /${head} (no arguments).` };
  }

  // /help or help
  if (head === 'help') {
    return { kind: 'help', topic: rest ? rest.toLowerCase() : undefined };
  }

  // /man or man
  if (head === 'man') {
    return { kind: 'man', topic: rest ? rest.toLowerCase() : undefined };
  }

  if (head === 'welcome') return { kind: 'welcome' };
  if (head === 'whatsnew' || head === 'whats-new' || head === 'changelog' || head === 'patchnotes') {
    return { kind: 'whatsnew' };
  }
  if (head === 'install') return { kind: 'install' };
  if (head === 'download') return { kind: 'download' };
  if (head === 'whiteboard') return { kind: 'whiteboard' };

  if (head === 'new') {
    const language = rest.toLowerCase();
    if (!language || language === 'tab') return { kind: 'new' };
    if (ALL_LANGUAGES.some((item) => item.id === normalizeLanguageId(language)) || getMarkdownVariantMeta(language)) return { kind: 'new', language };
    return { kind: 'invalid', message: `Unknown language or template: ${language}. Use /template to browse, or /newfile.` };
  }
  if (head === 'close') return rest ? { kind: 'invalid', message: 'Usage: /close (closes the active tab).' } : { kind: 'close' };
  if (head === 'rename') {
    return { kind: 'rename', name: rest ? rest : undefined };
  }
  if (head === 'slash') {
    const action = rest.toLowerCase();
    if (action === 'commandbar') return { kind: 'slash', action: 'commandBar' };
    if (action === 'search' || action === 'disabled') return { kind: 'slash', action };
    return { kind: 'invalid', message: 'Usage: /slash search | commandbar | disabled.' };
  }
  if (head === 'newfile' || head === 'new-file') return { kind: 'newfile' };
  if (head === 'open') return { kind: 'open' };
  if (head === 'save') return { kind: 'save' };
  if (head === 'saveas' || head === 'save-as') return { kind: 'saveas' };

  if (head === 'template' || head === 'templates') {
    return { kind: 'template', templateId: rest ? rest.toLowerCase() : undefined };
  }

  if (head === 'search' || head === 'find-in-files' || head === 'grep') {
    return { kind: 'search', query: rest ? rest : undefined };
  }

  if (head === 'preview' || head === 'markdown-preview' || head === 'md-preview') {
    if (rest && !['side', 'split'].includes(rest.toLowerCase())) return { kind: 'invalid', message: 'Usage: /preview [side] (Markdown or HTML only).' };
    const isSide = rest.toLowerCase() === 'side' || rest.toLowerCase() === 'split';
    return { kind: 'preview', side: isSide };
  }

  if (head === 'split') {
    const dir = rest.toLowerCase();
    if (dir === 'down' || dir === 'vertical' || dir === 'v' || dir === 'stacked') {
      return { kind: 'split', direction: 'vertical' };
    }
    if (!dir || ['right', 'horizontal', 'h'].includes(dir)) return { kind: 'split', direction: 'horizontal' };
    return { kind: 'invalid', message: 'Usage: /split right | down.' };
  }

  if (head === 'close-split' || head === 'unsplit' || head === 'closesplit') return { kind: 'close-split' };
  if (head === 'swap') return { kind: 'swap' };
  if (head === 'wrap') return { kind: 'wrap' };
  if (head === 'monaco') return { kind: 'monaco' };
  if (head === 'scripts' || head === 'script') return { kind: 'scripts' };
  if (head === 'about') return { kind: 'about' };
  if (head === 'backup') return { kind: 'backup' };
  if (head === 'restore') return { kind: 'restore' };
  if (head === 'diff') return { kind: 'diff' };
  if (head === 'export') return { kind: 'export' };
  if (head === 'workspace') return { kind: 'workspace' };
  if (head === 'clear-workspace' || head === 'close-workspace') return { kind: 'clear-workspace' };
  if (head === 'outline') return { kind: 'outline' };

  return { kind: 'unknown', raw: trimmed };
}
