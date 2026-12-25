/**
 * Oh My NotepadXX — Dedicated Macro IndexedDB Storage Engine (Milestone 3).
 *
 * Provides persistent storage for keystroke and script macros in the dedicated
 * `notepadxx_macros` IndexedDB database (version 1) with indexes on name, type,
 * updatedAt, and createdAt. Includes offline/in-memory fallback when IndexedDB
 * is blocked or unavailable.
 */

import {
  type MacroAction,
  generateMacroId,
  isMacroAction,
  normalizeMacroActions,
  BLOCKED_ACTION_IDS,
} from './macro';

/* ========================================================================== */
/* 1. Database Constants & Configuration                                      */
/* ========================================================================== */

export const DB_NAME = 'notepadxx_macros';
export const DB_VERSION = 1;
export const OBJECT_STORE_NAME = 'macros';

export const INDEX_NAMES = {
  NAME: 'name',
  TYPE: 'type',
  UPDATED_AT: 'updatedAt',
  CREATED_AT: 'createdAt',
} as const;

/* ========================================================================== */
/* 2. MacroRecord Data Models                                                 */
/* ========================================================================== */

export interface BaseMacroRecord {
  id: string;
  name: string;
  description?: string;
  type: 'keystroke' | 'script';
  tags: string[];
  createdAt: number;
  updatedAt: number;
  shortcut?: string;
  hotkey?: string;
  repeatCount?: number;
  version?: number;
  actions?: MacroAction[];
  scriptCode?: string;
  scriptContent?: string;
}

export interface KeystrokeMacroRecord extends BaseMacroRecord {
  type: 'keystroke';
  actions: MacroAction[];
}

export interface ScriptMacroRecord extends BaseMacroRecord {
  type: 'script';
  scriptCode: string;
  scriptContent?: string;
}

export type MacroRecord = KeystrokeMacroRecord | ScriptMacroRecord;

export type SaveMacroInput = Omit<BaseMacroRecord, 'id' | 'createdAt' | 'updatedAt' | 'tags'> & {
  id?: string;
  tags?: string[];
  createdAt?: number;
  updatedAt?: number;
  actions?: MacroAction[];
  scriptCode?: string;
  scriptContent?: string;
};

/* ========================================================================== */
/* 3. In-Memory IndexedDB Fallback Implementation                             */
/* ========================================================================== */

/**
 * Minimal in-memory fallback implementation of IDBDatabase and IDBObjectStore
 * for environments where native IndexedDB is unavailable or blocked.
 */
class MemoryIndex {
  name: string;
  keyPath: string;
  private getRecords: () => MacroRecord[];

  constructor(
    name: string,
    keyPath: string,
    getRecords: () => MacroRecord[]
  ) {
    this.name = name;
    this.keyPath = keyPath;
    this.getRecords = getRecords;
  }

  getAll(query?: unknown): IDBRequest<MacroRecord[]> {
    const req = new MemoryRequest<MacroRecord[]>();
    queueMicrotask(() => {
      const records = this.getRecords();
      if (query === undefined) {
        req.__resolve(records.slice());
      } else {
        const filtered = records.filter((r) => {
          const val = (r as unknown as Record<string, unknown>)[this.keyPath];
          return val === query;
        });
        req.__resolve(filtered);
      }
    });
    return req as unknown as IDBRequest<MacroRecord[]>;
  }

  get(query: unknown): IDBRequest<MacroRecord | undefined> {
    const req = new MemoryRequest<MacroRecord | undefined>();
    queueMicrotask(() => {
      const records = this.getRecords();
      const match = records.find((r) => {
        const val = (r as unknown as Record<string, unknown>)[this.keyPath];
        return val === query;
      });
      req.__resolve(match);
    });
    return req as unknown as IDBRequest<MacroRecord | undefined>;
  }
}

class MemoryRequest<T = unknown> {
  result!: T;
  error: DOMException | null = null;
  readyState: 'pending' | 'done' = 'pending';
  onsuccess: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  __resolve(value: T): void {
    this.result = value;
    this.readyState = 'done';
    if (this.onsuccess) {
      this.onsuccess(new Event('success'));
    }
  }

  __reject(err: DOMException): void {
    this.error = err;
    this.readyState = 'done';
    if (this.onerror) {
      this.onerror(new Event('error'));
    }
  }
}

class MemoryObjectStore {
  name = OBJECT_STORE_NAME;
  keyPath = 'id';

