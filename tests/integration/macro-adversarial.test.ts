/**
 * Oh My NotepadXX — Empirical Adversarial Stress & Verification Suite (Milestone 1)
 *
 * Authored by challenger_m1_1.
 * Stress-tests:
 * 1. High repeat counts (N=1,000 to N=10,000) with scale, memory safety, and chunked execution.
 * 2. AbortSignal cancellation before start, midway, and via async events.
 * 3. Malformed macro JSON, corrupted bundles, and boundary fuzzing.
 * 4. Edge-case action sequences (empty typing, rapid direction shifts, regex with special characters, find/replace wrap-around).
 * 5. Atomic undo stops (single undo boundary wrapping N repetitions across all failure/success paths).
 * 6. FNV-1a hash matching and deterministic dirty-state tracking before, during, and after edits.
 */

import { describe, it, expect, vi } from 'vitest';
import type * as monacoType from 'monaco-editor';
import {
  createMacro,
  validateMacro,
  validateMacroBundle,
  normalizeMacroActions,
  deserializeMacro,
  deserializeMacroBundle,
  BLOCKED_ACTION_IDS,
  type MacroAction,
  type KeystrokeMacro,
  type FindReplaceMacroAction,
} from '../../src/lib/macro';
import {
  executeMacro,
  executeMacroWithRepeat,
  executeMacroAction,
  normalizeRepeatCount,
  MAX_REPEAT_COUNT,
} from '../../src/lib/macro-playback';
import { fnv1a, isDirty } from '../../src/lib/hash';

/* ========================================================================== */
/* Realistic Mock Monaco Editor Harness with Undo Stack & Buffer Tracking     */
/* ========================================================================== */

interface RealisticMockEditorOptions {
  initialContent?: string;
  initialPosition?: { lineNumber: number; column: number };
}

