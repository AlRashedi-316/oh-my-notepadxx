/**
 * Oh My NotepadXX — Macro Playback Engine
 *
 * Replays recorded keystrokes, relative navigation, deletion commands,
 * editor actions, and find/replace operations against the active Monaco editor.
 * Enforces atomic undo boundaries and non-freezing chunked execution for repeat count N.
 */

import type * as monacoType from 'monaco-editor';
import { BLOCKED_ACTION_IDS, type Macro, type MacroAction, type FindReplaceMacroAction } from './macro';

export const CHUNK_SIZE = 25;
export const MAX_REPEAT_COUNT = 10000;
export const DEFAULT_REPEAT_COUNT = 1;

export interface PlaybackOptions {
  repeatCount?: number;
  chunkSize?: number;
  signal?: AbortSignal;
  onProgress?: (completedIterations: number, totalIterations: number) => void;
  yieldFn?: () => Promise<void>;
}

export interface PlaybackResult {
  success: boolean;
  executedIterations: number;
  totalIterations: number;
  aborted?: boolean;
  error?: string;
}

/**
 * Normalizes repeat count into a safe positive integer within [1, MAX_REPEAT_COUNT].
 */
export function normalizeRepeatCount(repeatCount?: number): number {
  if (repeatCount === undefined || repeatCount === null || Number.isNaN(repeatCount)) {
    return DEFAULT_REPEAT_COUNT;
  }
  const intCount = Math.floor(repeatCount);
  if (intCount < 1) {
    return DEFAULT_REPEAT_COUNT;
  }
  return Math.min(intCount, MAX_REPEAT_COUNT);
}

/**
 * Programmatically executes find/replace action against editor model.
 */
function executeFindReplace(
  editor: monacoType.editor.IStandaloneCodeEditor,
  action: FindReplaceMacroAction
): void {
  const model = typeof editor.getModel === 'function' ? editor.getModel() : null;
  if (!model || !action.find) return;

  const searchString = action.find;
  const replaceString = action.replace ?? '';
  const isRegex = Boolean(action.isRegex);
  const matchCase = Boolean(action.matchCase);
  const wordSeparators = action.wholeWord ? '`~!@#$%^&*()-=+[{]}\\|;:\'",.<>/?' : null;

  if (action.replaceAll) {
    if (typeof model.findMatches === 'function') {
      const matches = model.findMatches(searchString, false, isRegex, matchCase, wordSeparators, false);
      if (matches && matches.length > 0 && typeof editor.executeEdits === 'function') {
        const edits = matches.map((m) => ({
          range: m.range,
          text: replaceString,
        }));
        editor.executeEdits('macro-replay', edits);
      }
    }
  } else {
    const currentPos = typeof editor.getPosition === 'function' ? editor.getPosition() || { lineNumber: 1, column: 1 } : { lineNumber: 1, column: 1 };
    let match: monacoType.editor.FindMatch | null = null;
    if (typeof model.findNextMatch === 'function') {
      match = model.findNextMatch(searchString, currentPos, isRegex, matchCase, wordSeparators, false);
      if (!match) {
        match = model.findNextMatch(searchString, { lineNumber: 1, column: 1 }, isRegex, matchCase, wordSeparators, false);
      }
    }
    if (match && typeof editor.executeEdits === 'function') {
      editor.executeEdits('macro-replay', [{ range: match.range, text: replaceString }]);
      if (typeof editor.setSelection === 'function') {
        const lines = replaceString.split(/\r\n|\r|\n/);
        const endLine = match.range.startLineNumber + lines.length - 1;
        const endCol = lines.length === 1
          ? match.range.startColumn + replaceString.length
          : lines[lines.length - 1].length + 1;
        editor.setSelection({
          startLineNumber: endLine,
          startColumn: endCol,
          endLineNumber: endLine,
          endColumn: endCol,
        });
      }
    }
  }
}

let isPlaybackRunning = false;

export function isPlaybackActive(): boolean {
  return isPlaybackRunning;
}

export function _resetPlaybackLock(): void {
  isPlaybackRunning = false;
}

/**
 * Replays a single relative macro action against the Monaco editor instance.
 */