  get indexNames(): DOMStringList {
    const names = Array.from(this.indexes.keys());
    const list: Record<string | number, unknown> = {
      contains: (name: string) => this.indexes.has(name),
      item: (i: number) => names[i] ?? null,
      length: names.length,
      [Symbol.iterator]: () => names[Symbol.iterator](),
    };
    names.forEach((name, idx) => {
      list[idx] = name;
    });
    return list as unknown as DOMStringList;
  }

  private indexes = new Map<string, MemoryIndex>();
  private storage: Map<string, MacroRecord>;

  constructor(storage: Map<string, MacroRecord>) {
    this.storage = storage;
    this.createIndex('name', 'name');
    this.createIndex('type', 'type');
    this.createIndex('updatedAt', 'updatedAt');
    this.createIndex('createdAt', 'createdAt');
  }

  createIndex(name: string, keyPath: string): MemoryIndex {
    const idx = new MemoryIndex(name, keyPath, () => Array.from(this.storage.values()));
    this.indexes.set(name, idx);
    return idx;
  }

  index(name: string): MemoryIndex {
    const idx = this.indexes.get(name);
    if (!idx) {
      throw new DOMException(`Index "${name}" does not exist`, 'NotFoundError');
    }
    return idx;
  }

  get(id: string): IDBRequest<MacroRecord | undefined> {
    const req = new MemoryRequest<MacroRecord | undefined>();
    queueMicrotask(() => {
      req.__resolve(this.storage.get(id));
    });
    return req as unknown as IDBRequest<MacroRecord | undefined>;
  }

  getAll(): IDBRequest<MacroRecord[]> {
    const req = new MemoryRequest<MacroRecord[]>();
    queueMicrotask(() => {
      req.__resolve(Array.from(this.storage.values()));
    });
    return req as unknown as IDBRequest<MacroRecord[]>;
  }

  put(record: MacroRecord): IDBRequest<string> {
    const req = new MemoryRequest<string>();
    queueMicrotask(() => {
      this.storage.set(record.id, structuredClone(record));
      req.__resolve(record.id);
    });
    return req as unknown as IDBRequest<string>;
  }

  delete(id: string): IDBRequest<undefined> {
    const req = new MemoryRequest<undefined>();
    queueMicrotask(() => {
      this.storage.delete(id);
      req.__resolve(undefined);
    });
    return req as unknown as IDBRequest<undefined>;
  }

  clear(): IDBRequest<undefined> {
    const req = new MemoryRequest<undefined>();
    queueMicrotask(() => {
      this.storage.clear();
      req.__resolve(undefined);
    });
    return req as unknown as IDBRequest<undefined>;
  }
}

class MemoryTransaction {
  db: MemoryDatabase;
  mode: IDBTransactionMode;
  error: DOMException | null = null;
  oncomplete: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onabort: ((ev: Event) => void) | null = null;

  constructor(db: MemoryDatabase, mode: IDBTransactionMode) {
    this.db = db;
    this.mode = mode;
    queueMicrotask(() => {
      queueMicrotask(() => {
        if (this.error && this.onerror) {
          this.onerror(new Event('error'));
        } else if (this.oncomplete) {
          this.oncomplete(new Event('complete'));
        }
      });
    });
  }

  objectStore(name: string): MemoryObjectStore {
    void name;
    return this.db.storeInstance;
  }

  abort(): void {
    if (this.onabort) {
      this.onabort(new Event('abort'));
    }
  }

  commit(): void {}
}

class MemoryDatabase {
  name = DB_NAME;
  version = DB_VERSION;
  storeInstance: MemoryObjectStore;

  objectStoreNames = {
    contains: (name: string) => name === OBJECT_STORE_NAME,
    item: (i: number) => (i === 0 ? OBJECT_STORE_NAME : null),
    length: 1,
    [Symbol.iterator]: function* () {
      yield OBJECT_STORE_NAME;
    },
  } as unknown as DOMStringList;

  constructor(storage: Map<string, MacroRecord>) {
    this.storeInstance = new MemoryObjectStore(storage);
  }

  transaction(_storeNames: string | string[], mode: IDBTransactionMode = 'readonly'): IDBTransaction {
    return new MemoryTransaction(this, mode) as unknown as IDBTransaction;
  }

  close(): void {}
}

/* Global in-memory storage fallback singleton */
const fallbackMemoryStorage = new Map<string, MacroRecord>();
let activeMemoryDatabase: MemoryDatabase | null = null;

