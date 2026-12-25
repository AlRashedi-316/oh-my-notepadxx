/**
 * Lightweight help topic index for initial-bundle consumers (e.g., Tell Me search).
 * Full topic prose lives in ./topics and is lazy-loaded with HelpDialog/CommandBar.
 */

export const HELP_TOPIC_INDEX: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'overview', name: 'OH-MY-NOTEPADXX — Personal High-Productivity Web Editor' },
  { id: 'panes', name: 'NOTEPADXX-PANES — Dual-Pane Split Editor Operations' },
  { id: 'shortcuts', name: 'NOTEPADXX-SHORTCUTS — Keyboard Shortcut Reference' },
  { id: 'templates', name: 'NOTEPADXX-TEMPLATES — Built-in Starter Templates' },
  { id: 'languages', name: 'NOTEPADXX-LANGUAGES — Language Detection & Extensions' },
  { id: 'files', name: 'NOTEPADXX-FILES — File Operations, Open & Save' },
  { id: 'wrap', name: 'NOTEPADXX-WRAP — Per-Pane Word Wrap' },
  { id: 'commands', name: 'NOTEPADXX-COMMANDS — Command Bar & Palette' },
  { id: 'offline', name: 'NOTEPADXX-OFFLINE — True Offline Operation' },
  { id: 'tabs', name: 'NOTEPADXX-TABS — Tab Management' },
  { id: 'saving', name: 'NOTEPADXX-SAVING — Saving & Auto-Save' },
  { id: 'backup', name: 'NOTEPADXX-BACKUP — Workspace Backup and Restore' },
  { id: 'settings', name: 'NOTEPADXX-SETTINGS — Preferences & Customization' },
  { id: 'about', name: 'NOTEPADXX-ABOUT — Version & Credits' },
  { id: 'diff', name: 'NOTEPADXX-DIFF — Visual Diff Comparison' },
  { id: 'export', name: 'NOTEPADXX-EXPORT — Styled HTML Export and Print' },
  { id: 'workspace', name: 'NOTEPADXX-WORKSPACE — Directory Tree Workspace' },
  { id: 'git', name: 'NOTEPADXX-GIT — Local Repository VCS Status' },
  { id: 'outline', name: 'NOTEPADXX-OUTLINE — Symbol & Syntax Outlines' },
  { id: 'macro', name: 'NOTEPADXX-MACRO — Keystroke & Command Macro Recorder' },
  { id: 'script', name: 'NOTEPADXX-SCRIPT — Isolated Web Worker Script Runner' },
  { id: 'zen', name: 'NOTEPADXX-ZEN — Distraction-Free Zen Mode & Ribbon Layout' },
  { id: 'limitations', name: 'NOTEPADXX-LIMITATIONS — System Boundaries & Technical Constraints' },
  { id: 'whiteboard', name: 'NOTEPADXX-WHITEBOARD — Offline Excalidraw Whiteboard & Mermaid Studio' },
  { id: 'privacy', name: 'NOTEPADXX-PRIVACY — LOCAL-FIRST ARCHITECTURE & DATA PRIVACY' },
  { id: 'mcp', name: 'NOTEPADXX-MCP — Local AI Agent Integration' },
];
