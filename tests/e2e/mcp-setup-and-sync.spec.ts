import { test, expect, type Page } from '@playwright/test';

const TEST_PAIRING_TOKEN =
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

async function waitForEditorReady(page: Page) {
  await expect(page.locator('.monaco-editor, [data-testid="excalidraw-whiteboard-container"]').first()).toBeVisible({
    timeout: 15000,
  });
}

test.describe('MCP Setup Modal, Local MCP Drawer & Live Workspace Sync E2E', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const NativeWebSocket = window.WebSocket;
      const STORAGE_KEY = '__mock_mcp_catchup_snapshot';

      type MockSocket = {
        url: string;
        readyState: number;
        onopen: ((ev: Event) => void) | null;
        onmessage: ((ev: MessageEvent) => void) | null;
        onerror: ((ev: Event) => void) | null;
        onclose: ((ev: CloseEvent) => void) | null;
        send: (data: string) => void;
        close: (code?: number, reason?: string) => void;
      };

      const win = window as unknown as {
        __mockMcpWsUrls?: string[];
        __mockMcpSocket?: MockSocket | null;
        __mockMcpPush?: (payload: Record<string, unknown>) => void;
        __mockMcpRpc?: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>;
      };

      const pendingRpc = new Map<
        string,
        { resolve: (value: Record<string, unknown>) => void; reject: (err: Error) => void }
      >();
      let rpcSeq = 0;

      win.__mockMcpWsUrls = [];
      win.__mockMcpSocket = null;

      win.__mockMcpRpc = (method: string, params: Record<string, unknown> = {}) => {
        const sock = win.__mockMcpSocket;
        if (!sock || sock.readyState !== 1 || !sock.onmessage) {
          return Promise.reject(new Error('Mock MCP WebSocket is not connected.'));
        }
        const id = `e2e-rpc-${++rpcSeq}`;
        return new Promise<Record<string, unknown>>((resolve, reject) => {
          pendingRpc.set(id, { resolve, reject });
          sock.onmessage?.(
            new MessageEvent('message', {
              data: JSON.stringify({
                jsonrpc: '2.0',
                id,
                method,
                params,
              }),
            })
          );
        });
      };

      win.__mockMcpPush = (payload: Record<string, unknown>) => {
        try {
          sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
        } catch {
          // ignore storage errors
        }
        const sock = win.__mockMcpSocket;
        if (sock && sock.readyState === 1 && sock.onmessage) {
          sock.onmessage(
            new MessageEvent('message', {
              data: JSON.stringify({
                jsonrpc: '2.0',
                method: 'workspace/sync',
                params: payload,
              }),
            })
          );
        }
      };

      class MockLoopbackWebSocket {
        readonly url: string;
        readyState = 0;
        onopen: ((ev: Event) => void) | null = null;
        onmessage: ((ev: MessageEvent) => void) | null = null;
        onerror: ((ev: Event) => void) | null = null;
        onclose: ((ev: CloseEvent) => void) | null = null;

        constructor(url: string | URL, protocols?: string | string[]) {
          const urlStr = String(url);
          if (!urlStr.startsWith('ws://127.0.0.1:')) {
            return new NativeWebSocket(url, protocols) as unknown as MockLoopbackWebSocket;
          }

          this.url = urlStr;
          win.__mockMcpWsUrls?.push(urlStr);
          win.__mockMcpSocket = this;

          window.setTimeout(() => {
            if (this.readyState !== 0) return;
            this.readyState = 1;
            this.onopen?.(new Event('open'));

            try {
              const savedRaw = sessionStorage.getItem(STORAGE_KEY);
              if (savedRaw && this.onmessage) {
                const parsed = JSON.parse(savedRaw) as Record<string, unknown>;
                const catchup = {
                  ...parsed,
                  seq: (typeof parsed.seq === 'number' ? parsed.seq : 0) + 1,
                  reason: 'connect',
                  tool: null,
                  action: null,
                  summary: null,
                  timestampMs: Date.now(),
                };
                this.onmessage(
                  new MessageEvent('message', {
                    data: JSON.stringify({
                      jsonrpc: '2.0',
                      method: 'workspace/sync',
                      params: catchup,
                    }),
                  })
                );
              }
            } catch {
              // ignore malformed storage
            }
          }, 20);
        }

        send(data: string): void {
          try {
            const msg = JSON.parse(data) as Record<string, unknown> & { id?: unknown; method?: string };
            if (typeof msg.id === 'string' && pendingRpc.has(msg.id)) {
              const entry = pendingRpc.get(msg.id)!;
              pendingRpc.delete(msg.id);
              entry.resolve(msg);
              return;
            }
            if (msg.method === 'sync_workspace' && msg.id !== undefined) {
              const savedRaw = sessionStorage.getItem(STORAGE_KEY);
              const base = savedRaw
                ? (JSON.parse(savedRaw) as Record<string, unknown>)
                : {
                    seq: 1,
                    activeTabId: null,
                    closedTabIds: [],
                    tabs: [],
                  };
              window.setTimeout(() => {
                this.onmessage?.(
                  new MessageEvent('message', {
                    data: JSON.stringify({
                      jsonrpc: '2.0',
                      id: msg.id,
                      result: {
                        ...base,
                        seq: (typeof base.seq === 'number' ? base.seq : 0) + 1,
                        reason: 'resync',
                        tool: null,
                        action: null,
                        summary: null,
                        timestampMs: Date.now(),
                      },
                    }),
                  })
                );
              }, 15);
            }
          } catch {
            // ignore non-JSON test frames
          }
        }

        close(code = 1000, reason = ''): void {
          if (this.readyState === 3) return;
          this.readyState = 3;
          this.onclose?.({ code, reason } as CloseEvent);
        }
      }

      Object.defineProperty(window, 'WebSocket', {
        writable: true,
        configurable: true,
        value: MockLoopbackWebSocket,
      });
    });

    await page.goto('/');
    await waitForEditorReady(page);
  });

  test('connects via Help -> MCP Setup, syncs text & .excalidraw tabs + rename_tab live, and auto-reconnects across reload', async ({
    page,
  }) => {
    // 1. Open Help -> MCP Setup and verify 2-option modal
    await page.click('[data-testid="ribbon-tab-help"]');
    const setupBtn = page.locator('[data-testid="ribbon-mcp-setup-btn"]');
    await expect(setupBtn).toBeVisible();
    await expect(setupBtn).toBeEnabled();
    await setupBtn.click();

    const modal = page.locator('[data-testid="mcp-setup-modal"]');
    await expect(modal).toBeVisible();
    await expect(page.locator('[data-testid="mcp-option-local-card"]')).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await expect(page.locator('[data-testid="mcp-cloud-preview-card"]')).toHaveAttribute(
      'aria-disabled',
      'true'
    );

    // Verify 4-step order + bottom agent shortcut card
    const orderedIds = [
      'mcp-step-1',
      'mcp-step-2',
      'mcp-step-3',
      'mcp-step-4',
      'mcp-agent-shortcut',
    ] as const;
    for (const id of orderedIds) {
      await expect(page.locator(`[data-testid="${id}"]`)).toBeVisible();
    }
    const inOrder = await page.evaluate((ids) => {
      const els = ids.map((id) => document.querySelector(`[data-testid="${id}"]`));
      if (els.some((el) => !el)) return false;
      for (let i = 0; i < els.length - 1; i += 1) {
        const rel = els[i]!.compareDocumentPosition(els[i + 1]!);
        if (!(rel & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
      }
      return true;
    }, [...orderedIds]);
    expect(inOrder).toBe(true);

    // Click Other / Any MCP Client tab and verify config path text
    await page.click('[data-testid="mcp-client-tab-other"]');
    await expect(page.locator('[data-testid="mcp-client-config-path"]')).toHaveText(
      'Standard stdio MCP JSON config (VS Code, Windsurf, Cline, Zed, or custom client)'
    );

    // 2. Enter port 31600 + 64-hex token and verify client-agnostic prompt + zero horizontal overflow at desktop & mobile viewports
    await page.locator('[data-testid="mcp-port-input"]').fill('31600');
    await page.locator('[data-testid="mcp-token-input"]').fill(TEST_PAIRING_TOKEN);

    const agentPromptText = await page.locator('[data-testid="mcp-agent-prompt"]').innerText();
    expect(agentPromptText).toContain('--bridge-port 31600');
    expect(agentPromptText).toContain(`"NOTEPADXX_MCP_TOKEN": "${TEST_PAIRING_TOKEN}"`);
    expect(agentPromptText).not.toMatch(/gemini/i);
    expect(agentPromptText).not.toContain('.gemini/');

    for (const vp of [
      { width: 1280, height: 800 },
      { width: 375, height: 667 },
    ]) {
      await page.setViewportSize(vp);
      const overflowMetrics = await modal.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(
        overflowMetrics.scrollWidth,
        `McpSetupModal horizontal overflow at ${vp.width}x${vp.height}`
      ).toBeLessThanOrEqual(overflowMetrics.clientWidth + 1);
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.click('[data-testid="mcp-connect-btn"]');

    await expect(modal).not.toBeVisible({ timeout: 5000 });

    const wsUrls = await page.evaluate(
      () => (window as unknown as { __mockMcpWsUrls?: string[] }).__mockMcpWsUrls ?? []
    );
    expect(wsUrls).toContain(`ws://127.0.0.1:31600/ws?token=${TEST_PAIRING_TOKEN}`);

    // Help button swapped to Local MCP & LocalMcpDrawer opened
    const localMcpBtn = page.locator('[data-testid="ribbon-local-mcp-btn"]');
    await expect(localMcpBtn).toBeVisible();
    await expect(page.locator('[data-testid="ribbon-mcp-setup-btn"]')).toHaveCount(0);

    const drawer = page.locator('[data-testid="local-mcp-drawer"]');
    await expect(drawer).toBeVisible();
    await expect(page.locator('[data-testid="mcp-drawer-status-badge"]')).toContainText(
      'Connected · 127.0.0.1:31600'
    );

    // 3. Push workspace/sync payload with a text tab and an .excalidraw tab
    const excalidrawJson = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        {
          id: 'worker-box',
          type: 'rectangle',
          x: 60,
          y: 60,
          width: 180,
          height: 80,
          locked: true,
        },
        {
          id: 'worker-label',
          type: 'text',
          x: 90,
          y: 88,
          width: 120,
          height: 24,
          text: 'Edge Worker',
        },
      ],
      appState: { viewBackgroundColor: '#ffffff' },
      files: {},
    });

    await page.evaluate((diagramContent) => {
      const push = (
        window as unknown as { __mockMcpPush?: (p: Record<string, unknown>) => void }
      ).__mockMcpPush;
      push?.({
        seq: 10,
        reason: 'tool_mutation',
        tool: 'create_excalidraw_scene',
        action: 'create',
        summary: 'Created diagram.excalidraw and notes.md',
        timestampMs: Date.now(),
        activeTabId: 'mcp-tab-excal',
        closedTabIds: [],
        tabs: [
          {
            mcpTabId: 'mcp-tab-text',
            name: 'notes.md',
            language: 'markdown',
            content: '# Initial Note\nSynced via MCP',
            path: '/workspace/notes.md',
            relativePath: 'notes.md',
            dirty: false,
            revision: 1,
          },
          {
            mcpTabId: 'mcp-tab-excal',
            name: 'diagram.excalidraw',
            language: 'excalidraw',
            content: diagramContent,
            path: '/workspace/diagram.excalidraw',
            relativePath: 'diagram.excalidraw',
            dirty: false,
            revision: 1,
          },
        ],
      });
    }, excalidrawJson);

    await expect(page.locator('[data-testid="mcp-synced-tabs-list"]')).toContainText('notes.md');
    await expect(page.locator('[data-testid="mcp-synced-tabs-list"]')).toContainText(
      'diagram.excalidraw'
    );
    await expect(page.locator('[data-testid="mcp-activity-list"]')).toContainText(
      'create_excalidraw_scene'
    );

    // Active tab switched to diagram.excalidraw and renders the Excalidraw whiteboard canvas
    const whiteboardContainer = page.locator('[data-testid="excalidraw-whiteboard-container"]');
    await expect(whiteboardContainer).toBeVisible({ timeout: 15000 });
    await expect(
      whiteboardContainer.locator('canvas.excalidraw__canvas').first()
    ).toBeVisible({ timeout: 15000 });

    // Subsequent rename_tab push updates tab name + content live
    await page.evaluate((diagramContent) => {
      const push = (
        window as unknown as { __mockMcpPush?: (p: Record<string, unknown>) => void }
      ).__mockMcpPush;
      push?.({
        seq: 11,
        reason: 'tool_mutation',
        tool: 'rename_tab',
        action: 'rename',
        summary: 'Renamed notes.md to architecture-notes.md',
        timestampMs: Date.now(),
        activeTabId: 'mcp-tab-text',
        closedTabIds: [],
        tabs: [
          {
            mcpTabId: 'mcp-tab-text',
            name: 'architecture-notes.md',
            language: 'markdown',
            content: '# Renamed Live Note\nUpdated by rename_tab',
            path: '/workspace/architecture-notes.md',
            relativePath: 'architecture-notes.md',
            dirty: false,
            revision: 2,
          },
          {
            mcpTabId: 'mcp-tab-excal',
            name: 'diagram.excalidraw',
            language: 'excalidraw',
            content: diagramContent,
            path: '/workspace/diagram.excalidraw',
            relativePath: 'diagram.excalidraw',
            dirty: false,
            revision: 1,
          },
        ],
      });
    }, excalidrawJson);

    await expect(page.locator('[data-testid="mcp-synced-tabs-list"]')).toContainText(
      'architecture-notes.md'
    );
    await expect(page.locator('[data-testid="mcp-activity-list"]')).toContainText('rename_tab');
    await expect(page.locator('.monaco-editor').first()).toContainText('Renamed Live Note', {
      timeout: 10000,
    });

    // 4. Reload page: auto-reconnects via saved IndexedDB config, receives catch-up workspace/sync, and preserves tabs
    await page.reload();
    await waitForEditorReady(page);

    await expect
      .poll(async () => {
        return page.evaluate(
          () => (window as unknown as { __mockMcpWsUrls?: string[] }).__mockMcpWsUrls ?? []
        );
      })
      .toContain(`ws://127.0.0.1:31600/ws?token=${TEST_PAIRING_TOKEN}`);

    await page.click('[data-testid="ribbon-tab-help"]');
    await expect(page.locator('[data-testid="ribbon-local-mcp-btn"]')).toBeVisible({
      timeout: 10000,
    });

    await page.click('[data-testid="ribbon-local-mcp-btn"]');
    await expect(page.locator('[data-testid="local-mcp-drawer"]')).toBeVisible();
    await expect(page.locator('[data-testid="mcp-synced-tabs-list"]')).toContainText(
      'architecture-notes.md'
    );
    await expect(page.locator('[data-testid="mcp-synced-tabs-list"]')).toContainText(
      'diagram.excalidraw'
    );

    // Selecting the synced .excalidraw tab from the drawer renders the preserved whiteboard
    await page
      .locator('[data-testid="mcp-synced-tabs-list"] button', { hasText: 'diagram.excalidraw' })
      .click();
    await expect(page.locator('[data-testid="excalidraw-whiteboard-container"]')).toBeVisible({
      timeout: 15000,
    });
  });

  test('verifies Library drawer close X containment/toggle and Dark Mode theme consistency on MCP diagrams', async ({
    page,
  }) => {
    // Connect Local MCP bridge
    await page.click('[data-testid="ribbon-tab-help"]');
    await page.click('[data-testid="ribbon-mcp-setup-btn"]');
    await page.locator('[data-testid="mcp-port-input"]').fill('31600');
    await page.locator('[data-testid="mcp-token-input"]').fill(TEST_PAIRING_TOKEN);
    await page.click('[data-testid="mcp-connect-btn"]');
    await expect(page.locator('[data-testid="local-mcp-drawer"]')).toBeVisible({ timeout: 5000 });

    // Switch app into Dark Mode
    await page.getByRole('button', { name: 'Toggle theme' }).click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Push an MCP .excalidraw diagram explicitly authored with light theme
    const lightSceneJson = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        {
          id: 'dark-check-box-1',
          type: 'rectangle',
          x: 80,
          y: 80,
          width: 200,
          height: 90,
          strokeColor: '#1e1e1e',
          backgroundColor: '#a5d8ff',
          fillStyle: 'solid',
        },
      ],
      appState: { theme: 'light', viewBackgroundColor: '#ffffff' },
      files: {},
    });

    await page.evaluate((diagramContent) => {
      const push = (
        window as unknown as { __mockMcpPush?: (p: Record<string, unknown>) => void }
      ).__mockMcpPush;
      push?.({
        seq: 20,
        reason: 'tool_mutation',
        tool: 'create_excalidraw_scene',
        action: 'create',
        summary: 'Created theme-test.excalidraw (light payload)',
        timestampMs: Date.now(),
        activeTabId: 'mcp-tab-theme',
        closedTabIds: [],
        tabs: [
          {
            mcpTabId: 'mcp-tab-theme',
            name: 'theme-test.excalidraw',
            language: 'excalidraw',
            content: diagramContent,
            path: '/workspace/theme-test.excalidraw',
            relativePath: 'theme-test.excalidraw',
            dirty: false,
            revision: 1,
          },
        ],
      });
    }, lightSceneJson);

    const whiteboardContainer = page.locator('[data-testid="excalidraw-whiteboard-container"]');
    await expect(whiteboardContainer).toBeVisible({ timeout: 15000 });
    await expect(whiteboardContainer.locator('canvas.excalidraw__canvas').first()).toBeVisible({
      timeout: 15000,
    });

    // Must render immediately in Excalidraw dark theme (never light/white)
    await expect(whiteboardContainer.locator('.excalidraw.theme--dark')).toBeVisible({
      timeout: 10000,
    });
    await expect(whiteboardContainer.locator('.excalidraw.theme--light')).toHaveCount(0);

    // Push a second MCP update with dark theme & #1e1e1e canvas background
    const darkSceneJson = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [
        {
          id: 'dark-check-box-2',
          type: 'rectangle',
          x: 100,
          y: 100,
          width: 220,
          height: 100,
          strokeColor: '#d4d4d8',
          backgroundColor: '#d0bfff',
          fillStyle: 'solid',
        },
      ],
      appState: { theme: 'dark', viewBackgroundColor: '#1e1e1e' },
      files: {},
    });

    await page.evaluate((diagramContent) => {
      const push = (
        window as unknown as { __mockMcpPush?: (p: Record<string, unknown>) => void }
      ).__mockMcpPush;
      push?.({
        seq: 21,
        reason: 'tool_mutation',
        tool: 'draw_excalidraw_elements',
        action: 'update',
        summary: 'Updated theme-test.excalidraw (dark payload)',
        timestampMs: Date.now(),
        activeTabId: 'mcp-tab-theme',
        closedTabIds: [],
        tabs: [
          {
            mcpTabId: 'mcp-tab-theme',
            name: 'theme-test.excalidraw',
            language: 'excalidraw',
            content: diagramContent,
            path: '/workspace/theme-test.excalidraw',
            relativePath: 'theme-test.excalidraw',
            dirty: false,
            revision: 2,
          },
        ],
      });
    }, darkSceneJson);

    await expect(whiteboardContainer.locator('.excalidraw.theme--dark')).toBeVisible({
      timeout: 10000,
    });
    await expect(whiteboardContainer.locator('.excalidraw.theme--light')).toHaveCount(0);

    // Click inside the Excalidraw canvas and confirm theme--dark stays intact
    const canvasBox = await whiteboardContainer.locator('canvas.excalidraw__canvas').first().boundingBox();
    expect(canvasBox).not.toBeNull();
    await page.mouse.click(canvasBox!.x + canvasBox!.width / 2, canvasBox!.y + canvasBox!.height / 2);
    await expect(whiteboardContainer.locator('.excalidraw.theme--dark')).toBeVisible();
    await expect(whiteboardContainer.locator('.excalidraw.theme--light')).toHaveCount(0);

    // Library Drawer Close X Button containment & toggle
    const libBtn = page.locator('[data-testid="whiteboard-library-btn"]');
    await expect(libBtn).toBeVisible();
    await libBtn.click();

    const categoryDrawer = page.locator('[data-testid="whiteboard-categorized-library-drawer"]');
    const closeDrawerBtn = page.locator('[data-testid="whiteboard-close-category-drawer-btn"]');
    await expect(categoryDrawer).toBeVisible();
    await expect(closeDrawerBtn).toBeVisible();

    const drawerBox = await categoryDrawer.boundingBox();
    const btnBox = await closeDrawerBtn.boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(btnBox).not.toBeNull();
    expect(btnBox!.x).toBeGreaterThanOrEqual(drawerBox!.x);
    expect(btnBox!.x + btnBox!.width).toBeLessThanOrEqual(drawerBox!.x + drawerBox!.width + 1);
    expect(btnBox!.y).toBeGreaterThanOrEqual(drawerBox!.y);
    expect(btnBox!.y + btnBox!.height).toBeLessThanOrEqual(drawerBox!.y + drawerBox!.height + 1);

    await closeDrawerBtn.click();
    await expect(categoryDrawer).not.toBeVisible();

    await libBtn.click();
    await expect(categoryDrawer).toBeVisible();
  });

  test('browses and installs Excalidraw marketplace packs via MCP bridge even with no whiteboard mounted', async ({
    page,
  }) => {
    const mockCatalogUrl =
      'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries.json';
    const mockPackUrl =
      'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/mock-author/mock-cloud-pack.excalidrawlib';

    await page.route('https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/**', async (route) => {
      const reqUrl = route.request().url();
      if (reqUrl === mockCatalogUrl) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              name: 'Mock Cloud Pack',
              description: 'E2E mocked Excalidraw cloud stencil pack',
              source: 'mock-author/mock-cloud-pack.excalidrawlib',
              authors: [{ name: 'Mock Author' }],
              itemNames: ['Edge Gateway', 'KV Store'],
            },
          ]),
        });
        return;
      }
      if (reqUrl === mockPackUrl) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            type: 'excalidrawlib',
            version: 2,
            libraryItems: [
              {
                id: 'mock-pack-edge-gw',
                status: 'published',
                name: 'Edge Gateway',
                elements: [
                  {
                    id: 'rect-gw',
                    type: 'rectangle',
                    x: 0,
                    y: 0,
                    width: 120,
                    height: 60,
                  },
                ],
              },
              {
                id: 'mock-pack-kv-store',
                status: 'published',
                name: 'KV Store',
                elements: [
                  {
                    id: 'rect-kv',
                    type: 'rectangle',
                    x: 0,
                    y: 0,
                    width: 100,
                    height: 60,
                  },
                ],
              },
            ],
          }),
        });
        return;
      }
      await route.abort();
    });

    // Connect Local MCP bridge with only the default text tab open (no whiteboard mounted)
    await expect(page.locator('[data-testid="excalidraw-whiteboard-container"]')).toHaveCount(0);
    await page.click('[data-testid="ribbon-tab-help"]');
    await page.click('[data-testid="ribbon-mcp-setup-btn"]');
    await page.locator('[data-testid="mcp-port-input"]').fill('31600');
    await page.locator('[data-testid="mcp-token-input"]').fill(TEST_PAIRING_TOKEN);
    await page.click('[data-testid="mcp-connect-btn"]');
    await expect(page.locator('[data-testid="local-mcp-drawer"]')).toBeVisible({ timeout: 5000 });

    // 1. Browse local starters + mocked marketplace catalog
    const localBrowse = await page.evaluate(async () => {
      const rpc = (
        window as unknown as {
          __mockMcpRpc?: (m: string, p?: Record<string, unknown>) => Promise<Record<string, unknown>>;
        }
      ).__mockMcpRpc;
      return rpc!('browse_whiteboard_marketplace', { source: 'local', limit: 10 });
    });
    const localResult = localBrowse.result as {
      items: Array<{ source: string; ready: boolean; status: string }>;
      totalLocalMatches: number;
    };
    expect(localResult.totalLocalMatches).toBeGreaterThan(0);
    expect(localResult.items.some((item) => item.source === 'local' && item.ready === true && item.status === 'installed')).toBe(
      true
    );

    const beforeInstall = await page.evaluate(async () => {
      const rpc = (
        window as unknown as {
          __mockMcpRpc?: (m: string, p?: Record<string, unknown>) => Promise<Record<string, unknown>>;
        }
      ).__mockMcpRpc;
      return rpc!('browse_whiteboard_marketplace', {
        source: 'all',
        limit: 50,
      });
    });
    const beforeResult = beforeInstall.result as {
      online: boolean;
      totalLocalMatches: number;
      totalMarketplaceMatches: number;
      items: Array<{ source: string; name: string; libraryUrl?: string; ready: boolean; status: string }>;
    };
    expect(beforeResult.online).toBe(true);
    expect(beforeResult.totalLocalMatches).toBeGreaterThan(0);
    expect(beforeResult.totalMarketplaceMatches).toBe(1);
    const localItemsBefore = beforeResult.items.filter((i) => i.source === 'local');
    const marketItemsBefore = beforeResult.items.filter((i) => i.source === 'marketplace');
    expect(localItemsBefore.length).toBeGreaterThan(0);
    expect(localItemsBefore.every((i) => i.ready === true && i.status === 'installed')).toBe(true);
    expect(marketItemsBefore).toHaveLength(1);
    expect(marketItemsBefore[0]).toMatchObject({
      source: 'marketplace',
      name: 'Mock Cloud Pack',
      libraryUrl: mockPackUrl,
      ready: false,
      status: 'available_to_install',
    });

    // 2. Install the mocked marketplace pack via MCP bridge
    const installResp = await page.evaluate(async (libraryUrl) => {
      const rpc = (
        window as unknown as {
          __mockMcpRpc?: (m: string, p?: Record<string, unknown>) => Promise<Record<string, unknown>>;
        }
      ).__mockMcpRpc;
      return rpc!('install_whiteboard_library', {
        libraryUrl,
        category: 'Mock Cloud Pack',
      });
    }, mockPackUrl);
    const installResult = installResp.result as {
      normalizedUrl: string;
      category: string;
      addedCount: number;
      totalLibraryItems: number;
      addedStencils: Array<{ id: string; name: string; category: string }>;
    };
    expect(installResult.normalizedUrl).toBe(mockPackUrl);
    expect(installResult.category).toBe('Mock Cloud Pack');
    expect(installResult.addedCount).toBeGreaterThan(0);
    expect(installResult.totalLibraryItems).toBeGreaterThanOrEqual(installResult.addedCount);
    expect(installResult.addedStencils.length).toBeGreaterThan(0);

    // 3. Re-browse and verify the pack now reports ready: true / status: 'installed'
    const afterInstall = await page.evaluate(async () => {
      const rpc = (
        window as unknown as {
          __mockMcpRpc?: (m: string, p?: Record<string, unknown>) => Promise<Record<string, unknown>>;
        }
      ).__mockMcpRpc;
      return rpc!('browse_whiteboard_marketplace', {
        source: 'marketplace',
        query: 'Mock Cloud Pack',
        limit: 10,
      });
    });
    const afterResult = afterInstall.result as {
      items: Array<{ source: string; name: string; ready: boolean; status: string }>;
    };
    expect(afterResult.items).toHaveLength(1);
    expect(afterResult.items[0]).toMatchObject({
      source: 'marketplace',
      name: 'Mock Cloud Pack',
      ready: true,
      status: 'installed',
    });

    await page.unroute('https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/**');
  });
});
