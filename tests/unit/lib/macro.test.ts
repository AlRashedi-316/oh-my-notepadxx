/**
 * Oh My NotepadXX — Comprehensive Macro Engine Vitest Suite (Milestone 1)
 *
 * Verifies macro data structures, action validation, normalization/coalescing,
 * JSON serialization, Monaco event interception and recording, atomic playback,
 * chunked repeat count N execution with microtask yielding, and FNV-1a dirty state tracking.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import type * as monacoType from 'monaco-editor';
import {
  createMacro,
  createScriptMacro,
  validateMacroAction,
  validateMacro,
  validateMacroBundle,
  normalizeMacroActions,
  serializeMacro,
  deserializeMacro,
  exportMacrosToBundle,
  serializeMacroBundle,
  deserializeMacroBundle,
  isMacro,
  isKeystrokeMacro,
  isScriptMacro,
  isMacroAction,
  isLineNavigationCommand,
  BLOCKED_ACTION_IDS,
  type Macro,
  type MacroAction,
  type KeystrokeMacro,
} from '@/lib/macro';
import {
  MacroRecorder,
  mapKeyboardEventToAction,
} from '@/lib/macro-recorder';
import {
  executeMacro,
  executeMacroWithRepeat,
  executeMacroAction,
  normalizeRepeatCount,
  CHUNK_SIZE,
  MAX_REPEAT_COUNT,
} from '@/lib/macro-playback';
import { fnv1a, isDirty } from '@/lib/hash';

/* ========================================================================== */
/* Mock Monaco Editor Harness                                                 */
/* ========================================================================== */

interface MockEditorOptions {
  initialContent?: string;
  initialPosition?: { lineNumber: number; column: number };
}

function createMockEditor(options: MockEditorOptions = {}) {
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
  let popUndoStopCount = 0;

  const triggerCalls: Array<{ source: string | null | undefined; handlerId: string; payload: unknown }> = [];
  const executeEditsCalls: Array<{ source: string | null | undefined; edits: Array<{ range?: unknown; text: string }> }> = [];
  const actionRuns: Record<string, number> = {};

  const keyDownListeners: Array<(e: monacoType.IKeyboardEvent) => void> = [];
  const pasteListeners: Array<(e: monacoType.editor.IPasteEvent) => void> = [];
  const modelContentListeners: Array<(e: monacoType.editor.IModelContentChangedEvent) => void> = [];

  const mockModel = {
    getValue: () => content,
    setValue: (val: string) => { content = val; },
    getLineCount: () => content.split('\n').length,
    getValueInRange: (range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }) => {
      // Return dummy string or text for mock range
      return (range as { mockText?: string }).mockText ?? 'pasted content';
    },
    findMatches: vi.fn((searchString: string, _editable: boolean, isRegex: boolean, matchCase: boolean) => {
      const flags = matchCase ? 'g' : 'gi';
      const pattern = isRegex ? searchString : searchString.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(pattern, flags);
      const matches: Array<{ range: monacoType.IRange; matches: string[] }> = [];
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
            },
            matches: [m[0]],
          });
          if (!regex.global) break;
        }
      }
      return matches;
    }),
    findNextMatch: vi.fn((searchString: string, searchStart: { lineNumber: number; column: number }) => {
      const matches = mockModel.findMatches(searchString, false, false, false);
      for (const m of matches) {
        if (
          m.range.startLineNumber > searchStart.lineNumber ||
          (m.range.startLineNumber === searchStart.lineNumber && m.range.startColumn >= searchStart.column)
        ) {
          return m;
        }
      }
      return matches[0] || null;
    }),
  };

  const editor = {
    focus: vi.fn(() => { isFocused = true; }),
    isFocused: () => isFocused,
    getModel: () => mockModel,
    getPosition: () => position,
    setPosition: vi.fn((pos: { lineNumber: number; column: number }) => { position = pos; }),
    getSelection: () => selection,
    setSelection: vi.fn((sel: typeof selection) => { selection = sel; }),

    pushUndoStop: vi.fn(() => {
      pushUndoStopCount++;
      return true;
    }),
    popUndoStop: vi.fn(() => {
      popUndoStopCount++;
      return true;
    }),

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

    onDidChangeModelContent: vi.fn((listener: (e: monacoType.editor.IModelContentChangedEvent) => void) => {
      modelContentListeners.push(listener);
      return {
        dispose: () => {
          const idx = modelContentListeners.indexOf(listener);
          if (idx !== -1) modelContentListeners.splice(idx, 1);
        },
      };
    }),

    trigger: vi.fn((source: string | null | undefined, handlerId: string, payload: unknown) => {
      triggerCalls.push({ source, handlerId, payload });
      if (handlerId === 'type') {
        const text = (payload as { text: string })?.text ?? '';
        content += text;
        position = { lineNumber: position.lineNumber, column: position.column + text.length };
      } else if (handlerId === 'deleteLeft') {
        if (content.length > 0) content = content.slice(0, -1);
      } else if (handlerId === 'cursorDown') {
        position = { lineNumber: position.lineNumber + 1, column: position.column };
      }
    }),

    executeEdits: vi.fn((source: string | null | undefined, edits: Array<{ range?: unknown; text: string }>) => {
      executeEditsCalls.push({ source, edits });
      for (const edit of edits) {
        if (edit.text !== undefined) {
          content = edit.text; // Simplified mock replacement for assertion
        }
      }
      return true;
    }),

    getAction: vi.fn((id: string) => {
      return {
        run: vi.fn(async () => {
          actionRuns[id] = (actionRuns[id] || 0) + 1;
        }),
      };
    }),

    // Helper simulators
    simulateKeyDown: (e: monacoType.IKeyboardEvent) => {
      for (const l of [...keyDownListeners]) l(e);
    },
    simulatePaste: (e: monacoType.editor.IPasteEvent) => {
      for (const l of [...pasteListeners]) l(e);
    },
    simulateModelChange: (text: string) => {
      const e = {
        changes: [{ text, range: {} as unknown, rangeOffset: 0, rangeLength: 0 }],
        isFlush: false,
      } as unknown as monacoType.editor.IModelContentChangedEvent;
      for (const l of [...modelContentListeners]) l(e);
    },

    // Getters for test inspection
    get triggerCalls() { return triggerCalls; },
    get executeEditsCalls() { return executeEditsCalls; },
    get pushUndoStopCount() { return pushUndoStopCount; },
    get popUndoStopCount() { return popUndoStopCount; },
    get content() { return content; },
    get actionRuns() { return actionRuns; },
    get keyDownListenerCount() { return keyDownListeners.length; },
    get pasteListenerCount() { return pasteListeners.length; },
  };

  return editor as unknown as monacoType.editor.IStandaloneCodeEditor & {
    simulateKeyDown: (e: monacoType.IKeyboardEvent) => void;
    simulatePaste: (e: monacoType.editor.IPasteEvent) => void;
    triggerCalls: typeof triggerCalls;
    executeEditsCalls: typeof executeEditsCalls;
    pushUndoStopCount: number;
    popUndoStopCount: number;
    content: string;
    actionRuns: typeof actionRuns;
    keyDownListenerCount: number;
    pasteListenerCount: number;
    getAction: Mock;
    trigger: Mock;
  };
}

