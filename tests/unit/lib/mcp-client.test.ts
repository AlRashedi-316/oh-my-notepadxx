import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { IDBPDatabase } from 'idb';
import {
  DEFAULT_BRIDGE_PORT,
  JSON_RPC_ERROR_CODES,
  MCP_BRIDGE_CONFIG_ID,
  MCP_BRIDGE_DB_VERSION,
  MCP_TOKEN_STORE_NAME,
  McpLoopbackClient,
  McpRpcError,
  McpToolError,
  RECONNECT_BACKOFF_MS,
  WHITEBOARD_BRIDGE_METHODS,
  buildLoopbackBridgeUrl,
  clearBridgeConfig,
  deletePairingToken,
  generatePairingToken,
  getBridgeConfig,
  getOrCreatePairingToken,
  getPairingToken,
  isValidPairingToken,
  resetTokenStorageForTesting,
  rotatePairingToken,
  saveBridgeConfig,
  setPairingToken,
  setTokenDBProviderForTesting,
  validateLoopbackBridgeUrl,
  type McpWorkspaceSyncPayload,
  type MutateWhiteboardElementsParams,
  type WebSocketCloseEventLike,
  type WebSocketLike,
  type WebSocketMessageEventLike,
  type WhiteboardBridgeHandlers,
} from '@/lib/mcp-client';

class MockWebSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: WebSocketCloseEventLike) => void) | null = null;

  readonly url: string;
  readonly sentMessages: string[] = [];
  closeCalls: Array<{ code?: number; reason?: string }> = [];

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sentMessages.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = 3; // CLOSED
  }

  simulateOpen(): void {
    this.readyState = 1; // OPEN
    this.onopen?.({});
  }

  simulateMessage(data: unknown): void {
    this.onmessage?.({ data });
  }

  simulateError(): void {
    this.onerror?.({});
  }

  simulateClose(code = 1000, reason = ''): void {
    this.readyState = 3; // CLOSED
    this.onclose?.({ code, reason });
  }
}

function createMockHandlers(
  overrides: Partial<WhiteboardBridgeHandlers> = {}
): WhiteboardBridgeHandlers {
  return {
    read_whiteboard: vi.fn(async (params) => ({
      elements: [{ id: 'rect-1', type: 'rectangle' }],
      appState: params.includeAppState ? { viewBackgroundColor: '#ffffff' } : undefined,
      viewport: { scrollX: 0, scrollY: 0, zoom: 1 },
    })),
    insert_whiteboard_stencil: vi.fn(async (params) => ({
      insertedIds: ['stencil-el-1'],
      stencilId: params.stencilId,
    })),
    mutate_whiteboard_elements: vi.fn(async (params) => ({
      applied: params.operations.length,
      elementIds: ['el-1'],
      version: 2,
    })),
    control_whiteboard_viewport: vi.fn(async (params) => ({
      scrollX: params.scrollX ?? 10,
      scrollY: params.scrollY ?? 20,
      zoom: params.zoom ?? 1.5,
    })),
    export_whiteboard: vi.fn(async (params) => ({
      format: params.format,
      mimeType: params.format === 'svg' ? 'image/svg+xml' : 'application/json',
      data: params.format === 'svg' ? '<svg />' : '{"type":"excalidraw","version":2}',
      encoding: 'utf-8' as const,
    })),
    render_diagram: vi.fn(async (params) => ({
      direction: params.direction ?? 'mermaid_to_excalidraw',
      elements: params.direction === 'excalidraw_to_mermaid' ? undefined : [{ id: 'm-1' }],
      mermaid: params.direction === 'excalidraw_to_mermaid' ? 'graph TD; A-->B;' : undefined,
      applied: Boolean(params.applyToCanvas),
    })),
    browse_whiteboard_marketplace: vi.fn(async (params) => ({
      online: true,
      source: params.source ?? 'all',
      query: params.query ?? '',
      category: params.category ?? null,
      limit: params.limit ?? 20,
      totalLocalMatches: 1,
      totalMarketplaceMatches: 1,
      items: [
        {
          source: 'local' as const,
          id: 'notepadxx-arch-client',
          name: 'Client',
          category: 'Software Architecture',
          tier: 'starter' as const,
          ready: true,
          status: 'installed' as const,
        },
        {
          source: 'marketplace' as const,
          name: 'AWS Architecture Icons',
          description: 'Official AWS shapes',
          category: 'AWS',
          libraryUrl:
            'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/childishgirl/aws-architecture-icons.excalidrawlib',
          catalogSource: 'childishgirl/aws-architecture-icons.excalidrawlib',
          authors: [{ name: 'childishgirl' }],
          itemNames: ['EC2', 'Lambda'],
          ready: false,
          status: 'available_to_install' as const,
        },
      ],
    })),
    install_whiteboard_library: vi.fn(async (params) => ({
      libraryUrl: params.libraryUrl,
      normalizedUrl: params.libraryUrl,
      category: params.category ?? 'AWS Architecture Icons',
      addedCount: 2,
      totalLibraryItems: 10,
      addedStencils: [
        { id: 'aws-1', name: 'EC2', category: params.category ?? 'AWS Architecture Icons' },
        { id: 'aws-2', name: 'Lambda', category: params.category ?? 'AWS Architecture Icons' },
      ],
    })),
    ...overrides,
  };
}

