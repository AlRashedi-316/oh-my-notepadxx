import { openDB, type IDBPDatabase } from 'idb';
import { fnv1a } from './hash';
import { createInitialLayout, sanitizeLayout, type LayoutState } from './panes';

export const DB_NAME = 'notepadxx';
export const DB_VERSION = 3;
const REVISION_KEY = '__workspaceRevision';
export interface WorkspaceFile {
  id: number;
  name: string;
  content: string;
  language: string;
  savedContentHash?: string;
  savedContent?: string;
  relativePath?: string;
  workspaceId?: string;
  mcpTabId?: string;
}
export interface WorkspaceSetting { key: string; value: unknown; updatedAt: number }
export interface WorkspaceSnapshot {
  files: WorkspaceFile[];
  settings: WorkspaceSetting[];
  excalidraw_scenes?: unknown[];
  excalidraw_library?: unknown[];
  favorites?: unknown;
}

/** Compare small record metadata by identity/value; never encode large unchanged setting values. */
export function workspaceChanges(previous: WorkspaceSnapshot | null, next: WorkspaceSnapshot): WorkspaceSnapshot {
  const files = new Map(previous?.files.map((file) => [file.id, file]));
  const settings = new Map(previous?.settings.map((setting) => [setting.key, setting]));
  return {
    files: next.files.filter((file) => {
      const old = files.get(file.id);
      return !old || Object.keys(old).length !== Object.keys(file).length || Object.entries(file).some(([key, value]) => !Object.is((old as unknown as Record<string, unknown>)[key], value));
    }),
    settings: next.settings.filter((setting) => {
      const old = settings.get(setting.key);
      return !old || old.updatedAt !== setting.updatedAt || (setting.key === 'layout' ? JSON.stringify(old.value) !== JSON.stringify(setting.value) : !Object.is(old.value, setting.value));
    }),
  };
}
export type WorkspaceOperation = 'update' | 'restore';
export function acquireWorkspaceOperation(current: WorkspaceOperation | null, requested: WorkspaceOperation): WorkspaceOperation {
  if (current) throw new Error(`A workspace ${current} operation is already in progress.`);
  return requested;
}
export function releaseWorkspaceOperation(current: WorkspaceOperation | null, requester: WorkspaceOperation): WorkspaceOperation | null {
  return current === requester ? null : current;
}
export interface WorkspaceBackup {
  backup: { version: string; timestamp: number; appVersion: string; database: {
    name: string; version: number; stores: WorkspaceSnapshot;
  } };
}

/**
 * Requests persistent storage from the browser to prevent eviction under storage pressure.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      const isPersisted = await navigator.storage.persisted();
      if (!isPersisted) {
        return await navigator.storage.persist();
      }
      return isPersisted;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Returns current storage quota and usage estimates from the browser Storage API.
 */
export async function getStorageEstimate(): Promise<{ quota?: number; usage?: number; percentUsed?: number } | null> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const estimate = await navigator.storage.estimate();
      const quota = estimate.quota;
      const usage = estimate.usage;
      const percentUsed = quota && usage ? Math.round((usage / quota) * 100) : undefined;
      return { quota, usage, percentUsed };
    } catch {
      return null;
    }
  }
  return null;
}

export function openWorkspaceDB() {
  void requestPersistentStorage();
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1 && !db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (oldVersion < 2 && !db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      if (oldVersion < 3 && !db.objectStoreNames.contains('excalidraw_scenes')) {
        const sceneStore = db.createObjectStore('excalidraw_scenes', { keyPath: 'id' });
        sceneStore.createIndex('fileId', 'fileId', { unique: false });
      }
    },
  });
}

export function normalizeFile(file: WorkspaceFile): WorkspaceFile {
  return { ...file, savedContentHash: file.savedContentHash === undefined ? fnv1a(file.content) : file.savedContentHash.toLowerCase() };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a backup object.');
  return value as Record<string, unknown>;
}