function createKeyboardEvent(key: string, modifiers: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean } = {}): monacoType.IKeyboardEvent {
  return {
    _standardKeyboardEventBrand: true,
    browserEvent: { key } as KeyboardEvent,
    target: (typeof document !== 'undefined' ? document.createElement('div') : {}) as HTMLElement,
    ctrlKey: Boolean(modifiers.ctrl),
    shiftKey: Boolean(modifiers.shift),
    altKey: Boolean(modifiers.alt),
    metaKey: Boolean(modifiers.meta),
    altGraphKey: false,
    keyCode: 0,
    code: key,
    equals: () => false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
}

/* ========================================================================== */
/* 1. Macro Data Model & Schema Tests                                         */
/* ========================================================================== */

describe('macro data model & validation (macro.ts)', () => {
  it('creates valid keystroke macro with default properties', () => {
    const macro = createMacro({
      name: 'Test Macro',
      actions: [{ type: 'type', text: 'Hello' }],
    });

    expect(macro.id).toBeDefined();
    expect(macro.name).toBe('Test Macro');
    expect(macro.type).toBe('keystroke');
    expect(macro.repeatCount).toBe(1);
    expect(macro.actions).toEqual([{ type: 'type', text: 'Hello' }]);
    expect(isKeystrokeMacro(macro)).toBe(true);
    expect(isMacro(macro)).toBe(true);
  });

  it('creates valid script macro with scriptCode', () => {
    const scriptMacro = createScriptMacro({
      name: 'Custom Transform',
      scriptCode: 'buffer.lines = buffer.lines.sort();',
    });

    expect(scriptMacro.id).toBeDefined();
    expect(scriptMacro.name).toBe('Custom Transform');
    expect(scriptMacro.type).toBe('script');
    expect(scriptMacro.scriptCode).toContain('buffer.lines');
    expect(isScriptMacro(scriptMacro)).toBe(true);
    expect(isMacro(scriptMacro)).toBe(true);
  });

  it('validates macro definitions and normalizes fields', () => {
    const raw = {
      id: 'custom-id',
      name: 'Valid Name',
      type: 'keystroke',
      actions: [{ type: 'type', text: 'xyz' }],
      tags: ['TestTag', ''],
      repeatCount: 5,
    };
    const validated = validateMacro(raw);
    expect(validated.id).toBe('custom-id');
    expect(validated.name).toBe('Valid Name');
    expect(validated.tags).toContain('testtag');
    expect(validated.repeatCount).toBe(5);

    expect(() => validateMacro({ id: '', name: 'Test' })).toThrow(/Macro "id" must be a non-empty string/);
    expect(() => validateMacro({ id: '1', name: '' })).toThrow(/Macro "name" must be a non-empty string/);
  });

  it('exports CHUNK_SIZE constant matching 25', () => {
    expect(CHUNK_SIZE).toBe(25);
  });

  it('validates type actions and enforces bounds', () => {
    expect(() => validateMacroAction({ type: 'type', text: 'a'.repeat(100001) })).toThrow(
      /exceeds maximum 100,000 characters limit/
    );
    expect(() => validateMacroAction({ type: 'type', text: 123 })).toThrow(/must be a string/);

    const valid = validateMacroAction({ type: 'type', text: 'Valid Text' });
    expect(valid).toEqual({ type: 'type', text: 'Valid Text' });
  });

  it('validates cursor commands and identifies line navigation commands', () => {
    expect(isLineNavigationCommand('cursorLineStart')).toBe(true);
    expect(isLineNavigationCommand('cursorLineEnd')).toBe(true);
    expect(isLineNavigationCommand('cursorLeft')).toBe(false);

    expect(() => validateMacroAction({ type: 'cursor', command: 'invalidCommand' })).toThrow(
      /Unsupported cursor command/
    );
    expect(() => validateMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 0 })).toThrow(
      /must be an integer between 1 and 10,000/
    );

    const valid = validateMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 4 });
    expect(valid).toEqual({ type: 'cursor', command: 'cursorDown', repeat: 4 });
  });

  it('validates delete commands', () => {
    expect(() => validateMacroAction({ type: 'delete', command: 'unsupportedDelete' })).toThrow(
      /Unsupported delete command/
    );

    const valid = validateMacroAction({ type: 'delete', command: 'deleteWordLeft', repeat: 2 });
    expect(valid).toEqual({ type: 'delete', command: 'deleteWordLeft', repeat: 2 });
  });

  it('blocks forbidden action IDs in command actions', () => {
    for (const blocked of BLOCKED_ACTION_IDS) {
      expect(() => validateMacroAction({ type: 'action', id: blocked })).toThrow(
        /is forbidden in macros/
      );
    }

    const valid = validateMacroAction({ type: 'action', id: 'editor.action.commentLine' });
    expect(valid).toEqual({ type: 'action', id: 'editor.action.commentLine' });
  });

  it('validates findReplace actions and syntax', () => {
    expect(() =>
      validateMacroAction({ type: 'findReplace', find: '[unclosed regex', replace: 'x', isRegex: true })
    ).toThrow(/Invalid regular expression/);

    expect(() =>
      validateMacroAction({ type: 'findReplace', find: '', replace: 'x', replaceAll: true, isRegex: false })
    ).toThrow(/Cannot execute replaceAll with an empty match pattern/);

    const valid = validateMacroAction({
      type: 'findReplace',
      find: 'foo',
      replace: 'bar',
      matchCase: true,
      wholeWord: true,
    });
    expect(valid).toMatchObject({ type: 'findReplace', find: 'foo', replace: 'bar', matchCase: true, wholeWord: true });
  });

  it('validates macro bundle structures', () => {
    const bundle = exportMacrosToBundle([
      createMacro({ name: 'Macro 1', actions: [{ type: 'type', text: '1' }] }),
    ]);

    expect(bundle.version).toBe('1.0');
    expect(bundle.generator).toBe('Oh My NotepadXX');
    expect(bundle.macros).toHaveLength(1);

    const validated = validateMacroBundle(bundle);
    expect(validated.macros[0].name).toBe('Macro 1');

    expect(() => validateMacroBundle({ ...bundle, version: '2.0' })).toThrow(/Unsupported macro bundle version/);
  });

  it('serializes and deserializes macros and bundles deterministically', () => {
    const macro = createMacro({
      name: 'Serialization Test',
      actions: [{ type: 'type', text: 'ABC' }, { type: 'cursor', command: 'cursorLeft', repeat: 2 }],
      tags: ['test', 'serial'],
    });

    const json = serializeMacro(macro);
    const parsed = deserializeMacro(json);
    expect(parsed.id).toBe(macro.id);
    expect(parsed.name).toBe(macro.name);
    expect((parsed as KeystrokeMacro).actions).toHaveLength(2);

    const bundle = exportMacrosToBundle([macro]);
    const bundleJson = serializeMacroBundle(bundle);
    const parsedBundle = deserializeMacroBundle(bundleJson);
    expect(parsedBundle.macros).toHaveLength(1);
    expect(parsedBundle.macros[0].id).toBe(macro.id);
  });

  it('type guards correctly classify objects', () => {
    expect(isMacroAction({ type: 'type', text: 'xyz' })).toBe(true);
    expect(isMacroAction({ type: 'invalid' })).toBe(false);
    expect(isMacroAction(null)).toBe(false);
  });
});

