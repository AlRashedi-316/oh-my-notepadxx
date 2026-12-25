import { beforeEach, describe, expect, it } from 'vitest';
import {
  exportMacroBundle,
  importMacroBundle,
  MAX_BUNDLE_MACRO_COUNT,
  MAX_BUNDLE_PAYLOAD_BYTES,
} from '@/lib/macro-bundle';
import {
  clearMacroDatabase,
  getAllMacros,
  getMacroById,
  saveMacro,
  searchMacros,
  type MacroRecord,
  type KeystrokeMacroRecord,
} from '@/lib/macro-storage';
import { BLOCKED_ACTION_IDS } from '@/lib/macro';

describe('Adversarial Challenge Milestone 3: Storage & Import/Export Engine', () => {
  beforeEach(async () => {
    await clearMacroDatabase();
  });

  /* ======================================================================== */
  /* Vector 1: Malformed, Corrupt, or Adversarial JSON Bundles                */
  /* ======================================================================== */
  describe('Vector 1: Malformed, Corrupt, or Adversarial JSON Bundles', () => {
    it('rejects bundle root containing corrupted or primitive payloads', () => {
      const corruptPayloads = [
        '{ "schemaVersion": 1, "app": "notepadxx", "macros": [', // Truncated JSON
        '{"schemaVersion": 1, "app": "notepadxx", "macros": []} extra_bytes', // Trailing garbage
        'null',
        'true',
        '12345',
        '"just a string"',
        '[]',
      ];

      for (const payload of corruptPayloads) {
        const result = importMacroBundle(payload);
        expect(result.valid).toBe(false);
        expect(result.macros).toHaveLength(0);
        expect(result.errors?.length).toBeGreaterThan(0);
      }
    });

    it('rejects oversized bundle payloads exceeding 50 MB limit', () => {
      const oversized = ' '.repeat(MAX_BUNDLE_PAYLOAD_BYTES + 1024);
      const result = importMacroBundle(oversized);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('exceeds maximum limit');
    });

    it('rejects bundles exceeding MAX_BUNDLE_MACRO_COUNT (5,000 macros)', () => {
      const dummyMacros = Array.from({ length: MAX_BUNDLE_MACRO_COUNT + 1 }, (_, i) => ({
        id: `m-${i}`,
        name: `Macro ${i}`,
        type: 'keystroke',
        actions: [{ type: 'type', text: 'a' }],
      }));

      const rawJson = JSON.stringify({
        schemaVersion: 1,
        app: 'notepadxx',
        macros: dummyMacros,
      });

      const result = importMacroBundle(rawJson);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain(`exceeds maximum ${MAX_BUNDLE_MACRO_COUNT} macros limit`);
    });

    it('rejects invalid action shapes and blocked commands', () => {
      const invalidActionScenarios = [
        // Action missing type
        { actions: [{ text: 'no type' }] },
        // Invalid action type
        { actions: [{ type: 'execute_shell', cmd: 'rm -rf' }] },
        // Type action with non-string text
        { actions: [{ type: 'type', text: 12345 }] },
        { actions: [{ type: 'type', text: null }] },
        { actions: [{ type: 'type', text: { nested: true } }] },
        // Cursor action with unsupported command
        { actions: [{ type: 'cursor', command: 'teleportToMoon' }] },
        // Delete action with unsupported command
        { actions: [{ type: 'delete', command: 'nukeEverything' }] },
        // Action with empty id
        { actions: [{ type: 'action', id: '' }] },
        // Blocked action IDs
        ...Array.from(BLOCKED_ACTION_IDS).map((blockedId) => ({
          actions: [{ type: 'action', id: blockedId }],
        })),
        // findReplace missing find or replace
        { actions: [{ type: 'findReplace', find: 'abc' }] },
        { actions: [{ type: 'findReplace', replace: 'abc' }] },
        // Over 10,000 actions
        { actions: Array.from({ length: 10001 }, () => ({ type: 'type', text: 'x' })) },
      ];

      for (let i = 0; i < invalidActionScenarios.length; i++) {
        const scenario = invalidActionScenarios[i];
        const bundle = {
          schemaVersion: 1,
          app: 'notepadxx',
          macros: [
            {
              id: `bad-${i}`,
              name: `Bad Macro ${i}`,
              type: 'keystroke',
              ...scenario,
            },
          ],
        };

        const result = importMacroBundle(JSON.stringify(bundle));
        expect(result.macros).toHaveLength(0);
        expect(result.skipped).toBe(1);
        expect(result.errors?.length).toBeGreaterThan(0);
      }
    });

    it('rejects script macros with oversized scriptCode exceeding 1,000,000 characters', () => {
      const hugeScript = 'a'.repeat(1000001);
      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [{ name: 'Bad Script 2', type: 'script', scriptCode: hugeScript }],
      };
      const result = importMacroBundle(JSON.stringify(bundle));
      expect(result.macros).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.errors?.[0]).toContain('exceeds 1,000,000 characters limit');
    });

    it('documents behavior for script macros with non-string scriptCode (silent fallback vs validation)', () => {
      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [{ name: 'NonString Script', type: 'script', scriptCode: 9999 }],
      };
      const result = importMacroBundle(JSON.stringify(bundle));
      // Demonstrates that non-string scriptCode falls back to empty string
      expect(result.macros).toHaveLength(1);
      expect((result.macros[0] as unknown as { scriptCode: string }).scriptCode).toBe('');
    });

    it('rejects macros with empty, whitespace, or oversized names (> 100 chars)', () => {
      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          { name: '', type: 'keystroke', actions: [] },
          { name: '   ', type: 'keystroke', actions: [] },
          { name: 'X'.repeat(101), type: 'keystroke', actions: [] },
        ],
      };

      const result = importMacroBundle(JSON.stringify(bundle));
      expect(result.macros).toHaveLength(0);
      expect(result.skipped).toBe(3);
      expect(result.errors).toHaveLength(3);
    });

    it('survives prototype pollution payloads without polluting Object.prototype', async () => {
      const maliciousJson = JSON.stringify({
        schemaVersion: 1,
        app: 'notepadxx',
        __proto__: { rootPolluted: true },
        macros: [
          {
            id: '__proto__',
            name: '__proto__',
            type: 'keystroke',
            __proto__: { macroPolluted: true },
            actions: [
              {
                type: 'type',
                text: 'hello',
                __proto__: { actionPolluted: true },
              },
            ],
          },
        ],
      });

      const result = importMacroBundle(maliciousJson);

      // Verify Object.prototype was NOT polluted
      expect((Object.prototype as unknown as Record<string, unknown>).rootPolluted).toBeUndefined();
      expect((Object.prototype as unknown as Record<string, unknown>).macroPolluted).toBeUndefined();
      expect((Object.prototype as unknown as Record<string, unknown>).actionPolluted).toBeUndefined();

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);

      // Save to storage to verify storage resilience against __proto__ keys
      const saved = result.macros[0];
      await saveMacro(saved);
      const retrieved = await getMacroById('__proto__');
      expect(retrieved).toBeDefined();
      const all = await getAllMacros();
      expect(all.length).toBeGreaterThan(0);

      // Ensure prototype remains clean
      expect((Object.prototype as unknown as Record<string, unknown>).rootPolluted).toBeUndefined();
    });

    it('preserves valid macros while gracefully skipping and logging corrupt entries in mixed batch', () => {
      const mixedBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          { name: 'Valid 1', type: 'keystroke', actions: [{ type: 'type', text: 'one' }] },
          { name: '', type: 'keystroke', actions: [] }, // Invalid
          { name: 'Valid 2', type: 'script', scriptCode: 'return lines;' },
          { name: 'Bad 2', type: 'audio', actions: [] }, // Invalid
          { name: 'Valid 3', type: 'keystroke', actions: [{ type: 'cursor', command: 'cursorEnd' }] },
        ],
      };

      const result = importMacroBundle(JSON.stringify(mixedBundle));
      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(3);
      expect(result.skipped).toBe(2);
      expect(result.errors).toHaveLength(2);
      expect(result.macros.map((m) => m.name)).toEqual(['Valid 1', 'Valid 2', 'Valid 3']);
    });
  });

  /* ======================================================================== */
  /* Vector 2: Duplicate Name Collisions & Conflict Strategies                */
  /* ======================================================================== */
  describe('Vector 2: Duplicate Name Collisions & Conflict Strategies', () => {
    const baselineExisting: MacroRecord[] = [
      {
        id: 'macro-orig-1',
        name: 'Format Document',
        type: 'keystroke',
        tags: ['code'],
        createdAt: 1000,
        updatedAt: 1000,
        actions: [{ type: 'type', text: 'original 1' }],
      },
      {
        id: 'macro-orig-2',
        name: 'Format Document (Imported)',
        type: 'keystroke',
        tags: ['code'],
        createdAt: 1000,
        updatedAt: 1000,
        actions: [{ type: 'type', text: 'original 2' }],
      },
    ];

    it('handles "rename" conflict strategy with multiple consecutive name collisions', () => {
      const collidingBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            id: 'macro-orig-1', // Collides with existing ID and name
            name: 'Format Document',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'incoming 1' }],
          },
          {
            id: 'incoming-id-2',
            name: 'Format Document', // Collides with incoming 1 and existing
            type: 'keystroke',
            actions: [{ type: 'type', text: 'incoming 2' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(collidingBundle), {
        conflictStrategy: 'rename',
        existingMacros: baselineExisting,
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(2);
      expect(result.skipped).toBe(0);

      // Since 'Format Document' and 'Format Document (Imported)' already exist:
      // First one should get 'Format Document (Imported 2)'
      // Second one should get 'Format Document (Imported 3)'
      expect(result.macros[0].name).toBe('Format Document (Imported 2)');
      expect(result.macros[1].name).toBe('Format Document (Imported 3)');

      // Verify that primary IDs are distinct and fresh
      const allIds = [
        ...baselineExisting.map((m) => m.id),
        ...result.macros.map((m) => m.id),
      ];
      const uniqueIds = new Set(allIds);
      expect(uniqueIds.size).toBe(allIds.length);
    });

    it('handles case-insensitive duplicate name collisions under "rename"', () => {
      const existing: MacroRecord[] = [
        {
          id: 'case-1',
          name: 'My Special Script',
          type: 'script',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          scriptCode: '// test',
        },
      ];

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            name: 'my special script', // lower-case duplicate
            type: 'script',
            scriptCode: '// new test',
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(bundle), {
        conflictStrategy: 'rename',
        existingMacros: existing,
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);
      expect(result.macros[0].name).toBe('my special script (Imported)');
    });

    it('handles "overwrite" conflict strategy replacing existing and internal entries cleanly', () => {
      const collidingBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            id: 'macro-orig-1',
            name: 'Format Document',
            type: 'keystroke',
            tags: ['updated-v1'],
            actions: [{ type: 'type', text: 'v1' }],
          },
          {
            id: 'macro-orig-1', // Internal duplicate in same bundle!
            name: 'Format Document',
            type: 'keystroke',
            tags: ['updated-v2'],
            actions: [{ type: 'type', text: 'v2' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(collidingBundle), {
        conflictStrategy: 'overwrite',
        existingMacros: baselineExisting,
      });

      expect(result.valid).toBe(true);
      // The second one overwrote the first in-place within the batch
      expect(result.macros).toHaveLength(1);
      expect(result.skipped).toBe(0);
      expect(result.macros[0].id).toBe('macro-orig-1');
      expect(result.macros[0].tags).toEqual(['updated-v2']);
      expect((result.macros[0] as KeystrokeMacroRecord).actions[0]).toEqual({
        type: 'type',
        text: 'v2',
      });
    });

    it('demonstrates behavior of "overwrite" strategy when name collides but ID is different', async () => {
      const existingMacro = await saveMacro({
        name: 'Target Macro',
        type: 'keystroke',
        actions: [{ type: 'type', text: 'initial' }],
      });

      const incomingBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            id: 'different-uuid-999',
            name: 'Target Macro',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'incoming' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(incomingBundle), {
        conflictStrategy: 'overwrite',
        existingMacros: [existingMacro],
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);

      // Verify ID behavior: import retains incoming macro's ID
      expect(result.macros[0].id).toBe('different-uuid-999');

      // When saving imported result into storage:
      await saveMacro(result.macros[0]);
      const all = await getAllMacros();
      // Notice: Since primary key in IDB is `id`, saving both produces 2 records if IDs differ
      expect(all).toHaveLength(2);
    });

    it('handles "skip" conflict strategy correctly skipping collisions while keeping unique entries', () => {
      const collidingBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            id: 'macro-orig-1', // Collides with existing ID
            name: 'Format Document',
            type: 'keystroke',
            actions: [],
          },
          {
            id: 'unique-1',
            name: 'Unique Macro A',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'A' }],
          },
          {
            id: 'unique-2',
            name: 'Unique Macro A', // Internal collision on name with unique-1
            type: 'keystroke',
            actions: [{ type: 'type', text: 'B' }],
          },
          {
            id: 'unique-3',
            name: 'Unique Macro B',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'C' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(collidingBundle), {
        conflictStrategy: 'skip',
        existingMacros: baselineExisting,
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(2);
      expect(result.skipped).toBe(2); // macro-orig-1 skipped, unique-2 skipped
      expect(result.macros.map((m) => m.name)).toEqual(['Unique Macro A', 'Unique Macro B']);
    });
  });

  /* ======================================================================== */
  /* Vector 3: Extreme Volume (500+ Macros)                                   */
  /* ======================================================================== */
  describe('Vector 3: Extreme Volume (500+ Macros)', () => {
    it('successfully exports and imports 600 macros with high performance and integrity', () => {
      const COUNT = 600;
      const generatedMacros: MacroRecord[] = [];

      for (let i = 0; i < COUNT; i++) {
        if (i % 2 === 0) {
          generatedMacros.push({
            id: `keystroke-vol-${i}`,
            name: `Keystroke Vol ${i}`,
            description: `Auto-generated volume test macro ${i}`,
            type: 'keystroke',
            tags: [`vol-${i % 10}`, 'bulk', 'keystroke'],
            createdAt: 1700000000000 + i * 1000,
            updatedAt: 1700000000000 + i * 1000,
            shortcut: i < 10 ? `Ctrl+Shift+${i}` : undefined,
            repeatCount: (i % 5) + 1,
            actions: [
              { type: 'type', text: `text_${i}` },
              { type: 'cursor', command: 'cursorEnd', repeat: 1 },
            ],
          });
        } else {
          generatedMacros.push({
            id: `script-vol-${i}`,
            name: `Script Vol ${i}`,
            description: `Auto-generated script volume test macro ${i}`,
            type: 'script',
            tags: [`vol-${i % 10}`, 'bulk', 'script'],
            createdAt: 1700000000000 + i * 1000,
            updatedAt: 1700000000000 + i * 1000,
            repeatCount: 1,
            scriptCode: `return lines.map(l => l + "_${i}");`,
            scriptContent: `return lines.map(l => l + "_${i}");`,
          });
        }
      }

      // Benchmark Export
      const t0 = performance.now();
      const bundleJson = exportMacroBundle(generatedMacros);
      const exportDuration = performance.now() - t0;

      expect(typeof bundleJson).toBe('string');
      expect(bundleJson.length).toBeGreaterThan(100000);
      expect(exportDuration).toBeLessThan(1000); // Must be fast (< 1s)

      // Benchmark Import
      const t1 = performance.now();
      const importResult = importMacroBundle(bundleJson);
      const importDuration = performance.now() - t1;

      expect(importResult.valid).toBe(true);
      expect(importResult.macros).toHaveLength(COUNT);
      expect(importResult.skipped).toBe(0);
      expect(importDuration).toBeLessThan(1000); // 600 macros validated & restored in < 1s

      // Spot-check integrity
      expect(importResult.macros[0].name).toBe('Keystroke Vol 0');
      expect(importResult.macros[COUNT - 1].name).toBe(`Script Vol ${COUNT - 1}`);
    });

    it('handles batch storage of 500 macros and maintains search index responsiveness', async () => {
      const COUNT = 500;
      const t0 = performance.now();

      // Batch save
      for (let i = 0; i < COUNT; i++) {
        await saveMacro({
          name: `Indexed Macro ${i}`,
          description: i % 2 === 0 ? 'Even description item' : 'Odd description element',
          type: i % 2 === 0 ? 'keystroke' : 'script',
          tags: [`group_${i % 5}`, i % 10 === 0 ? 'special' : 'standard'],
          actions: i % 2 === 0 ? [{ type: 'type', text: `test ${i}` }] : undefined,
          scriptCode: i % 2 !== 0 ? `console.log(${i})` : undefined,
        });
      }
      const saveDuration = performance.now() - t0;
      expect(saveDuration).toBeLessThan(5000);

      // Verify all 500 records saved
      const all = await getAllMacros();
      expect(all).toHaveLength(COUNT);

      // Verify search performance across 500 records
      const tSearch = performance.now();
      const specialResults = await searchMacros('special', 'group_0');
      const searchDuration = performance.now() - tSearch;

      expect(specialResults.length).toBeGreaterThan(0);
      expect(searchDuration).toBeLessThan(100); // Search must execute within 100ms
    });
  });

  /* ======================================================================== */
  /* Vector 4: Search Indexing & Query Resilience                             */
  /* ======================================================================== */
  describe('Vector 4: Search Indexing & Query Resilience', () => {
    beforeEach(async () => {
      await saveMacro({
        name: 'Regex Macro: [.*+?^${}()|[]\\]',
        description: 'Contains special characters: ^.*(?=test)$',
        type: 'keystroke',
        tags: ['regex', 'test/spec'],
        actions: [],
      });
      await saveMacro({
        name: 'Unicode 🏷️ 🚀 日本語マクロ',
        description: 'Testing unicode characters: Привет мир, naïve café',
        type: 'script',
        tags: ['🏷️', '日本語', 'café'],
        scriptCode: '// unicode script',
      });
      await saveMacro({
        name: 'Standard Text Transform',
        description: 'Simple lowercase transform',
        type: 'script',
        tags: ['text', 'formatting'],
        scriptCode: '// transform',
      });
    });

    it('searches with special regex characters literally without syntax errors', async () => {
      const regexQueries = [
        '[.*',
        '\\',
        '^(.*)$',
        '(?=test)',
        '?',
        '+',
        '*',
        '{1,3}',
      ];

      for (const query of regexQueries) {
        const results = await searchMacros(query);
        expect(Array.isArray(results)).toBe(true);
      }

      // Verify literal match on regex characters
      const results = await searchMacros('[.*');
      expect(results.some((m) => m.name.includes('[.*'))).toBe(true);
    });

    it('searches and filters accurately with Unicode and emoji tags', async () => {
      // Search by exact emoji tag
      const emojiResults = await searchMacros(undefined, '🏷️');
      expect(emojiResults).toHaveLength(1);
      expect(emojiResults[0].name).toContain('Unicode');

      // Search by CJK tag
      const cjkResults = await searchMacros(undefined, '日本語');
      expect(cjkResults).toHaveLength(1);
      expect(cjkResults[0].name).toContain('日本語マクロ');

      // Search by accented characters
      const accentedResults = await searchMacros('naïve');
      expect(accentedResults).toHaveLength(1);
      expect(accentedResults[0].name).toContain('Unicode');

      // Search by Cyrillic text
      const cyrillicResults = await searchMacros('Привет');
      expect(cyrillicResults).toHaveLength(1);
      expect(cyrillicResults[0].name).toContain('Unicode');
    });

    it('handles whitespace, empty queries, and non-matching filters safely', async () => {
      // Empty query and tag returns all macros
      const emptyResults = await searchMacros('', '');
      expect(emptyResults).toHaveLength(3);

      const whitespaceResults = await searchMacros('    ', '   ');
      expect(whitespaceResults).toHaveLength(3);

      const nullishResults = await searchMacros(undefined, undefined);
      expect(nullishResults).toHaveLength(3);

      // Non-matching query
      const nonMatching = await searchMacros('nonexistent_gibberish_12345');
      expect(nonMatching).toHaveLength(0);

      // Non-matching tag
      const nonMatchingTag = await searchMacros(undefined, 'nonexistent_tag');
      expect(nonMatchingTag).toHaveLength(0);
    });
  });
});
