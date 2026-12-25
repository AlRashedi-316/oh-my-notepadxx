/**
 * Oh My NotepadXX — Empirical Adversarial Stress Test Suite (Milestone 1)
 *
 * Stress-tests:
 * 1. Macro recorder event handling: typing buffer coalescing, simultaneous arrow key navigation, rapid start/pause/resume/stop cycles.
 * 2. Editor trigger wrapping: verify that replaying with source 'macro-replay' never triggers recursive re-recording.
 * 3. Editor detachment: verify that calling dispose() restores the original editor.trigger and removes all listeners.
 * 4. High-frequency state cycles, multi-pane switching, wrapper stacking, and unicode/astral key handling.
 */

import { describe, it, expect, vi } from 'vitest';
import type * as monacoType from 'monaco-editor';
import {
  createMacro,
  type KeystrokeMacro,
} from '../../src/lib/macro';
import {
  MacroRecorder,
  mapKeyboardEventToAction,
} from '../../src/lib/macro-recorder';
import {
  executeMacro,
  executeMacroWithRepeat,
} from '../../src/lib/macro-playback';

/* ========================================================================== */
/* High-Fidelity Mock Monaco Editor Harness                                   */
/* ========================================================================== */

interface MockEditorHarnessOptions {
  initialContent?: string;
  initialPosition?: { lineNumber: number; column: number };
}

function createHarness(options: MockEditorHarnessOptions = {}) {
  let content = options.initialContent ?? '';
  let position = options.initialPosition ?? { lineNumber: 1, column: 1 };
  let selection = {
    startLineNumber: position.lineNumber,
    startColumn: position.column,
    endLineNumber: position.lineNumber,
    endColumn: position.column,
  };
  let pushUndoStopCount = 0;

  const triggerHistory: Array<{ source: string | null | undefined; handlerId: string; payload: unknown }> = [];
  const keyDownListeners: Array<(e: monacoType.IKeyboardEvent) => void> = [];
  const pasteListeners: Array<(e: monacoType.editor.IPasteEvent) => void> = [];
  let disposedListenersCount = 0;

  const mockModel = {
    getValue: () => content,
    setValue: (val: string) => { content = val; },
    getLineCount: () => content.split('\n').length,
    getValueInRange: (range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number; mockText?: string }) => {
      return range.mockText ?? 'pasted content';
    },
    findMatches: vi.fn(() => []),
    findNextMatch: vi.fn(() => null),
  };

  // Original trigger function reference
  const originalTriggerFn = vi.fn((source: string | null | undefined, handlerId: string, payload: unknown) => {
    triggerHistory.push({ source, handlerId, payload });
    if (handlerId === 'type') {
      const text = (payload as { text: string })?.text ?? '';
      content += text;
      position = { lineNumber: position.lineNumber, column: position.column + text.length };
    } else if (handlerId === 'deleteLeft') {
      if (content.length > 0) content = content.slice(0, -1);
    } else if (handlerId === 'cursorDown') {
      position = { lineNumber: position.lineNumber + 1, column: position.column };
    } else if (handlerId === 'cursorRight') {
      position = { lineNumber: position.lineNumber, column: position.column + 1 };
    }
  });

  const editor = {
    focus: vi.fn(),
    getModel: () => mockModel,
    getPosition: () => position,
    setPosition: vi.fn((pos: { lineNumber: number; column: number }) => { position = pos; }),
    getSelection: () => selection,
    setSelection: vi.fn((sel: typeof selection) => { selection = sel; }),

    pushUndoStop: vi.fn(() => {
      pushUndoStopCount++;
      return true;
    }),

    onKeyDown: vi.fn((listener: (e: monacoType.IKeyboardEvent) => void) => {
      keyDownListeners.push(listener);
      return {
        dispose: () => {
          disposedListenersCount++;
          const idx = keyDownListeners.indexOf(listener);
          if (idx !== -1) keyDownListeners.splice(idx, 1);
        },
      };
    }),

    onDidPaste: vi.fn((listener: (e: monacoType.editor.IPasteEvent) => void) => {
      pasteListeners.push(listener);
      return {
        dispose: () => {
          disposedListenersCount++;
          const idx = pasteListeners.indexOf(listener);
          if (idx !== -1) pasteListeners.splice(idx, 1);
        },
      };
    }),

    trigger: originalTriggerFn,

    executeEdits: vi.fn((_source: string | null | undefined, edits: Array<{ text: string }>) => {
      for (const edit of edits) {
        if (edit.text !== undefined) content = edit.text;
      }
      return true;
    }),

    getAction: vi.fn(() => null),

    // Simulators
    simulateKeyDown: (e: Partial<monacoType.IKeyboardEvent>) => {
      const fullEvent = {
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        altGraphKey: false,
        keyCode: 0,
        code: '',
        browserEvent: { key: '' } as KeyboardEvent,
        ...e,
      } as monacoType.IKeyboardEvent;
      for (const l of [...keyDownListeners]) l(fullEvent);
    },

    simulatePaste: (text: string) => {
      const range = {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 1,
        mockText: text,
      };
      const pasteEvent = { range } as unknown as monacoType.editor.IPasteEvent;
      for (const l of [...pasteListeners]) l(pasteEvent);
    },

    // Getters
    get content() { return content; },
    get position() { return position; },
    get triggerHistory() { return triggerHistory; },
    get pushUndoStopCount() { return pushUndoStopCount; },
    get activeKeyDownListenersCount() { return keyDownListeners.length; },
    get activePasteListenersCount() { return pasteListeners.length; },
    get disposedListenersCount() { return disposedListenersCount; },
    get originalTriggerFn() { return originalTriggerFn; },
  };

  return editor;
}