function validateLayout(value: unknown) {
  const layout = record(value);
  const panes = record(layout.panes);
  if (typeof layout.split !== 'boolean' || !['horizontal', 'vertical'].includes(String(layout.direction)) || !['a', 'b'].includes(String(layout.focused))) throw new Error('Invalid layout setting.');
  if (!Array.isArray(layout.sizes) || layout.sizes.length !== 2 || !layout.sizes.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100)) throw new Error('Invalid pane sizes.');
  for (const id of layout.split ? ['a', 'b'] : ['a']) {
    const pane = record(panes[id]);
    if (!Number.isSafeInteger(pane.fileId) || typeof pane.wrap !== 'boolean' || (pane.role !== undefined && pane.role !== 'editor' && pane.role !== 'preview')) throw new Error('Invalid pane setting.');
  }
}

export function validateBackup(input: unknown): WorkspaceBackup {
  const root = record(input);
  const backup = record(root.backup);
  const database = record(backup.database);
  const stores = record(database.stores);
  if (backup.version !== '1.0' || database.name !== DB_NAME || !Number.isInteger(database.version) || Number(database.version) < 1 || Number(database.version) > DB_VERSION || typeof backup.appVersion !== 'string' || typeof backup.timestamp !== 'number' || !Number.isFinite(backup.timestamp)) throw new Error('Unsupported or malformed backup version.');
  if (!Array.isArray(stores.files) || !Array.isArray(stores.settings)) throw new Error('Backup stores must be arrays.');
  // Explicit bounds, never silently truncate notes.
  if (stores.files.length > 10000 || stores.settings.length > 10000) throw new Error('Backup exceeds the 10,000 records per store limit.');
  const ids = new Set<number>();
  let characters = 0;
  const files = stores.files.map((value) => {
    const file = record(value);
    if (!Number.isSafeInteger(file.id) || Number(file.id) <= 0 || ids.has(Number(file.id)) || typeof file.name !== 'string' || typeof file.content !== 'string' || typeof file.language !== 'string') throw new Error('Invalid or duplicate file record.');
    if (file.savedContentHash !== undefined && (typeof file.savedContentHash !== 'string' || !/^[0-9a-f]{8}$/i.test(file.savedContentHash))) throw new Error('Invalid saved content hash.');
    if (file.savedContent !== undefined && typeof file.savedContent !== 'string') throw new Error('Invalid saved content.');
    if (file.mcpTabId !== undefined && typeof file.mcpTabId !== 'string') throw new Error('Invalid MCP tab ID.');
    ids.add(Number(file.id));
    characters += file.content.length + (typeof file.savedContent === 'string' ? file.savedContent.length : 0);
    if (characters > 100 * 1024 * 1024) throw new Error('Backup exceeds the 100 Mi characters content limit.');
    return normalizeFile(structuredClone(file) as unknown as WorkspaceFile);
  });
  const keys = new Set<string>();
  const settings = stores.settings.map((value) => {
    const setting = record(value);
    if (typeof setting.key !== 'string' || !setting.key || keys.has(setting.key) || typeof setting.updatedAt !== 'number' || !Number.isFinite(setting.updatedAt) || !('value' in setting)) throw new Error('Invalid or duplicate setting record.');
    keys.add(setting.key);
    if (setting.key === 'theme' && (typeof setting.value !== 'string' || !['light', 'dark', 'system'].includes(setting.value))) throw new Error('Invalid theme setting.');
    if (setting.key === 'fontSize' && (typeof setting.value !== 'number' || !Number.isInteger(setting.value) || setting.value < 10 || setting.value > 32)) throw new Error('Invalid font size setting.');
    if (setting.key === 'quickSlashAction' && (typeof setting.value !== 'string' || !['search', 'commandBar', 'disabled'].includes(setting.value))) throw new Error('Invalid slash setting.');
    if (setting.key === 'layout') validateLayout(setting.value);
    return structuredClone(setting) as unknown as WorkspaceSetting;
  }).filter((setting) => setting.key !== REVISION_KEY);
  if (!files.length) files.push({ id: 1, name: 'Untitled-1', content: '', language: 'plaintext', savedContentHash: fnv1a('') });
  const layoutSetting = settings.find((setting) => setting.key === 'layout');
  const layout = sanitizeLayout(layoutSetting?.value, files);
  const preparedSettings = settings.filter((setting) => setting.key !== 'layout');
  preparedSettings.push({ key: 'layout', value: layout, updatedAt: Date.now() });

  let scenes: unknown[] | undefined = undefined;
  if ('excalidraw_scenes' in stores) {
    if (!Array.isArray(stores.excalidraw_scenes)) throw new Error('Backup excalidraw_scenes store must be an array.');
    if (stores.excalidraw_scenes.length > 10000) throw new Error('Backup exceeds the 10,000 records per store limit.');
    scenes = stores.excalidraw_scenes.map((s) => {
      if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('Invalid scene record in backup.');
      const scene = s as Record<string, unknown>;
      const validId = (typeof scene.id === 'string' && scene.id.length > 0) || (typeof scene.id === 'number' && Number.isSafeInteger(scene.id));
      const validFileId = typeof scene.fileId === 'number' && Number.isSafeInteger(scene.fileId);
      const validElements = Array.isArray(scene.elements);
      if (!validId || !validFileId || !validElements) throw new Error('Invalid scene record in backup.');
      return structuredClone(scene);
    });
  }

  let library: unknown[] | undefined = undefined;
  if ('excalidraw_library' in stores) {
    if (stores.excalidraw_library !== undefined && !Array.isArray(stores.excalidraw_library)) {
      throw new Error('Backup excalidraw_library store must be an array.');
    }
    if (Array.isArray(stores.excalidraw_library) && stores.excalidraw_library.length > 10000) {
      throw new Error('Backup exceeds the 10,000 records per store limit.');
    }
    if (Array.isArray(stores.excalidraw_library)) {
      library = stores.excalidraw_library.map((item) => structuredClone(item));
    }
  } else if ('excalidraw_library' in backup && Array.isArray(backup.excalidraw_library)) {
    library = backup.excalidraw_library.map((item) => structuredClone(item));
  } else if ('excalidraw_library' in root && Array.isArray(root.excalidraw_library)) {
    library = root.excalidraw_library.map((item) => structuredClone(item));
  }

  let favorites: unknown = undefined;
  if ('favorites' in stores && stores.favorites !== undefined) {
    favorites = structuredClone(stores.favorites);
  } else if ('favorites' in backup && backup.favorites !== undefined) {
    favorites = structuredClone(backup.favorites);
  } else if ('favorites' in root && root.favorites !== undefined) {
    favorites = structuredClone(root.favorites);
  }

  return makeBackup(
    {
      files,
      settings: preparedSettings,
      ...(scenes !== undefined ? { excalidraw_scenes: scenes } : {}),
      ...(library !== undefined ? { excalidraw_library: library } : {}),
      ...(favorites !== undefined ? { favorites } : {}),
    },
    backup.timestamp
  );
}