/* ========================================================================== */
/* 4. Normalization & Validation Helpers                                      */
/* ========================================================================== */

export function cleanMacroAction(act: MacroAction): MacroAction {
  const cleaned: Record<string, unknown> = { type: act.type };
  for (const [key, value] of Object.entries(act)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned as unknown as MacroAction;
}

export function normalizeStoredMacro(raw: unknown): MacroRecord {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Stored macro must be a non-null object.');
  }
  const item = raw as Record<string, unknown>;

  const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateMacroId();
  const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Untitled Macro';
  const description = typeof item.description === 'string' ? item.description.trim().slice(0, 500) : undefined;
  const type = item.type === 'script' ? 'script' : 'keystroke';

  const tags: string[] = [];
  if (Array.isArray(item.tags)) {
    for (const tag of item.tags) {
      if (typeof tag === 'string' && tag.trim()) {
        tags.push(tag.trim().toLowerCase());
      }
    }
  }

  const shortcut = typeof item.shortcut === 'string' && item.shortcut.trim() ? item.shortcut.trim() : undefined;
  const hotkey = typeof item.hotkey === 'string' && item.hotkey.trim() ? item.hotkey.trim() : shortcut;
  const repeatCount =
    typeof item.repeatCount === 'number' && Number.isInteger(item.repeatCount) && item.repeatCount >= 1
      ? Math.min(item.repeatCount, 10000)
      : 1;

  const now = Date.now();
  const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now;
  const updatedAt = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : now;
  const version = typeof item.version === 'number' ? item.version : 1;

  if (type === 'script') {
    const scriptCode =
      typeof item.scriptCode === 'string'
        ? item.scriptCode
        : typeof item.scriptContent === 'string'
          ? item.scriptContent
          : '';
    return {
      id,
      name,
      description,
      type: 'script',
      tags: Array.from(new Set(tags)),
      createdAt,
      updatedAt,
      shortcut: shortcut ?? hotkey,
      hotkey: hotkey ?? shortcut,
      repeatCount,
      version,
      scriptCode,
      scriptContent: scriptCode,
    };
  }

  const actions = Array.isArray(item.actions)
    ? (item.actions as MacroAction[])
        .filter(isMacroAction)
        .filter((a) => a.type !== 'action' || !BLOCKED_ACTION_IDS.has(a.id))
    : [];
  return {
    id,
    name,
    description,
    type: 'keystroke',
    tags: Array.from(new Set(tags)),
    createdAt,
    updatedAt,
    shortcut: shortcut ?? hotkey,
    hotkey: hotkey ?? shortcut,
    repeatCount,
    version,
    actions: normalizeMacroActions(actions).map(cleanMacroAction),
  };
}

export const normalizeMacroRecord = normalizeStoredMacro;

/* ========================================================================== */
/* 5. Database Connection Factory                                             */
/* ========================================================================== */

/**
 * Initializes the dedicated `notepadxx_macros` IndexedDB database (version 1).
 * Creates the `macros` object store with keyPath `id` and indexes on `name`,
 * `type`, `updatedAt`, and `createdAt`.
 *
 * If native IndexedDB is unavailable, unconfigured, or blocked (e.g. In Node.js
 * or private browsing), falls back gracefully to a fully compliant in-memory
 * IDBDatabase implementation.
 */
export async function initMacroDatabase(): Promise<IDBDatabase> {
  // Check if browser IndexedDB is supported
  const hasIndexedDB =
    typeof indexedDB !== 'undefined' &&
    indexedDB !== null &&
    typeof indexedDB.open === 'function';

  if (!hasIndexedDB) {
    if (!activeMemoryDatabase) {
      activeMemoryDatabase = new MemoryDatabase(fallbackMemoryStorage);
    }
    return activeMemoryDatabase as unknown as IDBDatabase;
  }

  return new Promise<IDBDatabase>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OBJECT_STORE_NAME)) {
          const store = db.createObjectStore(OBJECT_STORE_NAME, { keyPath: 'id' });
          store.createIndex(INDEX_NAMES.NAME, 'name', { unique: false });
          store.createIndex(INDEX_NAMES.TYPE, 'type', { unique: false });
          store.createIndex(INDEX_NAMES.UPDATED_AT, 'updatedAt', { unique: false });
          store.createIndex(INDEX_NAMES.CREATED_AT, 'createdAt', { unique: false });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        // Fallback to in-memory on open errors (e.g. Quota/security restrictions)
        if (!activeMemoryDatabase) {
          activeMemoryDatabase = new MemoryDatabase(fallbackMemoryStorage);
        }
        resolve(activeMemoryDatabase as unknown as IDBDatabase);
      };

      request.onblocked = () => {
        if (!activeMemoryDatabase) {
          activeMemoryDatabase = new MemoryDatabase(fallbackMemoryStorage);
        }
        resolve(activeMemoryDatabase as unknown as IDBDatabase);
      };
    } catch {
      if (!activeMemoryDatabase) {
        activeMemoryDatabase = new MemoryDatabase(fallbackMemoryStorage);
      }
      resolve(activeMemoryDatabase as unknown as IDBDatabase);
    }
  });
}