/* ========================================================================== */
/* Test Suites                                                                */
/* ========================================================================== */

describe('Milestone 1 Adversarial Challenge: Core Macro Engine', () => {

  /* ------------------------------------------------------------------------ */
  /* Challenge Dimension 1: Macro Recorder Event Handling                     */
  /* ------------------------------------------------------------------------ */
  describe('1. Macro Recorder Event Handling: Coalescing, Navigation & State Cycles', () => {

    it('stress-tests coalescing of 1,000 rapid keystrokes into exactly 1 atomic typing action', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      const phrase = 'The quick brown fox jumps over the lazy dog. 1234567890! ';
      const totalChars = 1000;
      let expectedText = '';

      for (let i = 0; i < totalChars; i++) {
        const char = phrase[i % phrase.length];
        expectedText += char;
        harness.simulateKeyDown({
          browserEvent: { key: char } as KeyboardEvent,
        });
      }

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions.length).toBe(1);
      expect(macro!.actions[0].type).toBe('type');
      expect((macro!.actions[0] as { text: string }).text).toBe(expectedText);
      expect((macro!.actions[0] as { text: string }).text.length).toBe(totalChars);
    });

    it('preserves exact chronological order when typing is heavily interleaved with deletions', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      // Sequence: type 'abc' -> Backspace -> type 'xyz' -> Delete -> type '123'
      for (const char of 'abc') {
        harness.simulateKeyDown({ browserEvent: { key: char } as KeyboardEvent });
      }
      harness.simulateKeyDown({ browserEvent: { key: 'Backspace' } as KeyboardEvent });
      for (const char of 'xyz') {
        harness.simulateKeyDown({ browserEvent: { key: char } as KeyboardEvent });
      }
      harness.simulateKeyDown({ browserEvent: { key: 'Delete' } as KeyboardEvent });
      for (const char of '123') {
        harness.simulateKeyDown({ browserEvent: { key: char } as KeyboardEvent });
      }

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      // Should be: [type 'abc', deleteLeft, type 'xyz', deleteRight, type '123']
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'type', text: 'abc' }),
        expect.objectContaining({ type: 'delete', command: 'deleteLeft', repeat: 1 }),
        expect.objectContaining({ type: 'type', text: 'xyz' }),
        expect.objectContaining({ type: 'delete', command: 'deleteRight', repeat: 1 }),
        expect.objectContaining({ type: 'type', text: '123' }),
      ]);
    });

    it('coalesces 100 consecutive directional arrow keys into a single repeat count action', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      for (let i = 0; i < 100; i++) {
        harness.simulateKeyDown({ browserEvent: { key: 'ArrowDown' } as KeyboardEvent });
      }

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions.length).toBe(1);
      expect(macro!.actions[0]).toEqual(expect.objectContaining({
        type: 'cursor',
        command: 'cursorDown',
        repeat: 100,
      }));
    });

    it('preserves order and distinct commands across rapid simultaneous mixed navigation', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      // Mixed navigation: 3x ArrowDown, 2x Ctrl+ArrowRight (cursorWordRight), 4x Shift+ArrowLeft (cursorLeftSelect), Home, End
      for (let i = 0; i < 3; i++) {
        harness.simulateKeyDown({ browserEvent: { key: 'ArrowDown' } as KeyboardEvent });
      }
      for (let i = 0; i < 2; i++) {
        harness.simulateKeyDown({ ctrlKey: true, browserEvent: { key: 'ArrowRight' } as KeyboardEvent });
      }
      for (let i = 0; i < 4; i++) {
        harness.simulateKeyDown({ shiftKey: true, browserEvent: { key: 'ArrowLeft' } as KeyboardEvent });
      }
      harness.simulateKeyDown({ browserEvent: { key: 'Home' } as KeyboardEvent });
      harness.simulateKeyDown({ browserEvent: { key: 'End' } as KeyboardEvent });

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'cursor', command: 'cursorDown', repeat: 3 }),
        expect.objectContaining({ type: 'cursor', command: 'cursorWordRight', repeat: 2 }),
        expect.objectContaining({ type: 'cursor', command: 'cursorLeftSelect', repeat: 4 }),
        expect.objectContaining({ type: 'cursor', command: 'cursorLineStart', repeat: 1 }),
        expect.objectContaining({ type: 'cursor', command: 'cursorLineEnd', repeat: 1 }),
      ]);
    });

    it('flushes typing buffer immediately when arrow navigation is interleaved', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      // Interleave: 'A' -> ArrowRight -> 'B' -> ArrowDown -> 'C'
      harness.simulateKeyDown({ browserEvent: { key: 'A' } as KeyboardEvent });
      harness.simulateKeyDown({ browserEvent: { key: 'ArrowRight' } as KeyboardEvent });
      harness.simulateKeyDown({ browserEvent: { key: 'B' } as KeyboardEvent });
      harness.simulateKeyDown({ browserEvent: { key: 'ArrowDown' } as KeyboardEvent });
      harness.simulateKeyDown({ browserEvent: { key: 'C' } as KeyboardEvent });

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'type', text: 'A' }),
        expect.objectContaining({ type: 'cursor', command: 'cursorRight', repeat: 1 }),
        expect.objectContaining({ type: 'type', text: 'B' }),
        expect.objectContaining({ type: 'cursor', command: 'cursorDown', repeat: 1 }),
        expect.objectContaining({ type: 'type', text: 'C' }),
      ]);
    });

    it('stress-tests 200 rapid start/pause/resume/stop cycles without listener leaks or state corruption', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      for (let i = 0; i < 200; i++) {
        recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
        expect(recorder.getState()).toBe('recording');

        harness.simulateKeyDown({ browserEvent: { key: 'x' } as KeyboardEvent });

        recorder.pauseRecording();
        expect(recorder.getState()).toBe('paused');

        // Typing while paused must be ignored
        harness.simulateKeyDown({ browserEvent: { key: 'IGNORE' } as KeyboardEvent });

        recorder.resumeRecording();
        expect(recorder.getState()).toBe('recording');

        harness.simulateKeyDown({ browserEvent: { key: 'y' } as KeyboardEvent });

        const macro = recorder.stopRecording();
        expect(recorder.getState()).toBe('idle');
        expect(macro).not.toBeNull();
        expect(macro!.actions).toEqual([
          expect.objectContaining({ type: 'type', text: 'xy' }),
        ]);
      }

      // Verify harness has 0 active listeners after all 200 cycles
      expect(harness.activeKeyDownListenersCount).toBe(0);
      expect(harness.activePasteListenersCount).toBe(0);
      expect(harness.trigger).toBe(harness.originalTriggerFn);
    });

    it('robustly handles invalid and chaotic out-of-order state transitions', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      // Calling stop, pause, resume, cancel while idle
      expect(recorder.stopRecording()).toBeNull();
      recorder.pauseRecording();
      expect(recorder.getState()).toBe('idle');
      recorder.resumeRecording();
      expect(recorder.getState()).toBe('idle');
      recorder.cancelRecording();
      expect(recorder.getState()).toBe('idle');

      // Calling start multiple times consecutively
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      expect(recorder.getState()).toBe('recording');
      harness.simulateKeyDown({ browserEvent: { key: 'a' } as KeyboardEvent });

      // Second start should reset actions and not stack listeners
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      expect(recorder.getState()).toBe('recording');
      expect(harness.activeKeyDownListenersCount).toBe(1);

      harness.simulateKeyDown({ browserEvent: { key: 'b' } as KeyboardEvent });

      // Calling pause twice consecutively
      recorder.pauseRecording();
      recorder.pauseRecording();
      expect(recorder.getState()).toBe('paused');

      // Calling resume twice consecutively
      recorder.resumeRecording();
      recorder.resumeRecording();
      expect(recorder.getState()).toBe('recording');

      // Stopping from paused state
      recorder.pauseRecording();
      const macro = recorder.stopRecording();
      expect(recorder.getState()).toBe('idle');
      expect(macro).not.toBeNull();
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'type', text: 'b' }),
      ]);
    });

    it('switches editors dynamically mid-recording, cleaning up the former and recording on the latter', () => {
      const harness1 = createHarness();
      const harness2 = createHarness();
      const recorder = new MacroRecorder();

      recorder.startRecording(harness1 as unknown as monacoType.editor.IStandaloneCodeEditor);
      harness1.simulateKeyDown({ browserEvent: { key: '1' } as KeyboardEvent });

      // Switch to harness2
      recorder.setEditor(harness2 as unknown as monacoType.editor.IStandaloneCodeEditor);

      // Verify harness1 was cleaned up
      expect(harness1.activeKeyDownListenersCount).toBe(0);
      expect(harness1.trigger).toBe(harness1.originalTriggerFn);

      // Verify harness2 is actively receiving events
      expect(harness2.activeKeyDownListenersCount).toBe(1);
      harness2.simulateKeyDown({ browserEvent: { key: '2' } as KeyboardEvent });

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'type', text: '12' }),
      ]);
      expect(harness2.activeKeyDownListenersCount).toBe(0);
      expect(harness2.trigger).toBe(harness2.originalTriggerFn);
    });

    it('evaluates emoji / astral plane character handling during keyboard input', () => {
      // Empirical verification: Check what mapKeyboardEventToAction returns for astral emojis like 🎉
      const singleChar = mapKeyboardEventToAction({
        ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, altGraphKey: false,
        keyCode: 0, code: '',
        browserEvent: { key: 'a' } as KeyboardEvent,
      } as monacoType.IKeyboardEvent);
      expect(singleChar).toEqual({ type: 'appendChar', char: 'a' });

      // Astral code point: length in UTF-16 is 2
      const emojiKey = '🎉';
      expect(emojiKey.length).toBe(2);
      const emojiResult = mapKeyboardEventToAction({
        ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, altGraphKey: false,
        keyCode: 0, code: '',
        browserEvent: { key: emojiKey } as KeyboardEvent,
      } as monacoType.IKeyboardEvent);
      expect(emojiResult).toBeNull();

      // Note: Because key.length === 2, mapKeyboardEventToAction drops astral plane characters if typed via keydown
      // Paste, however, handles emojis via model.getValueInRange. Let's verify paste preserves emojis:
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      harness.simulatePaste('🎉🚀 Unicode Test 🌍');
      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions[0]).toEqual(expect.objectContaining({
        type: 'type',
        text: '🎉🚀 Unicode Test 🌍',
      }));
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Challenge Dimension 2: Editor Trigger Wrapping & Recursion Prevention    */
  /* ------------------------------------------------------------------------ */
  describe('2. Editor Trigger Wrapping: Non-Recursion & Source Isolation', () => {

    it('verifies replaying with source "macro-replay" never triggers recursive re-recording', async () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      // Start recording on the harness
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      expect(recorder.getState()).toBe('recording');

      // Create a macro to replay
      const macroToReplay: KeystrokeMacro = createMacro({
        name: 'Replay Macro',
        actions: [
          { type: 'type', text: 'HELLO' },
          { type: 'cursor', command: 'cursorDown', repeat: 2 },
          { type: 'type', text: 'WORLD' },
          { type: 'delete', command: 'deleteLeft', repeat: 1 },
        ],
      });

      // Execute playback against the very editor that is currently recording!
      const result = await executeMacro(harness as unknown as monacoType.editor.IStandaloneCodeEditor, macroToReplay);
      expect(result.success).toBe(true);

      // Verify that the recorder recorded ZERO actions during the entire playback!
      const recordedMacro = recorder.stopRecording();
      expect(recordedMacro).toBeNull(); // Empty actions returns null
      expect(recorder.getActionCount()).toBe(0);
    });

    it('stress-tests 1,000 playback actions against active recorder with zero re-recording', async () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      const largeMacro: KeystrokeMacro = createMacro({
        name: 'Large Replay Macro',
        actions: [
          { type: 'type', text: 'Line ' },
          { type: 'cursor', command: 'cursorDown', repeat: 1 },
        ],
      });

      // Repeat count 500 = 1,000 actions dispatched
      const result = await executeMacroWithRepeat(
        harness as unknown as monacoType.editor.IStandaloneCodeEditor,
        largeMacro,
        500,
        { yieldFn: () => Promise.resolve() }
      );
      expect(result.success).toBe(true);
      expect(result.executedIterations).toBe(500);

      // Verify 0 actions leaked into recorder
      const macro = recorder.stopRecording();
      expect(macro).toBeNull();
    });

    it('records legitimate third-party editor.trigger invocations when source !== "macro-replay"', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      // Trigger action from another component / source
      harness.trigger('commandBar', 'editor.action.commentLine', null);
      harness.trigger('ui', 'editor.action.duplicateSelection', { somePayload: 123 });

      const macro = recorder.stopRecording();
      expect(macro).not.toBeNull();
      expect(macro!.actions).toEqual([
        expect.objectContaining({ type: 'action', id: 'editor.action.commentLine' }),
        expect.objectContaining({ type: 'action', id: 'editor.action.duplicateSelection', payload: { somePayload: 123 } }),
      ]);
    });

    it('ignores type, paste, and cut trigger commands to avoid double-recording with keydown/paste events', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);

      harness.trigger('keyboard', 'type', { text: 'dup' });
      harness.trigger('clipboard', 'paste', { text: 'dup' });
      harness.trigger('clipboard', 'cut', null);

      const macro = recorder.stopRecording();
      expect(macro).toBeNull(); // All ignored, no actions
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Challenge Dimension 3: Editor Detachment & Dispose Cleanup               */
  /* ------------------------------------------------------------------------ */
  describe('3. Editor Detachment: Trigger Restoration & Listener Cleanup', () => {

    it('strictly restores original editor.trigger and removes all listeners on stopRecording', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      expect(harness.trigger).toBe(harness.originalTriggerFn);
      expect(harness.activeKeyDownListenersCount).toBe(0);

      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      // Trigger must now be wrapped
      expect(harness.trigger).not.toBe(harness.originalTriggerFn);
      expect(harness.activeKeyDownListenersCount).toBe(1);
      expect(harness.activePasteListenersCount).toBe(1);

      harness.simulateKeyDown({ browserEvent: { key: 'a' } as KeyboardEvent });

      recorder.stopRecording();

      // Trigger must strictly match the original reference
      expect(harness.trigger).toBe(harness.originalTriggerFn);
      expect(harness.activeKeyDownListenersCount).toBe(0);
      expect(harness.activePasteListenersCount).toBe(0);
    });

    it('strictly restores original editor.trigger and removes all listeners on cancelRecording', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      expect(harness.trigger).not.toBe(harness.originalTriggerFn);

      recorder.cancelRecording();

      expect(harness.trigger).toBe(harness.originalTriggerFn);
      expect(harness.activeKeyDownListenersCount).toBe(0);
      expect(harness.activePasteListenersCount).toBe(0);
    });

    it('strictly restores original editor.trigger when setEditor(null) is called', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      expect(harness.trigger).not.toBe(harness.originalTriggerFn);

      recorder.setEditor(null);

      expect(harness.trigger).toBe(harness.originalTriggerFn);
      expect(harness.activeKeyDownListenersCount).toBe(0);
      expect(harness.activePasteListenersCount).toBe(0);
    });

    it('prevents wrapper stacking over 50 consecutive recording cycles on the same editor', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();
      const orig = harness.originalTriggerFn;

      for (let i = 0; i < 50; i++) {
        recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
        expect(harness.trigger).not.toBe(orig);
        expect(harness.activeKeyDownListenersCount).toBe(1);

        harness.simulateKeyDown({ browserEvent: { key: 'k' } as KeyboardEvent });
        recorder.stopRecording();

        // Must restore strictly to the exact initial function each time, not wrap previous wrappers
        expect(harness.trigger).toBe(orig);
        expect(harness.activeKeyDownListenersCount).toBe(0);
        expect(harness.activePasteListenersCount).toBe(0);
      }
    });

    it('ensures post-detachment editor.trigger invocations call original function without side effects', () => {
      const harness = createHarness();
      const recorder = new MacroRecorder();

      recorder.startRecording(harness as unknown as monacoType.editor.IStandaloneCodeEditor);
      recorder.stopRecording();

      // Trigger calls after stop should go directly to originalTriggerFn without recorder interaction
      harness.trigger('test', 'editor.action.selectAll', null);

      expect(harness.triggerHistory).toHaveLength(1);
      expect(harness.triggerHistory[0]).toEqual({
        source: 'test',
        handlerId: 'editor.action.selectAll',
        payload: null,
      });
      expect(recorder.getActionCount()).toBe(0);
    });
  });

  /* ------------------------------------------------------------------------ */
  /* Challenge Dimension 4: Repeat Count, Microtask Yielding & Boundaries     */
  /* ------------------------------------------------------------------------ */
  describe('4. Playback Engine: Atomic Boundaries, Yielding & AbortSignal', () => {

    it('enforces single atomic undo boundary (exactly 2 pushUndoStop calls) for repeat N', async () => {
      const harness = createHarness();
      const macro: KeystrokeMacro = createMacro({
        name: 'Atomic Repeat Test',
        actions: [
          { type: 'type', text: 'A' },
          { type: 'cursor', command: 'cursorDown', repeat: 1 },
        ],
      });

      // Repeat count 100
      await executeMacroWithRepeat(
        harness as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        100,
        { yieldFn: () => Promise.resolve() }
      );

      // Invariant: pushUndoStop called before loop and in finally (2 times total)
      expect(harness.pushUndoStopCount).toBe(2);
    });

    it('guarantees pushUndoStop is called even when an action throws an exception mid-loop', async () => {
      const harness = createHarness();
      // Force trigger to throw on 5th invocation
      let callCount = 0;
      harness.originalTriggerFn.mockImplementation(() => {
        callCount++;
        if (callCount === 5) {
          throw new Error('Simulated editor crash during playback');
        }
      });

      const macro: KeystrokeMacro = createMacro({
        name: 'Faulty Macro',
        actions: [
          { type: 'type', text: 'Step 1' },
          { type: 'type', text: 'Step 2' },
        ],
      });

      const result = await executeMacroWithRepeat(
        harness as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        10
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('Simulated editor crash during playback');
      // Invariant: pushUndoStop called in finally block
      expect(harness.pushUndoStopCount).toBe(2);
    });

    it('respects AbortSignal cancellation during execution without hanging', async () => {
      const harness = createHarness();
      const controller = new AbortController();

      const macro: KeystrokeMacro = createMacro({
        name: 'Abortable Macro',
        actions: [{ type: 'type', text: 'Tick ' }],
      });

      let iterationCounter = 0;
      const promise = executeMacroWithRepeat(
        harness as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        100,
        {
          signal: controller.signal,
          onProgress: (done) => {
            iterationCounter = done;
            if (done === 10) {
              controller.abort();
            }
          },
          yieldFn: () => Promise.resolve(),
        }
      );

      const result = await promise;
      expect(result.aborted).toBe(true);
      expect(result.executedIterations).toBe(10);
      expect(iterationCounter).toBe(10);
      expect(harness.pushUndoStopCount).toBe(2);
    });

    it('yields via yieldFn every 25 iterations (CHUNK_SIZE = 25)', async () => {
      const harness = createHarness();
      const yieldFnMock = vi.fn().mockResolvedValue(undefined);

      const macro: KeystrokeMacro = createMacro({
        name: 'Yielding Macro',
        actions: [{ type: 'type', text: '.' }],
      });

      // 75 iterations: chunk boundaries at 25, 50. Final iteration 75 does NOT yield.
      const result = await executeMacroWithRepeat(
        harness as unknown as monacoType.editor.IStandaloneCodeEditor,
        macro,
        75,
        { yieldFn: yieldFnMock }
      );

      expect(result.success).toBe(true);
      expect(yieldFnMock).toHaveBeenCalledTimes(2);
    });
  });
});