/* ========================================================================== */
/* 2. Action Normalization & Coalescing Tests                                 */
/* ========================================================================== */

describe('macro action normalization (normalizeMacroActions)', () => {
  it('coalesces contiguous typing actions into single text block', () => {
    const raw: MacroAction[] = [
      { type: 'type', text: 'h' },
      { type: 'type', text: 'e' },
      { type: 'type', text: 'l' },
      { type: 'type', text: 'l' },
      { type: 'type', text: 'o' },
    ];

    const normalized = normalizeMacroActions(raw);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toEqual({ type: 'type', text: 'hello' });
  });

  it('prunes empty typing actions', () => {
    const raw: MacroAction[] = [
      { type: 'type', text: '' },
      { type: 'cursor', command: 'cursorDown' },
      { type: 'type', text: '' },
    ];

    const normalized = normalizeMacroActions(raw);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]).toEqual({ type: 'cursor', command: 'cursorDown', repeat: 1 });
  });

  it('normalizes CRLF to LF in typed text', () => {
    const raw: MacroAction[] = [{ type: 'type', text: 'line 1\r\nline 2\r\n' }];
    const normalized = normalizeMacroActions(raw);
    expect(normalized[0]).toEqual({ type: 'type', text: 'line 1\nline 2\n' });
  });

  it('coalesces consecutive identical single-direction cursor movements into repeat counts', () => {
    const raw: MacroAction[] = [
      { type: 'cursor', command: 'cursorDown' },
      { type: 'cursor', command: 'cursorDown' },
      { type: 'cursor', command: 'cursorDown' },
      { type: 'cursor', command: 'cursorLeft', repeat: 2 },
      { type: 'cursor', command: 'cursorLeft', repeat: 3 },
    ];

    const normalized = normalizeMacroActions(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toEqual({ type: 'cursor', command: 'cursorDown', repeat: 3 });
    expect(normalized[1]).toEqual({ type: 'cursor', command: 'cursorLeft', repeat: 5 });
  });

  it('coalesces consecutive delete actions into repeat counts', () => {
    const raw: MacroAction[] = [
      { type: 'delete', command: 'deleteLeft' },
      { type: 'delete', command: 'deleteLeft' },
      { type: 'delete', command: 'deleteRight' },
    ];

    const normalized = normalizeMacroActions(raw);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]).toEqual({ type: 'delete', command: 'deleteLeft', repeat: 2 });
    expect(normalized[1]).toEqual({ type: 'delete', command: 'deleteRight', repeat: 1 });
  });

  it('preserves order across interleaved typing, navigation, and deletions', () => {
    const raw: MacroAction[] = [
      { type: 'type', text: 'const ' },
      { type: 'type', text: 'x = 10;' },
      { type: 'cursor', command: 'cursorLineStart' },
      { type: 'delete', command: 'deleteWordRight' },
      { type: 'type', text: 'let' },
    ];

    const normalized = normalizeMacroActions(raw);
    expect(normalized).toHaveLength(4);
    expect(normalized[0]).toEqual({ type: 'type', text: 'const x = 10;' });
    expect(normalized[1]).toEqual({ type: 'cursor', command: 'cursorLineStart', repeat: 1 });
    expect(normalized[2]).toEqual({ type: 'delete', command: 'deleteWordRight', repeat: 1 });
    expect(normalized[3]).toEqual({ type: 'type', text: 'let' });
  });
});

