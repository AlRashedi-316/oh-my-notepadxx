// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { LocalMcpDrawer } from '@/components/LocalMcpDrawer';

describe('LocalMcpDrawer', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalActEnv;
  });

  it('renders live connection status badges and footer details', () => {
    act(() => {
      root.render(<LocalMcpDrawer connectionState="connected" bridgePort={31600} />);
    });

    const drawer = container.querySelector('[data-testid="local-mcp-drawer"]');
    expect(drawer).not.toBeNull();
    expect(container.querySelector('[data-testid="mcp-drawer-status-badge"]')?.textContent).toContain(
      'Connected · 127.0.0.1:31600'
    );
    expect(drawer?.textContent).toContain('100% local loopback · Zero cloud uploads');
    expect(drawer?.textContent).toContain('Cloud AI Sidebar (coming soon)');

    act(() => {
      root.render(<LocalMcpDrawer connectionState="connecting" />);
    });
    expect(container.querySelector('[data-testid="mcp-drawer-status-badge"]')?.textContent).toContain(
      'Connecting...'
    );

    act(() => {
      root.render(<LocalMcpDrawer connectionState="disconnected" />);
    });
    expect(container.querySelector('[data-testid="mcp-drawer-status-badge"]')?.textContent).toContain(
      'Disconnected'
    );
  });

  it('invokes Re-sync Now, Settings, Disconnect, and Close actions', () => {
    const onResync = vi.fn();
    const onOpenSettings = vi.fn();
    const onDisconnect = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <LocalMcpDrawer
          connectionState="connected"
          onResync={onResync}
          onOpenSettings={onOpenSettings}
          onDisconnect={onDisconnect}
          onClose={onClose}
        />
      );
    });

    const resyncBtn = container.querySelector('[data-testid="mcp-drawer-resync-btn"]') as HTMLButtonElement | null;
    const settingsBtn = container.querySelector('[data-testid="mcp-drawer-settings-btn"]') as HTMLButtonElement | null;
    const disconnectBtn = container.querySelector('[data-testid="mcp-drawer-disconnect-btn"]') as HTMLButtonElement | null;
    const closeBtn = container.querySelector('[data-testid="mcp-drawer-close-btn"]') as HTMLButtonElement | null;

    expect(resyncBtn?.disabled).toBe(false);
    expect(disconnectBtn?.disabled).toBe(false);

    act(() => {
      resyncBtn?.click();
      settingsBtn?.click();
      disconnectBtn?.click();
      closeBtn?.click();
    });

    expect(onResync).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onDisconnect).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders synced tabs with dirty badge and allows switching tabs on click', () => {
    const onSelectTab = vi.fn();

    act(() => {
      root.render(
        <LocalMcpDrawer
          connectionState="connected"
          activeTabId={1}
          onSelectTab={onSelectTab}
          syncedTabs={[
            { id: 1, name: 'main.ts', path: 'src/main.ts', kind: 'code', dirty: true },
            { id: 2, name: 'architecture.excalidraw', path: 'docs/architecture.excalidraw', isWhiteboard: true },
          ]}
          activities={[
            {
              id: 'act-1',
              tool: 'render_diagram',
              summary: 'Updated 6 elements on architecture.excalidraw',
              timestamp: new Date('2026-12-18T10:15:30Z'),
            },
          ]}
        />
      );
    });

    const tabsList = container.querySelector('[data-testid="mcp-synced-tabs-list"]');
    expect(tabsList).not.toBeNull();
    expect(tabsList?.textContent).toContain('main.ts');
    expect(tabsList?.textContent).toContain('src/main.ts');
    expect(tabsList?.textContent).toContain('architecture.excalidraw');
    expect(container.querySelector('[data-testid="mcp-tab-dirty-1"]')?.textContent).toContain('Dirty');

    const secondTabBtn = container.querySelector('[data-testid="mcp-synced-tab-2"]') as HTMLButtonElement | null;
    act(() => {
      secondTabBtn?.click();
    });
    expect(onSelectTab).toHaveBeenCalledWith(2);

    const activityList = container.querySelector('[data-testid="mcp-activity-list"]');
    expect(activityList).not.toBeNull();
    expect(activityList?.textContent).toContain('render_diagram');
    expect(activityList?.textContent).toContain('Updated 6 elements on architecture.excalidraw');
  });

  it('supports Stage 2 Cloud AI Sidebar slot mode inside the same right drawer', () => {
    act(() => {
      root.render(
        <LocalMcpDrawer
          connectionState="connected"
          activeSlot="cloud-ai-chat"
          cloudSidebarSlot={<div data-testid="stage2-cloud-chat">Cloud AI Chat Preview</div>}
        />
      );
    });

    expect(container.querySelector('[data-testid="mcp-drawer-cloud-slot"]')?.textContent).toContain(
      'Cloud AI Chat Preview'
    );
    expect(container.querySelector('[data-testid="mcp-synced-tabs-list"]')).toBeNull();
  });
});
