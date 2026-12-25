# Application Source Guide

> **Directory:** `/src`  
> **Repository:** [Oh My NotepadXX](../README.md)  
> **Author:** Ali AlRashedi  
> **Tech Stack:** React 19, TypeScript 5.9, Monaco Editor 0.54, Tailwind CSS 4, Radix UI

---

## Directory Overview

The `src/` directory contains the client-side application source code (unit, integration, and E2E tests live in [`../tests`](../tests/README.md)):

```
src/
├── README.md               # This source directory guide
├── App.tsx                 # Root component managing layout, tabs, and persistence
├── main.tsx                # React root mount entry point with zero-CDN font shields
├── index.css               # Global Tailwind CSS directives and theme variables
├── components/             # React UI components, dialogs, and panels
│   ├── EditorPane.tsx      # Monaco editor wrapper with per-pane controls and preview toggles
│   ├── RibbonToolbar.tsx   # Two-tier Office-style ribbon toolbar
│   ├── TellMeSearch.tsx    # Inline "Tell Me" search bar (Alt+Q)
│   ├── CommandBar.tsx      # cmdk command palette with /help, /split, /install, /whiteboard
│   ├── DiffDialog.tsx      # Side-by-side Monaco diff comparison viewer
│   ├── ExportDialog.tsx    # PDF, HTML, and browser print exporter modal
│   ├── HelpDialog.tsx      # Built-in manual reader with font scaling
│   ├── HtmlPreview.tsx     # Sandboxed iframe live preview (opaque origin, script toggle)
│   ├── MarkdownPreview.tsx # DOMPurify-sanitized Markdown & Mermaid SVG preview
│   ├── ExcalidrawWhiteboard.tsx # Excalidraw canvas component, stencil library drawer (Alt+L)
│   ├── WhiteboardModal.tsx # Modal dialog for inline Excalidraw editing of Mermaid diagrams
│   ├── WorkspaceTree.tsx   # File system directory tree explorer
│   ├── OutlinePanel.tsx    # Tree-Sitter AST symbol navigation panel
│   ├── RepositoryStatus.tsx# Local Git repository status indicator
│   ├── WelcomeModal.tsx    # First-time onboarding guide
│   └── ui/                 # Reusable shadcn/ui primitives and loading skeletons
├── lib/                    # Core logic, workers, and utilities
│   ├── pdf/                # Client-side PDF 1.4 binary writer (zlib stream compression)
│   ├── diff.ts             # Line-based diff helper
│   ├── directory-workspace.ts # Folder & ZIP archive workspace loader
│   ├── excalidraw-library.ts # Two-tier stencil library, normalized category matching, favorites
│   ├── excalidraw-storage.ts # IndexedDB persistence for Excalidraw scenes
│   ├── hash.ts             # 32-bit FNV-1a dirty state hashing
│   ├── languages.ts        # Language registry and extension mappings
│   ├── macro*.ts           # Keystroke recording, bundle serialization, and playback
│   ├── markdown.ts         # Marked renderer with Mermaid diagram support
│   ├── mermaid-excalidraw.ts # Converter between Mermaid diagrams and Excalidraw scenes
│   ├── mermaid-export.ts   # Mermaid & document PNG/SVG export helpers
│   ├── monaco-setup.ts     # Local Web Worker configuration for Monaco
│   ├── outline*.ts         # WebAssembly Tree-Sitter grammars (Go, Rust, C++, Java, Python)
│   ├── panes.ts            # Layout reducer for horizontal/vertical split editing
│   ├── preview-policy.ts   # Sandboxed iframe CSP policies and link navigation bridges
│   ├── pwa-lifecycle.ts    # Service worker update and installation helpers
│   ├── repository-status*.ts # Client and worker for local Git branch and status inspection
│   ├── search*.ts          # Multi-file full-text and regex search worker
│   ├── shortcuts.ts        # Keyboard shortcut definitions and conflict detection
│   ├── tell-me.ts          # Search indexing across tabs, commands, templates, and docs
│   └── transformation*.ts  # Web Worker script runner and Myers diff generator
├── hooks/                  # Custom React hooks
│   ├── usePWA.ts           # PWA install prompt handling, standalone detection, and updates
│   ├── useSearchWorker.ts  # Background worker hook for multi-file search
│   └── useShortcuts.ts     # Global keyboard shortcut listener hook
├── help/                   # Documentation and manual page data
│   └── topics.ts           # Built-in manual database for /help and /man topics
├── templates/              # Starter code boilerplates & Mermaid examples
│   ├── index.ts            # Template registry, 5-category taxonomy, and detection helpers
│   ├── markdown-variants.ts # Specialized Markdown boilerplates (README, ADR, API, Meeting, Changelog, Mermaid)
│   ├── mermaid.ts          # Mermaid diagram boilerplates (flowchart, sequence, etc.)
│   └── [language].ts       # 15 language starter templates (Python, Rust, Go, C++, etc.)
└── types/                  # Ambient TypeScript type definitions
```

---

## Core Design Principles

1. **Local Asset Bundling:** Monaco editor workers (`editor`, `json`, `css`, `html`, `ts`), Codicon fonts, Excalidraw fonts, and WebAssembly grammars are bundled locally via Vite and cached by the service worker.
2. **FNV-1a Dirty State Tracking:** File modification state is computed by comparing the 32-bit FNV-1a hash (`src/lib/hash.ts`) of active text against `savedContentHash`.
3. **Predictable Layout State:** Split-pane layout updates in `src/lib/panes.ts` are handled through pure reducer transitions, and opening a file already visible in the companion pane focuses that pane instead of duplicating the model.
4. **Monaco Model Lifecycle:** Each open tab uses a dedicated Monaco text model keyed by URI (`file:///${tab.id}`), preserving scroll position and undo history across tab switches until the tab is closed.
5. **Isolated Previews:** HTML previews run inside a sandboxed iframe (`sandbox="allow-scripts allow-modals allow-popups"`) with an opaque origin (`null`, omitting `allow-same-origin`) and strict postMessage IPC validation. Markdown previews sanitize rendered HTML and SVG diagrams with DOMPurify.

---

## How to Extend the Application

- **Add a Supported Language:** Update [`lib/languages.ts`](lib/languages.ts), add a starter template in [`templates/`](templates/), and register its extension mapping.
- **Add a CLI Command:** Add the command definition to `AVAILABLE_COMMANDS` in [`lib/commands.ts`](lib/commands.ts).
- **Add a Documentation Topic:** Add a new entry to `TOPICS` in [`help/topics.ts`](help/topics.ts).
