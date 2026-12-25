import { describe, expect, it, vi } from 'vitest';
import { fnv1a, isDirty } from '@/lib/hash';
import {
  makeBackup,
  normalizeFile,
  validateBackup,
  writeWorkspace,
  workspaceChanges,
  WorkspaceWrites,
  acquireWorkspaceOperation,
  releaseWorkspaceOperation,
  requestPersistentStorage,
  getStorageEstimate,
  type WorkspaceSnapshot,
} from '@/lib/workspace-persistence';
import type { IDBPDatabase } from 'idb';

const snapshot = (): WorkspaceSnapshot => ({
  files: [{ id: 1, name: 'note.md', content: 'Unicode 😀\nlast key', language: 'markdown' }],
  settings: [{ key: 'theme', value: 'dark', updatedAt: 1 }],
});

describe('production workspace persistence boundary', () => {
  it('omits unchanged files and large Git settings from ordinary note deltas', () => {
    const previous = snapshot();
    const opaque = { toJSON() { throw new Error('Unchanged repository settings must not be encoded'); } };
    previous.settings.push({ key: 'gitWorkspace', value: opaque, updatedAt: 2 });
    const next = { files: [{ ...previous.files[0], content: 'last new keystroke' }], settings: previous.settings.map((setting) => ({ ...setting })) };
    expect(workspaceChanges(previous, next)).toEqual({ files: next.files, settings: [] });
    expect(workspaceChanges(next, { files: next.files.map((file) => ({ ...file })), settings: next.settings })).toEqual({ files: [], settings: [] });
  });

  it('computes each queued delta against the last acknowledged snapshot, including edits during a write', async () => {
    const writes = new WorkspaceWrites();
    let acknowledged = snapshot();
    let finish!: () => void;
    const delay = new Promise<void>((resolve) => { finish = resolve; });
    const first = { ...acknowledged, files: [{ ...acknowledged.files[0], content: 'first edit' }] };
    const second = { ...first, files: [{ ...first.files[0], content: 'new edit during first write' }] };
    const captured: WorkspaceSnapshot[] = [];
    const a = writes.enqueue(async () => { captured.push(workspaceChanges(acknowledged, first)); await delay; acknowledged = first; });
    const b = writes.enqueue(async () => { captured.push(workspaceChanges(acknowledged, second)); acknowledged = second; });
    await Promise.resolve();
    finish();
    await Promise.all([a, b]);
    expect(captured.map((delta) => delta.files[0].content)).toEqual(['first edit', 'new edit during first write']);
    expect(acknowledged).toBe(second);
  });

  it('clean barriers check revision without puts or revision bumps', async () => {
    const calls: string[] = [];
    const db = { transaction() { return { done: Promise.resolve(), objectStore() { return { async get() { return { value: 7 }; }, async put() { calls.push('put'); } }; } }; } } as unknown as IDBPDatabase;
    expect(await writeWorkspace(db, { files: [], settings: [] }, 7, [])).toBe(7);
    await expect(writeWorkspace(db, { files: [], settings: [] }, 6, [])).rejects.toThrow('another window');
    expect(calls).toEqual([]);
  });
  it('an update refusal cannot acquire or release a restore-owned mutation gate', () => {
    const owner = acquireWorkspaceOperation(null, 'restore');
    expect(() => acquireWorkspaceOperation(owner, 'update')).toThrow('restore');
    expect(releaseWorkspaceOperation(owner, 'update')).toBe('restore');
    expect(releaseWorkspaceOperation(owner, 'restore')).toBe(null);
    expect(releaseWorkspaceOperation(acquireWorkspaceOperation(null, 'update'), 'update')).toBe(null);
  });
  it('captures current bytes and settings without retaining mutable caller references', () => {
    const live = snapshot();
    const backup = makeBackup(live);
    live.files[0].content = 'next revision';
    live.settings[0].value = 'light';
    expect(backup.backup.database.stores.files[0].content).toBe('Unicode 😀\nlast key');
    expect(backup.backup.database.stores.settings[0].value).toBe('dark');
  });

  it('establishes missing legacy baselines, never autosaves over an intentional dirty baseline', () => {
    const file = snapshot().files[0];
    const loaded = normalizeFile(file);
    expect(loaded.savedContentHash).toBe(fnv1a(file.content));
    expect(isDirty(loaded.content + '!', loaded.savedContentHash)).toBe(true);
    const dirty = { ...file, savedContentHash: fnv1a('') };
    expect(normalizeFile(dirty).savedContentHash).toBe(fnv1a(''));
    expect(validateBackup(makeBackup({ ...snapshot(), files: [dirty] })).backup.database.stores.files[0].savedContentHash).toBe(fnv1a(''));
  });

  it('rejects malformed envelopes, duplicate keys, invalid IDs, hashes and known settings', () => {
    const bad: unknown[] = [null, {}, { backup: {} }];
    const mutate = (change: (backup: ReturnType<typeof makeBackup>) => void) => {
      const backup = makeBackup(snapshot()); change(backup); bad.push(backup);
    };
    mutate((b) => { b.backup.version = '2.0'; });
    mutate((b) => { b.backup.database.version = 99; });
    mutate((b) => { b.backup.database.stores.files.push({ ...b.backup.database.stores.files[0] }); });
    mutate((b) => { b.backup.database.stores.files[0].id = Infinity; });
    mutate((b) => { b.backup.database.stores.files[0].id = -1; });
    mutate((b) => { b.backup.database.stores.files[0].savedContentHash = 'bad'; });
    mutate((b) => { b.backup.database.stores.settings.push({ key: 'theme', value: 'light', updatedAt: 1 }); });
    mutate((b) => { b.backup.database.stores.settings[0].updatedAt = NaN; });
    for (const [key, value] of [['theme', 'purple'], ['fontSize', '14'], ['fontSize', 200], ['quickSlashAction', 'execute'], ['layout', {}]]) {
      mutate((b) => { b.backup.database.stores.settings = [{ key: String(key), value, updatedAt: 1 }]; });
    }
    for (const backup of bad) expect(() => validateBackup(backup)).toThrow();
  });

  it('preserves cloneable unknown settings and unknown language IDs', () => {
    const live = snapshot();
    live.files[0].language = 'future-language';
    live.files[0] = { ...live.files[0], savedContent: 'older baseline bytes', relativePath: 'folder/note.md' } as typeof live.files[number];
    live.settings.push({ key: 'future-option', value: { nested: ['kept', 3] }, updatedAt: 2 });
    const restored = validateBackup(makeBackup(live)).backup.database.stores;
    expect(restored.files[0].language).toBe('future-language');
    expect(restored.files[0]).toMatchObject({ savedContent: 'older baseline bytes', relativePath: 'folder/note.md' });
    expect(restored.settings.find((s) => s.key === 'future-option')?.value).toEqual({ nested: ['kept', 3] });
  });

  it('prepares an empty backup fallback and valid source+preview before replacement', () => {
    const empty = validateBackup(makeBackup({ files: [], settings: [] })).backup.database.stores;
    expect(empty.files).toHaveLength(1);
    expect(empty.settings.find((s) => s.key === 'layout')?.value).toMatchObject({ split: false, panes: { a: { fileId: 1 } } });
    const live = snapshot();
    live.settings.push({ key: 'layout', updatedAt: 1, value: {
      split: true, direction: 'horizontal', sizes: [50, 50], focused: 'a',
      panes: { a: { fileId: 1, wrap: false, role: 'editor' }, b: { fileId: 1, wrap: false, role: 'preview' } },
    } });
    expect(validateBackup(makeBackup(live)).backup.database.stores.settings.find((s) => s.key === 'layout')?.value).toMatchObject({ split: true, panes: { b: { role: 'preview', fileId: 1 } } });
  });

  it('serializes started writes and discards obsolete queued generations before restore', async () => {
    const writes = new WorkspaceWrites();
    const events: string[] = [];
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const first = writes.enqueue(async () => { events.push('started'); await barrier; events.push('done'); });
    await Promise.resolve();
    const obsolete = writes.enqueue(async () => { events.push('resurrect-deleted'); });
    writes.invalidate();
    const restore = writes.enqueue(async () => { events.push('restore'); });
    release();
    await Promise.all([first, obsolete, restore]);
    await writes.drain();
    expect(events).toEqual(['started', 'done', 'restore']);
    expect(writes.pending).toBe(0);
  });

  it('reports failures without poisoning retries and drains all started writes', async () => {
    const writes = new WorkspaceWrites();
    const failure = new Error('quota');
    await expect(writes.enqueue(async () => { throw failure; })).rejects.toThrow('quota');
    expect(writes.error).toBe(failure);
    await writes.drain();
    expect(writes.pending).toBe(0);
    await expect(writes.enqueue(async () => 'retry committed')).resolves.toBe('retry committed');
    await writes.drain();
    expect(writes.error).toBe(null);
  });

  it('replaces both stores through one transaction and awaits its commit acknowledgement', async () => {
    const calls: string[] = [];
    let commit!: () => void;
    const done = new Promise<void>((resolve) => { commit = resolve; });
    const db = { transaction(names: string[], mode: string) {
      expect(names).toEqual(['files', 'settings']);
      expect(mode).toBe('readwrite');
      return { done, abort() { calls.push('abort'); }, objectStore(name: string) {
        return {
          async get() { return undefined; },
          async clear() { calls.push(`${name}:clear`); },
          async put() { calls.push(`${name}:put`); },
          async delete() { calls.push(`${name}:delete`); },
        };
      } };
    } } as unknown as IDBPDatabase;
    let acknowledged = false;
    const writing = writeWorkspace(db, snapshot(), 0, [], true).then((revision) => { acknowledged = true; return revision; });
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual(['files:clear', 'settings:clear', 'files:put', 'settings:put', 'settings:put']);
    expect(acknowledged).toBe(false);
    commit();
    expect(await writing).toBe(1);
  });

  it('refuses cross-window conflicts before any destructive request', async () => {
    let aborted = false;
    const calls: string[] = [];
    let reject!: (error: Error) => void;
    const done = new Promise<void>((_, fail) => { reject = fail; });
    const db = { transaction() {
      return { done, abort() { aborted = true; reject(new Error('aborted')); }, objectStore() {
        return { async get() { return { value: 4 }; }, async clear() { calls.push('clear'); }, async put() { calls.push('put'); } };
      } };
    } } as unknown as IDBPDatabase;
    await expect(writeWorkspace(db, snapshot(), 3, [], true)).rejects.toThrow('another window');
    expect(aborted).toBe(true);
    expect(calls).toEqual([]);
  });

  it('counts both content and savedContent toward the 100 Mi character limit', () => {
    const backup = makeBackup(snapshot());
    const file = backup.backup.database.stores.files[0] as unknown as { content: string; savedContent?: string };
    // Half limit in content, half limit + 1 in savedContent to exceed 100 Mi
    const halfLimit = 50 * 1024 * 1024;
    file.content = 'a'.repeat(halfLimit);
    file.savedContent = 'b'.repeat(halfLimit + 1);
    expect(() => validateBackup(backup)).toThrow('100 Mi characters content limit');
  });

  it('QA-06: accepts font sizes across [10, 32] during backup validation', () => {
    const base = makeBackup(snapshot());
    for (const size of [10, 11, 14, 22, 28, 32]) {
      const b = structuredClone(base);
      b.backup.database.stores.settings.push({ key: 'fontSize', value: size, updatedAt: Date.now() });
      expect(() => validateBackup(b)).not.toThrow();
    }
    const tooSmall = structuredClone(base);
    tooSmall.backup.database.stores.settings.push({ key: 'fontSize', value: 9, updatedAt: Date.now() });
    expect(() => validateBackup(tooSmall)).toThrow('Invalid font size setting');

    const tooLarge = structuredClone(base);
    tooLarge.backup.database.stores.settings.push({ key: 'fontSize', value: 33, updatedAt: Date.now() });
    expect(() => validateBackup(tooLarge)).toThrow('Invalid font size setting');
  });

  describe('Storage persistence & quota inquiry', () => {
    it('requests persistent storage from navigator.storage safely', async () => {
      const persistMock = vi.fn().mockResolvedValue(true);
      const persistedMock = vi.fn().mockResolvedValue(false);
      vi.stubGlobal('navigator', {
        storage: {
          persist: persistMock,
          persisted: persistedMock,
        },
      });

      const granted = await requestPersistentStorage();
      expect(granted).toBe(true);
      expect(persistedMock).toHaveBeenCalledTimes(1);
      expect(persistMock).toHaveBeenCalledTimes(1);
      vi.unstubAllGlobals();
    });

    it('returns false when navigator.storage is unavailable', async () => {
      vi.stubGlobal('navigator', {});
      const granted = await requestPersistentStorage();
      expect(granted).toBe(false);
      vi.unstubAllGlobals();
    });

    it('estimates storage quota and percentage used', async () => {
      vi.stubGlobal('navigator', {
        storage: {
          estimate: vi.fn().mockResolvedValue({
            quota: 100_000_000,
            usage: 25_000_000,
          }),
        },
      });

      const estimate = await getStorageEstimate();
      expect(estimate).toEqual({
        quota: 100_000_000,
        usage: 25_000_000,
        percentUsed: 25,
      });
      vi.unstubAllGlobals();
    });
  });

  describe('BUG-04 & BUG-05: Whiteboard Scene Restore and Setting Deletion OCC Concurrency', () => {
    it('BUG-04: validateBackup preserves excalidraw_scenes store when present in backup', () => {
      const mockScenes = [
        { id: 'file-1', fileId: 1, elements: [{ id: 'rect1', type: 'rectangle' }], updatedAt: 12345 },
      ];
      const rawBackup = {
        backup: {
          version: '1.0',
          timestamp: 1000,
          appVersion: '1.0.0',
          database: {
            name: 'notepadxx',
            version: 3,
            stores: {
              files: [{ id: 1, name: 'Untitled-1', content: 'test', language: 'markdown' }],
              settings: [{ key: 'theme', value: 'dark', updatedAt: 1 }],
              excalidraw_scenes: mockScenes,
            },
          },
        },
      };

      const validated = validateBackup(rawBackup);
      expect(validated.backup.database.stores.excalidraw_scenes).toEqual(mockScenes);
    });

    it('BUG-04: writeWorkspace restores excalidraw_scenes when present in backup with replace=true', async () => {
      const sceneOperations: string[] = [];
      const restoredScenes = [
        { id: 'file-1', fileId: 1, elements: [{ id: 'rect1' }] },
      ];

      const mockDb = {
        objectStoreNames: {
          contains: (name: string) => name === 'excalidraw_scenes' || name === 'files' || name === 'settings',
        },
        transaction: (stores: string[]) => {
          expect(stores).toContain('excalidraw_scenes');
          expect(stores).toContain('files');
          expect(stores).toContain('settings');
          return {
            done: Promise.resolve(),
            objectStore: (storeName: string) => ({
              get: async (key: string) => (key === '__workspaceRevision' ? { value: 10 } : null),
              put: async () => {
                if (storeName === 'excalidraw_scenes') sceneOperations.push('put-scene');
              },
              clear: async () => {
                if (storeName === 'excalidraw_scenes') sceneOperations.push('clear-scenes');
              },
              delete: async () => {},
            }),
          };
        },
      } as unknown as IDBPDatabase;

      const nextRev = await writeWorkspace(
        mockDb,
        { files: [], settings: [], excalidraw_scenes: restoredScenes },
        10,
        [],
        true
      );

      expect(nextRev).toBe(11);
      expect(sceneOperations).toEqual(['clear-scenes', 'put-scene']);
    });

    it('BUG-04: writeWorkspace clears excalidraw_scenes when replace=true and backup has NO scenes', async () => {
      const sceneOperations: string[] = [];

      const mockDb = {
        objectStoreNames: {
          contains: (name: string) => name === 'excalidraw_scenes' || name === 'files' || name === 'settings',
        },
        transaction: () => ({
          done: Promise.resolve(),
          objectStore: (storeName: string) => ({
            get: async (key: string) => (key === '__workspaceRevision' ? { value: 5 } : null),
            put: async () => {},
            clear: async () => {
              if (storeName === 'excalidraw_scenes') sceneOperations.push('clear-scenes');
            },
            delete: async () => {},
          }),
        }),
      } as unknown as IDBPDatabase;

      // Replace with backup that has NO excalidraw_scenes
      const nextRev = await writeWorkspace(mockDb, { files: [], settings: [] }, 5, [], true);
      expect(nextRev).toBe(6);
      expect(sceneOperations).toEqual(['clear-scenes']);
    });

    it('BUG-05: writeWorkspace deletes settings keys within OCC transaction and advances revision', async () => {
      const deletedKeys: string[] = [];
      const mockDb = {
        objectStoreNames: {
          contains: () => false,
        },
        transaction: () => ({
          done: Promise.resolve(),
          objectStore: (storeName: string) => ({
            get: async (key: string) => (key === '__workspaceRevision' ? { value: 42 } : null),
            put: async () => {},
            delete: async (key: string) => {
              if (storeName === 'settings') deletedKeys.push(key);
            },
          }),
        }),
      } as unknown as IDBPDatabase;

      const nextRev = await writeWorkspace(
        mockDb,
        { files: [], settings: [] },
        42,
        [],
        false,
        ['oldSettingA', 'oldSettingB']
      );

      expect(nextRev).toBe(43);
      expect(deletedKeys).toEqual(['oldSettingA', 'oldSettingB']);
    });

    it('BUG-05: writeWorkspace aborts on revision mismatch and rejects setting deletion', async () => {
      const deletedKeys: string[] = [];
      let aborted = false;
      const mockDb = {
        objectStoreNames: {
          contains: () => false,
        },
        transaction: () => ({
          done: Promise.resolve(),
          abort: () => { aborted = true; },
          objectStore: () => ({
            get: async (key: string) => (key === '__workspaceRevision' ? { value: 99 } : null), // Stale: expected 42, actual 99
            put: async () => {},
            delete: async (key: string) => {
              deletedKeys.push(key);
            },
          }),
        }),
      } as unknown as IDBPDatabase;

      await expect(
        writeWorkspace(mockDb, { files: [], settings: [] }, 42, [], false, ['targetSetting'])
      ).rejects.toThrow('another window');

      expect(deletedKeys).toEqual([]);
      expect(aborted).toBe(true);
    });
  });

  describe('Chunk 1.2: Backup validation for savedContent and excalidraw_scenes', () => {
    it('rejects backups with non-string savedContent', () => {
      const base = makeBackup(snapshot());

      // invalid number
      const backupNum = structuredClone(base);
      (backupNum.backup.database.stores.files[0] as unknown as Record<string, unknown>).savedContent = 12345;
      expect(() => validateBackup(backupNum)).toThrow('Invalid saved content.');

      // invalid boolean
      const backupBool = structuredClone(base);
      (backupBool.backup.database.stores.files[0] as unknown as Record<string, unknown>).savedContent = true;
      expect(() => validateBackup(backupBool)).toThrow('Invalid saved content.');

      // invalid object
      const backupObj = structuredClone(base);
      (backupObj.backup.database.stores.files[0] as unknown as Record<string, unknown>).savedContent = { text: 'bad' };
      expect(() => validateBackup(backupObj)).toThrow('Invalid saved content.');
    });

    it('accepts backups with valid string savedContent or undefined savedContent', () => {
      const base = makeBackup(snapshot());
      const backupWithStr = structuredClone(base);
      (backupWithStr.backup.database.stores.files[0] as unknown as Record<string, unknown>).savedContent = 'valid saved text';
      const validated = validateBackup(backupWithStr);
      expect(validated.backup.database.stores.files[0].savedContent).toBe('valid saved text');

      const backupWithout = structuredClone(base);
      delete (backupWithout.backup.database.stores.files[0] as unknown as Record<string, unknown>).savedContent;
      expect(() => validateBackup(backupWithout)).not.toThrow();
    });

    it('rejects malformed scene records in excalidraw_scenes store', () => {
      const base = makeBackup(snapshot());

      // not an object (primitive number)
      const badPrimitive = structuredClone(base);
      badPrimitive.backup.database.stores.excalidraw_scenes = [12345];
      expect(() => validateBackup(badPrimitive)).toThrow('Invalid scene record in backup.');

      // null
      const badNull = structuredClone(base);
      badNull.backup.database.stores.excalidraw_scenes = [null];
      expect(() => validateBackup(badNull)).toThrow('Invalid scene record in backup.');

      // array
      const badArray = structuredClone(base);
      badArray.backup.database.stores.excalidraw_scenes = [[]];
      expect(() => validateBackup(badArray)).toThrow('Invalid scene record in backup.');

      // missing id
      const missingId = structuredClone(base);
      missingId.backup.database.stores.excalidraw_scenes = [{ fileId: 1, elements: [] }];
      expect(() => validateBackup(missingId)).toThrow('Invalid scene record in backup.');

      // invalid id (empty string)
      const emptyId = structuredClone(base);
      emptyId.backup.database.stores.excalidraw_scenes = [{ id: '', fileId: 1, elements: [] }];
      expect(() => validateBackup(emptyId)).toThrow('Invalid scene record in backup.');

      // missing or invalid fileId (e.g. string or non-integer)
      const badFileId = structuredClone(base);
      badFileId.backup.database.stores.excalidraw_scenes = [{ id: 'scene-1', fileId: 'not-a-number', elements: [] }];
      expect(() => validateBackup(badFileId)).toThrow('Invalid scene record in backup.');

      // missing or invalid elements (not an array)
      const badElements = structuredClone(base);
      badElements.backup.database.stores.excalidraw_scenes = [{ id: 'scene-1', fileId: 1, elements: 'not-array' }];
      expect(() => validateBackup(badElements)).toThrow('Invalid scene record in backup.');
    });

    it('accepts valid scene records with string or numeric IDs and elements array', () => {
      const base = makeBackup(snapshot());
      const validBackup = structuredClone(base);
      validBackup.backup.database.stores.excalidraw_scenes = [
        { id: 'scene-1', fileId: 1, elements: [{ id: 'el-1', type: 'rectangle' }], updatedAt: 12345 },
        { id: 42, fileId: 2, elements: [] },
      ];
      const validated = validateBackup(validBackup);
      expect(validated.backup.database.stores.excalidraw_scenes).toHaveLength(2);
    });

    it('accepts backups with optional excalidraw_library and favorites properties', () => {
      const base = makeBackup(snapshot());
      const backupWithLib = structuredClone(base);
      backupWithLib.backup.database.stores.excalidraw_library = [
        { id: 'custom-1', name: 'Custom Stencil', elements: [] },
      ];
      backupWithLib.backup.database.stores.favorites = ['custom-1', 'notepadxx-arch-service'];

      const validated = validateBackup(backupWithLib);
      expect(validated.backup.database.stores.excalidraw_library).toHaveLength(1);
      expect(validated.backup.database.stores.favorites).toEqual(['custom-1', 'notepadxx-arch-service']);

      // Also works when omitted
      const backupWithout = structuredClone(base);
      const validatedWithout = validateBackup(backupWithout);
      expect(validatedWithout.backup.database.stores.excalidraw_library).toBeUndefined();
      expect(validatedWithout.backup.database.stores.favorites).toBeUndefined();
    });
  });
});
