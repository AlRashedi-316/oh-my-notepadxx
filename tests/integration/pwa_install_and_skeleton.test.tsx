import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'react-dom/server';

vi.mock('../../src/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => <div data-slot="dialog-root">{children}</div>,
  DialogContent: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div data-slot="dialog-content" {...props}>{children}</div>,
  DialogHeader: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div data-slot="dialog-header" {...props}>{children}</div>,
  DialogTitle: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div data-slot="dialog-title" {...props}>{children}</div>,
  DialogDescription: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => <div data-slot="dialog-description" {...props}>{children}</div>,
}));

import { RibbonToolbar } from '../../src/components/RibbonToolbar';
import { HelpDialog } from '../../src/components/HelpDialog';
import { parseCommand, AVAILABLE_COMMANDS } from '../../src/lib/commands';
import { isAppInstalled } from '../../src/hooks/usePWA';
import { EditorSkeleton } from '../../src/components/ui/skeletons';

describe('PWA Installation & Skeleton UI Hardening', () => {
  describe('1. index.html Pure Geometric Loading Skeleton Invariants', () => {
    const htmlPath = resolve(__dirname, '../../index.html');
    const htmlContent = readFileSync(htmlPath, 'utf-8');

    it('contains #root-loading-skeleton with sk-pulse shimmer animation', () => {
      expect(htmlContent).toContain('id="root-loading-skeleton"');
      expect(htmlContent).toContain('class="sk-pulse"');
      expect(htmlContent).toContain('@keyframes sk-pulse');
    });

    it('has zero visible text inside the loading skeleton', () => {
      // Extract the skeleton container inner HTML
      const skeletonMatch = htmlContent.match(/<div id="root-loading-skeleton"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<script/);
      expect(skeletonMatch).toBeDefined();
      const skeletonHtml = skeletonMatch ? skeletonMatch[1] : '';

      // Strip comments and style tags
      const stripped = skeletonHtml
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      // Stripped visible text must be completely empty!
      expect(stripped).toBe('');

      // Specifically check that past placeholder text is absent
      expect(skeletonHtml).not.toContain('>Home<');
      expect(skeletonHtml).not.toContain('>Edit<');
      expect(skeletonHtml).not.toContain('>View<');
      expect(skeletonHtml).not.toContain('>Macro &amp; Scripts<');
      expect(skeletonHtml).not.toContain('>Tools &amp; Settings<');
      expect(skeletonHtml).not.toContain('>Help<');
      expect(skeletonHtml).not.toContain('>Commands<');
      expect(skeletonHtml).not.toContain('>Zen<');
      expect(skeletonHtml).not.toContain('>New<');
      expect(skeletonHtml).not.toContain('>Templates<');
      expect(skeletonHtml).not.toContain('>Open<');
      expect(skeletonHtml).not.toContain('>Save<');
      expect(skeletonHtml).not.toContain('>File<');
      expect(skeletonHtml).not.toContain('>Search<');
      expect(skeletonHtml).not.toContain('>Layout<');
      expect(skeletonHtml).not.toContain('Untitled-1');
      expect(skeletonHtml).not.toContain('1<br />2<br />3');
    });

    it('contains all required wireframe structural classes', () => {
      expect(htmlContent).toContain('.sk-ribbon-tier1');
      expect(htmlContent).toContain('.sk-ribbon-tier2');
      expect(htmlContent).toContain('.sk-tab-strip');
      expect(htmlContent).toContain('.sk-canvas');
      expect(htmlContent).toContain('.sk-gutter');
      expect(htmlContent).toContain('.sk-body-lines');
      expect(htmlContent).toContain('.sk-tab-pill');
      expect(htmlContent).toContain('.sk-action-pill');
      expect(htmlContent).toContain('.sk-btn-chip');
      expect(htmlContent).toContain('.sk-group-label-bar');
      expect(htmlContent).toContain('.sk-tab-title-bar');
      expect(htmlContent).toContain('.sk-tab-close-box');
      expect(htmlContent).toContain('.sk-gutter-line');
      expect(htmlContent).toContain('.sk-code-line');
    });

    it('has author attribution set to Ali AlRashedi in metadata and JSON-LD schema', () => {
      expect(htmlContent).toContain('<meta name="author" content="Ali AlRashedi" />');
      expect(htmlContent).toContain('<meta name="contributor" content="Ali AlRashedi" />');
      expect(htmlContent).toContain('"author":{"@type":"Person","name":"Ali AlRashedi"}');
    });
  });

  describe('2. Standalone Mode & PWA Detection Helpers', () => {
    it('detects node/SSR environment without window as false', () => {
      expect(isAppInstalled()).toBe(false);
    });

    it('detects standard browser tabs as not installed when media query is false', () => {
      (globalThis as Record<string, unknown>).window = {
        matchMedia: vi.fn().mockReturnValue({ matches: false }),
      };
      try {
        expect(isAppInstalled()).toBe(false);
      } finally {
        delete (globalThis as Record<string, unknown>).window;
      }
    });

    it('detects standalone display mode via window.matchMedia', () => {
      (globalThis as Record<string, unknown>).window = {
        matchMedia: vi.fn().mockImplementation((query: string) => ({
          matches: query === '(display-mode: standalone)',
        })),
      };
      try {
        expect(isAppInstalled()).toBe(true);
      } finally {
        delete (globalThis as Record<string, unknown>).window;
      }
    });

    it('detects window-controls-overlay display mode', () => {
      (globalThis as Record<string, unknown>).window = {
        matchMedia: vi.fn().mockImplementation((query: string) => ({
          matches: query === '(display-mode: window-controls-overlay)',
        })),
      };
      try {
        expect(isAppInstalled()).toBe(true);
      } finally {
        delete (globalThis as Record<string, unknown>).window;
      }
    });

    it('detects iOS standalone mode via navigator.standalone', () => {
      (globalThis as Record<string, unknown>).window = {
        matchMedia: vi.fn().mockReturnValue({ matches: false }),
      };
      const originalNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      Object.defineProperty(globalThis, 'navigator', {
        value: { standalone: true },
        configurable: true,
        writable: true,
      });
      try {
        expect(isAppInstalled()).toBe(true);
      } finally {
        if (originalNav) {
          Object.defineProperty(globalThis, 'navigator', originalNav);
        } else {
          delete (globalThis as Record<string, unknown>).navigator;
        }
        delete (globalThis as Record<string, unknown>).window;
      }
    });

    it('detects Android standalone referrer', () => {
      (globalThis as Record<string, unknown>).window = {
        matchMedia: vi.fn().mockReturnValue({ matches: false }),
      };
      (globalThis as Record<string, unknown>).document = {
        referrer: 'android-app://com.example.notepadxx',
      };
      try {
        expect(isAppInstalled()).toBe(true);
      } finally {
        delete (globalThis as Record<string, unknown>).document;
        delete (globalThis as Record<string, unknown>).window;
      }
    });
  });

  describe('3. Ribbon Toolbar Help Tab — Download App Button', () => {
    const dummyMacroProps = {
      editor: null,
      state: 'idle' as const,
      currentMacro: null,
      actionCount: 0,
      onStartRecording: vi.fn(),
      onPauseRecording: vi.fn(),
      onResumeRecording: vi.fn(),
      onStopRecording: vi.fn(),
      onReplayCurrent: vi.fn(),
      onOpenLibrary: vi.fn(),
      onOpenScriptRunner: vi.fn(),
    };

    const dummyProps = {
      activeTabId: 'help' as const,
      onTabChange: vi.fn(),
      onAddTab: vi.fn(),
      onAddTemplate: vi.fn(),
      onOpenNewFileDialog: vi.fn(),
      onOpenFile: vi.fn(),
      onSaveFile: vi.fn(),
      onCloseTab: vi.fn(),
      finishMenuAction: vi.fn(),
      pendingMenuActionRef: { current: null },
      showSearchDrawer: false,
      onToggleSearchDrawer: vi.fn(),
      onFind: vi.fn(),
      onReplace: vi.fn(),
      showDiffDialog: false,
      onOpenDiffDialog: vi.fn(),
      splitActive: false,
      splitDirection: 'horizontal' as const,
      onSplit: vi.fn(),
      wordWrap: false,
      onToggleWrap: vi.fn(),
      showWorkspaceSidebar: false,
      onToggleWorkspaceSidebar: vi.fn(),
      showOutlinePanel: false,
      onToggleOutlinePanel: vi.fn(),
      showExportDialog: false,
      onOpenExportDialog: vi.fn(),
      onEnterZenMode: vi.fn(),
      currentLanguage: 'typescript',
      onLanguageChange: vi.fn(),
      currentFontSize: 13,
      onFontSizeChange: vi.fn(),
      onCreateBackup: vi.fn(),
      onRestoreClick: vi.fn(),
      onThemeChange: vi.fn(),
      macroToolbarProps: dummyMacroProps,
      onOpenCommandBar: vi.fn(),
      onOpenHelp: vi.fn(),
      onOpenAbout: vi.fn(),
      onOpenWelcome: vi.fn(),
    };

    it('renders Download App button when app is not installed', () => {
      const html = renderToString(
        <RibbonToolbar
          {...dummyProps}
          isAppInstalled={false}
          canInstallApp={true}
          onInstallApp={vi.fn()}
        />
      );

      expect(html).toContain('data-testid="ribbon-install-app-btn"');
      expect(html).toContain('Download App');
      expect(html).toContain('Install Oh My NotepadXX App');
    });

    it('renders App Installed badge when app is already installed in standalone mode', () => {
      const html = renderToString(
        <RibbonToolbar
          {...dummyProps}
          isAppInstalled={true}
          canInstallApp={false}
          onInstallApp={vi.fn()}
        />
      );

      expect(html).toContain('data-testid="ribbon-install-app-btn"');
      expect(html).toContain('App Installed');
      expect(html).toContain('Oh My NotepadXX is installed on your device');
    });
  });

  describe('4. Help Dialog — Download App Header Button', () => {
    it('renders Download App action in HelpDialog header when not installed', () => {
      const html = renderToString(
        <HelpDialog
          open={true}
          onOpenChange={vi.fn()}
          isAppInstalled={false}
          canInstallApp={true}
          onInstallApp={vi.fn()}
        />
      );

      expect(html).toContain('data-testid="help-install-app-btn"');
      expect(html).toContain('Download App');
    });

    it('renders Installed badge in HelpDialog header when installed', () => {
      const html = renderToString(
        <HelpDialog
          open={true}
          onOpenChange={vi.fn()}
          isAppInstalled={true}
          canInstallApp={false}
          onInstallApp={vi.fn()}
        />
      );

      expect(html).toContain('data-testid="help-install-app-btn"');
      expect(html).toContain('Installed');
    });
  });

  describe('5. Command Palette /install and /download Commands', () => {
    it('parses /install and /download commands without arguments', () => {
      expect(parseCommand('/install')).toEqual({ kind: 'install' });
      expect(parseCommand('install')).toEqual({ kind: 'install' });
      expect(parseCommand('/download')).toEqual({ kind: 'download' });
      expect(parseCommand('download')).toEqual({ kind: 'download' });
    });

    it('rejects invalid arguments on /install and /download', () => {
      expect(parseCommand('/install now').kind).toBe('invalid');
      expect(parseCommand('/download app').kind).toBe('invalid');
    });

    it('registers install and download in AVAILABLE_COMMANDS catalog', () => {
      const installCmd = AVAILABLE_COMMANDS.find((c) => c.command === '/install');
      const downloadCmd = AVAILABLE_COMMANDS.find((c) => c.command === '/download');

      expect(installCmd).toBeDefined();
      expect(installCmd?.category).toBe('Help');
      expect(downloadCmd).toBeDefined();
      expect(downloadCmd?.category).toBe('Help');
    });
  });

  describe('6. EditorSkeleton Textless Wireframe Invariants', () => {
    it('renders with zero visible text and sr-only accessibility announcement', () => {
      const html = renderToString(<EditorSkeleton />);
      expect(html).toContain('data-testid="editor-skeleton"');
      expect(html).toContain('role="status"');
      expect(html).toContain('aria-label="Loading workspace..."');

      // Strip sr-only element
      const stripped = html
        .replace(/<span class="sr-only"[^>]*>[\s\S]*?<\/span>/g, '')
        .replace(/<[^>]+>/g, '')
        .trim();
      expect(stripped).toBe('');
    });

    it('contains gutter and code line shimmers matching index.html structure', () => {
      const html = renderToString(<EditorSkeleton />);
      const skeletonCount = (html.match(/data-slot="skeleton"/g) || []).length;
      expect(skeletonCount).toBeGreaterThanOrEqual(20);
    });
  });
});