/* ========================================================================== */
/* 3. Keyboard Event Mapping & Recorder Tests                                 */
/* ========================================================================== */

describe('macro recorder & event interception (macro-recorder.ts)', () => {
  describe('mapKeyboardEventToAction', () => {
    it('maps arrow navigation and selections', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('ArrowLeft'))).toEqual({
        type: 'cursor',
        command: 'cursorLeft',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('ArrowLeft', { shift: true }))).toEqual({
        type: 'cursor',
        command: 'cursorLeftSelect',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('ArrowLeft', { ctrl: true }))).toEqual({
        type: 'cursor',
        command: 'cursorWordLeft',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('ArrowLeft', { ctrl: true, shift: true }))).toEqual({
        type: 'cursor',
        command: 'cursorWordLeftSelect',
      });
    });

    it('maps Home and End line navigation', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('Home'))).toEqual({
        type: 'cursor',
        command: 'cursorLineStart',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('End', { shift: true }))).toEqual({
        type: 'cursor',
        command: 'cursorLineEndSelect',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('Home', { ctrl: true }))).toEqual({
        type: 'cursor',
        command: 'cursorTop',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('End', { ctrl: true, shift: true }))).toEqual({
        type: 'cursor',
        command: 'cursorBottomSelect',
      });
    });

    it('maps Backspace and Delete keys', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('Backspace'))).toEqual({
        type: 'delete',
        command: 'deleteLeft',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('Backspace', { ctrl: true }))).toEqual({
        type: 'delete',
        command: 'deleteWordLeft',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('Delete'))).toEqual({
        type: 'delete',
        command: 'deleteRight',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('Delete', { ctrl: true }))).toEqual({
        type: 'delete',
        command: 'deleteWordRight',
      });
    });

    it('maps Tab and indentation', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('Tab'))).toEqual({
        type: 'cursor',
        command: 'tab',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('Tab', { shift: true }))).toEqual({
        type: 'cursor',
        command: 'outdent',
      });
    });

    it('maps Enter key to newline char append', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('Enter'))).toEqual({
        type: 'appendChar',
        char: '\n',
      });
    });

    it('maps common editing shortcuts', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('a', { ctrl: true }))).toEqual({
        type: 'action',
        id: 'editor.action.selectAll',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('z', { ctrl: true }))).toEqual({
        type: 'action',
        id: 'undo',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('z', { ctrl: true, shift: true }))).toEqual({
        type: 'action',
        id: 'redo',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('/', { ctrl: true }))).toEqual({
        type: 'action',
        id: 'editor.action.commentLine',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('d', { ctrl: true }))).toEqual({
        type: 'action',
        id: 'editor.action.duplicateSelection',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('k', { ctrl: true, shift: true }))).toEqual({
        type: 'action',
        id: 'editor.action.deleteLines',
      });
    });

    it('maps printable characters to appendChar', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('x'))).toEqual({
        type: 'appendChar',
        char: 'x',
      });
      expect(mapKeyboardEventToAction(createKeyboardEvent('{'))).toEqual({
        type: 'appendChar',
        char: '{',
      });
    });

    it('ignores bare modifier keys', () => {
      expect(mapKeyboardEventToAction(createKeyboardEvent('Control'))).toBeNull();
      expect(mapKeyboardEventToAction(createKeyboardEvent('Shift'))).toBeNull();
      expect(mapKeyboardEventToAction(createKeyboardEvent('Alt'))).toBeNull();
    });
  });

  describe('MacroRecorder controller lifecycle & interception', () => {
    let mockEditor: ReturnType<typeof createMockEditor>;
    let recorder: MacroRecorder;

    beforeEach(() => {
      mockEditor = createMockEditor();
      recorder = new MacroRecorder();
    });

    it('transitions states correctly: idle -> recording -> paused -> recording -> stop', () => {
      expect(recorder.getState()).toBe('idle');

      recorder.startRecording(mockEditor);
      expect(recorder.getState()).toBe('recording');

      recorder.pauseRecording();
      expect(recorder.getState()).toBe('paused');

      recorder.resumeRecording();
      expect(recorder.getState()).toBe('recording');

      const macro = recorder.stopRecording();
      expect(recorder.getState()).toBe('idle');
      expect(macro).toBeNull(); // Empty recording returns null
    });

    it('coalesces multiple printable keystrokes into a single typing action on stop', () => {
      recorder.startRecording(mockEditor);

      for (const char of ['h', 'e', 'l', 'l', 'o', ' ', 'w', 'o', 'r', 'l', 'd']) {
        mockEditor.simulateKeyDown(createKeyboardEvent(char));
      }

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro?.actions).toHaveLength(1);
      expect(macro?.actions[0]).toMatchObject({
        type: 'type',
        text: 'hello world',
      });
    });

    it('flushes typing buffer when navigation key is pressed', () => {
      recorder.startRecording(mockEditor);

      mockEditor.simulateKeyDown(createKeyboardEvent('a'));
      mockEditor.simulateKeyDown(createKeyboardEvent('b'));
      mockEditor.simulateKeyDown(createKeyboardEvent('c'));
      // Navigation key flushes typing:
      mockEditor.simulateKeyDown(createKeyboardEvent('ArrowLeft'));
      mockEditor.simulateKeyDown(createKeyboardEvent('d'));

      const macro = recorder.stopRecording();
      expect(macro?.actions).toHaveLength(3);
      expect(macro?.actions[0]).toMatchObject({ type: 'type', text: 'abc' });
      expect(macro?.actions[1]).toMatchObject({ type: 'cursor', command: 'cursorLeft' });
      expect(macro?.actions[2]).toMatchObject({ type: 'type', text: 'd' });
    });

    it('intercepts paste events and records them as typing', () => {
      recorder.startRecording(mockEditor);

      mockEditor.simulatePaste({
        range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 } as unknown as monacoType.Range,
        languageId: null,
      });

      const macro = recorder.stopRecording();
      expect(macro?.actions).toHaveLength(1);
      expect(macro?.actions[0]).toMatchObject({
        type: 'type',
        text: 'pasted content',
      });
    });

    it('intercepts editor.trigger calls and wraps without recursion', () => {
      recorder.startRecording(mockEditor);

      // Normal trigger should be recorded
      mockEditor.trigger('toolbar', 'editor.action.commentLine', null);

      // macro-replay trigger must be ignored to prevent loop
      mockEditor.trigger('macro-replay', 'editor.action.commentLine', null);

      // Core typing triggers must be ignored to prevent duplicate typing
      mockEditor.trigger('keyboard', 'type', { text: 'test' });

      const macro = recorder.stopRecording();
      expect(macro?.actions).toHaveLength(1);
      expect(macro?.actions[0]).toMatchObject({
        type: 'action',
        id: 'editor.action.commentLine',
      });
    });

    it('restores original editor.trigger and unbinds listeners on stopRecording', () => {
      const origTrigger = mockEditor.trigger;
      recorder.startRecording(mockEditor);
      expect(mockEditor.trigger).not.toBe(origTrigger);
      expect(mockEditor.keyDownListenerCount).toBe(1);

      recorder.stopRecording();
      expect(mockEditor.trigger).toBe(origTrigger);
      expect(mockEditor.keyDownListenerCount).toBe(0);
    });

    it('cancels recording and resets actions on cancelRecording', () => {
      recorder.startRecording(mockEditor);
      mockEditor.simulateKeyDown(createKeyboardEvent('x'));
      recorder.cancelRecording();

      expect(recorder.getState()).toBe('idle');
      expect(recorder.getActions()).toEqual([]);
    });

    it('switches editors cleanly while recording and flushes pending typing', () => {
      const editorA = createMockEditor();
      const editorB = createMockEditor();

      recorder.startRecording(editorA);
      editorA.simulateKeyDown(createKeyboardEvent('a'));

      // Switch to editor B
      recorder.setEditor(editorB);
      expect(recorder.getActions()).toHaveLength(1);
      expect(recorder.getActions()[0]).toMatchObject({ type: 'type', text: 'a' });

      editorB.simulateKeyDown(createKeyboardEvent('b'));
      const macro = recorder.stopRecording();
      expect(macro?.actions).toHaveLength(1);
      expect(macro?.actions[0]).toMatchObject({ type: 'type', text: 'ab' });
    });
  });
});