function promisifyRequest<T>(req: IDBRequest<T>, tx?: IDBTransaction): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let result: T;
    let reqCompleted = false;
    let txCompleted = !tx;

    const checkComplete = () => {
      if (reqCompleted && txCompleted) {
        resolve(result);
      }
    };

    req.onsuccess = () => {
      result = req.result;
      reqCompleted = true;
      checkComplete();
    };

    req.onerror = () => {
      reject(req.error || new Error('IndexedDB request failed.'));
    };

    if (tx) {
      tx.oncomplete = () => {
        txCompleted = true;
        checkComplete();
      };
      tx.onerror = () => {
        reject(tx.error || req.error || new Error('IndexedDB transaction failed.'));
      };
      tx.onabort = () => {
        reject(tx.error || req.error || new Error('IndexedDB transaction aborted.'));
      };
    }
  });
}

/* ========================================================================== */
/* 6. CRUD Operations & Public API                                            */
/* ========================================================================== */

/**
 * Retrieves all stored macros.
 */
export async function getAllMacros(): Promise<MacroRecord[]> {
  const db = await initMacroDatabase();
  const tx = db.transaction([OBJECT_STORE_NAME], 'readonly');
  const store = tx.objectStore(OBJECT_STORE_NAME);
  const rawRecords = await promisifyRequest<MacroRecord[]>(store.getAll());
  return (rawRecords || []).map(normalizeStoredMacro);
}

/**
 * Retrieves a macro by its unique ID, or returns undefined if not found.
 */
export async function getMacroById(id: string): Promise<MacroRecord | undefined> {
  if (!id || typeof id !== 'string') return undefined;
  const db = await initMacroDatabase();
  const tx = db.transaction([OBJECT_STORE_NAME], 'readonly');
  const store = tx.objectStore(OBJECT_STORE_NAME);
  const raw = await promisifyRequest<MacroRecord | undefined>(store.get(id));
  return raw ? normalizeStoredMacro(raw) : undefined;
}

/**
 * Saves a macro record. Generates a new unique ID if omitted, updates `updatedAt`
 * timestamp, preserves `createdAt` if existing, and normalizes tags and shortcuts.
 */
export async function saveMacro(macro: SaveMacroInput): Promise<MacroRecord> {
  const existing = macro.id ? await getMacroById(macro.id) : undefined;
  const now = Date.now();

  const id = macro.id && macro.id.trim() ? macro.id.trim() : generateMacroId();
  const name = macro.name.trim();
  if (!name) {
    throw new Error('Macro "name" must be a non-empty string.');
  }

  const createdAt = macro.createdAt ?? existing?.createdAt ?? now;
  let updatedAt = macro.updatedAt;
  if (!updatedAt || (existing && updatedAt === existing.updatedAt)) {
    updatedAt = Math.max(now, (existing?.updatedAt ?? 0) + 1);
  }

  const rawRecord = {
    ...macro,
    id,
    name,
    createdAt,
    updatedAt,
  };

  const normalized = normalizeStoredMacro(rawRecord);

  const db = await initMacroDatabase();
  const tx = db.transaction([OBJECT_STORE_NAME], 'readwrite');
  const store = tx.objectStore(OBJECT_STORE_NAME);
  await promisifyRequest(store.put(normalized as unknown as MacroRecord), tx);

  return normalized;
}

/**
 * Deletes a macro by ID.
 */
export async function deleteMacro(id: string): Promise<void> {
  if (!id || typeof id !== 'string') return;
  const db = await initMacroDatabase();
  const tx = db.transaction([OBJECT_STORE_NAME], 'readwrite');
  const store = tx.objectStore(OBJECT_STORE_NAME);
  await promisifyRequest(store.delete(id), tx);
}

/**
 * Duplicates an existing macro under a new unique ID with an optional new name.
 */
