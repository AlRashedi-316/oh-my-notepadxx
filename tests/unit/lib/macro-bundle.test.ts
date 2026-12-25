import { describe, expect, it } from 'vitest';
import {
  BUNDLE_APP_NAME,
  BUNDLE_SCHEMA_VERSION,
  exportMacroBundle,
  importMacroBundle,
  macroBundle,
} from '@/lib/macro-bundle';
import { type MacroRecord } from '@/lib/macro-storage';
import { type MacroAction } from '@/lib/macro';

describe('macro-bundle: Import/Export Engine (Milestone 3)', () => {
  const sampleKeystrokeMacro: MacroRecord = {
    id: 'test-keystroke-1',
    name: 'Add Semicolon & Return',
    description: 'Types a semicolon and creates a new line',
    type: 'keystroke',
    tags: ['editing', 'javascript'],
    createdAt: 1700000000000,
    updatedAt: 1700000001000,
    shortcut: 'Ctrl+;',
    hotkey: 'Ctrl+;',
    repeatCount: 1,
    actions: [
      { type: 'type', text: ';' },
      { type: 'cursor', command: 'cursorEnd', repeat: 1 },
    ],
  };

  const sampleScriptMacro: MacroRecord = {
    id: 'test-script-1',
    name: 'Sort & Dedupe Lines',
    description: 'Sorts all buffer lines and removes duplicate entries',
    type: 'script',
    tags: ['transform', 'cleanup'],
    createdAt: 1700000002000,
    updatedAt: 1700000003000,
    shortcut: 'Alt+Shift+S',
    hotkey: 'Alt+Shift+S',
    repeatCount: 1,
    scriptCode: 'const set = new Set(lines); return Array.from(set).sort();',
    scriptContent: 'const set = new Set(lines); return Array.from(set).sort();',
  };

  describe('Export Engine', () => {
    it('serializes macro records into formatted JSON with schemaVersion 1 and app notepadxx', () => {
      const json = exportMacroBundle([sampleKeystrokeMacro, sampleScriptMacro]);

      expect(typeof json).toBe('string');
      // Verifies indentation (2 spaces)
      expect(json).toContain('\n  "schemaVersion": 1,');

      const parsed = JSON.parse(json);
      expect(parsed.schemaVersion).toBe(BUNDLE_SCHEMA_VERSION);
      expect(parsed.app).toBe(BUNDLE_APP_NAME);
      expect(typeof parsed.exportedAt).toBe('number');
      expect(Array.isArray(parsed.macros)).toBe(true);
      expect(parsed.macros).toHaveLength(2);

      expect(parsed.macros[0].name).toBe('Add Semicolon & Return');
      expect(parsed.macros[0].type).toBe('keystroke');
      expect(parsed.macros[0].actions).toHaveLength(2);

      expect(parsed.macros[1].name).toBe('Sort & Dedupe Lines');
      expect(parsed.macros[1].type).toBe('script');
      expect(parsed.macros[1].scriptCode).toContain('Array.from(set).sort()');
    });

    it('exports empty macro list cleanly', () => {
      const json = exportMacroBundle([]);
      const parsed = JSON.parse(json);
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.app).toBe('notepadxx');
      expect(parsed.macros).toEqual([]);
    });
  });

  describe('Import Engine — Schema & Validation Checks', () => {
    it('successfully imports a valid bundle and performs round-trip restoration', () => {
      const exportedJson = exportMacroBundle([sampleKeystrokeMacro, sampleScriptMacro]);
      const result = importMacroBundle(exportedJson);

      expect(result.valid).toBe(true);
      expect(result.skipped).toBe(0);
      expect(result.errors).toBeUndefined();
      expect(result.macros).toHaveLength(2);

      const [m1, m2] = result.macros;
      expect(m1.id).toBe(sampleKeystrokeMacro.id);
      expect(m1.name).toBe(sampleKeystrokeMacro.name);
      expect(m1.type).toBe('keystroke');
      expect(m1.actions).toEqual(sampleKeystrokeMacro.actions);

      expect(m2.id).toBe(sampleScriptMacro.id);
      expect(m2.name).toBe(sampleScriptMacro.name);
      expect(m2.type).toBe('script');
      expect(m2.scriptCode).toBe(sampleScriptMacro.scriptCode);
    });

    it('rejects empty or whitespace-only JSON content', () => {
      const result1 = importMacroBundle('');
      expect(result1.valid).toBe(false);
      expect(result1.errors?.[0]).toContain('cannot be empty');

      const result2 = importMacroBundle('   \n  ');
      expect(result2.valid).toBe(false);
      expect(result2.errors?.[0]).toContain('cannot be empty');
    });

    it('rejects malformed JSON syntax', () => {
      const result = importMacroBundle('{ "schemaVersion": 1, "app": "notepadxx", macros: [');
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('Invalid JSON syntax');
    });

    it('rejects non-object root', () => {
      const result = importMacroBundle('["not", "an", "object"]');
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('must be a JSON object');
    });

    it('rejects unsupported schemaVersion', () => {
      const json = JSON.stringify({
        schemaVersion: 99,
        app: 'notepadxx',
        macros: [],
      });
      const result = importMacroBundle(json);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('Unsupported bundle schemaVersion: 99');
    });

    it('rejects foreign application bundles', () => {
      const json = JSON.stringify({
        schemaVersion: 1,
        app: 'vscode',
        macros: [],
      });
      const result = importMacroBundle(json);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('Invalid bundle app: "vscode"');
    });

    it('rejects bundles where macros is not an array', () => {
      const json = JSON.stringify({
        schemaVersion: 1,
        app: 'notepadxx',
        macros: 'invalid',
      });
      const result = importMacroBundle(json);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('must be an array');
    });

    it('rejects oversized bundle payloads exceeding 50 MB limit', () => {
      // Simulate oversized string by mocking length
      const largePayload = ' '.repeat(51 * 1024 * 1024);
      const result = importMacroBundle(largePayload);
      expect(result.valid).toBe(false);
      expect(result.errors?.[0]).toContain('exceeds maximum limit');
    });
  });

  describe('Import Engine — Macro Validation & Sanitization', () => {
    it('skips and records errors for individual malformed macros while importing valid ones', () => {
      const bundleWithMixed = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          sampleKeystrokeMacro,
          { name: '', type: 'keystroke', actions: [] }, // Invalid: empty name
          { name: 'Invalid Type', type: 'audio', actions: [] }, // Invalid: unsupported type
          sampleScriptMacro,
        ],
      };

      const result = importMacroBundle(JSON.stringify(bundleWithMixed));
      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(2);
      expect(result.skipped).toBe(2);
      expect(result.errors).toHaveLength(2);
      expect(result.errors?.[0]).toContain('missing a required "name"');
      expect(result.errors?.[1]).toContain('unsupported type');
    });

    it('rejects keystroke macros containing forbidden action IDs', () => {
      const badActions: MacroAction[] = [
        { type: 'action', id: 'app.quit' }, // Blocked action
      ];
      const badMacro = {
        ...sampleKeystrokeMacro,
        actions: badActions,
      };

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [badMacro],
      };

      const result = importMacroBundle(JSON.stringify(bundle));
      expect(result.macros).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.errors?.[0]).toContain('forbidden action ID "app.quit"');
    });

    it('rejects macros with repeatCount outside [1, 10000]', () => {
      const badMacro = {
        ...sampleKeystrokeMacro,
        name: 'Bad RepeatCount Macro',
        repeatCount: 99999,
      };
      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [badMacro],
      };
      const result = importMacroBundle(JSON.stringify(bundle));
      expect(result.macros).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.errors?.[0]).toContain('invalid repeatCount: 99999');
    });

    it('rejects macros containing actions with repeat count outside [1, 10000]', () => {
      const badActionMacro = {
        ...sampleKeystrokeMacro,
        name: 'Bad Action Repeat Macro',
        actions: [
          { type: 'cursor', command: 'cursorDown', repeat: 10001 },
        ],
      };
      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [badActionMacro],
      };
      const result = importMacroBundle(JSON.stringify(bundle));
      expect(result.macros).toHaveLength(0);
      expect(result.skipped).toBe(1);
      expect(result.errors?.[0]).toContain('action at index 0 is malformed');
    });
  });

  describe('Conflict Resolution Strategies', () => {
    const existing: MacroRecord[] = [
      {
        id: 'existing-id-1',
        name: 'My Special Macro',
        type: 'keystroke',
        tags: ['custom'],
        createdAt: 1000,
        updatedAt: 1000,
        actions: [{ type: 'type', text: 'Original Content' }],
      },
    ];

    it('resolves conflicts with strategy "rename" by appending (Imported) and generating new ID', () => {
      const collidingMacro: MacroRecord = {
        id: 'existing-id-1', // Colliding ID
        name: 'My Special Macro', // Colliding Name
        type: 'keystroke',
        tags: ['imported'],
        createdAt: 2000,
        updatedAt: 2000,
        actions: [{ type: 'type', text: 'New Content' }],
      };

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [collidingMacro],
      };

      const result = importMacroBundle(JSON.stringify(bundle), {
        conflictStrategy: 'rename',
        existingMacros: existing,
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);
      expect(result.skipped).toBe(0);

      const imported = result.macros[0];
      expect(imported.id).not.toBe('existing-id-1');
      expect(imported.name).toBe('My Special Macro (Imported)');
      expect(imported.actions).toEqual([{ type: 'type', text: 'New Content' }]);
    });

    it('handles multiple consecutive rename collisions cleanly', () => {
      const existingWithRenames: MacroRecord[] = [
        ...existing,
        {
          id: 'existing-id-2',
          name: 'My Special Macro (Imported)',
          type: 'keystroke',
          tags: [],
          createdAt: 1000,
          updatedAt: 1000,
          actions: [],
        },
      ];

      const collidingMacro: MacroRecord = {
        id: 'existing-id-1',
        name: 'My Special Macro',
        type: 'keystroke',
        tags: [],
        createdAt: 2000,
        updatedAt: 2000,
        actions: [],
      };

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [collidingMacro],
      };

      const result = importMacroBundle(JSON.stringify(bundle), {
        conflictStrategy: 'rename',
        existingMacros: existingWithRenames,
      });

      expect(result.macros[0].name).toBe('My Special Macro (Imported 2)');
    });

    it('resolves conflicts with strategy "overwrite" by keeping the imported macro', () => {
      const collidingMacro: MacroRecord = {
        id: 'existing-id-1',
        name: 'My Special Macro',
        type: 'keystroke',
        tags: ['overwritten'],
        createdAt: 2000,
        updatedAt: 2000,
        actions: [{ type: 'type', text: 'Overwritten Action' }],
      };

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [collidingMacro],
      };

      const result = importMacroBundle(JSON.stringify(bundle), {
        conflictStrategy: 'overwrite',
        existingMacros: existing,
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);
      expect(result.skipped).toBe(0);
      expect(result.macros[0].id).toBe('existing-id-1');
      expect(result.macros[0].tags).toEqual(['overwritten']);
      expect(result.macros[0].actions).toEqual([{ type: 'type', text: 'Overwritten Action' }]);
    });

    it('resolves conflicts with strategy "skip" by omitting the macro and incrementing skipped', () => {
      const collidingMacro: MacroRecord = {
        id: 'existing-id-1',
        name: 'My Special Macro',
        type: 'keystroke',
        tags: [],
        createdAt: 2000,
        updatedAt: 2000,
        actions: [],
      };

      const nonCollidingMacro: MacroRecord = {
        id: 'unique-id-99',
        name: 'Completely Unique Macro',
        type: 'keystroke',
        tags: [],
        createdAt: 3000,
        updatedAt: 3000,
        actions: [],
      };

      const bundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [collidingMacro, nonCollidingMacro],
      };

      const result = importMacroBundle(JSON.stringify(bundle), {
        conflictStrategy: 'skip',
        existingMacros: existing,
      });

      expect(result.valid).toBe(true);
      expect(result.skipped).toBe(1);
      expect(result.macros).toHaveLength(1);
      expect(result.macros[0].id).toBe('unique-id-99');
      expect(result.macros[0].name).toBe('Completely Unique Macro');
    });

    it('supports backward-compatible version "1.0" with generator "Oh My NotepadXX"', () => {
      const legacyBundle = {
        version: '1.0',
        generator: 'Oh My NotepadXX',
        exportDate: Date.now(),
        macros: [
          {
            id: 'legacy-1',
            name: 'Legacy Macro',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'Legacy' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(legacyBundle));
      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(1);
      expect(result.macros[0].name).toBe('Legacy Macro');
    });

    it('resolves duplicate names occurring within the same import bundle', () => {
      const internalDuplicateBundle = {
        schemaVersion: 1,
        app: 'notepadxx',
        macros: [
          {
            id: 'batch-1',
            name: 'Duplicate Item',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'First' }],
          },
          {
            id: 'batch-2',
            name: 'Duplicate Item',
            type: 'keystroke',
            actions: [{ type: 'type', text: 'Second' }],
          },
        ],
      };

      const result = importMacroBundle(JSON.stringify(internalDuplicateBundle), {
        conflictStrategy: 'rename',
      });

      expect(result.valid).toBe(true);
      expect(result.macros).toHaveLength(2);
      expect(result.macros[0].name).toBe('Duplicate Item');
      expect(result.macros[1].name).toBe('Duplicate Item (Imported)');
    });
  });

  describe('Namespace Export Contract', () => {
    it('exports all utilities under macroBundle namespace', () => {
      expect(macroBundle.BUNDLE_APP_NAME).toBe('notepadxx');
      expect(macroBundle.BUNDLE_SCHEMA_VERSION).toBe(1);
      expect(typeof macroBundle.exportMacroBundle).toBe('function');
      expect(typeof macroBundle.importMacroBundle).toBe('function');
    });
  });
});
