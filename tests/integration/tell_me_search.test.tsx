// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RibbonToolbar, type RibbonToolbarProps } from '../../src/components/RibbonToolbar';
import { CommandBar } from '../../src/components/CommandBar';
import { SHORTCUTS } from '../../src/lib/shortcuts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('Issue 10: Office-style "Tell Me" omnibox', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    Element.prototype.scrollIntoView ??= () => {};
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      flushSync(() => root?.unmount());
      root = null;
    }
    document.body.innerHTML = '';
  });

  it('Zero px: ribbon, macro toolbar and omnibox sources contain no hardcoded px literals', () => {
    for (const f of ['RibbonToolbar.tsx', 'MacroToolbar.tsx', 'TellMeSearch.tsx']) {
      const src = readFileSync(resolve(__dirname, '../../src/components', f), 'utf-8');
      expect(src, `${f} must not use [..px] arbitrary values`).not.toMatch(/\[\d+(\.\d+)?px\]/);
      expect(src, `${f} must not use px text`).not.toMatch(/>\s*\d+px\s*</);
    }
  });

  it('registers Alt+Q as the tellMeSearch shortcut', () => {
    const s = SHORTCUTS.find((x) => x.id === 'tellMeSearch');
    expect(s?.keys).toBe('Alt+Q');
    expect(s?.owner).toBe('app');
  });

  const typeInto = (input: HTMLInputElement, value: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    flushSync(() => {
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const renderRibbon = (extra: Record<string, unknown> = {}) => {
    const onOpenCommandBar = vi.fn();
    const props = {
      activeTabId: 'home',
      onOpenCommandBar,
      onTabChange: vi.fn(),
      pendingMenuActionRef: { current: null },
      currentFontSize: 14,
      openTabs: [{ id: 7, name: 'notes.md' }],
      ...extra,
    } as unknown as RibbonToolbarProps;
    root = createRoot(container);
    flushSync(() => root?.render(<RibbonToolbar {...props} />));
    return { onOpenCommandBar };
  };

  it('renders an inline text input in the ribbon (no popup/palette on click)', () => {
    const { onOpenCommandBar } = renderRibbon();
    const input = container.querySelector<HTMLInputElement>('[data-testid="global-tell-me-input"]');
    expect(input).not.toBeNull();
    expect(input?.tagName).toBe('INPUT');
    expect(input?.placeholder).toContain('Tell me what you want to do');
    const omnibox = container.querySelector('[data-testid="global-tell-me-search-bar"]')?.outerHTML ?? '';
    expect(omnibox).not.toMatch(/\d+px/);

    flushSync(() => input?.focus());
    expect(onOpenCommandBar).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="command-palette-input"]')).toBeNull();
  });

  it('lets the user type immediately and shows matching results inline', () => {
    renderRibbon();
    const input = container.querySelector<HTMLInputElement>('[data-testid="global-tell-me-input"]')!;
    flushSync(() => input.focus());
    typeInto(input, 'notes');
    expect(input.value).toBe('notes');
    const results = container.querySelector('[data-testid="global-tell-me-results"]');
    expect(results?.textContent).toContain('notes.md');
  });

  it('runs the clicked result: tab focus, template command and theme', () => {
    const onFocusTab = vi.fn();
    const onExecuteCommand = vi.fn();
    const onThemeChange = vi.fn();
    renderRibbon({ onFocusTab, onExecuteCommand, onThemeChange });
    const input = container.querySelector<HTMLInputElement>('[data-testid="global-tell-me-input"]')!;

    const pick = (query: string, id: string) => {
      flushSync(() => input.focus());
      typeInto(input, query);
      const el = container.querySelector<HTMLElement>(`[data-testid="tell-me-result-${id}"]`)!;
      flushSync(() => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
    };

    pick('notes', 'tab-7');
    expect(onFocusTab).toHaveBeenCalledWith(7);
    expect(input.value).toBe('');

    pick('python', 'tmpl-python');
    expect(onExecuteCommand).toHaveBeenCalledWith({ kind: 'template', templateId: 'python' });

    pick('theme dark', 'pref-theme-dark');
    expect(onThemeChange).toHaveBeenCalledWith('dark');
  });

  it('runs a typed slash command with Enter', () => {
    const onExecuteCommand = vi.fn();
    renderRibbon({ onExecuteCommand });
    const input = container.querySelector<HTMLInputElement>('[data-testid="global-tell-me-input"]')!;
    flushSync(() => input.focus());
    typeInto(input, 'zzzz');
    typeInto(input, '/wrap');
    flushSync(() =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    );
    expect(onExecuteCommand).toHaveBeenCalledWith({ kind: 'wrap' });
  });

  it('indexes open tabs and editor preferences in the palette', () => {
    const onFocusTab = vi.fn();
    const onOpenChange = vi.fn();
    root = createRoot(container);
    flushSync(() =>
      root?.render(
        <CommandBar
          open
          onOpenChange={onOpenChange}
          onExecuteCommand={vi.fn()}
          tabs={[{ id: 7, name: 'notes.md' }]}
          onFocusTab={onFocusTab}
          fontSize={14}
          onFontSizeChange={vi.fn()}
          onThemeChange={vi.fn()}
        />,
      ),
    );

    const tabItem = document.querySelector<HTMLElement>('[data-testid="open-tab-item-7"]');
    expect(tabItem?.textContent).toContain('notes.md');
    expect(document.body.textContent).toContain('Open Tabs');
    expect(document.body.textContent).toContain('Editor Preferences');
    expect(document.querySelector('[data-testid="pref-theme-dark"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="pref-font-increase"]')).not.toBeNull();

    flushSync(() => tabItem?.click());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
