# Oh My NotepadXX Test Suites

> **Directory:** `/tests`  
> **Repository:** [Oh My NotepadXX](../README.md)  
> **Author:** Ali AlRashedi  
> **Test Frameworks:** Vitest 5.0 (Unit & Integration) + Playwright 1.63 (End-to-End)

---

## Directory Overview

All test suites and test configuration files live under `/tests`, keeping `/src` dedicated to application code:

```
tests/
├── README.md               # This testing guide
├── playwright.config.ts    # Playwright E2E runner configuration (Chromium & Firefox)
├── setup/                  # Shared Vitest environment setup and asset stubs
│   ├── setup.ts            # DOM, Canvas, and IndexedDB test environment setup
│   └── empty-css.ts        # CSS stub for headless Excalidraw stylesheet imports
├── error-boundary.test.tsx # Application-level error boundary and crash recovery tests
├── unit/                   # 61 module-level unit test suites mirroring src/ structure
│   ├── components/         # Component unit tests (EditorPane, MacroToolbar, NewFileDialog, ScriptRunnerModal, WhiteboardModal)
│   │   └── ui/             # UI primitive & skeleton unit tests (WhiteboardSkeleton)
│   ├── help/               # Manual page and help topic registry tests (topics.test.ts)
│   ├── hooks/              # Custom React hook unit tests (useShortcuts.test.ts)
│   ├── lib/                # Core library, worker, parser, and storage unit tests (zero-cdn-guards, excalidraw-library, etc.)
│   │   └── pdf/            # PDF 1.4 binary writer, font metrics, and layout unit tests
│   └── templates/          # Starter template registry, Markdown variants, and category tests
├── integration/            # 17 cross-cutting integration and regression test suites
│   ├── comprehensive_suite.test.ts           # Cross-module regression suite
│   ├── excalidraw_enhancements.test.tsx      # Excalidraw enhancement suite
│   ├── excalidraw_library.test.tsx           # .excalidrawlib persistence & offline stencils
│   ├── excalidraw_whiteboard_offline.test.tsx# Offline Mermaid-to-Excalidraw & layout checks
│   ├── feedback_regression.test.ts           # Historical bug fix & layout regression checks
│   ├── macro-adversarial.test.ts             # Script sandbox & loop timeout tests
│   ├── macro_adversarial_stress.test.ts      # High-frequency macro event stress tests
│   ├── markdown_preview_variants.test.tsx    # Markdown preview & Excalidraw variant tests
│   ├── pwa_install_and_skeleton.test.tsx     # PWA installation prompt & skeleton tests
│   ├── skeletons_and_limitations.test.tsx    # Loading skeletons & /man limitations tests
│   ├── sprint4_features.test.ts              # Sprint 4 feature tests
│   ├── sprint5_features.test.ts              # Sprint 5 feature tests
│   ├── sprint6_features.test.ts              # PDF binary writer & Tree-sitter AST tests
│   ├── tell_me_search.test.tsx               # Inline "Tell Me" search (Alt+Q) integration tests
│   ├── whiteboard_library_ui.test.tsx        # Whiteboard library UI, category deletion & Alt+L shortcut tests
│   ├── whiteboard_unmount_dnd.test.tsx       # Whiteboard stencil drag-and-drop & unmount safety
│   ├── whiteboard_zoom_background.test.tsx   # Zoom stability & background color persistence
│   └── workspace_broadcast_sync.test.ts      # Cross-window BroadcastChannel revision sync
└── e2e/                    # Playwright end-to-end browser specifications
    ├── app.spec.ts                        # Core editor navigation, tabs, and layout
    ├── diff-export.spec.ts                # Diff comparison dialog and PDF export
    ├── directory-vcs.spec.ts              # Folder workspace import & local Git status
    ├── excalidraw-library.spec.ts         # Browser Excalidraw library persistence & offline notice
    ├── macro-scripting.spec.ts            # Keystroke recording & worker execution
    ├── offline-acceptance.spec.ts         # Offline execution & service worker caching
    ├── offline-val.spec.ts                # Offline desktop & PWA workflow checks
    ├── preview-security.spec.ts           # Sandboxed iframe security & link handling
    ├── pwa-lifecycle.spec.ts              # PWA installation & background update lifecycle
    ├── search-responsiveness.spec.ts      # Multi-file search worker responsiveness
    ├── workspace-stability.spec.ts        # Tab creation, pane mutation, and dirty state
    └── fixtures/                          # Mock servers and test fixture helpers
```

---

## Running Tests

### Unit & Integration Tests (Vitest)
```bash
# Run all 79 unit and integration test suites
pnpm test

# Run in watch mode during development
pnpm run test:watch

# Run a single unit or integration test file
npx vitest run tests/unit/lib/zero-cdn-guards.test.ts
npx vitest run tests/integration/whiteboard_library_ui.test.tsx
```

### End-to-End Tests (Playwright)
```bash
# Build production bundle and run Playwright across Chromium and Firefox
pnpm run test:e2e

# Run a specific Playwright spec
npx playwright test -c tests/playwright.config.ts tests/e2e/preview-security.spec.ts
```