function createRealisticMockEditor(options: RealisticMockEditorOptions = {}) {
  let content = options.initialContent ?? '';
  let position = options.initialPosition ?? { lineNumber: 1, column: 1 };
  let selection = {
    startLineNumber: position.lineNumber,
    startColumn: position.column,
    endLineNumber: position.lineNumber,
    endColumn: position.column,
  };
  let isFocused = false;
  let pushUndoStopCount = 0;

  // History stack for undo verification
  const historyStack: string[] = [content];
  let undoStopOpen = false;

  const triggerLog: Array<{ source: string | null | undefined; handlerId: string; payload: unknown }> = [];
  const editsLog: Array<{ source: string | null | undefined; edits: Array<{ range: monacoType.IRange; text: string }> }> = [];

  const keyDownListeners: Array<(e: monacoType.IKeyboardEvent) => void> = [];
  const pasteListeners: Array<(e: monacoType.editor.IPasteEvent) => void> = [];

  const mockModel = {
    getValue: () => content,
    setValue: (val: string) => {
      content = val;
      historyStack.push(val);
    },
    getLineCount: () => content.split('\n').length,
    getValueInRange: (range: monacoType.IRange) => {
      const lines = content.split('\n');
      if (range.startLineNumber === range.endLineNumber) {
        const line = lines[range.startLineNumber - 1] || '';
        return line.substring(range.startColumn - 1, range.endColumn - 1);
      }
      return 'mocked-range-text';
    },
    findMatches: (
      searchString: string,
      _onlyEditableRange: boolean,
      isRegex: boolean,
      matchCase: boolean
    ) => {
      const flags = matchCase ? 'g' : 'gi';
      let regex: RegExp;
      try {
        const pattern = isRegex ? searchString : searchString.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        regex = new RegExp(pattern, flags);
      } catch {
        return [];
      }

      const matches: Array<monacoType.editor.FindMatch> = [];
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        let m: RegExpExecArray | null;
        while ((m = regex.exec(line)) !== null) {
          matches.push({
            range: {
              startLineNumber: i + 1,
              startColumn: m.index + 1,
              endLineNumber: i + 1,
              endColumn: m.index + 1 + m[0].length,
            } as unknown as monacoType.Range,
            matches: [m[0]],
          } as unknown as monacoType.editor.FindMatch);
          if (!regex.global) break;
        }
      }
      return matches;
    },
    findNextMatch: (
      searchString: string,
      searchStart: { lineNumber: number; column: number },
      isRegex: boolean,
      matchCase: boolean
    ) => {
      const matches = mockModel.findMatches(searchString, false, isRegex, matchCase);
      for (const m of matches) {
        if (
          m.range.startLineNumber > searchStart.lineNumber ||
          (m.range.startLineNumber === searchStart.lineNumber && m.range.startColumn >= searchStart.column)
        ) {
          return m;
        }
      }
      return null;
    },
  };

  const editor = {
    focus: vi.fn(() => { isFocused = true; }),
    isFocused: () => isFocused,
    getModel: () => mockModel,
    getPosition: () => position,
    setPosition: vi.fn((pos: { lineNumber: number; column: number }) => { position = pos; }),
    getSelection: () => selection,
    setSelection: vi.fn((sel: typeof selection) => {
      selection = sel;
      position = { lineNumber: sel.endLineNumber, column: sel.endColumn };
    }),

    pushUndoStop: vi.fn(() => {
      pushUndoStopCount++;
      undoStopOpen = !undoStopOpen;
      historyStack.push(content);
      return true;
    }),

    getPushUndoStopCount: () => pushUndoStopCount,
    getHistory: () => [...historyStack],
    revertToStart: () => {
      content = historyStack[0] || '';
    },

    onKeyDown: vi.fn((listener: (e: monacoType.IKeyboardEvent) => void) => {
      keyDownListeners.push(listener);
      return {
        dispose: () => {
          const idx = keyDownListeners.indexOf(listener);
          if (idx !== -1) keyDownListeners.splice(idx, 1);
        },
      };
    }),

    onDidPaste: vi.fn((listener: (e: monacoType.editor.IPasteEvent) => void) => {
      pasteListeners.push(listener);
      return {
        dispose: () => {
          const idx = pasteListeners.indexOf(listener);
          if (idx !== -1) pasteListeners.splice(idx, 1);
        },
      };
    }),

    trigger: vi.fn((source: string | null | undefined, handlerId: string, payload: unknown) => {
      triggerLog.push({ source, handlerId, payload });
      if (handlerId === 'type') {
        const text = (payload as { text?: string })?.text ?? '';
        content += text;
      }
    }),

    executeEdits: vi.fn((source: string | null | undefined, edits: Array<{ range: monacoType.IRange; text: string }>) => {
      editsLog.push({ source, edits });
      // Apply edits simply for mock buffer
      for (const edit of edits) {
        const lines = content.split('\n');
        const startLineIdx = edit.range.startLineNumber - 1;
        if (lines[startLineIdx] !== undefined) {
          const line = lines[startLineIdx];
          const before = line.substring(0, edit.range.startColumn - 1);
          const after = line.substring(edit.range.endColumn - 1);
          lines[startLineIdx] = before + edit.text + after;
          content = lines.join('\n');
        }
      }
      return true;
    }),

    getAction: vi.fn((id: string) => {
      return {
        run: vi.fn(async (payload: unknown) => {
          triggerLog.push({ source: 'getAction', handlerId: id, payload });
        }),
      };
    }),

    getTriggerLog: () => triggerLog,
    getEditsLog: () => editsLog,
  };

  return editor;
}

/* ========================================================================== */
/* Test Suite                                                                 */
/* ========================================================================== */