export function makeBackup(snapshot: WorkspaceSnapshot, timestamp = Date.now()): WorkspaceBackup {
  return { backup: { version: '1.0', timestamp, appVersion: '1.0.0', database: { name: DB_NAME, version: DB_VERSION, stores: structuredClone(snapshot) } } };
}

export function workspaceLayout(snapshot: WorkspaceSnapshot): LayoutState {
  return sanitizeLayout(snapshot.settings.find((s) => s.key === 'layout')?.value ?? createInitialLayout(snapshot.files[0]?.id), snapshot.files);
}

export async function readWorkspace(db: IDBPDatabase): Promise<{ snapshot: WorkspaceSnapshot; revision: number; migrated: boolean }> {
  const tx = db.transaction(['files', 'settings'], 'readonly');
  const done = tx.done;
  void done.catch(() => undefined);
  const [files, settings] = await Promise.all([tx.objectStore('files').getAll(), tx.objectStore('settings').getAll()]);
  await done;
  return { snapshot: { files: files.map(normalizeFile), settings: settings.filter((s) => s.key !== REVISION_KEY) }, revision: settings.find((s) => s.key === REVISION_KEY)?.value ?? 0, migrated: files.some((file) => file.savedContentHash === undefined || file.savedContentHash !== file.savedContentHash.toLowerCase()) };
}

export const SYNC_CHANNEL_NAME = 'notepadxx-workspace-sync';
const WINDOW_ID = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
let postChannel: BroadcastChannel | null = null;

