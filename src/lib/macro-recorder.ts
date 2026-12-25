/**
 * Oh My NotepadXX — Macro Recorder Controller
 *
 * Non-invasive event interceptor for Monaco Editor instances.
 * Intercepts keyboard events, clipboard pastes, and editor command triggers,
 * coalesces consecutive typing, and manages the recording lifecycle.
 */

import type * as monacoType from 'monaco-editor';
import { useState, useEffect, useRef, useCallback } from 'react';
import {
  createMacro,
  normalizeMacroActions,
  BLOCKED_ACTION_IDS,
  type Macro,
  type KeystrokeMacro,
  type MacroAction,
  type CursorCommand,
  type DeleteCommand,
} from './macro';

export type MacroRecordingState = 'idle' | 'recording' | 'paused';
export type MacroUIState = MacroRecordingState | 'replaying';

export type KeyboardMappedResult =
  | MacroAction
  | { type: 'appendChar'; char: string }
  | null;

/**
 * Maps Monaco keyboard event to relative MacroAction or char append.
 */
export function mapKeyboardEventToAction(
  e: monacoType.IKeyboardEvent
): KeyboardMappedResult {
  const { ctrlKey, shiftKey, altKey, metaKey, altGraphKey } = e;
  const isCtrl = ctrlKey || metaKey;
  const key = e.browserEvent?.key || '';

  // Ignore bare modifier keys
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(key)) {
    return null;
  }

  // 1. Navigation Keys
  if (key === 'ArrowLeft') {
    if (isCtrl && shiftKey) return { type: 'cursor', command: 'cursorWordLeftSelect' as CursorCommand };
    if (isCtrl) return { type: 'cursor', command: 'cursorWordLeft' as CursorCommand };
    if (shiftKey) return { type: 'cursor', command: 'cursorLeftSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorLeft' as CursorCommand };
  }
  if (key === 'ArrowRight') {
    if (isCtrl && shiftKey) return { type: 'cursor', command: 'cursorWordRightSelect' as CursorCommand };
    if (isCtrl) return { type: 'cursor', command: 'cursorWordRight' as CursorCommand };
    if (shiftKey) return { type: 'cursor', command: 'cursorRightSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorRight' as CursorCommand };
  }
  if (key === 'ArrowUp') {
    if (shiftKey) return { type: 'cursor', command: 'cursorUpSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorUp' as CursorCommand };
  }
  if (key === 'ArrowDown') {
    if (shiftKey) return { type: 'cursor', command: 'cursorDownSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorDown' as CursorCommand };
  }
  if (key === 'Home') {
    if (isCtrl && shiftKey) return { type: 'cursor', command: 'cursorTopSelect' as CursorCommand };
    if (isCtrl) return { type: 'cursor', command: 'cursorTop' as CursorCommand };
    if (shiftKey) return { type: 'cursor', command: 'cursorLineStartSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorLineStart' as CursorCommand };
  }
  if (key === 'End') {
    if (isCtrl && shiftKey) return { type: 'cursor', command: 'cursorBottomSelect' as CursorCommand };
    if (isCtrl) return { type: 'cursor', command: 'cursorBottom' as CursorCommand };
    if (shiftKey) return { type: 'cursor', command: 'cursorLineEndSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorLineEnd' as CursorCommand };
  }
  if (key === 'PageUp') {
    if (shiftKey) return { type: 'cursor', command: 'cursorPageUpSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorPageUp' as CursorCommand };
  }
  if (key === 'PageDown') {
    if (shiftKey) return { type: 'cursor', command: 'cursorPageDownSelect' as CursorCommand };
    return { type: 'cursor', command: 'cursorPageDown' as CursorCommand };
  }

  // 2. Deletions
  if (key === 'Backspace') {
    if (isCtrl) return { type: 'delete', command: 'deleteWordLeft' as DeleteCommand };
    return { type: 'delete', command: 'deleteLeft' as DeleteCommand };
  }
  if (key === 'Delete') {
    if (isCtrl) return { type: 'delete', command: 'deleteWordRight' as DeleteCommand };
    return { type: 'delete', command: 'deleteRight' as DeleteCommand };
  }

  // 3. Indentation & Newline
  if (key === 'Tab') {
    if (shiftKey) return { type: 'cursor', command: 'outdent' as CursorCommand };
    return { type: 'cursor', command: 'tab' as CursorCommand };
  }
  if (key === 'Enter') {
    if (isCtrl && shiftKey) return { type: 'action', id: 'editor.action.insertLineBefore' };
    if (isCtrl) return { type: 'action', id: 'editor.action.insertLineAfter' };
    return { type: 'appendChar', char: '\n' };
  }

  // 4. Common High-Level Editing Shortcuts
  if (isCtrl && !altKey) {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'a') return { type: 'action', id: 'editor.action.selectAll' };
    if (lowerKey === 'z') {
      if (shiftKey) return { type: 'action', id: 'redo' };
      return { type: 'action', id: 'undo' };
    }
    if (lowerKey === 'y') return { type: 'action', id: 'redo' };
    if (lowerKey === '/') return { type: 'action', id: 'editor.action.commentLine' };
    if (lowerKey === 'd' && !shiftKey) return { type: 'action', id: 'editor.action.duplicateSelection' };
    if (lowerKey === 'k' && shiftKey) return { type: 'action', id: 'editor.action.deleteLines' };
  }

  if (key === 'F3') {
    if (shiftKey) return { type: 'action', id: 'editor.action.previousMatchFindAction' };
    return { type: 'action', id: 'editor.action.nextMatchFindAction' };
  }

  // 5. Printable Typing
  if (key.length === 1 && !isCtrl && (!altKey || altGraphKey)) {
    return { type: 'appendChar', char: key };
  }

  return null;
}

