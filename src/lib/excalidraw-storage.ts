/**
 * Oh My NotepadXX — Dedicated IndexedDB Scene Persistence for Excalidraw Whiteboard
 *
 * Persists visual canvas arrangements, moved nodes, and layout coordinates
 * independently from the Monaco source code buffer.
 * Operates on store 'excalidraw_scenes' inside IndexedDB 'notepadxx'.
 * Falls back to an in-memory Map store if IndexedDB is blocked or unavailable.
 */

import { openDB, type IDBPDatabase } from 'idb';
import { DB_NAME, DB_VERSION } from './workspace-persistence';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';

export const SCENE_STORE_NAME = 'excalidraw_scenes';

export interface WhiteboardSceneRecord {
  id: string; // e.g., `file-${fileId}`
  fileId: number;
  diagramHash: string; // FNV-1a hash of Mermaid source
  elements: readonly ExcalidrawElement[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
  updatedAt: number;
}

export function getWhiteboardSceneId(fileId: number): string {
  return `file-${fileId}`;
}

const memoryStore = new Map<string, WhiteboardSceneRecord>();

let dbPromise: Promise<IDBPDatabase | null> | null = null;
let customDBProvider: (() => Promise<IDBPDatabase | null>) | null = null;

export function setDBProviderForTesting(provider: (() => Promise<IDBPDatabase | null>) | null): void {
  customDBProvider = provider;
  dbPromise = null;
  memoryStore.clear();
}

export function resetDBPromiseForTesting(): void {
  customDBProvider = null;
  dbPromise = null;
  memoryStore.clear();
}

export async function getSceneDB(): Promise<IDBPDatabase | null> {
  if (customDBProvider) {
    return customDBProvider();
  }
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1 && !db.objectStoreNames.contains('files')) {
          db.createObjectStore('files', { keyPath: 'id' });
        }
        if (oldVersion < 2 && !db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        if (oldVersion < 3 && !db.objectStoreNames.contains(SCENE_STORE_NAME)) {
          const store = db.createObjectStore(SCENE_STORE_NAME, { keyPath: 'id' });
          store.createIndex('fileId', 'fileId', { unique: false });
        }
      },
    }).catch((err) => {
      console.warn('[excalidraw-storage] Failed to open IndexedDB, falling back to memory store:', err);
      return null;
    });
  }
  return dbPromise;
}

/**
 * Saves a whiteboard scene record to IndexedDB with memory-fallback.
 * Can be called with a complete WhiteboardSceneRecord or with (fileId, elements, appState).
 */
export async function saveWhiteboardScene(
  recordOrFileId: WhiteboardSceneRecord | number,
  elements?: readonly ExcalidrawElement[],
  appState?: Record<string, unknown>
): Promise<void> {
  const record: WhiteboardSceneRecord =
    typeof recordOrFileId === 'number'
      ? {
          id: getWhiteboardSceneId(recordOrFileId),
          fileId: recordOrFileId,
          diagramHash: '',
          elements: elements || [],
          appState: appState,
          updatedAt: Date.now(),
        }
      : recordOrFileId;

  memoryStore.set(record.id, record);
  try {
    const db = await getSceneDB();
    if (db) {
      await db.put(SCENE_STORE_NAME, record);
    }
  } catch (err) {
    console.warn('[excalidraw-storage] Error in saveWhiteboardScene, memory store preserved:', err);
  }
}

export function clearMemoryScenes(): void {
  memoryStore.clear();
}

/**
 * Loads a whiteboard scene record by id with memory-fallback.
 */
export async function loadWhiteboardScene(id: string): Promise<WhiteboardSceneRecord | null> {
  try {
    const db = await getSceneDB();
    if (db) {
      const record = await db.get(SCENE_STORE_NAME, id);
      if (record) {
        memoryStore.set(id, record);
        return record;
      }
    }
  } catch (err) {
    console.warn('[excalidraw-storage] Error in loadWhiteboardScene, trying memory store:', err);
  }
  return memoryStore.get(id) || null;
}

/**
 * Deletes a whiteboard scene record by id.
 */
export async function deleteWhiteboardScene(id: string): Promise<void> {
  memoryStore.delete(id);
  try {
    const db = await getSceneDB();
    if (db) {
      await db.delete(SCENE_STORE_NAME, id);
    }
  } catch (err) {
    console.warn('[excalidraw-storage] Error in deleteWhiteboardScene:', err);
  }
}

/**
 * Clears all whiteboard scenes from storage.
 */
export async function clearAllWhiteboardScenes(): Promise<void> {
  memoryStore.clear();
  try {
    const db = await getSceneDB();
    if (db) {
      await db.clear(SCENE_STORE_NAME);
    }
  } catch (err) {
    console.warn('[excalidraw-storage] Error in clearAllWhiteboardScenes:', err);
  }
}