/** Announce a committed workspace revision to other windows; never throws (best effort). */
export function broadcastRevisionUpdate(revision: number): void {
  try {
    if (typeof BroadcastChannel === 'undefined') return;
    postChannel ??= new BroadcastChannel(SYNC_CHANNEL_NAME);
    postChannel.postMessage({ type: 'workspace-revision-updated', revision, source: WINDOW_ID });
  } catch { /* Sync is advisory; the optimistic lock in writeWorkspace stays authoritative. */ }
}

/** Listen for revisions committed by OTHER windows. Returns an unsubscribe function. */
export function subscribeToRevisionUpdates(onUpdate: (revision: number) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; revision?: unknown; source?: unknown } | null;
    if (data?.type === 'workspace-revision-updated' && typeof data.revision === 'number' && data.source !== WINDOW_ID) onUpdate(data.revision);
  };
  return () => { channel.onmessage = null; channel.close(); };
}

/** A transaction-local revision check prevents another window's data being overwritten. */
export async function writeWorkspace(
  db: IDBPDatabase,
  snapshot: WorkspaceSnapshot,
  revision: number,
  deletedIds: number[] = [],
  replace = false,
  deletedSettingKeys: string[] = []
): Promise<number> {
  const hasScenes = db.objectStoreNames ? db.objectStoreNames.contains('excalidraw_scenes') : false;
  const storeNames = ['files', 'settings'];
  if (hasScenes) storeNames.push('excalidraw_scenes');
  const tx = db.transaction(storeNames, 'readwrite');
  // Attach immediately: abort and quota failures must never become unhandled rejections.
  const done = tx.done;
  void done.catch(() => undefined);
  const requests: Promise<unknown>[] = [];
  try {
    const settings = tx.objectStore('settings');
    const current = (await settings.get(REVISION_KEY))?.value ?? 0;
    if (current !== revision) throw new Error('Workspace changed in another window. Download or emergency-backup this window before reloading; writes and restore were refused.');
    if (!replace && !snapshot.files.length && !snapshot.settings.length && !deletedIds.length && !deletedSettingKeys.length && !snapshot.excalidraw_scenes?.length) {
      await done;
      return revision;
    }
    const files = tx.objectStore('files');
    if (replace) {
      requests.push(files.clear(), settings.clear());
      if (hasScenes) {
        const sceneStore = tx.objectStore('excalidraw_scenes');
        requests.push(sceneStore.clear());
        if (Array.isArray(snapshot.excalidraw_scenes)) {
          for (const scene of snapshot.excalidraw_scenes) {
            requests.push(sceneStore.put(scene));
          }
        }
      }
    } else {
      for (const id of deletedIds) requests.push(files.delete(id));
      for (const key of deletedSettingKeys) requests.push(settings.delete(key));
      if (hasScenes && Array.isArray(snapshot.excalidraw_scenes)) {
        const sceneStore = tx.objectStore('excalidraw_scenes');
        for (const scene of snapshot.excalidraw_scenes) {
          requests.push(sceneStore.put(scene));
        }
      }
    }
    for (const file of snapshot.files) requests.push(files.put(file));
    for (const setting of snapshot.settings) requests.push(settings.put(setting));
    requests.push(settings.put({ key: REVISION_KEY, value: revision + 1, updatedAt: Date.now() }));
    await Promise.all(requests);
    await done;
    broadcastRevisionUpdate(revision + 1);
    return revision + 1;
  } catch (error) {
    try { tx.abort(); } catch { /* Transaction may already have aborted. */ }
    await Promise.allSettled(requests);
    await done.catch(() => undefined);
    throw error;
  }
}

/** One recoverable queue; obsolete work is discarded before it can open a transaction. */
export class WorkspaceWrites {
  private tail: Promise<unknown> = Promise.resolve();
  generation = 0;
  pending = 0;
  error: unknown = null;
  enqueue<T>(write: () => Promise<T>, generation = this.generation): Promise<T | undefined> {
    this.pending++;
    const result = this.tail.then(async () => {
      if (generation !== this.generation) return undefined;
      try { const value = await write(); this.error = null; return value; }
      catch (error) { this.error = error; throw error; }
    });
    this.tail = result.catch(() => undefined).finally(() => { this.pending--; });
    return result;
  }
  invalidate() { this.generation++; }
  async drain() { await this.tail; }
}