/**
 * Manages active subscriptions and monkey-patches for a single editor instance.
 */
class EditorAttachment {
  private editor: monacoType.editor.IStandaloneCodeEditor;
  private disposables: monacoType.IDisposable[] = [];
  private originalTrigger: ((source: string | null | undefined, handlerId: string, payload: unknown) => void) | null = null;

  constructor(
    editor: monacoType.editor.IStandaloneCodeEditor,
    handlers: {
      onKeyDown: (e: monacoType.IKeyboardEvent) => void;
      onDidPaste: (e: monacoType.editor.IPasteEvent) => void;
      onDidChangeModelContent?: (e: monacoType.editor.IModelContentChangedEvent) => void;
      onTrigger: (source: string | null | undefined, handlerId: string, payload: unknown) => void;
    }
  ) {
    this.editor = editor;
    if (typeof editor.onKeyDown === 'function') {
      this.disposables.push(editor.onKeyDown(handlers.onKeyDown));
    }
    if (typeof editor.onDidPaste === 'function') {
      this.disposables.push(editor.onDidPaste(handlers.onDidPaste));
    }
    if (handlers.onDidChangeModelContent && typeof editor.onDidChangeModelContent === 'function') {
      this.disposables.push(editor.onDidChangeModelContent(handlers.onDidChangeModelContent));
    }

    if (typeof editor.trigger === 'function') {
      this.originalTrigger = editor.trigger;
      const orig = this.originalTrigger;
      editor.trigger = function (source, handlerId, payload) {
        handlers.onTrigger(source, handlerId, payload);
        return orig.call(this, source, handlerId, payload);
      };
    }
  }

