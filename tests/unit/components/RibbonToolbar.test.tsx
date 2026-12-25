// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RibbonToolbar, type RibbonToolbarProps } from '@/components/RibbonToolbar';

function createDefaultProps(overrides: Partial<RibbonToolbarProps> = {}): RibbonToolbarProps {
  return {
    activeTabId: 'help',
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
    splitDirection: 'horizontal',
    onSplit: vi.fn(),
    wordWrap: true,
    onToggleWrap: vi.fn(),
    showWorkspaceSidebar: false,
    onToggleWorkspaceSidebar: vi.fn(),
    showOutlinePanel: false,
    onToggleOutlinePanel: vi.fn(),
    showExportDialog: false,
    onOpenExportDialog: vi.fn(),
    onEnterZenMode: vi.fn(),
    currentLanguage: 'plaintext',
    onLanguageChange: vi.fn(),
    currentFontSize: 14,
    onFontSizeChange: vi.fn(),
    onCreateBackup: vi.fn(),
    onRestoreClick: vi.fn(),
    onThemeChange: vi.fn(),
    macroToolbarProps: {
      editor: null,
      currentMacro: null,
      state: 'idle',
      actionCount: 0,
      onStartRecording: vi.fn(),
      onPauseRecording: vi.fn(),
      onResumeRecording: vi.fn(),
      onStopRecording: vi.fn(),
      onReplayCurrent: vi.fn(),
      onOpenLibrary: vi.fn(),
      onOpenScriptRunner: vi.fn(),
    },
    onOpenCommandBar: vi.fn(),
    onOpenHelp: vi.fn(),
    onOpenAbout: vi.fn(),
    onOpenWelcome: vi.fn(),
    onCheckForUpdate: vi.fn(),
    isCheckingUpdate: false,
    ...overrides,
  };
}

