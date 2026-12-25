import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { IDBPDatabase } from 'idb';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import {
  saveWhiteboardScene,
  loadWhiteboardScene,
  deleteWhiteboardScene,
  clearAllWhiteboardScenes,
  getWhiteboardSceneId,
  resetDBPromiseForTesting,
  setDBProviderForTesting,
  type WhiteboardSceneRecord,
} from '@/lib/excalidraw-storage';

describe('excalidraw-storage: IndexedDB Scene Persistence & Fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetDBPromiseForTesting();
  });

  const createMockScene = (fileId: number, hash: string = 'hash-1'): WhiteboardSceneRecord => ({
    id: getWhiteboardSceneId(fileId),
    fileId,
    diagramHash: hash,
    elements: [
      { id: 'el-1', type: 'rectangle', x: 10, y: 20, width: 100, height: 60 },
    ] as unknown as ExcalidrawElement[],
    updatedAt: Date.now(),
  });

  it('saves and retrieves whiteboard scene by id (in-memory fallback when idb unavailable)', async () => {
    const scene = createMockScene(101, 'hash-abc');
    await saveWhiteboardScene(scene);

    const loaded = await loadWhiteboardScene(scene.id);
    expect(loaded).toBeDefined();
    expect(loaded?.id).toBe('file-101');
    expect(loaded?.fileId).toBe(101);
    expect(loaded?.diagramHash).toBe('hash-abc');
    expect(loaded?.elements).toHaveLength(1);
    expect(loaded?.elements[0].id).toBe('el-1');
  });

  it('updates existing scene when diagramHash or elements change', async () => {
    const scene1 = createMockScene(102, 'hash-v1');
    await saveWhiteboardScene(scene1);

    const updatedScene: WhiteboardSceneRecord = {
      ...scene1,
      diagramHash: 'hash-v2',
      elements: [
        { id: 'el-1', type: 'rectangle', x: 50, y: 80, width: 120, height: 70 },
        { id: 'el-2', type: 'ellipse', x: 200, y: 250, width: 80, height: 80 },
      ] as unknown as ExcalidrawElement[],
      updatedAt: Date.now() + 1000,
    };
    await saveWhiteboardScene(updatedScene);

    const loaded = await loadWhiteboardScene(scene1.id);
    expect(loaded?.diagramHash).toBe('hash-v2');
    expect(loaded?.elements).toHaveLength(2);
    expect(loaded?.elements[0].x).toBe(50);
  });

  it('deletes whiteboard scene by id', async () => {
    const scene = createMockScene(103, 'hash-del');
    await saveWhiteboardScene(scene);

    const loadedBefore = await loadWhiteboardScene(scene.id);
    expect(loadedBefore).not.toBeNull();

    await deleteWhiteboardScene(scene.id);

    const loadedAfter = await loadWhiteboardScene(scene.id);
    expect(loadedAfter).toBeNull();
  });

  it('clears all whiteboard scenes', async () => {
    await saveWhiteboardScene(createMockScene(201));
    await saveWhiteboardScene(createMockScene(202));

    await clearAllWhiteboardScenes();

    expect(await loadWhiteboardScene(getWhiteboardSceneId(201))).toBeNull();
    expect(await loadWhiteboardScene(getWhiteboardSceneId(202))).toBeNull();
  });

  it('falls back gracefully to in-memory store if IndexedDB throws during open or save', async () => {
    setDBProviderForTesting(() => Promise.reject(new Error('IndexedDB blocked in private mode')));

    const scene = createMockScene(303, 'hash-failover');
    await saveWhiteboardScene(scene);

    const loaded = await loadWhiteboardScene(scene.id);
    expect(loaded).toBeDefined();
    expect(loaded?.id).toBe('file-303');
    expect(loaded?.diagramHash).toBe('hash-failover');
  });

  it('falls back gracefully if IndexedDB throws during get/put operations', async () => {
    const mockDb = {
      put: vi.fn().mockRejectedValue(new Error('Transaction aborted')),
      get: vi.fn().mockRejectedValue(new Error('Transaction aborted')),
      delete: vi.fn().mockRejectedValue(new Error('Transaction aborted')),
      clear: vi.fn().mockRejectedValue(new Error('Transaction aborted')),
    };
    setDBProviderForTesting(() => Promise.resolve(mockDb as unknown as IDBPDatabase));

    const scene = createMockScene(404, 'hash-op-throw');
    // Save attempts IndexedDB put, fails, but memory store captures it
    await saveWhiteboardScene(scene);

    // Load attempts IndexedDB get, fails, but falls back to memory store
    const loaded = await loadWhiteboardScene(scene.id);
    expect(loaded).toBeDefined();
    expect(loaded?.diagramHash).toBe('hash-op-throw');
  });

  describe('Tab Close and Workspace Reset Scene Deletion', () => {
    it('deletes whiteboard scene on single tab closure via getWhiteboardSceneId(tabId)', async () => {
      const scene1 = createMockScene(10, 'hash-tab-1');
      const scene2 = createMockScene(20, 'hash-tab-2');
      const scene3 = createMockScene(30, 'hash-tab-3');

      await saveWhiteboardScene(scene1);
      await saveWhiteboardScene(scene2);
      await saveWhiteboardScene(scene3);

      // Verify all 3 scenes exist
      expect(await loadWhiteboardScene(getWhiteboardSceneId(10))).not.toBeNull();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(20))).not.toBeNull();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(30))).not.toBeNull();

      // Tab 20 is closed: executeCloseTabWithId calls deleteWhiteboardScene(getWhiteboardSceneId(20))
      await deleteWhiteboardScene(getWhiteboardSceneId(20));

      expect(await loadWhiteboardScene(getWhiteboardSceneId(10))).not.toBeNull();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(20))).toBeNull();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(30))).not.toBeNull();
    });

    it('deletes other tab scenes when closeOtherTabs is executed', async () => {
      const preserveId = 5;
      const otherIds = [6, 7, 8];

      await saveWhiteboardScene(createMockScene(preserveId, 'hash-keep'));
      for (const id of otherIds) {
        await saveWhiteboardScene(createMockScene(id, `hash-${id}`));
      }

      // Close all other tabs
      for (const id of otherIds) {
        await deleteWhiteboardScene(getWhiteboardSceneId(id));
      }

      expect(await loadWhiteboardScene(getWhiteboardSceneId(preserveId))).not.toBeNull();
      for (const id of otherIds) {
        expect(await loadWhiteboardScene(getWhiteboardSceneId(id))).toBeNull();
      }
    });

    it('clears all whiteboard scenes on workspace clear or full reset', async () => {
      for (const id of [101, 102, 103, 104]) {
        await saveWhiteboardScene(createMockScene(id, `hash-ws-${id}`));
      }

      await clearAllWhiteboardScenes();

      for (const id of [101, 102, 103, 104]) {
        expect(await loadWhiteboardScene(getWhiteboardSceneId(id))).toBeNull();
      }
    });

    it('tolerates IndexedDB errors during tab delete or clear without uncaught exceptions', async () => {
      const mockDb = {
        put: vi.fn().mockResolvedValue(undefined),
        get: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockRejectedValue(new Error('IndexedDB disk failure')),
        clear: vi.fn().mockRejectedValue(new Error('IndexedDB disk failure')),
      };
      setDBProviderForTesting(() => Promise.resolve(mockDb as unknown as IDBPDatabase));

      await saveWhiteboardScene(createMockScene(505, 'hash-del-fail'));
      expect(await loadWhiteboardScene(getWhiteboardSceneId(505))).not.toBeNull();

      // deleteWhiteboardScene should catch the error and remove from memory store
      await expect(deleteWhiteboardScene(getWhiteboardSceneId(505))).resolves.not.toThrow();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(505))).toBeNull();

      // clearAllWhiteboardScenes should catch the error and clear memory store
      await saveWhiteboardScene(createMockScene(506, 'hash-clear-fail'));
      await expect(clearAllWhiteboardScenes()).resolves.not.toThrow();
      expect(await loadWhiteboardScene(getWhiteboardSceneId(506))).toBeNull();
    });
  });
});
