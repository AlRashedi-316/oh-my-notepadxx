import { beforeEach, describe, expect, it } from 'vitest';
import {
  DB_NAME,
  DB_VERSION,
  INDEX_NAMES,
  OBJECT_STORE_NAME,
  clearMacroDatabase,
  deleteMacro,
  duplicateMacro,
  getAllMacros,
  getMacroById,
  initMacroDatabase,
  macroStorage,
  saveMacro,
  searchMacros,
  normalizeStoredMacro,
  normalizeMacroRecord,
  ensureStarterMacros,
  BUILTIN_STARTER_MACROS,
  type MacroRecord,
  type ScriptMacroRecord,
} from '@/lib/macro-storage';
import { type MacroAction, BLOCKED_ACTION_IDS } from '@/lib/macro';
import { executeTransformationRequest } from '@/lib/transformation.worker';

describe('macro-storage: Dedicated IndexedDB Storage Engine (Milestone 3)', () => {
  beforeEach(async () => {
    await clearMacroDatabase();
  });

  describe('Database Initialization & Schema', () => {
    it('initializes the dedicated notepadxx_macros database at version 1', async () => {
      const db = await initMacroDatabase();
      expect(db.name).toBe(DB_NAME);
      expect(db.version).toBe(DB_VERSION);
      expect(db.objectStoreNames.contains(OBJECT_STORE_NAME)).toBe(true);
    });

    it('verifies that the object store defines the required indexes', async () => {
      const db = await initMacroDatabase();
      const tx = db.transaction([OBJECT_STORE_NAME], 'readonly');
      const store = tx.objectStore(OBJECT_STORE_NAME);

      expect(store.keyPath).toBe('id');
      expect(store.indexNames.contains(INDEX_NAMES.NAME)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.TYPE)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.UPDATED_AT)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.CREATED_AT)).toBe(true);
    });
  });

  describe('CRUD Operations', () => {
    it('saves a new keystroke macro, generates an ID and timestamps', async () => {
      const actions: MacroAction[] = [
        { type: 'type', text: 'Hello World' },
        { type: 'cursor', command: 'cursorEnd' },
      ];

      const before = Date.now();
      const saved = await saveMacro({
        name: 'Insert Greeting',
        description: 'Types a greeting and moves to line end',
        type: 'keystroke',
        tags: ['Greeting', 'text'],
        actions,
        shortcut: 'Ctrl+Shift+G',
      });
      const after = Date.now();

      expect(saved.id).toBeDefined();
      expect(typeof saved.id).toBe('string');
      expect(saved.id.length).toBeGreaterThan(0);
      expect(saved.name).toBe('Insert Greeting');
      expect(saved.description).toBe('Types a greeting and moves to line end');
      expect(saved.type).toBe('keystroke');
      expect(saved.tags).toEqual(['greeting', 'text']);
      expect(saved.createdAt).toBeGreaterThanOrEqual(before);
      expect(saved.createdAt).toBeLessThanOrEqual(after);
      expect(saved.updatedAt).toBe(saved.createdAt);
      expect(saved.actions).toEqual([
        { type: 'type', text: 'Hello World' },
        { type: 'cursor', command: 'cursorEnd', repeat: 1 },
      ]);
      expect(saved.shortcut).toBe('Ctrl+Shift+G');
      expect(saved.hotkey).toBe('Ctrl+Shift+G');

      // Verify retrieval by ID
      const retrieved = await getMacroById(saved.id);
      expect(retrieved).toBeDefined();
      expect(retrieved?.id).toBe(saved.id);
      expect(retrieved?.name).toBe('Insert Greeting');
      expect(retrieved?.type).toBe('keystroke');
      expect(retrieved?.actions).toHaveLength(2);
    });

    it('saves a new script macro with scriptCode and scriptContent synchronized', async () => {
      const scriptCode = 'lines.map(l => l.trim().toUpperCase());';
      const saved = await saveMacro({
        name: 'Trim & Upper',
        type: 'script',
        tags: ['transform', 'formatting'],
        scriptCode,
        hotkey: 'Alt+Shift+U',
      });

      expect(saved.id).toBeDefined();
      expect(saved.type).toBe('script');
      expect(saved.scriptCode).toBe(scriptCode);
      expect(saved.scriptContent).toBe(scriptCode);
      expect(saved.shortcut).toBe('Alt+Shift+U');
      expect(saved.hotkey).toBe('Alt+Shift+U');

      const retrieved = await getMacroById(saved.id);
      expect(retrieved?.type).toBe('script');
      expect(retrieved?.scriptCode).toBe(scriptCode);
    });

    it('returns undefined when querying a non-existent macro ID', async () => {
      const nonExistent = await getMacroById('non-existent-uuid-1234');
      expect(nonExistent).toBeUndefined();
    });

    it('updates an existing macro, preserving createdAt while updating updatedAt', async () => {
      const initial = await saveMacro({
        name: 'Initial Name',
        type: 'keystroke',
        actions: [{ type: 'type', text: 'initial' }],
      });

      const initialCreatedAt = initial.createdAt;

      // Small delay to ensure timestamp progression
      await new Promise((resolve) => setTimeout(resolve, 10));

      const updated = await saveMacro({
        ...initial,
        name: 'Updated Name',
        description: 'New Description',
        tags: ['updated'],
      });

      expect(updated.id).toBe(initial.id);
      expect(updated.name).toBe('Updated Name');
      expect(updated.description).toBe('New Description');
      expect(updated.tags).toEqual(['updated']);
      expect(updated.createdAt).toBe(initialCreatedAt);
      expect(updated.updatedAt).toBeGreaterThan(initialCreatedAt);

      const all = await getAllMacros();
      expect(all).toHaveLength(1);
      expect(all[0].name).toBe('Updated Name');
    });

    it('deletes a macro by ID', async () => {
      const macro1 = await saveMacro({ name: 'Macro 1', type: 'keystroke', actions: [] });
      const macro2 = await saveMacro({ name: 'Macro 2', type: 'keystroke', actions: [] });

      let all = await getAllMacros();
      expect(all).toHaveLength(2);

      await deleteMacro(macro1.id);

      all = await getAllMacros();
      expect(all).toHaveLength(1);
      expect(all[0].id).toBe(macro2.id);

      const deleted = await getMacroById(macro1.id);
      expect(deleted).toBeUndefined();
    });

    it('clears all macros from the database', async () => {
      await saveMacro({ name: 'A', type: 'keystroke', actions: [] });
      await saveMacro({ name: 'B', type: 'keystroke', actions: [] });
      await saveMacro({ name: 'C', type: 'script', scriptCode: '// script' });

      expect(await getAllMacros()).toHaveLength(3);

      await clearMacroDatabase();

      expect(await getAllMacros()).toHaveLength(0);
    });

    it('rejects saving a macro with an empty name', async () => {
      await expect(
        saveMacro({
          name: '   ',
          type: 'keystroke',
          actions: [],
        })
      ).rejects.toThrow('Macro "name" must be a non-empty string.');
    });
  });

  describe('Duplication Engine', () => {
    it('duplicates an existing keystroke macro with (Copy) suffix and fresh ID', async () => {
      const original = await saveMacro({
        name: 'Format Document',
        description: 'Formats and cleans indentation',
        type: 'keystroke',
        tags: ['code', 'format'],
        actions: [{ type: 'action', id: 'editor.action.formatDocument' }],
      });

      const copy = await duplicateMacro(original.id);

      expect(copy.id).not.toBe(original.id);
      expect(copy.name).toBe('Format Document (Copy)');
      expect(copy.description).toBe(original.description);
      expect(copy.type).toBe('keystroke');
      expect(copy.tags).toEqual(original.tags);
      expect(copy.actions).toEqual(original.actions);
      expect(copy.createdAt).toBeGreaterThanOrEqual(original.createdAt);

      const all = await getAllMacros();
      expect(all).toHaveLength(2);
    });

    it('duplicates with a custom new name', async () => {
      const original = await saveMacro({
        name: 'Sort Lines',
        type: 'script',
        scriptCode: 'lines.sort();',
      });

      const copy = await duplicateMacro(original.id, 'Sort Lines Custom');

      expect(copy.id).not.toBe(original.id);
      expect(copy.name).toBe('Sort Lines Custom');
      expect((copy as ScriptMacroRecord).scriptCode).toBe((original as ScriptMacroRecord).scriptCode);
    });

    it('throws when duplicating a non-existent macro ID', async () => {
      await expect(duplicateMacro('missing-id')).rejects.toThrow('does not exist');
    });
  });

  describe('Search & Tag Filtering', () => {
    beforeEach(async () => {
      await saveMacro({
        name: 'Log Selection',
        description: 'Prints current selection to console',
        type: 'script',
        tags: ['debug', 'utility'],
        scriptCode: 'console.log(selection);',
      });
      await saveMacro({
        name: 'Convert Snake to Camel',
        description: 'Refactors identifiers into camelCase',
        type: 'script',
        tags: ['refactor', 'casing'],
        scriptCode: '// snake to camel',
      });
      await saveMacro({
        name: 'Insert Copyright Header',
        description: 'Appends license text at line 1',
        type: 'keystroke',
        tags: ['license', 'utility'],
        actions: [{ type: 'type', text: '// (c) 2026' }],
      });
    });

    it('returns all macros when query and tag are omitted', async () => {
      const results = await searchMacros();
      expect(results).toHaveLength(3);
    });

    it('searches by query matching macro name case-insensitively', async () => {
      const results = await searchMacros('snake');
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Convert Snake to Camel');
    });

    it('searches by query matching description', async () => {
      const results = await searchMacros('license');
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe('Insert Copyright Header');
    });

    it('filters strictly by tag', async () => {
      const utilityMacros = await searchMacros(undefined, 'utility');
      expect(utilityMacros).toHaveLength(2);
      expect(utilityMacros.map((m) => m.name).sort()).toEqual(['Insert Copyright Header', 'Log Selection']);
    });

    it('filters by both query and tag simultaneously', async () => {
      const matches = await searchMacros('selection', 'utility');
      expect(matches).toHaveLength(1);
      expect(matches[0].name).toBe('Log Selection');

      const nonMatches = await searchMacros('snake', 'utility');
      expect(nonMatches).toHaveLength(0);
    });

    it('normalizes tags by trimming, lowercasing, and removing duplicates', async () => {
      const saved = await saveMacro({
        name: 'Tag Normalization Test',
        type: 'keystroke',
        tags: ['  Utility  ', 'UTILITY', 'utility', '  code  ', ''],
        actions: [],
      });

      expect(saved.tags).toEqual(['utility', 'code']);

      const found = await searchMacros(undefined, 'UTILITY');
      expect(found.some((m) => m.name === 'Tag Normalization Test')).toBe(true);
    });
  });

  describe('Object Store Indexes', () => {
    it('supports direct query via name, type, createdAt, and updatedAt indexes', async () => {
      const m1 = await saveMacro({
        name: 'UniqueIndexName',
        type: 'script',
        scriptCode: '// test',
        createdAt: 1000,
        updatedAt: 2000,
      });

      const db = await initMacroDatabase();
      const tx = db.transaction([OBJECT_STORE_NAME], 'readonly');
      const store = tx.objectStore(OBJECT_STORE_NAME);

      const nameIndex = store.index(INDEX_NAMES.NAME);
      const nameResults = await new Promise<MacroRecord[]>((resolve) => {
        const req = nameIndex.getAll('UniqueIndexName');
        req.onsuccess = () => resolve(req.result);
      });
      expect(nameResults).toHaveLength(1);
      expect(nameResults[0].id).toBe(m1.id);

      const typeIndex = store.index(INDEX_NAMES.TYPE);
      const typeResults = await new Promise<MacroRecord[]>((resolve) => {
        const req = typeIndex.getAll('script');
        req.onsuccess = () => resolve(req.result);
      });
      expect(typeResults.some((m) => m.id === m1.id)).toBe(true);
    });
  });

  describe('Namespace Export Contract', () => {
    it('exports all functions under macroStorage namespace', () => {
      expect(typeof macroStorage.initMacroDatabase).toBe('function');
      expect(typeof macroStorage.getAllMacros).toBe('function');
      expect(typeof macroStorage.getMacroById).toBe('function');
      expect(typeof macroStorage.saveMacro).toBe('function');
      expect(typeof macroStorage.deleteMacro).toBe('function');
      expect(typeof macroStorage.duplicateMacro).toBe('function');
      expect(typeof macroStorage.searchMacros).toBe('function');
      expect(typeof macroStorage.clearMacroDatabase).toBe('function');
      expect(typeof macroStorage.normalizeMacroRecord).toBe('function');
    });
  });

  describe('Stream C: Macro Storage Robustness & Normalization', () => {
    it('normalizeStoredMacro and normalizeMacroRecord filter out actions in BLOCKED_ACTION_IDS and invalid actions', () => {
      const rawWithBlocked = {
        id: 'test-macro-blocked',
        createdAt: 1000000,
        updatedAt: 1000000,
        name: 'Macro With Blocked Actions',
        type: 'keystroke',
        actions: [
          { type: 'type', text: 'valid text' },
          { type: 'action', id: 'app.quit' },
          { type: 'action', id: 'macro.record' },
          { type: 'action', id: 'editor.action.commentLine' },
          { type: 'cursor', command: 'cursorDown', repeat: 99999 }, // Invalid repeat > 10000
          { type: 'cursor', command: 'cursorUp', repeat: 5 },
        ],
      };

      const normalized = normalizeStoredMacro(rawWithBlocked);
      expect(normalized.type).toBe('keystroke');
      if (normalized.type === 'keystroke') {
        const actionIds = normalized.actions.filter((a) => a.type === 'action').map((a) => (a as { id: string }).id);
        expect(actionIds).toEqual(['editor.action.commentLine']);
        for (const blocked of BLOCKED_ACTION_IDS) {
          expect(actionIds).not.toContain(blocked);
        }

        // Verify invalid repeat was filtered out
        const downCursors = normalized.actions.filter((a) => a.type === 'cursor' && a.command === 'cursorDown');
        expect(downCursors).toHaveLength(0);

        // Verify valid cursor kept
        const upCursors = normalized.actions.filter((a) => a.type === 'cursor' && a.command === 'cursorUp');
        expect(upCursors).toHaveLength(1);
      }

      // Check alias parity
      expect(normalizeMacroRecord(rawWithBlocked)).toEqual(normalized);
    });

    it('MemoryDatabase mock exposes valid indexNames collection with correct length', async () => {
      const db = await initMacroDatabase();
      const tx = db.transaction([OBJECT_STORE_NAME], 'readonly');
      const store = tx.objectStore(OBJECT_STORE_NAME);

      expect(store.indexNames.length).toBe(4);
      expect(store.indexNames.contains(INDEX_NAMES.NAME)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.TYPE)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.UPDATED_AT)).toBe(true);
      expect(store.indexNames.contains(INDEX_NAMES.CREATED_AT)).toBe(true);
      expect(store.indexNames.item(0)).toBe('name');
    });

    it('waits for transaction completion on save and delete operations', async () => {
      const saved = await saveMacro({
        name: 'Transaction Completion Test',
        type: 'keystroke',
        actions: [{ type: 'type', text: 'hello' }],
      });
      expect(saved.id).toBeDefined();

      const retrieved = await getMacroById(saved.id);
      expect(retrieved?.name).toBe('Transaction Completion Test');

      await deleteMacro(saved.id);
      const afterDelete = await getMacroById(saved.id);
      expect(afterDelete).toBeUndefined();
    });

    it('ensureStarterMacros populates built-in templates locally into IndexedDB without network requests', async () => {
      const initial = await getAllMacros();
      expect(initial.length).toBe(0);

      const seeded = await ensureStarterMacros();
      expect(seeded.length).toBe(BUILTIN_STARTER_MACROS.length);
      expect(seeded.length).toBeGreaterThan(0);

      const rechecked = await getAllMacros();
      expect(rechecked.length).toBe(seeded.length);

      // Calling again should be idempotent and return existing
      const secondCall = await ensureStarterMacros();
      expect(secondCall.length).toBe(seeded.length);
    });

    it('executes all 5 BUILTIN_STARTER_MACROS scripts cleanly in the transformation sandbox', () => {
      const byName = new Map(BUILTIN_STARTER_MACROS.map((m) => [m.name, m]));
      expect(byName.size).toBe(5);

      const getScript = (name: string): string => {
        const macro = byName.get(name);
        expect(macro?.type).toBe('script');
        if (!macro || macro.type !== 'script' || typeof macro.scriptCode !== 'string') {
          throw new Error(`Missing script macro: ${name}`);
        }
        return macro.scriptCode;
      };

      // 1. Trim Trailing Whitespace (must preserve leading indentation)
      const trimReply = executeTransformationRequest({
        requestId: 1,
        text: '  alpha   \n\tbeta\t \ngamma   ',
        script: getScript('Trim Trailing Whitespace'),
      });
      expect(trimReply.success).toBe(true);
      expect(trimReply.resultText).toBe('  alpha\n\tbeta\ngamma');

      // 2. Format JSON Document (valid + malformed JSON error)
      const jsonReply = executeTransformationRequest({
        requestId: 2,
        text: '{"b":1,"a":[2,3]}',
        script: getScript('Format JSON Document'),
      });
      expect(jsonReply.success).toBe(true);
      expect(jsonReply.resultText).toBe('{\n  "b": 1,\n  "a": [\n    2,\n    3\n  ]\n}');

      const badJsonReply = executeTransformationRequest({
        requestId: 3,
        text: '{malformed json',
        script: getScript('Format JSON Document'),
      });
      expect(badJsonReply.success).toBe(false);
      expect(badJsonReply.error?.type).toBe('runtime');

      // 3. Uppercase Selection (full buffer vs active selection)
      const upperFullReply = executeTransformationRequest({
        requestId: 4,
        text: 'Hello World',
        script: getScript('Uppercase Selection'),
      });
      expect(upperFullReply.success).toBe(true);
      expect(upperFullReply.resultText).toBe('HELLO WORLD');

      const upperSelReply = executeTransformationRequest({
        requestId: 5,
        text: 'Hello World',
        selections: [{ startLine: 1, startColumn: 7, endLine: 1, endColumn: 12, text: 'World' }],
        script: getScript('Uppercase Selection'),
      });
      expect(upperSelReply.success).toBe(true);
      expect(upperSelReply.resultText).toBe('Hello WORLD');

      // 4. Lowercase Selection (full buffer vs active selection)
      const lowerFullReply = executeTransformationRequest({
        requestId: 6,
        text: 'Hello World',
        script: getScript('Lowercase Selection'),
      });
      expect(lowerFullReply.success).toBe(true);
      expect(lowerFullReply.resultText).toBe('hello world');

      const lowerSelReply = executeTransformationRequest({
        requestId: 7,
        text: 'Hello World',
        selections: [{ startLine: 1, startColumn: 1, endLine: 1, endColumn: 6, text: 'Hello' }],
        script: getScript('Lowercase Selection'),
      });
      expect(lowerSelReply.success).toBe(true);
      expect(lowerSelReply.resultText).toBe('hello World');

      // 5. Sort Lines Alphabetically
      const sortReply = executeTransformationRequest({
        requestId: 8,
        text: 'cherry\napple\nbanana\n',
        script: getScript('Sort Lines Alphabetically'),
      });
      expect(sortReply.success).toBe(true);
      expect(sortReply.resultText).toBe('apple\nbanana\ncherry\n');
    });
  });
});