  dispose(): void {
    if (this.originalTrigger) {
      this.editor.trigger = this.originalTrigger;
      this.originalTrigger = null;
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}

export interface MacroRecorderOptions {
  onStateChange?: (state: MacroRecordingState) => void;
  onActionRecorded?: (action: MacroAction, totalCount: number) => void;
}

/**
 * Standalone MacroRecorder Controller class
 */
export class MacroRecorder {
  private options: MacroRecorderOptions;
  private state: MacroRecordingState = 'idle';
  private actions: MacroAction[] = [];
  private pendingTyping = '';
  private currentEditor: monacoType.editor.IStandaloneCodeEditor | null = null;
  private attachment: EditorAttachment | null = null;
  private lastKeyDownChar: string | null = null;
  private lastKeyDownTime = 0;
  private lastModelChangeText = '';
  private lastModelChangeTime = 0;
  private lastCommandTime = 0;

  constructor(options: MacroRecorderOptions = {}) {
    this.options = options;
  }

  getState(): MacroRecordingState {
    return this.state;
  }

  getActions(): MacroAction[] {
    this.flushPendingTyping();
    return normalizeMacroActions(this.actions);
  }

  getActionCount(): number {
    return this.actions.length + (this.pendingTyping.length > 0 ? 1 : 0);
  }

  setEditor(editor: monacoType.editor.IStandaloneCodeEditor | null): void {
    if (this.currentEditor === editor) return;

    if (this.attachment) {
      this.flushPendingTyping();
      this.attachment.dispose();
      this.attachment = null;
    }

    this.currentEditor = editor;

    if (editor && this.state === 'recording') {
      this.attachToEditor(editor);
    }
  }

  startRecording(editor?: monacoType.editor.IStandaloneCodeEditor | null): void {
    if (editor !== undefined) {
      this.setEditor(editor);
    }
    this.actions = [];
    this.pendingTyping = '';
    this.lastKeyDownChar = null;
    this.lastKeyDownTime = 0;
    this.lastModelChangeText = '';
    this.lastModelChangeTime = 0;
    this.lastCommandTime = 0;
    this.state = 'recording';

    if (this.currentEditor) {
      this.attachToEditor(this.currentEditor);
    }
    this.options.onStateChange?.(this.state);
  }

  pauseRecording(): void {
    if (this.state !== 'recording') return;
    this.flushPendingTyping();
    this.state = 'paused';
    this.options.onStateChange?.(this.state);
  }

  resumeRecording(): void {
    if (this.state !== 'paused') return;
    this.state = 'recording';
    if (this.currentEditor && !this.attachment) {
      this.attachToEditor(this.currentEditor);
    }
    this.options.onStateChange?.(this.state);
  }

  stopRecording(): KeystrokeMacro | null {
    if (this.state === 'idle') return null;

    this.flushPendingTyping();

    if (this.attachment) {
      this.attachment.dispose();
      this.attachment = null;
    }

    this.state = 'idle';
    this.options.onStateChange?.(this.state);

    const normalized = normalizeMacroActions(this.actions);
    if (normalized.length === 0) {
      return null;
    }

    const now = Date.now();
    try {
      return createMacro({
        name: `Macro ${new Date(now).toLocaleTimeString()}`,
        actions: normalized,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      console.error('Failed to create macro in stopRecording:', err);
      return null;
    }
  }

  cancelRecording(): void {
    this.pendingTyping = '';
    this.actions = [];
    this.lastKeyDownChar = null;
    this.lastKeyDownTime = 0;
    this.lastModelChangeText = '';
    this.lastModelChangeTime = 0;
    this.lastCommandTime = 0;

    if (this.attachment) {
      this.attachment.dispose();
      this.attachment = null;
    }

    this.state = 'idle';
    this.options.onStateChange?.(this.state);
  }

  private attachToEditor(editor: monacoType.editor.IStandaloneCodeEditor): void {
    if (this.attachment) {
      this.attachment.dispose();
    }

    this.attachment = new EditorAttachment(editor, {
      onKeyDown: (e) => this.handleKeyDown(e),
      onDidPaste: (e) => this.handleDidPaste(e),
      onDidChangeModelContent: (e) => this.handleModelContentChanged(e),
      onTrigger: (source, handlerId, payload) => this.handleTrigger(source, handlerId, payload),
    });
  }

  private flushPendingTyping(): void {
    if (this.pendingTyping.length > 0) {
      const CHUNK_LIMIT = 100000;
      if (this.pendingTyping.length > CHUNK_LIMIT) {
        for (let i = 0; i < this.pendingTyping.length; i += CHUNK_LIMIT) {
          const slice = this.pendingTyping.slice(i, i + CHUNK_LIMIT);
          const action: MacroAction = {
            type: 'type',
            text: slice,
            timestamp: Date.now(),
          };
          this.actions.push(action);
          this.options.onActionRecorded?.(action, this.actions.length);
        }
      } else {
        const action: MacroAction = {
          type: 'type',
          text: this.pendingTyping,
          timestamp: Date.now(),
        };
        this.actions.push(action);
        this.options.onActionRecorded?.(action, this.actions.length);
      }
      this.pendingTyping = '';
    }
  }

  private handleKeyDown(e: monacoType.IKeyboardEvent): void {
    if (this.state !== 'recording') return;

    const mapped = mapKeyboardEventToAction(e);
    if (!mapped) return;

    if (mapped.type === 'appendChar') {
      this.pendingTyping += mapped.char;
      this.lastKeyDownChar = mapped.char;
      this.lastKeyDownTime = Date.now();
      return;
    }

    // Flush typing before adding non-typing actions
    this.lastKeyDownChar = null;
    this.flushPendingTyping();
    if (mapped.type === 'action') {
      this.lastCommandTime = Date.now();
    }
    const actionWithTimestamp: MacroAction = {
      ...mapped,
      timestamp: Date.now(),
    };
    this.actions.push(actionWithTimestamp);
    this.options.onActionRecorded?.(actionWithTimestamp, this.actions.length);
  }

  private handleModelContentChanged(e: monacoType.editor.IModelContentChangedEvent): void {
    if (this.state !== 'recording') return;
    if (!e || !Array.isArray(e.changes)) return;

    for (const change of e.changes) {
      const text = change.text;
      if (!text || text.length === 0) continue;

      if (this.lastKeyDownChar === null && Date.now() - this.lastCommandTime < 250) {
        continue;
      }

      const isRecentKeyDown = this.lastKeyDownChar !== null && Date.now() - this.lastKeyDownTime < 250;
      if (isRecentKeyDown && this.lastKeyDownChar !== null) {
        if (text === this.lastKeyDownChar) {
          this.lastKeyDownChar = null;
          continue;
        } else if (text.startsWith(this.lastKeyDownChar)) {
          // Auto-closing brackets or markdown continuations / auto-indent
          const extraText = text.slice(this.lastKeyDownChar.length);
          this.lastKeyDownChar = null;
          this.pendingTyping += extraText;
          this.lastModelChangeText = text;
          this.lastModelChangeTime = Date.now();
          continue;
        }
      }

      // Inserted text without keydown printable char: auto-closing pair, markdown continuations, UI cuts/paste
      this.lastKeyDownChar = null;
      this.pendingTyping += text;
      this.lastModelChangeText = text;
      this.lastModelChangeTime = Date.now();
    }
  }

  private handleDidPaste(e: monacoType.editor.IPasteEvent): void {
    if (this.state !== 'recording' || !this.currentEditor) return;

    const model = typeof this.currentEditor.getModel === 'function' ? this.currentEditor.getModel() : null;
    if (!model || typeof model.getValueInRange !== 'function') return;

    const text = model.getValueInRange(e.range);
    if (!text) return;

    if (this.lastModelChangeText === text && Date.now() - this.lastModelChangeTime < 250) {
      return;
    }

    this.pendingTyping += text;
    this.flushPendingTyping();
  }

  private handleTrigger(source: string | null | undefined, handlerId: string, payload: unknown): void {
    if (this.state !== 'recording') return;
    if (source === 'macro-replay') return; // Ignore our own replay

    // Ignore core typing/pasting triggers since handled via onKeyDown and onDidPaste
    if (handlerId === 'type' || handlerId === 'paste' || handlerId === 'cut') {
      return;
    }

    if (BLOCKED_ACTION_IDS.has(handlerId.trim())) {
      return;
    }

    // Flush coalesced typing before recording action
    this.flushPendingTyping();
    this.lastCommandTime = Date.now();

    const action: MacroAction = {
      type: 'action',
      id: handlerId,
      payload: payload ?? undefined,
      timestamp: Date.now(),
    };
    this.actions.push(action);
    this.options.onActionRecorded?.(action, this.actions.length);
  }
}

/**
 * React Hook for Macro Recording & Playback Orchestration
 */
export function useMacroRecorder(
  editor: monacoType.editor.IStandaloneCodeEditor | null,
  executeReplay?: (editor: monacoType.editor.IStandaloneCodeEditor, macro: Macro, repeatCount?: number) => Promise<void>
) {
  const [state, setState] = useState<MacroUIState>('idle');
  const [currentMacro, setCurrentMacro] = useState<Macro | null>(null);
  const [actionCount, setActionCount] = useState<number>(0);

  const recorderRef = useRef<MacroRecorder | null>(null);

  if (!recorderRef.current) {
    recorderRef.current = new MacroRecorder({
      onStateChange: (s) => setState(s),
      onActionRecorded: (_, count) => setActionCount(count),
    });
  }

  // Synchronize active editor instance
  useEffect(() => {
    recorderRef.current?.setEditor(editor);
  }, [editor]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      recorderRef.current?.cancelRecording();
    };
  }, []);

  const startRecording = useCallback(() => {
    setActionCount(0);
    recorderRef.current?.startRecording(editor);
  }, [editor]);

  const pauseRecording = useCallback(() => {
    recorderRef.current?.pauseRecording();
  }, []);

  const resumeRecording = useCallback(() => {
    recorderRef.current?.resumeRecording();
  }, []);

  const stopRecording = useCallback((): KeystrokeMacro | null => {
    const macro = recorderRef.current?.stopRecording() || null;
    if (macro) {
      setCurrentMacro(macro);
    }
    return macro;
  }, []);

  const cancelRecording = useCallback(() => {
    setActionCount(0);
    recorderRef.current?.cancelRecording();
  }, []);

  const replayCurrent = useCallback(
    async (targetEditor?: monacoType.editor.IStandaloneCodeEditor | null, repeatCount = 1) => {
      const ed = targetEditor || editor;
      if (!ed || !currentMacro || !executeReplay) return;
      if (state === 'recording' || state === 'replaying') return;

      setState('replaying');
      try {
        await executeReplay(ed, currentMacro, repeatCount);
      } finally {
        setState('idle');
      }
    },
    [editor, currentMacro, executeReplay, state]
  );

  return {
    state,
    currentMacro,
    actionCount,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    cancelRecording,
    replayCurrent,
    setCurrentMacro,
  };
}
