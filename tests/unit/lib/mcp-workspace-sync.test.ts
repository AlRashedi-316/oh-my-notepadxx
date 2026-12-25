import { describe, expect, it } from 'vitest';
import { fnv1a, isDirty } from '@/lib/hash';
import {
  parseMcpExcalidrawScene,
  reconcileMcpWorkspaceSync,
  type McpWorkspaceSyncPayload,
  type SyncableTab,
} from '@/lib/mcp-workspace-sync';

function makePayload(overrides: Partial<McpWorkspaceSyncPayload> = {}): McpWorkspaceSyncPayload {
  return {
    seq: 1,
    reason: 'connect',
    tool: null,
    action: null,
    summary: null,
    timestampMs: 1700000000000,
    activeTabId: null,
    closedTabIds: [],
    tabs: [],
    ...overrides,
  };
}

describe('mcp-workspace-sync', () => {
  describe('reconcileMcpWorkspaceSync', () => {
    it('never modifies or closes non-MCP user tabs and preserves persisted synced tabs on empty MCP restart', () => {
      const currentTabs: SyncableTab[] = [
        {
          id: 1,
          name: 'Untitled-1',
          content: 'user scratch notes',
          language: 'plaintext',
          savedContentHash: fnv1a(''),
          savedContent: '',
        },
        {
          id: 2,
          mcpTabId: 'old-mcp-1',
          name: 'persisted.md',
          content: '# Persisted',
          language: 'markdown',
          relativePath: 'persisted.md',
          savedContentHash: fnv1a('# Persisted'),
          savedContent: '# Persisted',
        },
      ];

      // Simulate MCP server restart with 0 open tabs and even a coincidental numeric id in closedTabIds
      const result = reconcileMcpWorkspaceSync(
        currentTabs,
        makePayload({
          seq: 1,
          reason: 'connect',
          tabs: [],
          closedTabIds: ['1'],
        })
      );

      expect(result.nextTabs).toHaveLength(2);
      expect(result.nextTabs[0]).toEqual(currentTabs[0]);
      expect(result.nextTabs[1]).toEqual(currentTabs[1]);
      expect(result.removedTabIds).toEqual([]);
      expect(result.activityEntry).toBeNull();
    });

    it('upserts tabs by mcpTabId and falls back to relativePath while mapping excalidraw language to json', () => {
      const currentTabs: SyncableTab[] = [
        {
          id: 10,
          name: 'notes.txt',
          content: 'private note',
          language: 'plaintext',
        },
        {
          id: 20,
          mcpTabId: 'legacy-mcp-id',
          name: 'diagram.excalidraw',
          content: '{"elements":[]}',
          language: 'json',
          relativePath: 'diagrams/architecture.excalidraw',
          savedContentHash: fnv1a('{"elements":[]}'),
          savedContent: '{"elements":[]}',
        },
      ];

      const updatedSceneJson = JSON.stringify({
        elements: [{ id: 'box-1', type: 'rectangle', x: 10, y: 20, width: 100, height: 60 }],
        appState: { viewBackgroundColor: '#ffffff' },
        files: {},
      });

      const result = reconcileMcpWorkspaceSync(
        currentTabs,
        makePayload({
          seq: 5,
          reason: 'tool_mutation',
          tool: 'create_excalidraw_scene',
          action: 'create',
          summary: 'Created architecture diagram',
          activeTabId: 'new-mcp-excal',
          tabs: [
            {
              mcpTabId: 'new-mcp-excal',
              name: 'architecture.excalidraw',
              language: 'excalidraw',
              content: updatedSceneJson,
              path: '/repo/diagrams/architecture.excalidraw',
              relativePath: 'diagrams/architecture.excalidraw',
              dirty: false,
              revision: 2,
            },
            {
              mcpTabId: 'mcp-ts-1',
              name: 'server.ts',
              language: 'ts',
              content: 'export const ok = true;\n',
              path: '/repo/server.ts',
              relativePath: 'server.ts',
              dirty: true,
              revision: 1,
            },
          ],
        })
      );

      expect(result.nextTabs).toHaveLength(3);
      // User tab untouched
      expect(result.nextTabs[0]).toEqual(currentTabs[0]);

      // Matched via relativePath fallback, re-bound to new mcpTabId, language mapped to 'json', .excalidraw name preserved
      const syncedExcal = result.nextTabs[1];
      expect(syncedExcal.id).toBe(20);
      expect(syncedExcal.mcpTabId).toBe('new-mcp-excal');
      expect(syncedExcal.name).toBe('architecture.excalidraw');
      expect(syncedExcal.language).toBe('json');
      expect(syncedExcal.content).toBe(updatedSceneJson);
      expect(syncedExcal.savedContent).toBe(updatedSceneJson);
      expect(syncedExcal.savedContentHash).toBe(fnv1a(updatedSceneJson));
      expect(isDirty(syncedExcal.content, syncedExcal.savedContentHash)).toBe(false);

      // New dirty TS tab allocated ID 21
      const syncedTs = result.nextTabs[2];
      expect(syncedTs.id).toBe(21);
      expect(syncedTs.mcpTabId).toBe('mcp-ts-1');
      expect(syncedTs.language).toBe('typescript');
      expect(isDirty(syncedTs.content, syncedTs.savedContentHash)).toBe(true);

      expect(result.activeBrowserTabId).toBe(20);
      expect(result.updatedExcalidrawTabs.map((t) => t.id)).toEqual([20]);
      expect(result.updatedTextTabs.map((t) => t.id)).toEqual([21]);
      expect(result.activityEntry).toEqual({
        id: 'mcp-sync-5-1700000000000',
        seq: 5,
        reason: 'tool_mutation',
        tool: 'create_excalidraw_scene',
        action: 'create',
        summary: 'Created architecture diagram',
        timestampMs: 1700000000000,
      });
    });

    it('removes synced tabs only when listed in closedTabIds and supports custom allocateTabId', () => {
      const currentTabs: SyncableTab[] = [
        { id: 1, name: 'user.md', content: 'keep me', language: 'markdown' },
        { id: 2, mcpTabId: 'mcp-keep', name: 'keep.txt', content: 'keep', language: 'plaintext' },
        { id: 3, mcpTabId: 'mcp-close', name: 'close.txt', content: 'bye', language: 'plaintext' },
      ];

      let customSeq = 100;
      const result = reconcileMcpWorkspaceSync(
        currentTabs,
        makePayload({
          seq: 2,
          reason: 'tool_mutation',
          tool: 'close_tab',
          summary: 'Closed close.txt',
          closedTabIds: ['mcp-close'],
          tabs: [
            {
              mcpTabId: 'mcp-new',
              name: 'added.py',
              language: 'python',
              content: 'print(1)',
              path: null,
              relativePath: 'added.py',
              dirty: false,
              revision: 1,
            },
          ],
        }),
        {
          allocateTabId: () => ++customSeq,
        }
      );

      expect(result.removedTabIds).toEqual([3]);
      expect(result.nextTabs.map((t) => t.id)).toEqual([1, 2, 101]);
    });
  });

  describe('parseMcpExcalidrawScene', () => {
    it('normalizes elements with locked: false, finite coords, dropped deleted elements, and sanitized keys', () => {
      const raw = JSON.stringify({
        type: 'excalidraw',
        version: 2,
        elements: [
          {
            id: 'r1',
            type: 'rectangle',
            x: null,
            y: Number.POSITIVE_INFINITY,
            width: 120,
            height: 80,
            locked: true,
            isDeleted: false,
          },
          {
            id: 'deleted-1',
            type: 'ellipse',
            x: 10,
            y: 10,
            width: 50,
            height: 50,
            isDeleted: true,
          },
          {
            id: 'arr-1',
            type: 'arrow',
            x: 50,
            y: 50,
            width: 100,
            height: 0,
            points: [
              [0, 0],
              [100, null],
            ],
            locked: true,
          },
        ],
        appState: {
          viewBackgroundColor: '#fafafa',
          zoom: 0.85,
          scrollX: 12,
          scrollY: -24,
        },
        files: {
          img1: { id: 'img1', mimeType: 'image/png', dataURL: 'data:image/png;base64,AAA' },
        },
      });

      const scene = parseMcpExcalidrawScene(raw);
      expect(scene.elements).toHaveLength(2);

      const rect = scene.elements[0] as unknown as Record<string, unknown>;
      expect(rect.id).toBe('r1');
      expect(rect.locked).toBe(false);
      expect(rect.isDeleted).toBe(false);
      expect(Number.isFinite(rect.x)).toBe(true);
      expect(Number.isFinite(rect.y)).toBe(true);
      expect(Object.hasOwn(rect, 'containerId')).toBe(false);

      const arrow = scene.elements[1] as unknown as Record<string, unknown>;
      expect(arrow.locked).toBe(false);
      expect(arrow.points).toEqual([
        [0, 0],
        [100, 0],
      ]);

      expect(scene.appState).toMatchObject({
        viewBackgroundColor: '#fafafa',
        zoom: { value: 0.85 },
        scrollX: 12,
        scrollY: -24,
      });
      expect(Object.keys(scene.files)).toEqual(['img1']);
    });

    it('sanitizes element links, validates image dataURLs in files, and guards nesting depth', () => {
      const raw = JSON.stringify({
        elements: [
          {
            id: 'unsafe-link',
            type: 'rectangle',
            x: 0,
            y: 0,
            width: 40,
            height: 40,
            link: 'javascript:alert(1)',
          },
          {
            id: 'safe-link',
            type: 'rectangle',
            x: 50,
            y: 0,
            width: 40,
            height: 40,
            link: 'https://example.com',
          },
        ],
        appState: {},
        files: {
          goodPng: { id: 'goodPng', dataURL: 'data:image/png;base64,AAA' },
          badJs: { id: 'badJs', dataURL: 'javascript:alert(1)' },
          badHtml: { id: 'badHtml', dataURL: 'data:text/html,<script>alert(1)</script>' },
          badObj: 'not-an-object',
        },
      });
      const scene = parseMcpExcalidrawScene(raw);
      expect((scene.elements[0] as unknown as Record<string, unknown>).link).toBeNull();
      expect((scene.elements[1] as unknown as Record<string, unknown>).link).toBe('https://example.com');
      expect(Object.keys(scene.files)).toEqual(['goodPng']);

      let deep: Record<string, unknown> = { value: 1 };
      for (let i = 0; i < 70; i++) deep = { nested: deep };
      const deepScene = parseMcpExcalidrawScene(JSON.stringify({ elements: [], appState: deep }));
      expect(deepScene.elements).toEqual([]);
      expect(deepScene.files).toEqual({});
    });

    it('returns safe empty scene on invalid or empty input', () => {
      expect(parseMcpExcalidrawScene('')).toEqual({
        elements: [],
        appState: { viewBackgroundColor: '#ffffff' },
        files: {},
      });
      expect(parseMcpExcalidrawScene('{bad-json')).toEqual({
        elements: [],
        appState: { viewBackgroundColor: '#ffffff' },
        files: {},
      });
    });

    describe('theme consistency', () => {
      const sceneJson = (appState: Record<string, unknown>, strokeColor?: string) =>
        JSON.stringify({
          elements: [
            { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, ...(strokeColor ? { strokeColor } : {}) },
          ],
          appState,
          files: {},
        });

      it('never lets an incoming scene override the active app theme', () => {
        for (const theme of ['dark', 'light']) {
          const scene = parseMcpExcalidrawScene(sceneJson({ theme, viewBackgroundColor: '#ffffff' }));
          expect('theme' in scene.appState).toBe(false);
        }
      });

      it.each(['#1e1e1e', '#121212', '#18181b', '#09090b', '#000000', '#1E1E1E'])(
        'normalizes dark-scene canvas %s to light-space #ffffff',
        (bg) => {
          const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'dark', viewBackgroundColor: bg }));
          expect(scene.appState.viewBackgroundColor).toBe('#ffffff');
        }
      );

      it('leaves a dark-looking background untouched when the scene is not a dark scene', () => {
        const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'light', viewBackgroundColor: '#1e1e1e' }));
        expect(scene.appState.viewBackgroundColor).toBe('#1e1e1e');
      });

      it('preserves custom canvas backgrounds in dark scenes', () => {
        const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'dark', viewBackgroundColor: '#fafafa' }));
        expect(scene.appState.viewBackgroundColor).toBe('#fafafa');
      });

      it.each(['#d4d4d8', '#f4f4f5', '#e4e4e7'])('normalizes dark-mode light stroke %s to #1e1e1e', (stroke) => {
        const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'dark' }, stroke));
        expect((scene.elements[0] as { strokeColor: string }).strokeColor).toBe('#1e1e1e');
      });

      it('preserves intentional custom stroke colors in dark scenes', () => {
        for (const stroke of ['#1971c2', '#e03131']) {
          const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'dark' }, stroke));
          expect((scene.elements[0] as { strokeColor: string }).strokeColor).toBe(stroke);
        }
      });

      it('does not rewrite light strokes in scenes that are not dark', () => {
        const scene = parseMcpExcalidrawScene(sceneJson({ theme: 'light' }, '#d4d4d8'));
        expect((scene.elements[0] as { strokeColor: string }).strokeColor).toBe('#d4d4d8');
      });
    });
  });
});
