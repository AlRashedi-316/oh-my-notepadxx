/**
 * Oh My NotepadXX — Structured help documentation and man-pages.
 */

import { SHORTCUTS } from '../lib/shortcuts';
import { ALL_AVAILABLE_TEMPLATES } from '../templates';
import { ALL_LANGUAGES } from '../lib/languages';

export interface ManSection {
  title: string;
  content: string;
}

export interface HelpTopic {
  id: string;
  name: string;
  synopsis: string;
  description: string;
  sections: ManSection[];
  seeAlso: string[];
}

const shortcutsContent = SHORTCUTS.map(
  (s) => `  ${s.keys.padEnd(20)} ${s.label.padEnd(22)} (${s.group}) - ${s.description}`
).join('\n');

const templatesContent = ALL_AVAILABLE_TEMPLATES.map(
  (t) => `  ${t.language.padEnd(14)} ${t.displayName.padEnd(24)} [.${t.extensions.join(', .')}]\n    ${t.description}`
).join('\n\n');

const languagesContent = ALL_LANGUAGES.map(
  (l) => `  ${l.id.padEnd(14)} ${l.label.padEnd(16)} (default: .${l.defaultExtension}, maps: .${l.extensions.join(', .')})`
).join('\n');

export const TOPICS: HelpTopic[] = [
  {
    id: 'overview',
    name: 'OH-MY-NOTEPADXX — Personal High-Productivity Web Editor',
    synopsis: 'notepadxx [options] [files...]',
    description:
      'Oh My NotepadXX is an offline-first, desktop-grade personal code editor created by Ali AlRashedi, derived from NotepadXX by Ali Almahdi. Designed for maximum typing velocity and zero remote latency, it pairs dual-pane split editing with local Monaco workers, deterministic dirty-state tracking, sandboxed web-worker scripting, and rich documentation.',
    sections: [
      {
        title: 'NAVIGATING THE MANUAL',
        content:
          '• Search & Filtering: Use the search box in the sidebar to perform instant, deep content-aware filtering across all 26 manual topics, synopses, and section contents.\n• Command Palette Access: Launch any manual topic directly from the command bar by typing "/help <topic>" or "/man <topic>" (e.g., "/help shortcuts", "/help whiteboard", or "/help macro").\n• Typography Scaling: Adjust text legibility dynamically using the A- (decrease) and A+ (increase) buttons in the header, or click the pixel indicator to reset to the 13px default.\n• Window Maximization: Toggle between standard windowed view and full-viewport mode using the maximize/minimize button (help-maximize-btn).',
      },
      {
        title: 'THE 5 IMMUTABLE AXIOMS',
        content:
          '• Axiom 1: Zero CDN Leaks — All editor workers (editor, json, css, html, ts), Codicon fonts, Mermaid diagram libraries, and Excalidraw whiteboard assets/fonts are 100% locally bundled. No external unpkg, cdnjs, or remote script tags.\n• Axiom 2: Deterministic Dirty State — Tab modification state is strictly derived by comparing the 32-bit FNV-1a hash (fnv1a) of active content with savedContentHash. Metadata changes never mark files dirty.\n• Axiom 3: Atomic Layout & Pointer Event Safeguards — Tab creation, template insertion, and pane mutations update atomically. Radix UI popovers and dialog dismissals never trap document.body.style.pointerEvents.\n• Axiom 4: Decision 11 (Duplicate Pane Prevention) — Opening a file already active in the companion pane refocuses that pane rather than duplicating Monaco editor models.\n• Axiom 5: Sandboxed Previews — HTML preview rendering uses an isolated iframe with sandbox="allow-scripts allow-modals allow-popups". Markdown and Mermaid rendering sanitize output via DOMPurify with safe local SVG rendering.',
      },
      {
        title: 'OFFICIAL WEBSITE & DOCUMENTATION',
        content:
          '• Official Companion Website: Explore guides, feature tours, architecture breakdowns, and roadmap updates at https://ohnotepadocs.alrashedi.cc.\n• Project Repository: https://github.com/AlRashedi-316/oh-my-notepadxx\n• Production Deployment: Access the latest production build of Oh My NotepadXX at https://ohnotepadxx.alrashedi.cc.',
      },
      {
        title: 'FULL FEATURE INVENTORY',
        content:
          '• Dual-Pane Split Editing: Side-by-side (Ctrl+\\) or stacked (Alt+Shift+\\) split panes with independent scrolling, per-pane word wrap, and model safety.\n• Word-Style Ribbon Toolbar: Two-tier ribbon organization featuring Home, Edit, View, Macro & Scripts, Tools & Settings, and Help tabs with persistent quick utilities.\n• Offline Excalidraw Whiteboard & Mermaid Studio: Standalone .excalidraw tabs, inline markdown diagram editing, bidirectional Mermaid-to-Excalidraw conversion, dynamic 2-point arrow binding, and 4 offline export formats.\n• 15+ Starter Templates & Mermaid: Curated language, markdown, and live Mermaid flowchart/sequence diagram boilerplates.\n• Macro Recording & Replay: Record repetitive keystrokes with atomic undo grouping and multi-iteration playback.\n• Sandboxed Web Worker Transformations: High-throughput background JavaScript transforms supporting 50,000+ line documents without UI stutter.\n• Markdown Intelligence: Smart bullet (- / *), numbered (1.), and task list ([ ] / [x]) continuation on Enter, with automatic empty-item exit.\n• Typing Automation: Offline auto-closing brackets, quotes, and HTML/XML tags with void element exemptions.\n• Dynamic Language Sniffing: Instant syntax detection for untyped blank files via shebangs, XML tags, JSON keys, YAML frontmatter, and Mermaid headers.\n• Offline PWA Packaging: Zero-network ServiceWorker precache with robust offline backup/restore.',
      },
      {
        title: 'WHAT YOU CAN DO WITH NOTEPADXX',
        content:
          '• Offline Scratchpad & Notes: Rapidly draft ideas, technical specifications, and meeting notes with zero cloud dependence.\n• Multi-File Code Comparison: Diff arbitrary tabs side-by-side using Monaco diff editor with inline syntax highlighting.\n• Architecture Diagrams: Compose and preview Mermaid architecture charts, sequence diagrams, and state machines without third-party diagramming tools.\n• Interactive Architecture Whiteboards: Convert Mermaid diagrams into editable Excalidraw visual canvases, reposition shapes, bind dynamic arrows, and export vector diagrams offline.\n• Bulk Text Processing: Execute custom JavaScript worker scripts to filter, sort, transform, or reformat large logs and datasets instantly.\n• Safe Local Workspace: Open directory folders locally via File System Access API with complete client-side privacy.',
      },
      {
        title: 'ORIGIN & DERIVATION',
        content:
          'Created and maintained by Ali AlRashedi. Derived from upstream almahdi/notepadxx@2c6d357 by Ali Almahdi (MIT).',
      },
    ],
    seeAlso: ['panes', 'shortcuts', 'templates', 'commands', 'macro', 'script', 'diff', 'export', 'saving', 'offline', 'limitations', 'whiteboard', 'mcp'],
  },
  {
    id: 'panes',
    name: 'NOTEPADXX-PANES — Dual-Pane Split Editor Operations',
    synopsis: '/split [right|down] | /swap | /close-split',
    description:
      'Oh My NotepadXX supports two simultaneous editor panes (Pane A and Pane B). Each pane maintains its own focused Monaco editor instance, while sharing a single unified tab strip.',
    sections: [
      {
        title: 'SPLIT ORIENTATIONS',
        content:
          '• Horizontal Split (Ctrl+\\ or /split right): Arranges Pane A and Pane B side-by-side.\n• Vertical Split (Alt+Shift+\\ or /split down): Stacks Pane A on top of Pane B.\n• Mobile Viewports (< 768px): Automatically stacks panes vertically for usability.',
      },
      {
        title: 'DUPLICATE FILE PREVENTION',
        content:
          'A file cannot be opened in both panes at the same time. If tab X is active in Pane B, clicking tab X from Pane A transfers focus to Pane B instead of creating a duplicate view.',
      },
      {
        title: 'PANE CONTROLS',
        content:
          '• Swap Panes (Alt+Shift+S or /swap): Swaps the files between Pane A and Pane B.\n• Close Pane (Alt+Shift+W or /close-split): Closes the secondary pane and expands the active editor to full width.\n• Focus Pane (Alt+1 / Alt+2): Directly toggles keyboard focus between Pane 1 and Pane 2.',
      },
    ],
    seeAlso: ['tabs', 'wrap', 'shortcuts'],
  },
  {
    id: 'shortcuts',
    name: 'NOTEPADXX-SHORTCUTS — Keyboard Shortcut Reference',
    synopsis: 'Keys operate in the capture phase to intercept editor defaults safely.',
    description:
      'The following table details all browser-safe key combinations registered within Oh My NotepadXX.',
    sections: [
      {
        title: 'REGISTERED SHORTCUTS',
        content: shortcutsContent,
      },
    ],
    seeAlso: ['overview', 'commands'],
  },
  {
    id: 'templates',
    name: 'NOTEPADXX-TEMPLATES — Built-in Starter Templates',
    synopsis: 'New File... (Alt+Shift+N) -> Check "Insert starter template"',
    description:
      'Provides production-ready code boilerplates (languages, markdown variants, and Mermaid diagrams) that are inserted directly into newly created files.',
    sections: [
      {
        title: 'AVAILABLE TEMPLATES',
        content: templatesContent,
      },
      {
        title: 'MARKDOWN & MERMAID STARTER',
        content:
          '• markdown-mermaid: Rich technical Markdown template featuring an executive summary, high-level component table, checklist, and a live Mermaid architecture flowchart with Excalidraw whiteboard support. Insert via "/template markdown-mermaid" or from the New File template picker.',
      },
    ],
    seeAlso: ['files', 'languages', 'whiteboard'],
  },
  {
    id: 'languages',
    name: 'NOTEPADXX-LANGUAGES — Language Detection & Extensions',
    synopsis: 'Automatic syntax highlighting from file extensions.',
    description:
      'Oh My NotepadXX supports 20+ primary programming and markup languages, including Mermaid diagrams. Renaming a tab with a known extension or typing recognizable code in blank files dynamically switches the language and syntax highlighter.',
    sections: [
      {
        title: 'SUPPORTED LANGUAGES',
        content: languagesContent,
      },
    ],
    seeAlso: ['templates', 'files'],
  },
  {
    id: 'files',
    name: 'NOTEPADXX-FILES — File Operations, Open & Save',
    synopsis: 'Ctrl+O (Open) | Ctrl+S (Save/Download) | Alt+N (New)',
    description:
      'Covers file creation, disk loading, downloading, and unsaved state tracking.',
    sections: [
      {
        title: 'DIRTY STATE (●)',
        content:
          'When a file has been modified since it was last downloaded or opened, a bullet (●) appears next to the filename in both the tab bar and the pane header. Downloading the file via Ctrl+S saves the file and clears the dirty marker.',
      },
      {
        title: 'OPEN LOCAL FILE',
        content:
          'Pressing Ctrl+O allows selecting any local file from your filesystem. The file opens in a new tab with detected language and starts in a clean state.',
      },
    ],
    seeAlso: ['templates', 'saving', 'panes'],
  },
  {
    id: 'wrap',
    name: 'NOTEPADXX-WRAP — Per-Pane Word Wrap',
    synopsis: 'Alt+Z | Header wrap toggle button',
    description:
      'Word wrap is configured per editor pane independently. Turning wrap on in Pane A does not affect Pane B, allowing side-by-side comparison of wrapped and unwrapped code.',
    sections: [
      {
        title: 'PERSISTENCE',
        content:
          'Per-pane word wrap preferences are persisted in IndexedDB under the layout settings.',
      },
    ],
    seeAlso: ['panes', 'settings'],
  },
  {
    id: 'commands',
    name: 'NOTEPADXX-COMMANDS — Command Bar & Palette',
    synopsis: 'F1 | Ctrl+P | Ctrl+Shift+P | /scripts | /help [topic] | man [topic]',
    description:
      'The Command Bar provides fuzzy lookup for all editor actions, commands, and man pages.',
    sections: [
      {
        title: 'CLI COMMANDS',
        content:
          '• /help [topic]: Opens the help dialog for a topic (e.g., /help panes)\n• man [topic]: Opens the manual page for a topic\n• /whiteboard: Opens a new standalone Excalidraw whiteboard tab (.excalidraw)\n• /template markdown-mermaid: Inserts the combined Markdown and Mermaid architecture flowchart starter template\n• /scripts: Opens the sandboxed Script Runner dialog (Alt+J, Ctrl+Shift+J)\n• /script: Alias for /scripts\n• /split [right|down]: Splits the editor panes\n• /swap: Swaps editor panes\n• /close-split: Closes the secondary pane\n• /wrap: Toggles word wrap on the focused pane\n• /new [language]: Creates an untitled tab, optionally with a language starter template\n• /close: Closes the active tab with a dirty-content confirmation\n• /newfile: Opens the New File dialog\n• /open: Opens the local file picker\n• /save: Downloads the active file\n• /preview [side]: Markdown or HTML preview; selecting source refocuses its existing editor\n• /slash search|commandbar|disabled: Configures quick slash outside editor/form inputs\n• /monaco: Opens the built-in Monaco editor command palette\n• /backup & /restore: Export/import validated live workspace JSON; Emergency backup downloads live notes when storage is unavailable',
      },
    ],
    seeAlso: ['shortcuts', 'overview', 'script', 'whiteboard'],
  },
  {
    id: 'offline',
    name: 'NOTEPADXX-OFFLINE — True Offline Operation',
    synopsis: 'PWA service worker precaching with zero CDN dependencies.',
    description:
      'Unlike vanilla editors that rely on external CDNs for Monaco workers or fonts, Oh My NotepadXX bundles all Monaco language workers locally and precaches them via Workbox.',
    sections: [
      {
        title: 'NETWORK ISOLATION & OFFLINE PACKAGING',
        content:
          'The application operates completely offline without making external network calls. Even upon hard refresh with no internet connection, Monaco syntax highlighting, worker linting, Excalidraw offline packaging, Xiaolai/Nunito/Excalifont local font bundling in public/fonts/, and all templates are instantly accessible with single-port 5173 PWA operation.',
      },
      {
        title: 'PWA APP INSTALLATION',
        content:
          '• Desktop & Mobile App: Oh My NotepadXX can be installed directly as a standalone desktop or mobile application without an app store.\n• Quick Download Button: Click "Download App" in the Ribbon "Help" tab or the top right of this Manual window to launch the installation prompt.\n• Browser Address Bar: In Chrome, Edge, and Brave, you can also click the install icon (⊕) in the browser address bar.\n• Safari / iOS: Tap the Share button in Safari and select "Add to Home Screen" (or "Add to Dock" on macOS).\n• Standalone Advantages: Runs in dedicated, distraction-free windows, appears in system taskbars and app switchers, and launches instantly offline with persistent workspace storage on port 5173.',
      },
    ],
    seeAlso: ['settings', 'overview', 'whiteboard'],
  },
  {
    id: 'tabs',
    name: 'NOTEPADXX-TABS — Tab Management',
    synopsis: 'Alt+N (New) | Alt+W (Close) | Alt+[ / Alt+] (Navigate)',
    description:
      'Tabs maintain individual Monaco models keyed by file URI, preserving undo history and cursor position across switches.',
    sections: [
      {
        title: 'CONTEXT MENU',
        content:
          'Right-clicking a tab exposes options to:\n• Open in other pane\n• Close tab\n• Close other tabs',
      },
    ],
    seeAlso: ['panes', 'files'],
  },
  {
    id: 'saving',
    name: 'NOTEPADXX-SAVING — Saving & Auto-Save',
    synopsis: 'Continuous IndexedDB persistence + on-demand disk download.',
    description:
      'All open tabs and layout states are continuously auto-saved to IndexedDB. Pressing Ctrl+S exports and downloads the file to your physical disk.',
    sections: [
      {
        title: 'STORAGE DETAILS',
        content:
          'Uses IndexedDB database "notepadxx" (v2). Stores tab contents under the "files" store and layout configurations under "settings".',
      },
    ],
    seeAlso: ['files', 'backup'],
  },
  {
    id: 'backup',
    name: 'NOTEPADXX-BACKUP — Workspace Backup and Restore',
    synopsis: '/backup | /restore | Header action menu',
    description:
      'Export the entire workspace (all tabs, names, contents, and languages) to a single JSON backup file, and restore it on any machine.',
    sections: [
      {
        title: 'BACKUP FORMAT',
        content:
          'Backups are exported in JSON format with timestamp and full array of open file objects.',
      },
    ],
    seeAlso: ['saving', 'files'],
  },
  {
    id: 'settings',
    name: 'NOTEPADXX-SETTINGS — Preferences & Customization',
    synopsis: 'Theme, Font Size, and Layout preferences.',
    description:
      'Customizations including Dark/Light/System theme, editor font size (10px–24px), and split pane proportions are automatically remembered.',
    sections: [
      {
        title: 'CONFIGURATION KEYS',
        content:
          'Settings are stored in the "settings" store in IndexedDB and restored on startup.',
      },
      {
        title: 'APPLICATION UPDATES',
        content:
          '• Check for Update: Under the Help tab in the ribbon toolbar and within the About modal, the "Check for Update" button queries the latest application release.\n• Offline Safety: If offline, the update check reports connection requirements without interrupting editing.\n• State Preservation: Initiating an update automatically flushes all open tabs, editor buffers, and Excalidraw whiteboard scenes into IndexedDB before activating the new service worker.',
      },
    ],
    seeAlso: ['overview', 'panes', 'about'],
  },
  {
    id: 'about',
    name: 'NOTEPADXX-ABOUT — Version & Credits',
    synopsis: '/about | About Dialog | Help Ribbon -> "About"',
    description:
      'Oh My NotepadXX — A personal variant of NotepadXX.\n\nPrimary Author & Creator: Ali AlRashedi (2026)\nUpstream Base: Ali Almahdi (almahdi/notepadxx)\nLicense: MIT License (see NOTICE.md and LICENSE).',
    sections: [
      {
        title: 'ATTRIBUTION',
        content:
          'Oh My NotepadXX is created and maintained by Ali AlRashedi, with thanks to Ali Almahdi for the upstream NotepadXX baseline foundation.',
      },
      {
        title: 'APPLICATION UPDATES',
        content:
          '• Check for Updates: Accessible directly within the About modal and under the Help menu in the ribbon toolbar.\n• Official Website: Documentation, user guides, and release notes are available at https://ohnotepadocs.alrashedi.cc.',
      },
    ],
    seeAlso: ['overview', 'settings'],
  },
  {
    id: 'diff',
    name: 'NOTEPADXX-DIFF — Visual Diff Comparison',
    synopsis: '/diff | Ctrl+Shift+D | Diff toolbar button',
    description:
      'Read-only visual diff viewer comparing the active document against its saved baseline or any other open file.',
    sections: [
      {
        title: 'USAGE',
        content:
          '• Target selection: Select "Saved baseline" to compare against disk/saved state, or choose any other open tab.\n• Side-by-side vs Inline: Toggle "Inline diff" checkbox to switch presentation.\n• Invariants: Read-only editor; never affects dirty state, tab contents, or model history.',
      },
    ],
    seeAlso: ['overview', 'commands', 'saving'],
  },
  {
    id: 'export',
    name: 'NOTEPADXX-EXPORT — Styled HTML Export and Print',
    synopsis: '/export | Ctrl+Shift+E | Export toolbar button',
    description:
      'Export active documents to self-contained styled HTML files or launch native browser Print / Save-as-PDF.',
    sections: [
      {
        title: 'USAGE',
        content:
          '• Download HTML: Exports a standalone HTML file with syntax-highlighted tokens and offline SVG diagrams.\n• Print / PDF: Opens a browser print window with native styles and diagrams pre-rendered.\n• Security: External images and links are stripped by default; explicit consent required to load remote resources.',
      },
    ],
    seeAlso: ['overview', 'commands', 'templates'],
  },
  {
    id: 'workspace',
    name: 'NOTEPADXX-WORKSPACE — Directory Tree Workspace',
    synopsis: '/workspace | /clear-workspace | Ctrl+Shift+B | Workspace toolbar button',
    description:
      'Folder explorer supporting native File System Access directory picker, webkitdirectory upload, and ZIP archive import.',
    sections: [
      {
        title: 'USAGE',
        content:
          '• Import snapshot: Import a folder via showDirectoryPicker or webkitdirectory, or import a repository ZIP archive into an offline memory snapshot.\n• Open file: Click any text file to open it in an editor tab. Duplicate pane prevention (Decision 11) refocuses the existing tab/pane rather than duplicating Monaco models.\n• Close & Clear Workspace: Click the "Close" button next to the workspace header or run /clear-workspace from the command palette. A confirmation alert safeguards against accidental removal, closing workspace tabs while never deleting original files on your computer.\n• HTML Preview Integration: When previewing HTML documents, click relative links inside the preview to automatically resolve and open matched workspace files in editor tabs. Safe mode keeps scripts and remote resources disabled, while Interactive Mode enables full script execution inside an isolated sandbox.\n• Delta persistence: Only workspace metadata is saved to settings, avoiding storage bloat.',
      },
    ],
    seeAlso: ['git', 'panes', 'files'],
  },
  {
    id: 'git',
    name: 'NOTEPADXX-GIT — Local Repository VCS Status',
    synopsis: 'Integrated in the workspace sidebar under the directory tree.',
    description:
      'Offline local Git status powered by isomorphic-git in a background web worker.',
    sections: [
      {
        title: 'USAGE',
        content:
          '• Branch & HEAD: Displays active branch name and HEAD commit hash.\n• Status table: Shows staged, unstaged, untracked, and ignored files.\n• Worker isolation: Runs entirely in a background web worker with timeout and cancellation safeguards.',
      },
    ],
    seeAlso: ['workspace', 'overview'],
  },
  {
    id: 'outline',
    name: 'NOTEPADXX-OUTLINE — Symbol & Syntax Outlines',
    synopsis: '/outline | Ctrl+Shift+O | Outline toolbar button',
    description:
      'Structural code outline and AST navigation panel for TypeScript, JavaScript, Python, Markdown, and JSON.',
    sections: [
      {
        title: 'USAGE',
        content:
          '• Navigation: Click any symbol or heading to jump cursor position in the active Monaco editor.\n• Multi-language: Monaco NavigationTree for JS/TS; Tree-sitter WASM for Python; regex parser for Markdown/JSON.\n• Offline: AST parsers and tree-sitter WASM run locally without network dependencies.',
      },
    ],
    seeAlso: ['overview', 'shortcuts'],
  },
  {
    id: 'macro',
    name: 'NOTEPADXX-MACRO — Keystroke & Command Macro Recorder',
    synopsis: 'F4 (Replay) | Ctrl+Shift+R | Macro Toolbar',
    description:
      'High-fidelity keystroke and editor command macro recording and replay engine.',
    sections: [
      {
        title: 'RECORDING LIFECYCLE',
        content:
          '• Start/Pause/Resume/Stop recording directly from the macro toolbar.\n• Automatically tracks typing, selections, deletions, and cursor navigation.\n• Visual indicator displays recording state, live action count, and elapsed duration.',
      },
      {
        title: 'ATOMIC UNDO STOP',
        content:
          '• Replays execute within a unified atomic transaction.\n• Pressing Undo (Ctrl+Z) after playback reverses the entire execution sequence in one step.',
      },
      {
        title: 'NON-FREEZING REPEAT PLAYBACK',
        content:
          '• Supports repeated playback runs (up to 10,000 iterations).\n• Executes non-freezing batched scheduling via requestAnimationFrame / setTimeout to prevent UI lockup.',
      },
      {
        title: 'STORAGE & EXPORT',
        content:
          '• Macros persist across sessions in IndexedDB.\n• JSON export and import allows sharing macro bundles across browser environments.',
      },
    ],
    seeAlso: ['shortcuts', 'script', 'overview'],
  },
  {
    id: 'script',
    name: 'NOTEPADXX-SCRIPT — Isolated Web Worker Script Runner',
    synopsis: 'Alt+J | Ctrl+Shift+J | /scripts | Script Runner Modal | Presets',
    description:
      'Batch text transformation and line processing using an isolated Web Worker sandbox with visual diff confirmation and instant undo.',
    sections: [
      {
        title: 'BUFFER API REFERENCE',
        content:
          '• buffer.text: Read and replace entire document content.\n• buffer.lines: Read and mutate line array with line ending preservation.\n• buffer.sortLines({ descending, caseSensitive, numeric }): Perform high-speed line sorting.\n• buffer.deduplicateLines({ caseSensitive, trim }): Remove duplicate lines.\n• buffer.camelCaseWords(): Convert natural language phrases to camelCase.\n• buffer.camelCaseIdentifiers(): Code-aware camelCase conversion preserving strings and comments.\n• buffer.formatJson({ indent, sortKeys }): Pretty-print and sort JSON keys.',
      },
      {
        title: 'CHANGE CONFIRMATION & VISUAL DIFF',
        content:
          '• Real-time Diff Metrics: Displays delta lines, delta characters, and added/removed count badges upon script completion.\n• Expandable Diff Preview: High-contrast color-coded line-by-line diff with line numbers and added (+) or removed (-) tags.\n• Instant Undo: Single-click "Undo Transformation" button restores the pre-execution editor model state atomically.',
      },
      {
        title: 'DUAL-LAYER SANDBOX ISOLATION',
        content:
          '• Code runs inside a dedicated Web Worker without access to DOM, cookies, localStorage, or network APIs.\n• Comprehensive prototype-chain lockout seals restricted globals (caches, WebAssembly, Atomics, SharedArrayBuffer, WebTransport, Function, eval, postMessage).\n• Dynamic constructor chaining is structurally neutralized across Function, AsyncFunction, and GeneratorFunction prototypes with non-configurable getters/setters that throw Sandbox Violations.\n• The buffer parameter operates with a null prototype, preventing constructor recovery.\n• Timeouts enforce automatic worker termination after 5 seconds of unresponsiveness with cryptographic nonce validation.',
      },
      {
        title: 'CONSOLE CAPTURE & OUTPUT',
        content:
          '• console.log/warn/error statements are safely captured and streamed to the modal output panel.',
      },
    ],
    seeAlso: ['macro', 'overview', 'shortcuts', 'commands'],
  },
  {
    id: 'zen',
    name: 'NOTEPADXX-ZEN — Distraction-Free Zen Mode & Ribbon Layout',
    synopsis: 'Ctrl+K Z | Zen Toggle Button',
    description:
      'Minimalist distraction-free editing layout that collapses toolbars and maximizes viewport space.',
    sections: [
      {
        title: 'DISTRACTION-FREE EDITING',
        content:
          '• Collapses the domain ribbon toolbar into a sleek minimal header strip.\n• Retains active document name, target language, and dirty indicator.',
      },
      {
        title: 'KEYBOARD CHORD & RESTORATION',
        content:
          '• Toggle Zen mode at any time using the two-stage keyboard chord Ctrl+K Z.\n• Clicking "Exit Zen" (or pressing Ctrl+K Z again) instantly restores the complete domain-grouped ribbon.',
      },
    ],
    seeAlso: ['panes', 'shortcuts', 'overview'],
  },
  {
    id: 'limitations',
    name: 'NOTEPADXX-LIMITATIONS — System Boundaries & Technical Constraints',
    synopsis: '/help limitations | /man limitations | Help Dialog Topic',
    description:
      'Architectural boundaries, client-side isolation invariants, document thresholds, and offline sandbox limits of Oh My NotepadXX.',
    sections: [
      {
        title: 'BROWSER SANDBOX & LOCAL DISK ISOLATION',
        content:
          '• Pure Client-Side Execution: The editor executes 100% within the browser runtime. Standard web security prohibits arbitrary background file system read/write access without explicit user interaction.\n• File Saving & Persistence: Files must be saved via download or File System Access API picker.\n• Relative Asset Resolution: Disk-relative assets (e.g. Images/..., CSS/...) cannot load across raw disk paths without a local web server (inline styles and base64 data URIs are recommended for standalone offline documents).',
      },
      {
        title: 'DOCUMENT SIZE & MEMORY THRESHOLDS',
        content:
          '• Production Optimization: Optimized for documents up to 2 MiB (~50,000 lines).\n• Large File Latency: Very large files (>10 MiB) or single-line minified files may encounter browser memory limits or Monaco tokenization latency.\n• Workspace Thresholds: Workspace directory snapshots are capped at 5,000 entries, 16 MiB per single file, and 128 MiB total uncompressed workspace volume.',
      },
      {
        title: 'TREE-SITTER AST OUTLINES VS REMOTE LSP',
        content:
          '• Structural AST Navigation: Outline panel uses WebAssembly Tree-Sitter grammars (Go, Rust, C++, Java, Python) for high-speed AST symbol extraction (functions, classes, methods, structs, types).\n• Non-LSP Architecture: It is a structural AST navigator, not a full Language Server Protocol (LSP) compiler daemon (does not provide cross-project type inference, remote compiler diagnostics, or cross-file symbol references).',
      },
      {
        title: 'CLIENT-SIDE HEADLESS PDF GENERATION',
        content:
          '• Built-in Binary PDF Engine: The binary PDF generator compiles PDF 1.4 documents client-side using standard Type 1 fonts (Courier, Helvetica) with linear page geometry and syntax formatting.\n• Layout Constraints: Complex multi-column CSS layouts or custom system fonts require the browser\'s native Print / Save as PDF dialog.',
      },
      {
        title: 'SANDBOXED MACROS & SCRIPT TRANSFORMATIONS',
        content:
          '• Isolated Execution Context: Script transformations execute inside an isolated Web Worker with a strict 5000ms timeout and memory caps.\n• Zero Host Access: No access to the DOM, Node.js system APIs (fs, net, child_process), or raw network sockets.\n• Hardened Prototype Lockout: Restricted globals (caches, WebAssembly, Atomics, SharedArrayBuffer) and Function/AsyncFunction constructors are sealed across prototype chains, with static dynamic import filters and cryptographic nonce verification.',
      },
      {
        title: 'OFFLINE PWA & PERSISTENCE LIFECYCLE',
        content:
          '• IndexedDB Storage: Active tabs and layout configurations persist in browser IndexedDB.\n• Site Data Eviction: Clearing browser site data or using incognito mode wipes local workspace state unless exported via /backup JSON archives.',
      },
      {
        title: 'WHITEBOARD VECTOR ENGINE & CANVAS BOUNDARIES',
        content:
          '• Pure Client-Side Excalidraw Engine: The Excalidraw canvas operates 100% offline using locally bundled fonts (Excalifont, Nunito, Xiaolai) and web workers without cloud sync or external collaborative server connections.\n• Dynamic Vector Binding: Diagram conversions translate Mermaid flowcharts and sequence diagrams into rough vector elements. Complex HTML labels within Mermaid nodes are sanitized or rendered with plain text fallback.\n• Viewport & Zoom Isolation: Whiteboard zooming and panning are isolated to the active canvas and do not modify the global editor typography scaling (A-/A+).\n• Tab Persistence Limits: Whiteboards persist scene elements in IndexedDB as JSON (.excalidraw). Documents exceeding browser IndexedDB quota will trigger persistence warnings.',
      },
    ],
    seeAlso: ['overview', 'offline', 'saving', 'workspace', 'script', 'whiteboard'],
  },
  {
    id: 'whiteboard',
    name: 'NOTEPADXX-WHITEBOARD — Offline Excalidraw Whiteboard & Mermaid Studio',
    synopsis: '/whiteboard | Tools Ribbon -> "New Whiteboard" | Markdown Preview CTA | Tab Header Canvas Button | Alt+L (Library Drawer)',
    description:
      'Oh My NotepadXX integrates a 100% offline-bundled Excalidraw Whiteboard engine with bidirectional Mermaid diagram conversion, vector shape binding, community library support (.excalidrawlib), and multi-format exports.',
    sections: [
      {
        title: 'EXCALIDRAW OVERVIEW & DESIGN PHILOSOPHY',
        content:
          '• Virtual Infinite Canvas: Lightweight, client-side sketching surface powered by HTML5 Canvas and Rough.js vector algorithms.\n• The "Roughness" Aesthetic: Excalidraw intentionally favors hand-drawn, sketchy visuals over sterile perfection. Studies show sketchy diagrams remove barriers to communication, invite rapid feedback, and facilitate architectural iteration.\n• 100% Local-First Privacy: All element math, coordinates, and scene graphs are processed exclusively in your browser. No drawing data is ever transmitted to remote cloud servers.',
      },
      {
        title: 'CORE TOOLS & GEOMETRIC PRIMITIVES',
        content:
          '• Selection Tool (V / 1): Box selection, multi-element resizing, rotation handles, and alignment distribution.\n• Rectangles (R / 2): Standard system boundary boxes, service nodes, and UI containers.\n• Diamonds (D / 3): Flowchart decision diamonds, branching forks, and state machine gates.\n• Ellipses (O / 4): Start/end terminators, actor circles, and data store representations.\n• Connectors (A / 5 & L / 6): Directional arrows and straight/poly-line vectors.\n• Freehand Pencil (P / 7): Expressive freeform sketching with dynamic pressure and stroke tapering via perfect-freehand.\n• Text Engine (T / 8): Auto-wrapping typography, double-click shape container labeling, and Markdown-style formatting.\n• Eraser (E / 0): Click to remove elements or drag to erase multiple intersecting objects.\n• Frames (F): Semantic bounding boxes for grouping diagram sections, presentation slides, and bounded exports.\n• Laser Pointer (K): Temporary spotlight trail for live presentations and architectural walkthroughs.',
      },
      {
        title: 'AESTHETICS, SHADING & TYPOGRAPHY',
        content:
          '• Stroke Weight: Thin (1px), Medium (2px), Bold (4px), and Extra Bold (8px) strokes in Solid, Dashed, or Dotted styling.\n• Fill Styles: Transparent (outline only), Hachure (sketch-style diagonal hatching), Cross-hatch (intersecting hatch lines), and Solid (opaque fill).\n• Roughness Levels: Architect (0 - clean, precise lines), Artist (1 - subtle hand-drawn wobble), and Cartoonist (2 - pronounced sketchy roughness).\n• Corner Roundness: Toggle between crisp angular geometry and smooth rounded corners.\n• Hand-Drawn Fonts: Virgil (signature hand-drawn script), Nunito (clean geometric sans-serif), and Cascadia Code (monospace for technical code syntax).',
      },
      {
        title: 'DYNAMIC 2-POINT ARROWS & SMART ROUTING',
        content:
          '• Magnetic Perimeter Snapping: Arrows automatically bind to shape boundaries (startBinding / endBinding) upon approach.\n• Elastic Topology: Moving, resizing, or rotating shapes automatically stretches and recalculates arrow coordinate paths without breaking connections.\n• Advanced Arrow Routing: Supports Sharp (direct linear), Curved (smooth Bezier), and Elbow (orthogonal Manhattan routing with obstacle avoidance algorithms).\n• Arrowhead Customization: Directional arrows, bidirectional connectors, bar ends, circles, and crowfoot relationship terminations.',
      },
      {
        title: 'EXCALIDRAW LIBRARIES ARCHITECTURE (.excalidrawlib)',
        content:
          '• Library Drawer Toggle (Alt+L): Press Alt+L in any whiteboard canvas to quickly toggle the stencil library drawer open or closed without interrupting drawing.\n• Curated Offline Stencils: 4 built-in categories (Software Architecture with 6-node API Gateway workflow, Flowchart, Database with relational/NoSQL schemas & ETL pipeline, and UI Wireframe) available for offline use.\n• Creating & Saving Custom Stencils: Select elements on the canvas and click "Save Selection" in the library drawer. Enter a stencil name and category to save directly to local storage.\n• Favorites Management: Click the Star icon on any stencil to favorite it. Favorited stencils immediately appear in the top-level "Favorites" section. Un-starring removes the favorite without deleting the underlying stencil.\n• Selecting & Deselecting: Click stencils to select with an active ring; click again or press Escape to deselect. Insert into canvas via click or Enter.\n• Deletion & Personal Library Management: Delete user-created or imported stencils using the trash button to delete items; remove imported categories using the remove category button. Built-in starter stencils can also be removed from your personal library view without deleting or mutating default application assets. A "Restore Default Stencils" button restores any hidden built-in stencils with one click.\n• Protection of Built-in Stencils: Curated starter stencil definitions are immutable and protected against accidental file deletion.\n• Import & Export: Import any .excalidrawlib package; export custom stencils and favorites via the "Export" button.\n• 100% Offline Persistence: Stored locally in IndexedDB with localStorage synchronization, surviving browser restarts and page reloads.',
      },
      {
        title: 'BIDIRECTIONAL MERMAID INTEGRATION',
        content:
          '• Client-Side Conversion: Converts Mermaid flowchart and sequence diagram syntax into native Excalidraw vector scenes directly in the browser.\n• Inline Markdown Preview Editing: Click "Edit Whiteboard" on any Mermaid diagram in Markdown live preview to open the interactive canvas modal.\n• Vector to Mermaid Code: Whiteboard engine inspects connected rectangle and ellipse nodes to synthesize valid Mermaid flowchart TD/LR syntax.\n• Direct .mmd Download: Save visual diagrams as standard text-based .mmd files.',
      },
      {
        title: 'EXPORT & IMPORT CAPABILITIES',
        content:
          '• Native .excalidraw (JSON): Raw scene graph preserving full element trees, version nonces, and binding references.\n• High-DPI PNG: Raster images with transparent or solid backgrounds, with optional embedded scene metadata allowing PNGs to be re-imported into Excalidraw as editable shapes!\n• Scalable Vector Graphics (SVG): Clean, CSS-styled vector graphics with embedded fonts suitable for web pages and README files.\n• Clipboard Integration: Copy PNG or SVG vector data directly to the clipboard (Ctrl+C / Ctrl+Shift+C) for pasting into Slack, Docs, or email.',
      },
      {
        title: 'KEYBOARD SHORTCUT REFERENCE',
        content:
          '• Tools: Selection (V / 1), Rectangle (R / 2), Diamond (D / 3), Ellipse (O / 4), Arrow (A / 5), Line (L / 6), Pencil (P / 7), Text (T / 8), Library (9), Eraser (E / 0), Hand/Pan (H / Space+drag).\n• Grouping: Group (Ctrl+G), Ungroup (Ctrl+Shift+G).\n• Layering: Send Backward ([), Bring Forward (]), Send to Back (Ctrl+[), Bring to Front (Ctrl+]).\n• Canvas Navigation: Zoom to Fit (Shift+1), Zoom to Selection (Shift+2), Reset Zoom (Ctrl+0), Zoom In/Out (Ctrl++ / Ctrl+-).\n• Utilities: Command Palette (Ctrl+/), Search Text (Ctrl+F), Shortcuts Cheat Sheet (?).',
      },
    ],
    seeAlso: ['overview', 'templates', 'commands', 'offline', 'limitations', 'export'],
  },
  {
    id: 'privacy',
    name: 'NOTEPADXX-PRIVACY — LOCAL-FIRST ARCHITECTURE & DATA PRIVACY',
    synopsis: 'notepadxx --privacy | /help privacy',
    description:
      'Oh My NotepadXX is engineered from the ground up as a strictly local-first, privacy-centric code editor. All document editing, state persistence, AST parsing, whiteboard diagrams, and background worker transformations execute 100% locally in your browser with zero network egress and zero telemetry.',
    sections: [
      {
        title: 'LOCAL-FIRST DATA GUARANTEE',
        content:
          '• 100% Client-Side Execution: All text processing, syntax detection, language transformations, and markdown rendering run directly in your browser. No document content is ever transmitted to an external server or remote API.\n• Zero Remote Logging: The editor maintains no remote activity logs, telemetry beacons, error reporting trackers, or analytical surveillance.\n• Isolated Sandbox Environments: Markdown, Mermaid diagrams, and sandboxed preview iframes operate with restricted permissions (sandbox="allow-scripts allow-modals allow-popups"), blocking external script injections and preventing unauthorized network requests.',
      },
      {
        title: 'STORAGE ENGINES & INDEXEDDB',
        content:
          '• Browser-Native Persistence: Tabs, layout configurations, workspace files, and Excalidraw whiteboards persist entirely in browser-controlled IndexedDB and localStorage databases.\n• Deterministic Dirty Tracking: Active tab modifications are derived purely by comparing 32-bit FNV-1a hashes (fnv1a) of active content against savedContentHash, avoiding unnecessary disk or database mutations.\n• Self-Contained Backup & Restore: Complete editor workspaces, stencils, and preferences can be exported to and imported from standalone JSON backup packages, putting data ownership entirely in user control.\n• Transient Quota Safety: In the event of browser storage eviction, NotepadXX provides non-destructive storage recovery fallbacks.',
      },
      {
        title: 'ZERO NETWORK TELEMETRY & EGRESS',
        content:
          '• Zero CDN Dependencies: All Monaco editor web workers (json, css, html, ts, editor), Tree-sitter parsers, Codicon icons, Mermaid engines, and Excalidraw whiteboard bundles are statically compiled and bundled locally. Zero runtime downloads from unpkg, cdnjs, or Google Fonts.\n• Strict CSP Safeguards: Built-in Content Security Policy headers enforce self-hosted script and style execution and block unauthorized outbound network connections.\n• Pure Offline Operation: Fully functional without an internet connection once cached via Service Worker PWA precache.',
      },
      {
        title: 'OPEN SOURCE & MIT LICENSE',
        content:
          '• Full Transparency: Oh My NotepadXX is free and open-source software licensed under the permissive MIT License.\n• Public Auditability: The complete source code is publicly accessible on GitHub at https://github.com/AlRashedi-316/oh-my-notepadxx, enabling independent verification of all privacy, security, and offline claims.\n• Authorship & Derivation: Created and maintained by Ali AlRashedi, based on the upstream NotepadXX baseline by Ali Almahdi.',
      },
    ],
    seeAlso: ['overview', 'saving', 'backup', 'offline', 'limitations', 'about'],
  },
  {
    id: 'mcp',
    name: 'NOTEPADXX-MCP — Local AI Agent Integration',
    synopsis: 'notepadxx-mcp --root <folder> [--bridge-port 31600] [--read-only] | /help mcp',
    description:
      'Local Model Context Protocol (MCP) integration connects local AI assistants (Claude Desktop, Cursor, Codex, Antigravity, VS Code, Windsurf, Cline, Zed, or any stdio MCP client) to Oh My NotepadXX over 127.0.0.1 loopback with 27 tools across workspace editing, Excalidraw whiteboards, and marketplace packs.',
    sections: [
      {
        title: 'WHAT MCP DOES (27 TOOLS)',
        content:
          '• 19 Offline Stdio Tools: Read, edit, rename (rename_tab), and save workspace tabs inside --root, extract code outlines, inspect local git status, author Excalidraw v2 scenes (create_excalidraw_scene, draw_excalidraw_elements), convert Mermaid diagrams (mermaid_to_excalidraw), and validate scenes (inspect_excalidraw_scene, validate_document).\n• 8 Opt-In Live Whiteboard & Marketplace Tools (--bridge-port): Connect over local WebSocket for live Monaco/Excalidraw sync (workspace/sync), read_whiteboard, insert_whiteboard_stencil, mutate_whiteboard_elements, control_whiteboard_viewport, export_whiteboard, render_diagram, browse_whiteboard_marketplace, and install_whiteboard_library.\n• Read-Only Safety: Pass --read-only when you want an assistant to inspect files and diagrams without modifying anything on disk.',
      },
      {
        title: '4-STEP GUIDED SETUP (HELP -> MCP SETUP)',
        content:
          '• Step 1 — Choose Connection Mode: Open Help -> MCP Setup in the Ribbon Toolbar and keep Option 1 (Local MCP: Free, Offline, Unlimited) selected. Option 2 (Cloud AI / Hosted MCP) remains a disabled Stage 2 Preview with zero network calls.\n• Step 2 — Set Port & Secret Token: Choose your loopback port (default 31600) and generate or paste a 64-hex pairing token.\n• Step 3 — Configure Any MCP Client: Copy the ready-to-paste JSON for Antigravity, Claude Desktop, Cursor, Codex, or Other / Any MCP Client (VS Code, Windsurf, Cline, Zed, or custom client), or copy the client-agnostic AI Agent Shortcut prompt so your assistant detects your OS and client automatically, then save and reload your client.\n• Step 4 — Connect & Test: Click Connect & Test to verify ws://127.0.0.1:<port>/ws and open the live Local MCP right-side drawer.',
      },
      {
        title: 'PRIVACY & LOCAL-FIRST DESIGN',
        content:
          '• 100% Local Loopback Transport: notepadxx-mcp runs over local stdio pipes and an opt-in 127.0.0.1 WebSocket authenticated by your 64-hex NOTEPADXX_MCP_TOKEN with zero cloud uploads and zero telemetry.\n• Strict Folder Boundaries: File access is confined strictly to the canonical --root directory you select, keeping all other folders untouched and forbidding .git writes.',
      },
    ],
    seeAlso: ['overview', 'workspace', 'git', 'whiteboard', 'privacy', 'limitations'],
  },
];