describe('mcp-client: Opt-In Loopback Bridge Client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetTokenStorageForTesting();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetTokenStorageForTesting();
  });

  describe('Loopback URL validation & opt-in connection safety', () => {
    it('does not connect on construction and connects only when explicitly started', async () => {
      const sockets: MockWebSocket[] = [];
      const factory = vi.fn((url: string) => {
        const ws = new MockWebSocket(url);
        sockets.push(ws);
        return ws;
      });
      const states: string[] = [];

      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        webSocketFactory: factory,
        onStateChange: (s) => states.push(s),
      });

      expect(factory).not.toHaveBeenCalled();
      expect(client.getState()).toBe('disconnected');
      expect(client.isConnected()).toBe(false);
      expect(client.getConnectedUrl()).toBeNull();

      const token = 'a'.repeat(64);
      const connectPromise = client.connect({ port: 31600, token });
      expect(factory).toHaveBeenCalledTimes(1);
      expect(factory).toHaveBeenCalledWith(`ws://127.0.0.1:31600/ws?token=${token}`);
      expect(client.getState()).toBe('connecting');

      sockets[0].simulateOpen();
      await connectPromise;

      expect(client.getState()).toBe('connected');
      expect(client.isConnected()).toBe(true);
      expect(client.getConnectedUrl()).toBe(`ws://127.0.0.1:31600/ws?token=${token}`);
      expect(states).toEqual(['connecting', 'connected']);

      client.disconnect();
    });

    it('strictly rejects non-127.0.0.1 hostnames, non-ws protocols, missing ports, and credentials', () => {
      const badUrls = [
        'ws://localhost:31600/ws',
        'ws://[::1]:31600/ws',
        'ws://0.0.0.0:31600/ws',
        'ws://127.0.0.2:31600/ws',
        'ws://192.168.1.50:31600/ws',
        'ws://evil.example.com:31600/ws',
        'wss://127.0.0.1:31600/ws',
        'http://127.0.0.1:31600/ws',
        'https://127.0.0.1:31600/ws',
        'ws://user:pass@127.0.0.1:31600/ws',
        'ws://127.0.0.1@evil.com:31600/ws',
        'ws://127.0.0.1/ws',
        'ws://127.0.0.1:31600/evil/path',
        'ws://127.0.0.1:31600/ws#fragment',
        'not-a-valid-url',
      ];

      for (const badUrl of badUrls) {
        expect(() => validateLoopbackBridgeUrl(badUrl)).toThrow();
      }
      expect(() =>
        buildLoopbackBridgeUrl({ port: 31600, token: 'not-64-hex' })
      ).toThrow(/64-hex/);
    });

    it('refuses non-127.0.0.1 URLs and invalid ports in connect() before opening a WebSocket', async () => {
      const factory = vi.fn((url: string) => new MockWebSocket(url));
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        webSocketFactory: factory,
      });

      await expect(
        client.connect({ url: 'ws://localhost:31600/ws', token: 'b'.repeat(64) })
      ).rejects.toThrow(/127\.0\.0\.1/);

      await expect(
        client.connect({ url: 'wss://evil.com/ws', token: 'b'.repeat(64) })
      ).rejects.toThrow(/ws:\/\//);

      await expect(
        client.connect({ port: 0, token: 'b'.repeat(64) })
      ).rejects.toThrow(/Invalid loopback bridge port/);

      expect(factory).not.toHaveBeenCalled();
      expect(client.getState()).toBe('disconnected');
    });

    it('builds normalized loopback URL with default path and query token', () => {
      const built = buildLoopbackBridgeUrl({
        url: 'ws://127.0.0.1:31999',
        token: 'c'.repeat(64),
      });
      expect(built).toBe(`ws://127.0.0.1:31999/ws?token=${'c'.repeat(64)}`);
      expect(DEFAULT_BRIDGE_PORT).toBe(31600);
    });
  });

  describe('256-bit CSPRNG pairing token generation, IndexedDB persistence, and rotation', () => {
    it('generates distinct 256-bit (64-hex-char) tokens using crypto.getRandomValues', () => {
      const spy = vi.spyOn(globalThis.crypto, 'getRandomValues');
      const t1 = generatePairingToken();
      const t2 = generatePairingToken();

      expect(spy).toHaveBeenCalledTimes(2);
      expect(t1).toHaveLength(64);
      expect(t2).toHaveLength(64);
      expect(isValidPairingToken(t1)).toBe(true);
      expect(isValidPairingToken(t2)).toBe(true);
      expect(t1).not.toBe(t2);
    });

    it('persists, loads, rotates, and deletes token using IndexedDB', async () => {
      const backing = new Map<string, unknown>();
      const mockDb = {
        get: vi.fn(async (_store: string, key: string) => backing.get(key)),
        put: vi.fn(async (_store: string, value: { id: string }) => {
          backing.set(value.id, value);
        }),
        delete: vi.fn(async (_store: string, key: string) => {
          backing.delete(key);
        }),
      };
      setTokenDBProviderForTesting(async () => mockDb as unknown as IDBPDatabase);

      const created = await getOrCreatePairingToken();
      expect(isValidPairingToken(created.token)).toBe(true);
      expect(mockDb.put).toHaveBeenCalledTimes(1);

      const loaded = await getPairingToken();
      expect(loaded?.token).toBe(created.token);

      const reused = await getOrCreatePairingToken();
      expect(reused.token).toBe(created.token);

      const rotated = await rotatePairingToken();
      expect(isValidPairingToken(rotated.token)).toBe(true);
      expect(rotated.token).not.toBe(created.token);
      expect(rotated.createdAt).toBe(created.createdAt);
      expect(rotated.rotatedAt).toBeGreaterThanOrEqual(created.rotatedAt);

      const afterRotate = await getPairingToken();
      expect(afterRotate?.token).toBe(rotated.token);

      await deletePairingToken();
      expect(await getPairingToken()).toBeNull();
    });

    it('falls back gracefully to in-memory storage when IndexedDB is unavailable or throws', async () => {
      setTokenDBProviderForTesting(async () => null);

      const created = await getOrCreatePairingToken('fallback-id');
      expect(isValidPairingToken(created.token)).toBe(true);
      expect((await getPairingToken('fallback-id'))?.token).toBe(created.token);

      // Simulate IndexedDB open failure on rotation
      setTokenDBProviderForTesting(async () => {
        throw new Error('IndexedDB blocked');
      });
      // Re-seed via create in memory after reset inside setTokenDBProviderForTesting
      const first = await getOrCreatePairingToken('err-id');
      const rotated = await rotatePairingToken('err-id');
      expect(isValidPairingToken(rotated.token)).toBe(true);
      expect(rotated.token).not.toBe(first.token);
      expect((await getPairingToken('err-id'))?.token).toBe(rotated.token);
    });

    it('client.rotateToken() disconnects active connection and issues a fresh 256-bit token', async () => {
      setTokenDBProviderForTesting(async () => null);
      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      const connectPromise = client.connect();
      // Wait one microtask so getOrCreatePairingToken resolves and socket is created
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const initialUrl = sockets[0].url;
      sockets[0].simulateOpen();
      await connectPromise;
      expect(client.isConnected()).toBe(true);

      const rotated = await client.rotateToken();
      expect(isValidPairingToken(rotated.token)).toBe(true);
      expect(client.isConnected()).toBe(false);
      expect(client.getState()).toBe('disconnected');
      expect(sockets[0].closeCalls).toHaveLength(1);
      expect(initialUrl).not.toContain(rotated.token);
    });
  });

  describe('JSON-RPC 2.0 dispatch for all 8 live whiteboard/diagram methods', () => {
    it('exports all 8 WHITEBOARD_BRIDGE_METHODS and dispatches them over WebSocket', async () => {
      expect(WHITEBOARD_BRIDGE_METHODS).toHaveLength(8);
      expect(WHITEBOARD_BRIDGE_METHODS).toContain('browse_whiteboard_marketplace');
      expect(WHITEBOARD_BRIDGE_METHODS).toContain('install_whiteboard_library');

      const handlers = createMockHandlers();
      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers,
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      const connectPromise = client.connect({ token: 'd'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const ws = sockets[0];
      ws.simulateOpen();
      await connectPromise;

      const requests = [
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'read_whiteboard',
          params: { includeAppState: true, selectedOnly: false },
        },
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'insert_whiteboard_stencil',
          params: { stencilId: 'aws-lambda', x: 100, y: 200, scale: 1 },
        },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'mutate_whiteboard_elements',
          params: {
            operations: [
              { action: 'create', element: { id: 'el-1', type: 'rectangle' } },
              { action: 'update', id: 'el-1', patch: { strokeColor: '#ff0000' } },
            ],
          },
        },
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'control_whiteboard_viewport',
          params: { action: 'zoom', zoom: 1.5, scrollX: 40, scrollY: 80 },
        },
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'export_whiteboard',
          params: { format: 'svg', exportBackground: true },
        },
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'render_diagram',
          params: { direction: 'mermaid_to_excalidraw', mermaid: 'graph TD; A-->B;', applyToCanvas: true },
        },
        {
          jsonrpc: '2.0',
          id: 7,
          method: 'browse_whiteboard_marketplace',
          params: { query: 'aws', category: 'AWS', source: 'all', limit: 10 },
        },
        {
          jsonrpc: '2.0',
          id: 8,
          method: 'install_whiteboard_library',
          params: {
            libraryUrl:
              'https://libraries.excalidraw.com/libraries/childishgirl/aws-architecture-icons.excalidrawlib',
            category: 'AWS',
          },
        },
      ];

      for (const req of requests) {
        ws.simulateMessage(JSON.stringify(req));
      }

      await vi.waitFor(() => expect(ws.sentMessages).toHaveLength(8));

      const responses = ws.sentMessages.map((m) => JSON.parse(m));
      expect(responses[0]).toMatchObject({
        jsonrpc: '2.0',
        id: 1,
        result: { elements: [{ id: 'rect-1', type: 'rectangle' }] },
      });
      expect(responses[1]).toMatchObject({
        jsonrpc: '2.0',
        id: 2,
        result: { insertedIds: ['stencil-el-1'], stencilId: 'aws-lambda' },
      });
      expect(responses[2]).toMatchObject({
        jsonrpc: '2.0',
        id: 3,
        result: { applied: 2, version: 2 },
      });
      expect(responses[3]).toMatchObject({
        jsonrpc: '2.0',
        id: 4,
        result: { scrollX: 40, scrollY: 80, zoom: 1.5 },
      });
      expect(responses[4]).toMatchObject({
        jsonrpc: '2.0',
        id: 5,
        result: { format: 'svg', mimeType: 'image/svg+xml', data: '<svg />' },
      });
      expect(responses[5]).toMatchObject({
        jsonrpc: '2.0',
        id: 6,
        result: { direction: 'mermaid_to_excalidraw', applied: true },
      });
      expect(responses[6]).toMatchObject({
        jsonrpc: '2.0',
        id: 7,
        result: { online: true, source: 'all', query: 'aws', limit: 10 },
      });
      expect(responses[7]).toMatchObject({
        jsonrpc: '2.0',
        id: 8,
        result: { category: 'AWS', addedCount: 2, totalLibraryItems: 10 },
      });

      expect(handlers.read_whiteboard).toHaveBeenCalledTimes(1);
      expect(handlers.insert_whiteboard_stencil).toHaveBeenCalledTimes(1);
      expect(handlers.mutate_whiteboard_elements).toHaveBeenCalledTimes(1);
      expect(handlers.control_whiteboard_viewport).toHaveBeenCalledTimes(1);
      expect(handlers.export_whiteboard).toHaveBeenCalledTimes(1);
      expect(handlers.render_diagram).toHaveBeenCalledTimes(1);
      expect(handlers.browse_whiteboard_marketplace).toHaveBeenCalledTimes(1);
      expect(handlers.install_whiteboard_library).toHaveBeenCalledTimes(1);

      client.disconnect();
    });

    it('accepts omitted optional params for browse_whiteboard_marketplace', async () => {
      const handlers = createMockHandlers();
      const client = new McpLoopbackClient({ handlers });

      const reply = JSON.parse(
        (await client.dispatchMessage(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 'browse-empty',
            method: 'browse_whiteboard_marketplace',
          })
        ))!
      );

      expect(reply).toMatchObject({
        jsonrpc: '2.0',
        id: 'browse-empty',
        result: { online: true, source: 'all', limit: 20 },
      });
      expect(handlers.browse_whiteboard_marketplace).toHaveBeenCalledWith({});
    });

    it('supports excalidraw_to_mermaid direction in render_diagram and omits replies for notifications', async () => {
      const handlers = createMockHandlers();
      const client = new McpLoopbackClient({ handlers });

      const notifReply = await client.dispatchMessage(
        JSON.stringify({
          jsonrpc: '2.0',
          method: 'render_diagram',
          params: {
            direction: 'excalidraw_to_mermaid',
            elements: [{ id: 'a', type: 'rectangle' }],
          },
        })
      );
      expect(notifReply).toBeNull();
      expect(handlers.render_diagram).toHaveBeenCalledWith({
        direction: 'excalidraw_to_mermaid',
        elements: [{ id: 'a', type: 'rectangle' }],
      });
    });
  });

  describe('JSON-RPC and handler error handling', () => {
    it('returns -32700 on invalid JSON and -32600 on malformed request envelopes', async () => {
      const client = new McpLoopbackClient({ handlers: createMockHandlers() });

      const parseErr = JSON.parse((await client.dispatchMessage('{not valid json'))!);
      expect(parseErr).toMatchObject({
        jsonrpc: '2.0',
        id: null,
        error: { code: JSON_RPC_ERROR_CODES.PARSE_ERROR },
      });

      const arrayErr = JSON.parse((await client.dispatchMessage('[1,2,3]'))!);
      expect(arrayErr).toMatchObject({
        jsonrpc: '2.0',
        id: null,
        error: { code: JSON_RPC_ERROR_CODES.INVALID_REQUEST },
      });

      const wrongVersion = JSON.parse(
        (await client.dispatchMessage(JSON.stringify({ jsonrpc: '1.0', id: 7, method: 'read_whiteboard' })))!
      );
      expect(wrongVersion).toMatchObject({
        jsonrpc: '2.0',
        id: 7,
        error: { code: JSON_RPC_ERROR_CODES.INVALID_REQUEST },
      });

      const emptyMethod = JSON.parse(
        (await client.dispatchMessage(JSON.stringify({ jsonrpc: '2.0', id: 'req-1', method: '' })))!
      );
      expect(emptyMethod).toMatchObject({
        jsonrpc: '2.0',
        id: 'req-1',
        error: { code: JSON_RPC_ERROR_CODES.INVALID_REQUEST },
      });
    });

    it('returns -32601 for unknown methods', async () => {
      const client = new McpLoopbackClient({ handlers: createMockHandlers() });
      const res = JSON.parse(
        (await client.dispatchMessage(
          JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'delete_entire_disk', params: {} })
        ))!
      );
      expect(res).toMatchObject({
        jsonrpc: '2.0',
        id: 99,
        error: { code: JSON_RPC_ERROR_CODES.METHOD_NOT_FOUND },
      });
    });

    it('returns -32602 for invalid params across all 8 methods', async () => {
      const handlers = createMockHandlers();
      const client = new McpLoopbackClient({ handlers });

      const invalidCases = [
        { method: 'read_whiteboard', params: 'not-an-object' },
        { method: 'read_whiteboard', params: { includeFiles: 'yes' } },
        { method: 'insert_whiteboard_stencil', params: {} },
        { method: 'insert_whiteboard_stencil', params: { stencilId: 'box', scale: 0 } },
        { method: 'mutate_whiteboard_elements', params: { operations: [] } },
        { method: 'mutate_whiteboard_elements', params: { operations: [{ action: 'explode' }] } },
        { method: 'mutate_whiteboard_elements', params: { operations: [{ action: 'update', id: '1' }] } },
        { method: 'control_whiteboard_viewport', params: {} },
        { method: 'control_whiteboard_viewport', params: { zoom: -2 } },
        { method: 'export_whiteboard', params: { format: 'bmp' } },
        { method: 'render_diagram', params: {} },
        { method: 'render_diagram', params: { direction: 'mermaid_to_excalidraw', mermaid: '   ' } },
        { method: 'render_diagram', params: { direction: 'excalidraw_to_mermaid' } },
        { method: 'browse_whiteboard_marketplace', params: 'invalid' },
        { method: 'browse_whiteboard_marketplace', params: { query: 123 } },
        { method: 'browse_whiteboard_marketplace', params: { category: false } },
        { method: 'browse_whiteboard_marketplace', params: { source: 'remote' } },
        { method: 'browse_whiteboard_marketplace', params: { limit: 0 } },
        { method: 'browse_whiteboard_marketplace', params: { limit: 51 } },
        { method: 'browse_whiteboard_marketplace', params: { limit: 12.5 } },
        { method: 'install_whiteboard_library', params: {} },
        { method: 'install_whiteboard_library', params: { libraryUrl: '   ' } },
        { method: 'install_whiteboard_library', params: { libraryUrl: 42 } },
        {
          method: 'install_whiteboard_library',
          params: {
            libraryUrl: 'https://libraries.excalidraw.com/libraries/user/pack.excalidrawlib',
            category: 99,
          },
        },
      ];

      for (let i = 0; i < invalidCases.length; i++) {
        const res = JSON.parse(
          (await client.dispatchMessage(
            JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...invalidCases[i] })
          ))!
        );
        expect(res).toMatchObject({
          jsonrpc: '2.0',
          id: i + 1,
          error: { code: JSON_RPC_ERROR_CODES.INVALID_PARAMS },
        });
      }

      expect(handlers.read_whiteboard).not.toHaveBeenCalled();
      expect(handlers.insert_whiteboard_stencil).not.toHaveBeenCalled();
      expect(handlers.browse_whiteboard_marketplace).not.toHaveBeenCalled();
      expect(handlers.install_whiteboard_library).not.toHaveBeenCalled();
    });

    it('surfaces handler errors as MCP isError: true by default and JSON-RPC error when configured', async () => {
      const mcpClient = new McpLoopbackClient({
        handlers: createMockHandlers({
          read_whiteboard: vi.fn().mockRejectedValue(new Error('Whiteboard tab is closed')),
          export_whiteboard: vi.fn().mockRejectedValue(new McpRpcError(-32001, 'Export cancelled')),
        }),
      });

      const toolErrRes = JSON.parse(
        (await mcpClient.dispatchMessage(
          JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'read_whiteboard', params: {} })
        ))!
      );
      expect(toolErrRes).toEqual({
        jsonrpc: '2.0',
        id: 10,
        result: {
          isError: true,
          content: [{ type: 'text', text: 'Whiteboard tab is closed' }],
        },
      });

      const rpcErrRes = JSON.parse(
        (await mcpClient.dispatchMessage(
          JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'export_whiteboard', params: { format: 'png' } })
        ))!
      );
      expect(rpcErrRes).toEqual({
        jsonrpc: '2.0',
        id: 11,
        error: { code: -32001, message: 'Export cancelled' },
      });

      const jsonRpcClient = new McpLoopbackClient({
        handlerErrorMode: 'jsonrpc',
        handlers: createMockHandlers({
          read_whiteboard: vi.fn().mockRejectedValue(new Error('Unexpected failure')),
          insert_whiteboard_stencil: vi.fn().mockRejectedValue(new McpToolError('Stencil missing')),
        }),
      });

      const internalErrRes = JSON.parse(
        (await jsonRpcClient.dispatchMessage(
          JSON.stringify({ jsonrpc: '2.0', id: 12, method: 'read_whiteboard', params: {} })
        ))!
      );
      expect(internalErrRes).toEqual({
        jsonrpc: '2.0',
        id: 12,
        error: { code: JSON_RPC_ERROR_CODES.INTERNAL_ERROR, message: 'Unexpected failure' },
      });

      const domainErrRes = JSON.parse(
        (await jsonRpcClient.dispatchMessage(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 13,
            method: 'insert_whiteboard_stencil',
            params: { stencilId: 'missing' },
          })
        ))!
      );
      expect(domainErrRes).toEqual({
        jsonrpc: '2.0',
        id: 13,
        result: {
          isError: true,
          content: [{ type: 'text', text: 'Stencil missing' }],
        },
      });
    });
  });

  describe('disconnect() and timeout cleanup', () => {
    it('detaches socket handlers, closes socket, and prevents sending after disconnect()', async () => {
      let resolveRead!: (value: { elements: unknown[] }) => void;
      const slowRead = new Promise<{ elements: unknown[] }>((resolve) => {
        resolveRead = resolve;
      });
      const handlers = createMockHandlers({
        read_whiteboard: vi.fn(() => slowRead),
      });

      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers,
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      const connectPromise = client.connect({ token: 'e'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const ws = sockets[0];
      ws.simulateOpen();
      await connectPromise;

      // Start an in-flight async RPC call, then disconnect before it finishes
      ws.simulateMessage(JSON.stringify({ jsonrpc: '2.0', id: 55, method: 'read_whiteboard' }));

      client.disconnect();
      expect(client.getState()).toBe('disconnected');
      expect(client.isConnected()).toBe(false);
      expect(client.getConnectedUrl()).toBeNull();
      expect(ws.closeCalls).toEqual([{ code: 1000, reason: 'Client disconnected' }]);
      expect(ws.onopen).toBeNull();
      expect(ws.onmessage).toBeNull();
      expect(ws.onerror).toBeNull();
      expect(ws.onclose).toBeNull();

      // Completing the slow handler after disconnect must NOT write to the closed socket
      resolveRead({ elements: [] });
      await Promise.resolve();
      await Promise.resolve();
      expect(ws.sentMessages).toHaveLength(0);

      // disconnect() is idempotent
      expect(() => client.disconnect()).not.toThrow();
    });

    it('cleans up pending connect() on disconnect() and on connection timeout', async () => {
      vi.useFakeTimers();
      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        connectTimeoutMs: 500,
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      const p1 = client.connect({ token: 'f'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      client.disconnect();
      await expect(p1).rejects.toThrow(/disconnected/i);
      expect(client.getState()).toBe('disconnected');

      const p2 = client.connect({ token: 'f'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(2));
      const rejection = expect(p2).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(500);
      await rejection;
      expect(client.getState()).toBe('disconnected');
      expect(sockets[1].closeCalls).toHaveLength(1);
    });

    it('strips __proto__, constructor, and prototype keys from mutate_whiteboard_elements element/patch', async () => {
      let capturedParams: MutateWhiteboardElementsParams | undefined;
      const mutateSpy = vi.fn(async (params: MutateWhiteboardElementsParams) => {
        capturedParams = params;
        return { applied: 2, elementIds: ['r1'] };
      });
      const client = new McpLoopbackClient({
        handlers: createMockHandlers({ mutate_whiteboard_elements: mutateSpy }),
      });

      const payload =
        '{"jsonrpc":"2.0","id":99,"method":"mutate_whiteboard_elements","params":{"operations":[' +
        '{"action":"create","element":{"id":"r1","type":"rectangle","__proto__":{"polluted":true},"constructor":{"prototype":{"x":1}},"prototype":{"y":2},"nested":{"__proto__":{"z":3},"ok":1}}},' +
        '{"action":"update","id":"r1","patch":{"x":42,"__proto__":{"bad":true},"constructor":"bad","prototype":"bad"}}' +
        ']}}';

      const replyRaw = await client.dispatchMessage(payload);
      expect(replyRaw).not.toBeNull();
      const reply = JSON.parse(replyRaw!);
      expect(reply.result).toEqual({ applied: 2, elementIds: ['r1'] });

      expect(mutateSpy).toHaveBeenCalledTimes(1);
      expect(capturedParams).toBeDefined();
      const elem = capturedParams!.operations[0].element!;
      const patch = capturedParams!.operations[1].patch!;

      expect(Object.hasOwn(elem, '__proto__')).toBe(false);
      expect(Object.hasOwn(elem, 'constructor')).toBe(false);
      expect(Object.hasOwn(elem, 'prototype')).toBe(false);
      expect(Object.hasOwn(elem.nested as Record<string, unknown>, '__proto__')).toBe(false);
      expect((elem.nested as Record<string, unknown>).ok).toBe(1);
      expect(elem.id).toBe('r1');

      expect(Object.hasOwn(patch, '__proto__')).toBe(false);
      expect(Object.hasOwn(patch, 'constructor')).toBe(false);
      expect(Object.hasOwn(patch, 'prototype')).toBe(false);
      expect(patch.x).toBe(42);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it('strips __proto__, constructor, and prototype keys from nested arrays and non-mutate params', async () => {
      let capturedRenderParams: Record<string, unknown> | undefined;
      const renderSpy = vi.fn(async (params) => {
        capturedRenderParams = params as unknown as Record<string, unknown>;
        return { direction: 'excalidraw_to_mermaid' as const, mermaid: 'graph TD; A-->B;' };
      });
      const client = new McpLoopbackClient({
        handlers: createMockHandlers({ render_diagram: renderSpy }),
      });

      const payload =
        '{"jsonrpc":"2.0","id":100,"method":"render_diagram","params":{' +
        '"direction":"excalidraw_to_mermaid",' +
        '"__proto__":{"polluted":true},' +
        '"constructor":{"bad":1},' +
        '"elements":[{"id":"r1","type":"rectangle","points":[[0,0],[{"__proto__":{"x":1},"ok":2}]],"__proto__":{"elBad":1}}]' +
        '}}';

      const replyRaw = await client.dispatchMessage(payload);
      const reply = JSON.parse(replyRaw!);
      expect(reply.result).toEqual({
        direction: 'excalidraw_to_mermaid',
        mermaid: 'graph TD; A-->B;',
      });

      expect(capturedRenderParams).toBeDefined();
      expect(Object.hasOwn(capturedRenderParams!, '__proto__')).toBe(false);
      expect(Object.hasOwn(capturedRenderParams!, 'constructor')).toBe(false);
      const elems = capturedRenderParams!.elements as Array<Record<string, unknown>>;
      expect(Object.hasOwn(elems[0], '__proto__')).toBe(false);
      const nestedPt = (elems[0].points as unknown[][])[1][0] as Record<string, unknown>;
      expect(Object.hasOwn(nestedPt, '__proto__')).toBe(false);
      expect(nestedPt.ok).toBe(2);
    });
  });

  describe('Bridge config persistence, workspace/sync, sync_workspace, and auto-reconnect', () => {
    it('persists, reads, and clears bridge config in the tokens store while keeping DB version 1', async () => {
      const backing = new Map<string, unknown>();
      const mockDb = {
        get: vi.fn(async (_store: string, key: string) => backing.get(key)),
        put: vi.fn(async (_store: string, value: { id: string }) => {
          backing.set(value.id, value);
        }),
        delete: vi.fn(async (_store: string, key: string) => {
          backing.delete(key);
        }),
      };
      setTokenDBProviderForTesting(async () => mockDb as unknown as IDBPDatabase);

      expect(MCP_BRIDGE_DB_VERSION).toBe(1);

      const tokenHexUpper = 'AB'.repeat(32);
      const tokenRec = await setPairingToken(tokenHexUpper);
      expect(tokenRec.token).toBe('ab'.repeat(32));

      const saved = await saveBridgeConfig({
        port: 31777,
        token: tokenHexUpper,
        autoConnect: true,
        updatedAt: 1700000000000,
      });
      expect(saved).toEqual({
        port: 31777,
        token: 'ab'.repeat(32),
        autoConnect: true,
        updatedAt: 1700000000000,
      });
      expect(mockDb.put).toHaveBeenCalledWith(
        MCP_TOKEN_STORE_NAME,
        expect.objectContaining({
          id: MCP_BRIDGE_CONFIG_ID,
          port: 31777,
          token: 'ab'.repeat(32),
          autoConnect: true,
        })
      );

      const loaded = await getBridgeConfig();
      expect(loaded).toEqual(saved);

      await expect(setPairingToken('not-valid-hex')).rejects.toThrow(/64/);
      await expect(
        saveBridgeConfig({ port: 0, token: 'ab'.repeat(32), autoConnect: true })
      ).rejects.toThrow(/Invalid loopback bridge port/);
      await expect(
        saveBridgeConfig({ port: 31600, token: '', autoConnect: true })
      ).rejects.toThrow(/pairing token/i);

      await clearBridgeConfig();
      expect(await getBridgeConfig()).toBeNull();
    });

    it('handles server-to-client workspace/sync notifications without replying and strips forbidden keys', async () => {
      const receivedSnapshots: McpWorkspaceSyncPayload[] = [];
      const errors: Error[] = [];
      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
        onWorkspaceSync: (snapshot) => receivedSnapshots.push(snapshot),
        onError: (err) => errors.push(err),
      });

      const connectPromise = client.connect({ token: 'a'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const ws = sockets[0];
      ws.simulateOpen();
      await connectPromise;

      const rawNotification =
        '{"jsonrpc":"2.0","method":"workspace/sync","params":{' +
        '"seq":4,"reason":"tool_mutation","tool":"edit_buffer","action":"replace","summary":"Edited main.ts",' +
        '"timestampMs":1700000001234,"activeTabId":"tab-1","closedTabIds":["tab-0"],' +
        '"__proto__":{"polluted":true},' +
        '"tabs":[{"mcpTabId":"tab-1","name":"main.ts","language":"typescript","content":"console.log(1);",'+
        '"path":"/repo/main.ts","relativePath":"main.ts","dirty":true,"revision":2,"constructor":{"bad":1}}]' +
        '}}';

      ws.simulateMessage(rawNotification);
      await Promise.resolve();

      expect(ws.sentMessages).toHaveLength(0);
      expect(receivedSnapshots).toHaveLength(1);
      expect(receivedSnapshots[0]).toMatchObject({
        seq: 4,
        reason: 'tool_mutation',
        tool: 'edit_buffer',
        action: 'replace',
        summary: 'Edited main.ts',
        activeTabId: 'tab-1',
        closedTabIds: ['tab-0'],
      });
      expect(Object.hasOwn(receivedSnapshots[0] as unknown as Record<string, unknown>, '__proto__')).toBe(false);
      expect(Object.hasOwn(receivedSnapshots[0].tabs[0] as unknown as Record<string, unknown>, 'constructor')).toBe(false);

      // Invalid notification still never sends a JSON-RPC reply
      ws.simulateMessage(JSON.stringify({ jsonrpc: '2.0', method: 'workspace/sync', params: { seq: -1, tabs: [] } }));
      await Promise.resolve();
      expect(ws.sentMessages).toHaveLength(0);
      expect(errors).toHaveLength(1);

      client.disconnect();
    });

    it('sends sync_workspace request via requestWorkspaceSync() and resolves on matching JSON-RPC response', async () => {
      vi.useFakeTimers();
      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      await expect(client.requestWorkspaceSync()).rejects.toThrow(/disconnected/i);

      const connectPromise = client.connect({ token: 'b'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      const ws = sockets[0];
      ws.simulateOpen();
      await connectPromise;

      const syncPromise = client.requestWorkspaceSync(1000);
      expect(ws.sentMessages).toHaveLength(1);
      const sent = JSON.parse(ws.sentMessages[0]);
      expect(sent).toEqual({
        jsonrpc: '2.0',
        id: 'sync-1',
        method: 'sync_workspace',
        params: {},
      });

      ws.simulateMessage(
        JSON.stringify({
          jsonrpc: '2.0',
          id: 'sync-1',
          result: {
            seq: 9,
            reason: 'resync',
            tool: null,
            action: null,
            summary: null,
            timestampMs: 1700000009999,
            activeTabId: 'tab-2',
            closedTabIds: [],
            tabs: [
              {
                mcpTabId: 'tab-2',
                name: 'arch.excalidraw',
                language: 'excalidraw',
                content: '{"elements":[],"appState":{},"files":{}}',
                path: null,
                relativePath: 'arch.excalidraw',
                dirty: false,
                revision: 1,
              },
            ],
          },
        })
      );

      const snapshot = await syncPromise;
      expect(snapshot.seq).toBe(9);
      expect(snapshot.tabs[0].mcpTabId).toBe('tab-2');
      // Must NOT echo a reply to the response frame
      expect(ws.sentMessages).toHaveLength(1);

      // Timeout case
      const timedOutPromise = client.requestWorkspaceSync(250);
      const timeoutAssertion = expect(timedOutPromise).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(250);
      await timeoutAssertion;

      client.disconnect();
    });

    it('auto-reconnects with bounded exponential backoff (1s->2s->4s->8s->15s) and cancels cleanly on disconnect()', async () => {
      vi.useFakeTimers();
      expect(RECONNECT_BACKOFF_MS).toEqual([1000, 2000, 4000, 8000, 15000]);

      const sockets: MockWebSocket[] = [];
      const client = new McpLoopbackClient({
        handlers: createMockHandlers(),
        autoReconnect: true,
        webSocketFactory: (url) => {
          const ws = new MockWebSocket(url);
          sockets.push(ws);
          return ws;
        },
      });

      const p1 = client.connect({ token: 'c'.repeat(64) });
      await vi.waitFor(() => expect(sockets).toHaveLength(1));
      sockets[0].simulateOpen();
      await p1;
      expect(client.isConnected()).toBe(true);

      // Unexpected close triggers 1s backoff
      sockets[0].simulateClose(1006, 'server restarted');
      expect(client.getState()).toBe('disconnected');

      await vi.advanceTimersByTimeAsync(999);
      expect(sockets).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(sockets).toHaveLength(2));

      // Fail attempt 1 -> next backoff 2s
      sockets[1].simulateClose(1006, 'still down');
      await vi.advanceTimersByTimeAsync(1999);
      expect(sockets).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(sockets).toHaveLength(3));

      // Fail attempt 2 -> next backoff 4s
      sockets[2].simulateClose(1006, 'still down');
      await vi.advanceTimersByTimeAsync(3999);
      expect(sockets).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(sockets).toHaveLength(4));

      // Fail attempt 3 -> next backoff 8s
      sockets[3].simulateClose(1006, 'still down');
      await vi.advanceTimersByTimeAsync(7999);
      expect(sockets).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(sockets).toHaveLength(5));

      // Fail attempt 4 -> next backoff 15s (capped)
      sockets[4].simulateClose(1006, 'still down');
      await vi.advanceTimersByTimeAsync(14999);
      expect(sockets).toHaveLength(5);
      await vi.advanceTimersByTimeAsync(1);
      await vi.waitFor(() => expect(sockets).toHaveLength(6));

      // Succeed on socket 5 -> resets attempt counter
      sockets[5].simulateOpen();
      expect(client.isConnected()).toBe(true);

      // Drop again -> resets back to 1s, then disconnect() cancels timer cleanly
      sockets[5].simulateClose(1006, 'drop again');
      client.disconnect();
      await vi.advanceTimersByTimeAsync(30000);
      expect(sockets).toHaveLength(6);
      expect(client.getState()).toBe('disconnected');
    });
  });
});