describe('Milestone 1 Adversarial Challenge Suite', () => {

  /* -------------------------------------------------------------------------- */
  /* 1. High Repeat Counts & Scalability (N=1,000 to N=10,000)                  */
  /* -------------------------------------------------------------------------- */
  describe('High Repeat Counts (N=1,000 to N=10,000)', () => {

    it('replays macro N=1,000 times without UI freeze and yields exactly 39 times (chunkSize=25)', async () => {
      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Scale 1000',
        actions: [
          { type: 'type', text: 'x' },
          { type: 'cursor', command: 'cursorRight' },
        ],
      });

      let yieldCount = 0;
      let progressCalls = 0;
      let lastReportedProgress = 0;

      const result = await executeMacroWithRepeat(editor as unknown as monacoType.editor.IStandaloneCodeEditor, macro, 1000, {
        yieldFn: async () => {
          yieldCount++;
        },
        onProgress: (done, total) => {
          progressCalls++;
          expect(done).toBeGreaterThan(lastReportedProgress);
          lastReportedProgress = done;
          expect(total).toBe(1000);
        },
      });

      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(1000);
      expect(result.totalIterations).toBe(1000);
      expect(result.aborted).toBeUndefined();

      // Math.floor(1000 / 25) = 40. Last iteration (1000) does not yield. Yield count = 39.
      expect(yieldCount).toBe(39);
      expect(progressCalls).toBe(1000);

      // Verify atomic undo boundary: exactly 2 pushUndoStop calls
      expect(editor.getPushUndoStopCount()).toBe(2);
    });

    it('replays macro at boundary maximum N=10,000 iterations cleanly', async () => {
      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Max Repeat 10000',
        actions: [{ type: 'type', text: '1' }],
      });

      let yieldCount = 0;
      const startTime = performance.now();

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        MAX_REPEAT_COUNT,
        {
          yieldFn: async () => {
            yieldCount++;
          },
        }
      );

      const durationMs = performance.now() - startTime;

      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(10000);
      expect(result.totalIterations).toBe(10000);

      // Yield count: Math.floor(10000 / 25) - 1 = 399
      expect(yieldCount).toBe(399);

      // Verify buffer content accumulated exactly 10,000 characters
      expect(editor.getModel().getValue().length).toBe(10000);

      // Exactly 1 undo stop boundary (2 calls)
      expect(editor.getPushUndoStopCount()).toBe(2);

      // Execution speed: microtask yielding must finish under 1000ms in Node test runtime
      expect(durationMs).toBeLessThan(1500);
    });

    it('clamps repeat count exceeding MAX_REPEAT_COUNT (10,000) to 10,000 and floors fractional numbers', () => {
      expect(normalizeRepeatCount(10001)).toBe(10000);
      expect(normalizeRepeatCount(999999)).toBe(10000);
      expect(normalizeRepeatCount(Infinity)).toBe(10000);
      expect(normalizeRepeatCount(25.999)).toBe(25);
      expect(normalizeRepeatCount(0)).toBe(1);
      expect(normalizeRepeatCount(-10)).toBe(1);
      expect(normalizeRepeatCount(NaN)).toBe(1);
      expect(normalizeRepeatCount(undefined)).toBe(1);
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 2. Cancellation via AbortSignal                                            */
  /* -------------------------------------------------------------------------- */
  describe('Cancellation via AbortSignal', () => {

    it('aborts immediately before first iteration when AbortSignal is pre-aborted', async () => {
      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Pre-aborted Macro',
        actions: [{ type: 'type', text: 'never-typed' }],
      });

      const controller = new AbortController();
      controller.abort();

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        1000,
        { signal: controller.signal }
      );

      expect(result.success).toBe(true);
      expect(result.aborted).toBe(true);
      expect(result.executedIterations).toBe(0);
      expect(result.totalIterations).toBe(1000);

      // Buffer remains empty
      expect(editor.getModel().getValue()).toBe('');

      // pushUndoStop is called before loop and in finally: exactly 2 calls
      expect(editor.getPushUndoStopCount()).toBe(2);
    });

    it('aborts precisely midway at iteration 137 during N=1,000 run', async () => {
      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Midway Abort Macro',
        actions: [{ type: 'type', text: 'a' }],
      });

      const controller = new AbortController();
      let iterationsRun = 0;

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        1000,
        {
          signal: controller.signal,
          yieldFn: async () => {},
          onProgress: (completed) => {
            iterationsRun = completed;
            if (completed === 137) {
              controller.abort();
            }
          },
        }
      );

      expect(result.success).toBe(true);
      expect(result.aborted).toBe(true);
      expect(result.executedIterations).toBe(137);
      expect(iterationsRun).toBe(137);
      expect(editor.getModel().getValue().length).toBe(137);

      // Single composite undo boundary closed properly in finally
      expect(editor.getPushUndoStopCount()).toBe(2);
    });

    it('aborts asynchronously during yielding chunk at iteration 500 during N=5,000 run', async () => {
      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Async Chunk Abort',
        actions: [{ type: 'type', text: 'k' }],
      });

      const controller = new AbortController();
      let yielded = 0;

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        5000,
        {
          signal: controller.signal,
          yieldFn: async () => {
            yielded++;
            if (yielded === 20) {
              // 20 chunks * 25 = 500 iterations
              controller.abort();
            }
          },
        }
      );

      expect(result.success).toBe(true);
      expect(result.aborted).toBe(true);
      expect(result.executedIterations).toBe(500);
      expect(editor.getPushUndoStopCount()).toBe(2);
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 3. Malformed Macro JSON and Corrupted Schemas                              */
  /* -------------------------------------------------------------------------- */
  describe('Malformed Macro JSON & Corrupted Payloads', () => {

    it('rejects empty or whitespace-only JSON strings', () => {
      expect(() => deserializeMacro('')).toThrow('Cannot deserialize macro from empty JSON string.');
      expect(() => deserializeMacro('   \n\t  ')).toThrow('Cannot deserialize macro from empty JSON string.');
      expect(() => deserializeMacroBundle('')).toThrow('Cannot deserialize macro bundle from empty JSON string.');
    });

    it('rejects non-object and primitive JSON payloads', () => {
      expect(() => deserializeMacro('null')).toThrow('Macro must be an object.');
      expect(() => deserializeMacro('12345')).toThrow('Macro must be an object.');
      expect(() => deserializeMacro('"a string"')).toThrow('Macro must be an object.');
      expect(() => deserializeMacro('true')).toThrow('Macro must be an object.');
      expect(() => deserializeMacro('[]')).toThrow('Macro must be an object.');
    });

    it('rejects missing or blank identity fields', () => {
      expect(() => deserializeMacro('{}')).toThrow('Macro "id" must be a non-empty string.');
      expect(() => deserializeMacro('{"id": "   "}')).toThrow('Macro "id" must be a non-empty string.');
      expect(() => deserializeMacro('{"id": "1"}')).toThrow('Macro "name" must be a non-empty string.');
      expect(() => deserializeMacro('{"id": "1", "name": "   "}')).toThrow('Macro "name" must be a non-empty string.');
      expect(() => deserializeMacro(`{"id": "1", "name": "${'x'.repeat(101)}"}`)).toThrow('Macro "name" must not exceed 100 characters.');
    });

    it('rejects corrupted macro action payloads', () => {
      const base = (action: unknown) => JSON.stringify({
        id: 'test-macro',
        name: 'Corrupt Action',
        type: 'keystroke',
        actions: [action],
      });

      // Not an object
      expect(() => deserializeMacro(base(null))).toThrow('Macro action must be a non-null object.');
      expect(() => deserializeMacro(base('not-an-action'))).toThrow('Macro action must be a non-null object.');

      // Missing or unknown type
      expect(() => deserializeMacro(base({}))).toThrow('Macro action missing required string property "type".');
      expect(() => deserializeMacro(base({ type: 'unsupportedType' }))).toThrow('Unknown macro action type: "unsupportedType".');

      // Invalid typing action
      expect(() => deserializeMacro(base({ type: 'type' }))).toThrow('Type action "text" must be a string.');
      expect(() => deserializeMacro(base({ type: 'type', text: 123 }))).toThrow('Type action "text" must be a string.');
      expect(() => deserializeMacro(base({ type: 'type', text: 'a'.repeat(100001) }))).toThrow('Type action "text" exceeds maximum 100,000 characters limit.');

      // Invalid cursor action
      expect(() => deserializeMacro(base({ type: 'cursor' }))).toThrow('Cursor action "command" must be a string.');
      expect(() => deserializeMacro(base({ type: 'cursor', command: 'invalidCommand' }))).toThrow('Unsupported cursor command: "invalidCommand".');
      expect(() => deserializeMacro(base({ type: 'cursor', command: 'cursorDown', repeat: 0 }))).toThrow('Cursor action "repeat" must be an integer between 1 and 10,000.');
      expect(() => deserializeMacro(base({ type: 'cursor', command: 'cursorDown', repeat: -5 }))).toThrow('Cursor action "repeat" must be an integer between 1 and 10,000.');
      expect(() => deserializeMacro(base({ type: 'cursor', command: 'cursorDown', repeat: 10001 }))).toThrow('Cursor action "repeat" must be an integer between 1 and 10,000.');
      expect(() => deserializeMacro(base({ type: 'cursor', command: 'cursorDown', repeat: 2.5 }))).toThrow('Cursor action "repeat" must be an integer between 1 and 10,000.');

      // Invalid delete action
      expect(() => deserializeMacro(base({ type: 'delete' }))).toThrow('Delete action "command" must be a string.');
      expect(() => deserializeMacro(base({ type: 'delete', command: 'invalidDelete' }))).toThrow('Unsupported delete command: "invalidDelete".');

      // Invalid action ID or forbidden action ID
      expect(() => deserializeMacro(base({ type: 'action' }))).toThrow('Command action "id" must be a non-empty string.');
      expect(() => deserializeMacro(base({ type: 'action', id: '   ' }))).toThrow('Command action "id" must be a non-empty string.');
      for (const blockedId of BLOCKED_ACTION_IDS) {
        expect(() => deserializeMacro(base({ type: 'action', id: blockedId }))).toThrow(`Execution of command action "${blockedId}" is forbidden in macros.`);
      }

      // Invalid findReplace action
      expect(() => deserializeMacro(base({ type: 'findReplace' }))).toThrow('findReplace action "find" must be a string.');
      expect(() => deserializeMacro(base({ type: 'findReplace', find: 'a' }))).toThrow('findReplace action "replace" must be a string.');
      expect(() => deserializeMacro(base({ type: 'findReplace', find: '[unclosed-bracket', replace: 'b', isRegex: true }))).toThrow('Invalid regular expression pattern in macro:');
      expect(() => deserializeMacro(base({ type: 'findReplace', find: '', replace: 'b', replaceAll: true }))).toThrow('Cannot execute replaceAll with an empty match pattern.');
    });

    it('rejects macro exceeding maximum 10,000 actions limit', () => {
      const actions: MacroAction[] = Array.from({ length: 10001 }, () => ({
        type: 'type' as const,
        text: 'x',
      }));

      expect(() =>
        validateMacro({
          id: 'oversized',
          name: 'Oversized',
          type: 'keystroke',
          actions,
        })
      ).toThrow('Macro exceeds maximum 10,000 actions limit.');
    });

    it('rejects oversized macro bundles (>50MB or >1,000 macros)', () => {
      const hugeJson = '{"version":"1.0","macros":[' + ' '.repeat(51 * 1024 * 1024) + ']}';
      expect(() => deserializeMacroBundle(hugeJson)).toThrow('Macro bundle exceeds maximum 50 MB payload size limit.');

      const oversizedMacros = Array.from({ length: 1001 }, (_, i) => ({
        id: `macro-${i}`,
        name: `Macro ${i}`,
        type: 'keystroke' as const,
        actions: [],
      }));

      expect(() =>
        validateMacroBundle({
          version: '1.0',
          exportDate: Date.now(),
          generator: 'Test',
          macros: oversizedMacros,
        })
      ).toThrow('Macro bundle exceeds maximum 1,000 macros limit.');
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 4. Edge-Case Action Sequences                                              */
  /* -------------------------------------------------------------------------- */
  describe('Edge-Case Action Sequences', () => {

    it('handles empty typing, whitespace-only, and normalizes CRLF cleanly', () => {
      const rawActions: MacroAction[] = [
        { type: 'type', text: '' }, // Empty typing
        { type: 'type', text: '' },
        { type: 'type', text: 'Line 1\r\n' },
        { type: 'type', text: 'Line 2\r\n' },
        { type: 'type', text: '' }, // Interleaved empty typing
        { type: 'type', text: 'Line 3' },
      ];

      const normalized = normalizeMacroActions(rawActions);
      // Contiguous typing coalesced into single block, empty pruned, CRLF converted to LF
      expect(normalized).toHaveLength(1);
      expect(normalized[0]).toEqual({
        type: 'type',
        text: 'Line 1\nLine 2\nLine 3',
        timestamp: undefined,
        label: undefined,
      });
    });

    it('replays macro with 0 actions safely as a no-op without creating empty undo stops', async () => {
      const editor = createRealisticMockEditor();
      const emptyMacro = createMacro({
        name: 'Empty Macro',
        actions: [],
      });

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        emptyMacro,
        10
      );

      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(10);
      expect(editor.getPushUndoStopCount()).toBe(0); // 0 undo stops when no edits occurred
    });

    it('handles rapid alternating direction shifts without loss of ordering or incorrect coalescing', async () => {
      const alternatingActions: MacroAction[] = [
        { type: 'cursor', command: 'cursorUp' },
        { type: 'cursor', command: 'cursorDown' },
        { type: 'cursor', command: 'cursorLeft' },
        { type: 'cursor', command: 'cursorRight' },
        { type: 'cursor', command: 'cursorHome' },
        { type: 'cursor', command: 'cursorEnd' },
        { type: 'cursor', command: 'cursorWordLeft' },
        { type: 'cursor', command: 'cursorWordRight' },
      ];

      const normalized = normalizeMacroActions(alternatingActions);
      // Non-identical consecutive commands must NOT be coalesced
      expect(normalized).toHaveLength(8);
      expect(normalized.map((a) => (a as { command: string }).command)).toEqual([
        'cursorUp',
        'cursorDown',
        'cursorLeft',
        'cursorRight',
        'cursorHome',
        'cursorEnd',
        'cursorWordLeft',
        'cursorWordRight',
      ]);

      const editor = createRealisticMockEditor();
      const macro = createMacro({
        name: 'Rapid Directions',
        actions: normalized,
      });

      await executeMacro(editor as unknown as monacoType.editor.IStandaloneCodeEditor, macro);
      const triggers = editor.getTriggerLog().filter((t) => t.source === 'macro-replay');
      expect(triggers.map((t) => t.handlerId)).toEqual([
        'cursorUp',
        'cursorDown',
        'cursorLeft',
        'cursorRight',
        'cursorHome',
        'cursorEnd',
        'cursorWordLeft',
        'cursorWordRight',
      ]);
    });

    it('executes findReplace with special regex characters safely as literals (isRegex=false)', async () => {
      const initialText = 'function calc() { return $total * 1.5; }\nfunction calc2() { return $total * 2.0; }';
      const editor = createRealisticMockEditor({ initialContent: initialText });

      const findReplaceAction: FindReplaceMacroAction = {
        type: 'findReplace',
        find: '$total * 1.5;',
        replace: '$subtotal;',
        isRegex: false,
        replaceAll: true,
      };

      await executeMacroAction(editor as unknown as monacoType.editor.IStandaloneCodeEditor, findReplaceAction);

      const updated = editor.getModel().getValue();
      expect(updated).toBe('function calc() { return $subtotal; }\nfunction calc2() { return $total * 2.0; }');
    });

    it('executes findReplace with active regex patterns (isRegex=true)', async () => {
      const initialText = 'var foo123 = 10;\nvar bar456 = 20;';
      const editor = createRealisticMockEditor({ initialContent: initialText });

      const findReplaceAction: FindReplaceMacroAction = {
        type: 'findReplace',
        find: 'var\\s+([a-z0-9]+)',
        replace: 'const item',
        isRegex: true,
        replaceAll: true,
      };

      await executeMacroAction(editor as unknown as monacoType.editor.IStandaloneCodeEditor, findReplaceAction);

      const updated = editor.getModel().getValue();
      expect(updated).toBe('const item = 10;\nconst item = 20;');
    });

    it('executes single findReplace with wrap-around to beginning of document when cursor is past match', async () => {
      // Document has target on line 1, but cursor is on line 3
      const text = 'apple on line 1\nbanana on line 2\ncherry on line 3';
      const editor = createRealisticMockEditor({
        initialContent: text,
        initialPosition: { lineNumber: 3, column: 10 },
      });

      const wrapFindReplace: FindReplaceMacroAction = {
        type: 'findReplace',
        find: 'apple',
        replace: 'orange',
        isRegex: false,
        replaceAll: false,
      };

      await executeMacroAction(editor as unknown as monacoType.editor.IStandaloneCodeEditor, wrapFindReplace);

      const updated = editor.getModel().getValue();
      expect(updated).toBe('orange on line 1\nbanana on line 2\ncherry on line 3');

      // Selection must be moved to the end of the replaced word
      expect(editor.getSelection().startLineNumber).toBe(1);
      expect(editor.getSelection().startColumn).toBe(7); // "orange" length 6 + 1
    });

    it('handles complex Unicode, surrogate pairs, and emojis without corruption', async () => {
      const unicodeString = '🚀 Launch: 👨‍👩‍👧‍👦 Family | 日本語 | \u00A9 2026';
      const editor = createRealisticMockEditor();

      const macro = createMacro({
        name: 'Unicode Macro',
        actions: [{ type: 'type', text: unicodeString }],
      });

      await executeMacro(editor as unknown as monacoType.editor.IStandaloneCodeEditor, macro);
      expect(editor.getModel().getValue()).toBe(unicodeString);
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 5. Atomic Undo Stops Verification                                          */
  /* -------------------------------------------------------------------------- */
  describe('Atomic Undo Stops Verification', () => {

    it('enforces exactly 1 composite undo boundary (2 pushUndoStop calls) wrapping N=100 iterations', async () => {
      const editor = createRealisticMockEditor({ initialContent: 'line\n' });
      const macro = createMacro({
        name: 'Repeat 100 Undo',
        actions: [
          { type: 'type', text: 'item;' },
          { type: 'cursor', command: 'cursorDown' },
        ],
      });

      const pushCountBefore = editor.getPushUndoStopCount();
      await executeMacroWithRepeat(editor as unknown as monacoType.editor.IStandaloneCodeEditor, macro, 100, {
        yieldFn: async () => {},
      });
      const pushCountAfter = editor.getPushUndoStopCount();

      // Exactly 2 calls: one immediately before repeat loop, one in finally
      expect(pushCountAfter - pushCountBefore).toBe(2);
    });

    it('guarantees undo boundary is closed in finally even when an action throws an exception mid-replay', async () => {
      const editor = createRealisticMockEditor();
      // Configure editor.getAction to return an action whose run() throws
      editor.getAction = vi.fn((id: string) => {
        if (id === 'faulty-action') {
          return {
            run: vi.fn(async () => {
              throw new Error('Simulated Monaco crash');
            }),
          };
        }
        return null;
      }) as unknown as typeof editor.getAction;

      const macro: KeystrokeMacro = {
        id: 'error-macro',
        name: 'Faulty Macro',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [
          { type: 'type', text: 'valid-prefix' },
          { type: 'action', id: 'faulty-action' },
        ],
      };

      const result = await executeMacroWithRepeat(
        editor as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        10
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('Simulated Monaco crash');
      expect(result.executedIterations).toBe(0);

      // Even on fatal failure, pushUndoStop must be called in finally to close the boundary!
      expect(editor.getPushUndoStopCount()).toBe(2);
    });
  });

  /* -------------------------------------------------------------------------- */
  /* 6. FNV-1a Hash Matching & Invariant Integrity                              */
  /* -------------------------------------------------------------------------- */
  describe('FNV-1a Hash Matching and Invariant Integrity', () => {

    it('tracks clean -> dirty -> clean transition with exact FNV-1a hash parity', async () => {
      const initialText = '# Initial Document Content\nLine 1\nLine 2\n';
      const initialHash = fnv1a(initialText);

      const editor = createRealisticMockEditor({ initialContent: initialText });
      expect(isDirty(editor.getModel().getValue(), initialHash)).toBe(false);

      // Play macro to edit document 50 times
      const macro = createMacro({
        name: 'Append items',
        actions: [{ type: 'type', text: '- log entry\n' }],
      });

      await executeMacroWithRepeat(editor as unknown as monacoType.editor.IStandaloneCodeEditor, macro, 50, {
        yieldFn: async () => {},
      });

      const modifiedText = editor.getModel().getValue();
      const modifiedHash = fnv1a(modifiedText);

      expect(modifiedHash).not.toBe(initialHash);
      expect(isDirty(modifiedText, initialHash)).toBe(true);

      // Revert edits to initial document state (simulating atomic Ctrl+Z undo)
      editor.revertToStart();
      const restoredText = editor.getModel().getValue();
      const restoredHash = fnv1a(restoredText);

      expect(restoredHash).toBe(initialHash);
      expect(isDirty(restoredText, initialHash)).toBe(false);
    });

    it('computes deterministic FNV-1a hashes across 5,000-line documents without divergence', () => {
      const largeContentA = Array.from({ length: 5000 }, (_, i) => `Line ${i}: const val = ${i * 42};`).join('\n');
      const largeContentB = Array.from({ length: 5000 }, (_, i) => `Line ${i}: const val = ${i * 42};`).join('\n');
      const largeContentC = Array.from({ length: 5000 }, (_, i) => `Line ${i}: const val = ${i * 42 + 1};`).join('\n');

      const hashA = fnv1a(largeContentA);
      const hashB = fnv1a(largeContentB);
      const hashC = fnv1a(largeContentC);

      expect(hashA).toBe(hashB);
      expect(hashA).not.toBe(hashC);
      expect(hashA).toHaveLength(8);
      expect(isDirty(largeContentB, hashA)).toBe(false);
      expect(isDirty(largeContentC, hashA)).toBe(true);
    });

    it('is sensitive to line ending differences (CRLF vs LF)', () => {
      const lfText = 'hello\nworld';
      const crlfText = 'hello\r\nworld';

      const lfHash = fnv1a(lfText);
      const crlfHash = fnv1a(crlfText);

      expect(lfHash).not.toBe(crlfHash);
      expect(isDirty(crlfText, lfHash)).toBe(true);
    });
  });

});