export async function executeMacroAction(
  editor: monacoType.editor.IStandaloneCodeEditor,
  action: MacroAction,
  options?: PlaybackOptions
): Promise<void> {
  if (!editor) return;

  switch (action.type) {
    case 'type':
      if (action.text && action.text.length > 0) {
        editor.trigger('macro-replay', 'type', { text: action.text });
      }
      break;

    case 'cursor': {
      if (action.command) {
        const repeat = Math.min(10000, Math.max(1, Math.floor(action.repeat ?? 1)));
        for (let r = 0; r < repeat; r++) {
          if (options?.signal?.aborted) return;
          editor.trigger('macro-replay', action.command, null);
        }
      }
      break;
    }

    case 'delete': {
      if (action.command) {
        const repeat = Math.min(10000, Math.max(1, Math.floor(action.repeat ?? 1)));
        for (let r = 0; r < repeat; r++) {
          if (options?.signal?.aborted) return;
          editor.trigger('macro-replay', action.command, null);
        }
      }
      break;
    }

    case 'action':
      if (action.id) {
        const trimmedId = action.id.trim();
        if (BLOCKED_ACTION_IDS.has(trimmedId)) {
          return;
        }
        const actionItem = typeof editor.getAction === 'function' ? editor.getAction(action.id) : null;
        if (actionItem && typeof actionItem.run === 'function') {
          await Promise.resolve(actionItem.run(action.payload));
        } else if (typeof editor.trigger === 'function') {
          editor.trigger('macro-replay', action.id, action.payload ?? null);
        }
      }
      break;

    case 'findReplace':
      executeFindReplace(editor, action);
      break;

    default:
      // Gracefully handle any raw paste action if present
      if ((action as { type: string; text?: string }).type === 'paste') {
        editor.trigger('macro-replay', 'paste', { text: (action as { text?: string }).text || '' });
      }
      break;
  }
}

/**
 * Replays a macro once against the focused editor.
 */
export async function executeMacro(
  editor: monacoType.editor.IStandaloneCodeEditor,
  macro: Macro,
  options?: Omit<PlaybackOptions, 'repeatCount'>
): Promise<PlaybackResult> {
  return executeMacroWithRepeat(editor, macro, 1, options);
}

/**
 * Replays a macro N consecutive times against the editor buffer.
 * Enforces atomic undo boundaries and non-freezing chunked execution.
 */
export async function executeMacroWithRepeat(
  editor: monacoType.editor.IStandaloneCodeEditor,
  macro: Macro,
  repeatCount?: number,
  options?: PlaybackOptions
): Promise<PlaybackResult> {
  if (isPlaybackRunning) {
    return {
      success: false,
      executedIterations: 0,
      totalIterations: repeatCount ?? options?.repeatCount ?? 0,
      error: 'A macro is already playing.',
    };
  }

  if (!editor || typeof editor.trigger !== 'function') {
    return { success: false, executedIterations: 0, totalIterations: 0, error: 'Invalid or null editor instance' };
  }

  if (!macro || macro.type !== 'keystroke' || !Array.isArray(macro.actions)) {
    return { success: false, executedIterations: 0, totalIterations: 0, error: 'Invalid macro definition' };
  }

  isPlaybackRunning = true;

  const count = normalizeRepeatCount(repeatCount ?? options?.repeatCount);
  const chunkSize = options?.chunkSize && options.chunkSize > 0 ? options.chunkSize : CHUNK_SIZE;

  if (typeof editor.focus === 'function') {
    editor.focus();
  }

  if (macro.actions.length === 0) {
    isPlaybackRunning = false;
    return { success: true, executedIterations: count, totalIterations: count };
  }

  const hasPushUndoStop = typeof editor.pushUndoStop === 'function';
  const model = typeof editor.getModel === 'function' ? editor.getModel() : null;
  const commandManager = (model as unknown as { _commandManager?: { pushStackElement: () => void } })?._commandManager;
  const originalPushUndoStop = editor.pushUndoStop;
  const originalPushStackElement = model ? (model as unknown as { pushStackElement?: () => void }).pushStackElement : undefined;
  const originalCmdPushStackElement = commandManager?.pushStackElement;

  if (hasPushUndoStop) {
    originalPushUndoStop.call(editor);
  }

  // Suppress intermediate undo boundaries so the entire playback forms a single atomic undo entry
  editor.pushUndoStop = () => false;
  if (model && originalPushStackElement) {
    (model as unknown as { pushStackElement: () => void }).pushStackElement = () => {};
  }
  if (commandManager && originalCmdPushStackElement) {
    commandManager.pushStackElement = () => {};
  }

  let executedIterations = 0;
  try {
    for (let i = 0; i < count; i++) {
      if (options?.signal?.aborted) {
        return {
          success: true,
          executedIterations,
          totalIterations: count,
          aborted: true,
        };
      }

      for (const action of macro.actions) {
        if (options?.signal?.aborted) {
          return {
            success: true,
            executedIterations,
            totalIterations: count,
            aborted: true,
          };
        }
        await executeMacroAction(editor, action, options);
      }

      executedIterations++;
      options?.onProgress?.(executedIterations, count);

      // Microtask/macrotask yield every chunkSize iterations (except after final iteration)
      if (executedIterations % chunkSize === 0 && executedIterations < count) {
        if (options?.yieldFn) {
          await options.yieldFn();
        } else {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }
    }

    return {
      success: true,
      executedIterations,
      totalIterations: count,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      executedIterations,
      totalIterations: count,
      error: message,
    };
  } finally {
    editor.pushUndoStop = originalPushUndoStop;
    if (model && originalPushStackElement) {
      (model as unknown as { pushStackElement: () => void }).pushStackElement = originalPushStackElement;
    }
    if (commandManager && originalCmdPushStackElement) {
      commandManager.pushStackElement = originalCmdPushStackElement;
    }
    if (hasPushUndoStop) {
      editor.pushUndoStop();
    }
    isPlaybackRunning = false;
  }
}