export async function duplicateMacro(id: string, newName?: string): Promise<MacroRecord> {
  const existing = await getMacroById(id);
  if (!existing) {
    throw new Error(`Macro with ID "${id}" does not exist.`);
  }

  const duplicateName = newName?.trim() ? newName.trim() : `${existing.name} (Copy)`;
  const now = Date.now();

  const duplicatePayload: SaveMacroInput = {
    ...existing,
    id: generateMacroId(),
    name: duplicateName,
    createdAt: now,
    updatedAt: now,
  };

  return await saveMacro(duplicatePayload);
}

/**
 * Searches macros by free text query and/or tag.
 * Query matches against macro name, description, and tags (case-insensitive).
 */
export async function searchMacros(query?: string, tag?: string): Promise<MacroRecord[]> {
  const all = await getAllMacros();
  const trimmedQuery = query?.trim().toLowerCase();
  const trimmedTag = tag?.trim().toLowerCase();

  if (!trimmedQuery && !trimmedTag) {
    return all;
  }

  return all.filter((macro) => {
    if (trimmedTag) {
      const hasTag = macro.tags.some((t) => t.toLowerCase() === trimmedTag);
      if (!hasTag) return false;
    }

    if (trimmedQuery) {
      const matchName = macro.name.toLowerCase().includes(trimmedQuery);
      const matchDesc = macro.description ? macro.description.toLowerCase().includes(trimmedQuery) : false;
      const matchTag = macro.tags.some((t) => t.toLowerCase().includes(trimmedQuery));
      if (!matchName && !matchDesc && !matchTag) return false;
    }

    return true;
  });
}

/**
 * Built-in starter macro templates stored directly in IndexedDB without network requests.
 */
export const BUILTIN_STARTER_MACROS: readonly SaveMacroInput[] = [
  {
    name: 'Trim Trailing Whitespace',
    description: 'Removes trailing whitespace from all lines in the document.',
    type: 'script',
    tags: ['formatting', 'clean'],
    scriptCode: 'buffer.trimLines({ leading: false, trailing: true });',
  },
  {
    name: 'Format JSON Document',
    description: 'Parses and pretty-prints JSON with 2-space indentation.',
    type: 'script',
    tags: ['json', 'formatting'],
    scriptCode: 'buffer.formatJson({ indent: 2 });',
  },
  {
    name: 'Uppercase Selection',
    description: 'Converts selected text or entire document to uppercase.',
    type: 'script',
    tags: ['text', 'case'],
    scriptCode: "buffer.transformCase('upper');",
  },
  {
    name: 'Lowercase Selection',
    description: 'Converts selected text or entire document to lowercase.',
    type: 'script',
    tags: ['text', 'case'],
    scriptCode: "buffer.transformCase('lower');",
  },
  {
    name: 'Sort Lines Alphabetically',
    description: 'Sorts lines in ascending alphabetical order.',
    type: 'script',
    tags: ['text', 'sort'],
    scriptCode: 'buffer.sortLines();',
  },
] as const;

/**
 * Ensures starter macro templates are populated in IndexedDB if the store is empty.
 * Executes 100% locally with zero network egress.
 */
export async function ensureStarterMacros(): Promise<MacroRecord[]> {
  const existing = await getAllMacros();
  if (existing.length > 0) return existing;
  const created: MacroRecord[] = [];
  for (const template of BUILTIN_STARTER_MACROS) {
    const saved = await saveMacro(template);
    created.push(saved);
  }
  return created;
}

/**
 * Clears all records in the macros store (for test resets and cleanup).
 */
export async function clearMacroDatabase(): Promise<void> {
  fallbackMemoryStorage.clear();
  const db = await initMacroDatabase();
  const tx = db.transaction([OBJECT_STORE_NAME], 'readwrite');
  const store = tx.objectStore(OBJECT_STORE_NAME);
  await promisifyRequest(store.clear(), tx);
}

/* ========================================================================== */
/* 7. Namespace Export                                                        */
/* ========================================================================== */

export const macroStorage = {
  DB_NAME,
  DB_VERSION,
  OBJECT_STORE_NAME,
  INDEX_NAMES,
  BUILTIN_STARTER_MACROS,
  ensureStarterMacros,
  initMacroDatabase,
  getAllMacros,
  getMacroById,
  saveMacro,
  deleteMacro,
  duplicateMacro,
  searchMacros,
  clearMacroDatabase,
  normalizeStoredMacro,
  normalizeMacroRecord,
};