describe('RibbonToolbar - Help Tab & Check for Update Navigation', () => {
  it('renders Check for Update button in the Help tab and handles click', () => {
    const onCheckForUpdate = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'help',
            onCheckForUpdate,
            isCheckingUpdate: false,
          })}
        />
      );
    });

    const updateBtn = container.querySelector(
      '[data-testid="ribbon-check-for-update-btn"]'
    ) as HTMLButtonElement | null;
    expect(updateBtn).not.toBeNull();
    expect(updateBtn?.textContent).toContain('Check for Update');
    expect(updateBtn?.disabled).toBe(false);

    updateBtn?.click();
    expect(onCheckForUpdate).toHaveBeenCalledOnce();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders animated spinner and disabled state when isCheckingUpdate is true', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'help',
            isCheckingUpdate: true,
          })}
        />
      );
    });

    const updateBtn = container.querySelector(
      '[data-testid="ribbon-check-for-update-btn"]'
    ) as HTMLButtonElement | null;
    expect(updateBtn).not.toBeNull();
    expect(updateBtn?.textContent).toContain('Checking...');
    expect(updateBtn?.disabled).toBe(true);

    const spinner = updateBtn?.querySelector('.animate-spin');
    expect(spinner).not.toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('does NOT render Check for Update in the Tools tab', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'tools',
          })}
        />
      );
    });

    const updateBtn = container.querySelector('[data-testid="ribbon-check-for-update-btn"]');
    expect(updateBtn).toBeNull();

    const legacyUpdateBtn = container.querySelector('[data-testid="ribbon-check-update-btn"]');
    expect(legacyUpdateBtn).toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders Help tab with Documentation, Application, Updates, and About groups and enabled MCP Setup', () => {
    const onOpenMcpSetup = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'help',
            onOpenMcpSetup,
          })}
        />
      );
    });

    expect(container.querySelector('[data-testid="ribbon-help-guide-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="welcome-guide-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="whats-new-btn"]')).not.toBeNull();
    const mcpSetupBtn = container.querySelector('[data-testid="ribbon-mcp-setup-btn"]') as HTMLButtonElement | null;
    expect(mcpSetupBtn).not.toBeNull();
    expect(mcpSetupBtn?.disabled).toBe(false);
    expect(mcpSetupBtn?.textContent).toContain('MCP Setup');
    expect(mcpSetupBtn?.textContent).not.toContain('(Soon)');

    mcpSetupBtn?.click();
    expect(onOpenMcpSetup).toHaveBeenCalledOnce();

    expect(container.querySelector('[data-testid="ribbon-local-mcp-btn"]')).toBeNull();
    expect(container.querySelector('[data-testid="ribbon-install-app-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ribbon-check-for-update-btn"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ribbon-help-about-btn"]')).not.toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('replaces MCP Setup with active Local MCP button when mcpConnectionState is connected', () => {
    const onToggleMcpDrawer = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'help',
            mcpConnectionState: 'connected',
            showMcpDrawer: true,
            onToggleMcpDrawer,
          })}
        />
      );
    });

    expect(container.querySelector('[data-testid="ribbon-mcp-setup-btn"]')).toBeNull();
    const localMcpBtn = container.querySelector('[data-testid="ribbon-local-mcp-btn"]') as HTMLButtonElement | null;
    expect(localMcpBtn).not.toBeNull();
    expect(localMcpBtn?.textContent).toContain('Local MCP');
    expect(localMcpBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(localMcpBtn?.querySelector('.bg-emerald-500')).not.toBeNull();

    localMcpBtn?.click();
    expect(onToggleMcpDrawer).toHaveBeenCalledOnce();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('provides accessible tablist semantics and roving tabindex for ribbon header tabs', () => {
    const onTabChange = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'home',
            onTabChange,
          })}
        />
      );
    });

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(tablist?.getAttribute('aria-label')).toBe('Ribbon Tabs');
    expect(tablist?.className).toContain('overflow-x-auto');
    expect(tablist?.className).toContain('scroll-smooth');
    expect(tablist?.className).toContain('touch-pan-x');

    const homeTab = container.querySelector('[data-testid="ribbon-tab-home"]');
    expect(homeTab).not.toBeNull();
    expect(homeTab?.getAttribute('role')).toBe('tab');
    expect(homeTab?.getAttribute('aria-selected')).toBe('true');
    expect(homeTab?.getAttribute('tabindex')).toBe('0');
    expect(homeTab?.getAttribute('aria-controls')).toBe('ribbon-panel-home');

    const editTab = container.querySelector('[data-testid="ribbon-tab-edit"]');
    expect(editTab).not.toBeNull();
    expect(editTab?.getAttribute('role')).toBe('tab');
    expect(editTab?.getAttribute('aria-selected')).toBe('false');
    expect(editTab?.getAttribute('tabindex')).toBe('-1');
    expect(editTab?.getAttribute('aria-controls')).toBe('ribbon-panel-edit');

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('supports horizontal arrow key and Home/End keyboard navigation across ribbon tabs', () => {
    const onTabChange = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'home',
            onTabChange,
          })}
        />
      );
    });

    const homeTab = container.querySelector('[data-testid="ribbon-tab-home"]') as HTMLButtonElement | null;
    expect(homeTab).not.toBeNull();

    // ArrowRight moves from home -> edit
    homeTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(onTabChange).toHaveBeenCalledWith('edit');

    // ArrowLeft on home wraps around to the last tab (help)
    homeTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(onTabChange).toHaveBeenCalledWith('help');

    // End key moves directly to the last tab (help)
    homeTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(onTabChange).toHaveBeenCalledWith('help');

    // Home key moves directly to the first tab (home)
    const helpTab = container.querySelector('[data-testid="ribbon-tab-help"]') as HTMLButtonElement | null;
    helpTab?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(onTabChange).toHaveBeenCalledWith('home');

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders ribbon body with responsive touch scroll container and visual scroll fade indicators', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'home',
          })}
        />
      );
    });

    // Check ribbon body panel attributes
    const ribbonBody = container.querySelector('[data-testid="ribbon-body-scroll-container"]') as HTMLDivElement | null;
    expect(ribbonBody).not.toBeNull();
    expect(ribbonBody?.getAttribute('role')).toBe('tabpanel');
    expect(ribbonBody?.getAttribute('id')).toBe('ribbon-panel-home');
    expect(ribbonBody?.getAttribute('aria-labelledby')).toBe('ribbon-tab-home');

    // Check layout and touch scrolling classes
    expect(ribbonBody?.className).toContain('overflow-x-auto');
    expect(ribbonBody?.className).toContain('scroll-smooth');
    expect(ribbonBody?.className).toContain('touch-pan-x');
    expect(ribbonBody?.className).toContain('overscroll-x-contain');

    // Check subtle visual scroll fade indicators
    const fadeLeft = container.querySelector('[data-testid="ribbon-scroll-fade-left"]');
    const fadeRight = container.querySelector('[data-testid="ribbon-scroll-fade-right"]');
    expect(fadeLeft).not.toBeNull();
    expect(fadeRight).not.toBeNull();
    expect(fadeLeft?.className).toContain('pointer-events-none');
    expect(fadeRight?.className).toContain('pointer-events-none');

    // Simulate scroll event on ribbon body container
    if (ribbonBody) {
      Object.defineProperty(ribbonBody, 'scrollLeft', { value: 50, configurable: true, writable: true });
      Object.defineProperty(ribbonBody, 'scrollWidth', { value: 1200, configurable: true, writable: true });
      Object.defineProperty(ribbonBody, 'clientWidth', { value: 600, configurable: true, writable: true });
      flushSync(() => {
        ribbonBody.dispatchEvent(new Event('scroll', { bubbles: true }));
      });
    }

    // After scroll, fade indicators react to scroll state
    expect(fadeLeft?.className).toContain('opacity-100');
    expect(fadeRight?.className).toContain('opacity-100');

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('uses distinct macro tab testids and disables them when macro state is not idle', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          {...createDefaultProps({
            activeTabId: 'macro',
            macroToolbarProps: {
              ...createDefaultProps().macroToolbarProps,
              state: 'recording',
            },
          })}
        />
      );
    });

    expect(container.querySelectorAll('[data-testid="macro-library-btn"]')).toHaveLength(1);
    expect(container.querySelectorAll('[data-testid="script-runner-btn"]')).toHaveLength(1);

    const macroTabLibBtn = container.querySelector('[data-testid="macro-tab-library-btn"]') as HTMLButtonElement | null;
    const macroTabScriptBtn = container.querySelector('[data-testid="macro-tab-script-runner-btn"]') as HTMLButtonElement | null;
    expect(macroTabLibBtn).not.toBeNull();
    expect(macroTabScriptBtn).not.toBeNull();
    expect(macroTabLibBtn?.disabled).toBe(true);
    expect(macroTabScriptBtn?.disabled).toBe(true);

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('wraps top ribbon strip and ribbon body cleanly across all viewports without squeezing tabs or omnibox', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(<RibbonToolbar {...createDefaultProps({ activeTabId: 'home' })} />);
    });

    const tablist = container.querySelector('[role="tablist"]') as HTMLElement | null;
    expect(tablist).not.toBeNull();
    expect(tablist?.className).toContain('w-full');
    expect(tablist?.className).toContain('sm:w-auto');
    expect(tablist?.className).toContain('flex-wrap');
    expect(tablist?.className).toContain('overflow-x-auto');
    expect(tablist?.className).toContain('scroll-smooth');
    expect(tablist?.className).toContain('touch-pan-x');
    expect(tablist?.className).toContain('min-w-0');
    expect(tablist?.className).toContain('shrink-0');
    expect(tablist?.className).not.toContain('xl:flex-nowrap');

    const topStrip = tablist?.parentElement;
    expect(topStrip?.className).toContain('flex-wrap');
    expect(topStrip?.className).toContain('min-h-9');
    expect(topStrip?.className).not.toContain('xl:flex-nowrap');

    const tellMeWrapper = container.querySelector('[data-testid="global-tell-me-search-bar"]')?.parentElement;
    expect(tellMeWrapper?.className).toContain('basis-full');
    expect(tellMeWrapper?.className).toContain('sm:basis-72');
    expect(tellMeWrapper?.className).toContain('sm:min-w-72');
    expect(tellMeWrapper?.className).toContain('min-w-0');
    expect(tellMeWrapper?.className).toContain('flex-1');

    const ribbonBody = container.querySelector('[data-testid="ribbon-body-scroll-container"]') as HTMLElement | null;
    expect(ribbonBody).not.toBeNull();
    expect(ribbonBody?.className).toContain('min-h-16');
    expect(ribbonBody?.className).toContain('flex-wrap');
    expect(ribbonBody?.className).toContain('items-stretch');
    expect(ribbonBody?.className).toContain('content-start');
    expect(ribbonBody?.className).toContain('gap-x-2');
    expect(ribbonBody?.className).toContain('gap-y-1.5');
    expect(ribbonBody?.className).not.toContain('xl:h-16');
    expect(ribbonBody?.className).not.toContain('xl:flex-nowrap');

    const macroToolbar = container.querySelector('[data-testid="macro-toolbar"]') as HTMLElement | null;
    expect(macroToolbar).not.toBeNull();
    expect(macroToolbar?.className).toContain('flex-wrap');
    expect(macroToolbar?.className).toContain('min-w-0');
    expect(macroToolbar?.className).toContain('max-w-full');
    expect(macroToolbar?.className).not.toContain('xl:flex-nowrap');

    expect(container.querySelector('[data-testid="command-bar-btn"]')?.getAttribute('aria-label')).toBe('Command bar');
    expect(container.querySelector('[data-testid="zen-mode-btn"]')?.getAttribute('aria-label')).toBe('Zen Mode');
    expect(container.querySelector('[data-testid="help-btn"]')?.getAttribute('aria-label')).toBe('Manual & Help');
    expect(container.querySelector('[data-testid="about-btn"]')?.getAttribute('aria-label')).toBe('About Oh My NotepadXX');

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });
});