export interface TopicCategory {
  name: string;
  topicIds: string[];
}

export const TOPIC_CATEGORIES: TopicCategory[] = [
  {
    name: 'Core & Fundamentals',
    topicIds: ['overview', 'files', 'tabs', 'shortcuts', 'commands', 'settings'],
  },
  {
    name: 'Editor & Layout',
    topicIds: ['panes', 'wrap', 'outline', 'zen'],
  },
  {
    name: 'Languages & Templates',
    topicIds: ['languages', 'templates'],
  },
  {
    name: 'Automation & Tools',
    topicIds: ['macro', 'script', 'diff', 'export', 'workspace', 'git', 'whiteboard', 'mcp'],
  },
  {
    name: 'System & Storage',
    topicIds: ['saving', 'backup', 'offline', 'privacy', 'limitations', 'about'],
  },
];

const topicMap = new Map<string, HelpTopic>();
for (const topic of TOPICS) {
  topicMap.set(topic.id.toLowerCase(), topic);
}

// Aliases
topicMap.set('help', topicMap.get('overview')!);
topicMap.set('split', topicMap.get('panes')!);
topicMap.set('keys', topicMap.get('shortcuts')!);
topicMap.set('man', topicMap.get('commands')!);
topicMap.set('compare', topicMap.get('diff')!);
topicMap.set('print', topicMap.get('export')!);
topicMap.set('tree', topicMap.get('workspace')!);
topicMap.set('symbols', topicMap.get('outline')!);
topicMap.set('markdown', topicMap.get('templates')!);
topicMap.set('macro', topicMap.get('macro')!);
topicMap.set('macros', topicMap.get('macro')!);
topicMap.set('record', topicMap.get('macro')!);
topicMap.set('playback', topicMap.get('macro')!);
topicMap.set('script', topicMap.get('script')!);
topicMap.set('scripts', topicMap.get('script')!);
topicMap.set('worker', topicMap.get('script')!);
topicMap.set('presets', topicMap.get('script')!);
topicMap.set('zen', topicMap.get('zen')!);
topicMap.set('zen-mode', topicMap.get('zen')!);
topicMap.set('distraction-free', topicMap.get('zen')!);
topicMap.set('limitations', topicMap.get('limitations')!);
topicMap.set('limits', topicMap.get('limitations')!);
topicMap.set('constraints', topicMap.get('limitations')!);
topicMap.set('boundaries', topicMap.get('limitations')!);
topicMap.set('whiteboard', topicMap.get('whiteboard')!);
topicMap.set('excalidraw', topicMap.get('whiteboard')!);
topicMap.set('draw', topicMap.get('whiteboard')!);
topicMap.set('canvas', topicMap.get('whiteboard')!);
topicMap.set('diagram', topicMap.get('whiteboard')!);
topicMap.set('diagrams', topicMap.get('whiteboard')!);
topicMap.set('mermaid-whiteboard', topicMap.get('whiteboard')!);
topicMap.set('privacy', topicMap.get('privacy')!);
topicMap.set('telemetry', topicMap.get('privacy')!);
topicMap.set('egress', topicMap.get('privacy')!);
topicMap.set('data-privacy', topicMap.get('privacy')!);
topicMap.set('mcp', topicMap.get('mcp')!);
topicMap.set('mcp-server', topicMap.get('mcp')!);
topicMap.set('notepadxx-mcp', topicMap.get('mcp')!);
topicMap.set('ai-agent', topicMap.get('mcp')!);

export function getTopic(idOrAlias: string): HelpTopic | undefined {
  return topicMap.get(idOrAlias.trim().toLowerCase());
}