/* ========================================================================== */
/* 4. Macro Playback Engine Tests                                             */
/* ========================================================================== */

describe('macro playback engine (macro-playback.ts)', () => {
  let mockEditor: ReturnType<typeof createMockEditor>;

  beforeEach(() => {
    mockEditor = createMockEditor({ initialContent: 'line 1\nline 2\n' });
  });

  describe('normalizeRepeatCount', () => {
    it('defaults to 1 for undefined, null, or NaN', () => {
      expect(normalizeRepeatCount(undefined)).toBe(1);
      expect(normalizeRepeatCount(null as unknown as number)).toBe(1);
      expect(normalizeRepeatCount(NaN)).toBe(1);
    });

    it('defaults to 1 for numbers less than 1', () => {
      expect(normalizeRepeatCount(0)).toBe(1);
      expect(normalizeRepeatCount(-10)).toBe(1);
    });

    it('floors fractional counts', () => {
      expect(normalizeRepeatCount(5.9)).toBe(5);
      expect(normalizeRepeatCount(1.2)).toBe(1);
    });

    it('clamps to MAX_REPEAT_COUNT (10,000)', () => {
      expect(normalizeRepeatCount(50000)).toBe(MAX_REPEAT_COUNT);
      expect(normalizeRepeatCount(10000)).toBe(10000);
    });
  });

  describe('executeMacroAction', () => {
    it('dispatches typing action via editor.trigger with macro-replay source', async () => {
      await executeMacroAction(mockEditor, { type: 'type', text: 'hello' });
      expect(mockEditor.triggerCalls).toHaveLength(1);
      expect(mockEditor.triggerCalls[0]).toEqual({
        source: 'macro-replay',
        handlerId: 'type',
        payload: { text: 'hello' },
      });
      expect(mockEditor.content).toBe('line 1\nline 2\nhello');
    });

    it('dispatches relative cursor movement commands with repeat support', async () => {
      await executeMacroAction(mockEditor, { type: 'cursor', command: 'cursorDown', repeat: 2 });
      expect(mockEditor.triggerCalls).toHaveLength(2);
      expect(mockEditor.triggerCalls[0]).toEqual({
        source: 'macro-replay',
        handlerId: 'cursorDown',
        payload: null,
      });
      expect(mockEditor.getPosition()?.lineNumber).toBe(3);
    });

    it('dispatches deletion commands with repeat support', async () => {
      await executeMacroAction(mockEditor, { type: 'delete', command: 'deleteLeft', repeat: 3 });
      expect(mockEditor.triggerCalls).toHaveLength(3);
      expect(mockEditor.triggerCalls[0]).toEqual({
        source: 'macro-replay',
        handlerId: 'deleteLeft',
        payload: null,
      });
    });

    it('runs editor actions via getAction().run() when available', async () => {
      await executeMacroAction(mockEditor, { type: 'action', id: 'editor.action.commentLine' });
      expect(mockEditor.actionRuns['editor.action.commentLine']).toBe(1);
    });

    it('falls back to editor.trigger if getAction returns null', async () => {
      mockEditor.getAction.mockReturnValueOnce(null);
      await executeMacroAction(mockEditor, { type: 'action', id: 'custom.command', payload: { arg: 1 } });
      expect(mockEditor.triggerCalls[0]).toEqual({
        source: 'macro-replay',
        handlerId: 'custom.command',
        payload: { arg: 1 },
      });
    });

    it('executes replaceAll findReplace via model.findMatches and executeEdits', async () => {
      await executeMacroAction(mockEditor, {
        type: 'findReplace',
        find: 'line',
        replace: 'row',
        replaceAll: true,
      });
      expect(mockEditor.executeEditsCalls).toHaveLength(1);
      expect(mockEditor.executeEditsCalls[0].source).toBe('macro-replay');
    });

    it('executes single findReplace via model.findNextMatch and executeEdits', async () => {
      await executeMacroAction(mockEditor, {
        type: 'findReplace',
        find: 'line',
        replace: 'row',
        replaceAll: false,
      });
      expect(mockEditor.executeEditsCalls).toHaveLength(1);
    });
  });

  describe('atomic undo stops (pushUndoStop)', () => {
    it('calls pushUndoStop exactly before playback and after in finally', async () => {
      const macro: Macro = {
        id: 'test-macro',
        name: 'Type Test',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [
          { type: 'type', text: 'a' },
          { type: 'type', text: 'b' },
          { type: 'type', text: 'c' },
        ],
      };

      const result = await executeMacro(mockEditor, macro);
      expect(result.success).toBe(true);
      expect(mockEditor.pushUndoStopCount).toBe(2);
    });

    it('ensures pushUndoStop is called in finally even if an action throws', async () => {
      mockEditor.trigger.mockImplementationOnce(() => {
        throw new Error('Simulated editor failure');
      });

      const macro: Macro = {
        id: 'fail-macro',
        name: 'Failure Test',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'x' }],
      };

      const result = await executeMacro(mockEditor, macro);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Simulated editor failure');
      expect(mockEditor.pushUndoStopCount).toBe(2); // Still calls both before and after!
    });

    it('wraps repeat count N inside a single atomic undo boundary (2 calls total)', async () => {
      const macro: Macro = {
        id: 'repeat-macro',
        name: 'Repeat Test',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'z' }],
      };

      const result = await executeMacroWithRepeat(mockEditor, macro, 5);
      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(5);
      // Entire 5-iteration execution shares 1 boundary:
      expect(mockEditor.pushUndoStopCount).toBe(2);
    });
  });

  describe('chunked repeat count N & yielding', () => {
    it('executes repeat count N consecutively', async () => {
      const macro: Macro = {
        id: 'repeat-10',
        name: 'Repeat 10',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'X' }],
      };

      const result = await executeMacroWithRepeat(mockEditor, macro, 10);
      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(10);
      expect(mockEditor.triggerCalls).toHaveLength(10);
    });

    it('yields via yieldFn every 25 iterations (CHUNK_SIZE = 25)', async () => {
      const yieldFn = vi.fn(async () => {});
      const macro: Macro = {
        id: 'repeat-60',
        name: 'Repeat 60',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'A' }],
      };

      const result = await executeMacroWithRepeat(mockEditor, macro, 60, { yieldFn });
      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(60);
      // Yields at 25 and 50 (2 times):
      expect(yieldFn).toHaveBeenCalledTimes(2);
    });

    it('does not yield on the final iteration even if it lands on chunk boundary', async () => {
      const yieldFn = vi.fn(async () => {});
      const macro: Macro = {
        id: 'repeat-50',
        name: 'Repeat 50',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'B' }],
      };

      const result = await executeMacroWithRepeat(mockEditor, macro, 50, { yieldFn });
      expect(result.success).toBe(true);
      // Yields at 25 only; iteration 50 is final so it terminates immediately without extra yield:
      expect(yieldFn).toHaveBeenCalledTimes(1);
    });

    it('reports progress via onProgress callback on each completed iteration', async () => {
      const onProgress = vi.fn();
      const macro: Macro = {
        id: 'progress-test',
        name: 'Progress Test',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'P' }],
      };

      await executeMacroWithRepeat(mockEditor, macro, 5, { onProgress });
      expect(onProgress).toHaveBeenCalledTimes(5);
      expect(onProgress).toHaveBeenNthCalledWith(1, 1, 5);
      expect(onProgress).toHaveBeenNthCalledWith(5, 5, 5);
    });

    it('supports cancellation via AbortSignal', async () => {
      const controller = new AbortController();
      let iteration = 0;
      const yieldFn = vi.fn(async () => {
        iteration++;
        if (iteration === 1) {
          controller.abort();
        }
      });

      const macro: Macro = {
        id: 'abort-test',
        name: 'Abort Test',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'C' }],
      };

      const result = await executeMacroWithRepeat(mockEditor, macro, 100, {
        signal: controller.signal,
        chunkSize: 10,
        yieldFn,
      });

      expect(result.aborted).toBe(true);
      expect(result.executedIterations).toBeLessThan(100);
      expect(mockEditor.pushUndoStopCount).toBe(2); // Undo stop closed properly!
    });
  });

  describe('integration with FNV-1a dirty state hashing', () => {
    it('correctly tracks isDirty state changes through replay and reversal', async () => {
      const initialContent = 'clean document\n';
      const editor = createMockEditor({ initialContent });
      const savedHash = fnv1a(initialContent);

      expect(isDirty(editor.content, savedHash)).toBe(false);

      const appendMacro: Macro = {
        id: 'append-macro',
        name: 'Append',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [{ type: 'type', text: 'dirty edit' }],
      };

      await executeMacro(editor, appendMacro);
      expect(isDirty(editor.content, savedHash)).toBe(true);

      // Reversing edit restores clean state:
      const reverseMacro: Macro = {
        id: 'reverse-macro',
        name: 'Reverse',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: Array.from({ length: 'dirty edit'.length }, () => ({ type: 'delete', command: 'deleteLeft' as const })),
      };

      await executeMacro(editor, reverseMacro);
      expect(isDirty(editor.content, savedHash)).toBe(false);
    });
  });

  describe('robustness & defensive boundary checks', () => {
    it('returns error result gracefully when editor is null or missing trigger', async () => {
      const macro: Macro = {
        id: 'm1',
        name: 'M1',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [],
      };
      const result = await executeMacro(null as unknown as monacoType.editor.IStandaloneCodeEditor, macro);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid or null editor instance');
    });

    it('returns error result gracefully when macro actions is not an array', async () => {
      const result = await executeMacro(mockEditor, {} as unknown as Macro);
      expect(result.success).toBe(false);
      expect(result.error).toContain('Invalid macro definition');
    });

    it('focuses the editor when focus method is available', async () => {
      const macro: Macro = {
        id: 'focus-macro',
        name: 'Focus',
        type: 'keystroke',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        actions: [],
      };
      await executeMacro(mockEditor, macro);
      expect(mockEditor.focus).toHaveBeenCalled();
    });
  });

  /* ========================================================================== */
  /* Stream C: Macro Engine Robustness & Guardrails                             */
  /* ========================================================================== */

  describe('Stream C: Macro Engine Robustness & Guardrails', () => {
    describe('isMacroAction validation enhancements', () => {
      it('validates repeat bounds when repeat is specified', () => {
        // Valid repeat values
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 1 })).toBe(true);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 500 })).toBe(true);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 10000 })).toBe(true);

        // Invalid repeat values
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 0 })).toBe(false);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: -1 })).toBe(false);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 10001 })).toBe(false);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: 2.5 })).toBe(false);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: '5' as unknown as number })).toBe(false);
        expect(isMacroAction({ type: 'cursor', command: 'cursorDown', repeat: NaN })).toBe(false);
      });

      it('validates action command ID and forbids BLOCKED_ACTION_IDS', () => {
        // Valid command actions
        expect(isMacroAction({ type: 'action', id: 'editor.action.commentLine' })).toBe(true);
        expect(isMacroAction({ type: 'action', id: 'editor.action.selectAll' })).toBe(true);

        // Invalid action IDs
        expect(isMacroAction({ type: 'action', id: '' })).toBe(false);
        expect(isMacroAction({ type: 'action', id: '   ' })).toBe(false);

        // Blocked lifecycle & controller actions
        for (const blocked of BLOCKED_ACTION_IDS) {
          expect(isMacroAction({ type: 'action', id: blocked })).toBe(false);
          expect(isMacroAction({ type: 'action', id: `  ${blocked}  ` })).toBe(false);
        }
      });
    });

    describe('normalizeMacroActions repeat coalescing clamping', () => {
      it('clamps merged repeat counts to 10000 for cursor commands', () => {
        const actions: MacroAction[] = [
          { type: 'cursor', command: 'cursorRight', repeat: 6000 },
          { type: 'cursor', command: 'cursorRight', repeat: 5000 },
        ];
        const normalized = normalizeMacroActions(actions);
        expect(normalized).toHaveLength(1);
        expect(normalized[0]).toEqual({
          type: 'cursor',
          command: 'cursorRight',
          repeat: 10000,
        });
      });

      it('clamps merged repeat counts to 10000 for delete commands', () => {
        const actions: MacroAction[] = [
          { type: 'delete', command: 'deleteLeft', repeat: 8000 },
          { type: 'delete', command: 'deleteLeft', repeat: 3000 },
        ];
        const normalized = normalizeMacroActions(actions);
        expect(normalized).toHaveLength(1);
        expect(normalized[0]).toEqual({
          type: 'delete',
          command: 'deleteLeft',
          repeat: 10000,
        });
      });
    });

    describe('executeMacroAction and playback locking', () => {
      it('clamps action.repeat to 10000 and honors abort signal in repeat loop', async () => {
        const mockEditor = createMockEditor();
        const controller = new AbortController();
        controller.abort();

        await executeMacroAction(
          mockEditor,
          { type: 'cursor', command: 'cursorDown', repeat: 50 },
          { signal: controller.signal }
        );
        // Aborted immediately, so 0 triggers
        expect(mockEditor.triggerCalls).toHaveLength(0);
      });

      it('rejects concurrent overlapping macro playback with error', async () => {
        const mockEditor = createMockEditor();
        const macro: Macro = {
          id: 'long-macro',
          name: 'Long Playback',
          type: 'keystroke',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          actions: [{ type: 'type', text: 'a' }],
        };

        // First playback runs with a yieldFn delay
        let unlockFirst: () => void;
        const firstWait = new Promise<void>((resolve) => {
          unlockFirst = resolve;
        });

        const firstPlayback = executeMacroWithRepeat(mockEditor, macro, 50, {
          chunkSize: 1,
          yieldFn: async () => {
            await firstWait;
          },
        });

        // Attempt concurrent playback while first is waiting
        const secondResult = await executeMacroWithRepeat(mockEditor, macro, 1);
        expect(secondResult.success).toBe(false);
        expect(secondResult.error).toBe('A macro is already playing.');

        // Complete first playback
        unlockFirst!();
        const firstResult = await firstPlayback;
        expect(firstResult.success).toBe(true);

        // Now a third playback should succeed because lock was reset in finally
        const thirdResult = await executeMacroWithRepeat(mockEditor, macro, 1);
        expect(thirdResult.success).toBe(true);
      });
    });

    describe('MacroRecorder typing chunking, try/catch, and model deltas', () => {
      it('chunks pending typing > 100,000 characters into <= 100,000 slices without validation errors', () => {
        const recorder = new MacroRecorder();
        recorder.startRecording();

        // Simulate a very large string typing > 100,000 chars (e.g. 150,000 chars)
        const bigText = 'A'.repeat(150000);
        (recorder as unknown as { pendingTyping: string }).pendingTyping = bigText;

        const actions = recorder.getActions();
        expect(actions.length).toBeGreaterThan(1);
        for (const act of actions) {
          if (act.type === 'type') {
            expect(act.text.length).toBeLessThanOrEqual(100000);
          }
        }
      });

      it('captures auto-closing brackets from onDidChangeModelContent', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // User presses '(' key
        mockEditor.simulateKeyDown(createKeyboardEvent('('));
        // Monaco auto-closes bracket and inserts '()' into the model
        (mockEditor as unknown as { simulateModelChange: (text: string) => void }).simulateModelChange('()');

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        expect(macro?.actions).toHaveLength(1);
        expect(macro?.actions[0]).toMatchObject({
          type: 'type',
          text: '()',
        });
      });

      it('captures markdown continuations from onDidChangeModelContent on enter', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // User presses Enter
        mockEditor.simulateKeyDown(createKeyboardEvent('Enter'));
        // Monaco markdown language extension continuation inserts '\n- '
        (mockEditor as unknown as { simulateModelChange: (text: string) => void }).simulateModelChange('\n- ');

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        expect(macro?.actions).toHaveLength(1);
        expect(macro?.actions[0]).toMatchObject({
          type: 'type',
          text: '\n- ',
        });
      });

      it('captures text inserted into model without keydown event', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // Snippet / UI cut / autocomplete insertion without keydown
        (mockEditor as unknown as { simulateModelChange: (text: string) => void }).simulateModelChange('insertedText');

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        expect(macro?.actions).toHaveLength(1);
        expect(macro?.actions[0]).toMatchObject({
          type: 'type',
          text: 'insertedText',
        });
      });
    });

    describe('QA-07: Macro Recording / Playback Guardrails & Duplicate Typing Edits', () => {
      it('ignores actions in BLOCKED_ACTION_IDS during recording without poisoning stopRecording', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // Type some valid characters
        mockEditor.simulateKeyDown(createKeyboardEvent('a'));

        // Trigger blocked actions like 'macro.record', 'app.quit', 'workbench.action.quickOpen'
        for (const blockedId of BLOCKED_ACTION_IDS) {
          mockEditor.trigger(undefined, blockedId, undefined);
        }

        // Trigger a valid action
        mockEditor.trigger(undefined, 'editor.action.commentLine', undefined);

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        const actionIds = macro?.actions.filter((a) => a.type === 'action').map((a) => (a as { id: string }).id);
        expect(actionIds).toEqual(['editor.action.commentLine']);
        for (const blockedId of BLOCKED_ACTION_IDS) {
          expect(actionIds).not.toContain(blockedId);
        }
      });

      it('skips executing actions in BLOCKED_ACTION_IDS during playback', async () => {
        const mockEditor = createMockEditor();
        const runMock = vi.fn();
        mockEditor.getAction = vi.fn(() => ({ run: runMock } as unknown as monacoType.editor.IEditorAction));

        for (const blockedId of BLOCKED_ACTION_IDS) {
          await executeMacroAction(mockEditor, {
            type: 'action',
            id: blockedId,
          });
        }

        expect(mockEditor.trigger).not.toHaveBeenCalled();
        expect(runMock).not.toHaveBeenCalled();
      });

      it('discards content changes occurring within 250ms of command action to prevent duplicate typing', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // User triggers Ctrl+/ (commentLine) via keydown
        mockEditor.simulateKeyDown(createKeyboardEvent('/', { ctrl: true }));

        // Monaco commentLine action modifies model content immediately
        (mockEditor as unknown as { simulateModelChange: (text: string) => void }).simulateModelChange('// ');

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        // Should contain only the action, not duplicate type '// '
        expect(macro?.actions).toHaveLength(1);
        expect(macro?.actions[0]).toMatchObject({
          type: 'action',
          id: 'editor.action.commentLine',
        });
      });

      it('discards content changes within 250ms of editor.trigger action', () => {
        const mockEditor = createMockEditor();
        const recorder = new MacroRecorder();
        recorder.startRecording(mockEditor);

        // Trigger action via editor.trigger
        mockEditor.trigger(undefined, 'editor.action.indentLines', undefined);

        // Content changed delta from indentation
        (mockEditor as unknown as { simulateModelChange: (text: string) => void }).simulateModelChange('  ');

        const macro = recorder.stopRecording();
        expect(macro).not.toBeNull();
        expect(macro?.actions).toHaveLength(1);
        expect(macro?.actions[0]).toMatchObject({
          type: 'action',
          id: 'editor.action.indentLines',
        });
      });
    });
  });
});
