/**
 * Oh My NotepadXX — Macro Data Model, Action Discriminated Union, Validation & Serialization Engine.
 *
 * Provides typed definitions, validation guards, coalescing/normalization algorithms,
 * and JSON serialization for keystroke/action macros and Web Worker transformation scripts.
 */

/* ========================================================================== */
/* 1. Action Types & Discriminated Unions                                     */
/* ========================================================================== */

export type MacroActionType = 'type' | 'cursor' | 'delete' | 'action' | 'findReplace';

export interface BaseMacroAction {
  type: MacroActionType;
  timestamp?: number;
  label?: string;
}

/**
 * Text insertion / typing action.
 */
export interface TypeMacroAction extends BaseMacroAction {
  type: 'type';
  text: string;
}

/**
 * Supported relative cursor & selection navigation commands in Monaco.
 */
export const SUPPORTED_CURSOR_COMMANDS = [
  // Basic Directional Navigation
  'cursorLeft',
  'cursorRight',
  'cursorUp',
  'cursorDown',

  // Selection Expansion Navigation
  'cursorLeftSelect',
  'cursorRightSelect',
  'cursorUpSelect',
  'cursorDownSelect',

  // Word Navigation
  'cursorWordLeft',
  'cursorWordRight',
  'cursorWordStartLeft',
  'cursorWordEndRight',
  'cursorWordLeftSelect',
  'cursorWordRightSelect',

  // Line Navigation (Home / End)
  'cursorLineStart',
  'cursorLineEnd',
  'cursorHome',
  'cursorEnd',
  'cursorLineStartSelect',
  'cursorLineEndSelect',
  'cursorHomeSelect',
  'cursorEndSelect',

  // Document & Page Boundaries
  'cursorTop',
  'cursorBottom',
  'cursorTopSelect',
  'cursorBottomSelect',
  'cursorPageUp',
  'cursorPageDown',
  'cursorPageUpSelect',
  'cursorPageDownSelect',

  // Indentation Navigation
  'tab',
  'outdent',
] as const;

export type CursorCommand = typeof SUPPORTED_CURSOR_COMMANDS[number];

/**
 * Specialized subset of cursor commands dedicated to line-relative positioning.
 */
export const LINE_NAVIGATION_COMMANDS = [
  'cursorLineStart',
  'cursorLineEnd',
  'cursorHome',
  'cursorEnd',
  'cursorLineStartSelect',
  'cursorLineEndSelect',
  'cursorHomeSelect',
  'cursorEndSelect',
] as const;

export type LineNavigationCommand = typeof LINE_NAVIGATION_COMMANDS[number];

export interface CursorMacroAction extends BaseMacroAction {
  type: 'cursor';
  command: CursorCommand;
  repeat?: number;
}

/**
 * Supported relative deletion commands in Monaco.
 */
export const SUPPORTED_DELETE_COMMANDS = [
  'deleteLeft',
  'deleteRight',
  'deleteWordLeft',
  'deleteWordRight',
  'editor.action.deleteLines',
] as const;

export type DeleteCommand = typeof SUPPORTED_DELETE_COMMANDS[number];

export interface DeleteMacroAction extends BaseMacroAction {
  type: 'delete';
  command: DeleteCommand;
  repeat?: number;
}

/**
 * High-level Monaco editor actions (casing, comments, indentation, sorting).
 */
export interface CommandMacroAction extends BaseMacroAction {
  type: 'action';
  id: string;
  payload?: unknown;
}

/**
 * Find and replace action with regex and match options.
 */
export interface FindReplaceMacroAction extends BaseMacroAction {
  type: 'findReplace';
  find: string;
  replace: string;
  matchCase?: boolean;
  wholeWord?: boolean;
  isRegex?: boolean;
  replaceAll?: boolean;
}

export type MacroAction =
  | TypeMacroAction
  | CursorMacroAction
  | DeleteMacroAction
  | CommandMacroAction
  | FindReplaceMacroAction;

/* ========================================================================== */
/* 2. Macro Entities & Bundle Schemas                                         */
/* ========================================================================== */

export type MacroType = 'keystroke' | 'script';

export interface BaseMacro {
  id: string;
  name: string;
  description?: string;
  type: MacroType;
  tags?: string[];
  shortcut?: string;
  repeatCount?: number;
  createdAt: number;
  updatedAt: number;
  version?: number;
}

export interface KeystrokeMacro extends BaseMacro {
  type: 'keystroke';
  actions: MacroAction[];
}

export interface ScriptMacro extends BaseMacro {
  type: 'script';
  scriptCode: string;
}

export type Macro = KeystrokeMacro | ScriptMacro;

/**
 * 1:1 type parity with IndexedDB storage record.
 */
export type MacroRecord = Macro;

export interface MacroBundle {
  version: '1.0';
  exportDate: number;
  generator: string;
  macros: Macro[];
}

/* ========================================================================== */
/* 3. Security Whitelist & Blacklist                                          */
/* ========================================================================== */

/**
 * Actions that must NEVER be recorded into or dispatched by macros to prevent
 * recursion, UI corruption, or unauthorized destructive operations.
 */
export const BLOCKED_ACTION_IDS = new Set<string>([
  // App lifecycle
  'app.save',
  'app.open',
  'app.close',
  'app.backup',
  'app.restore',
  'app.quit',
  // Macro controller actions
  'macro.record',
  'macro.stop',
  'macro.pause',
  'macro.playback',
  'macro.play',
  // Modals & Prompts
  'editor.action.quickCommand',
  'workbench.action.quickOpen',
]);

/* ========================================================================== */
/* 4. Factory Helpers                                                         */
/* ========================================================================== */

export function generateMacroId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createMacro(
  params: Partial<KeystrokeMacro> & { name: string; actions: MacroAction[] }
): KeystrokeMacro {
  const now = Date.now();
  return normalizeMacro({
    id: params.id || generateMacroId(),
    name: params.name,
    description: params.description,
    type: 'keystroke',
    tags: params.tags || [],
    shortcut: params.shortcut,
    repeatCount: params.repeatCount ?? 1,
    actions: params.actions,
    createdAt: params.createdAt ?? now,
    updatedAt: params.updatedAt ?? now,
    version: params.version ?? 1,
  }) as KeystrokeMacro;
}

export function createScriptMacro(
  params: Partial<ScriptMacro> & { name: string; scriptCode: string }
): ScriptMacro {
  const now = Date.now();
  return normalizeMacro({
    id: params.id || generateMacroId(),
    name: params.name,
    description: params.description,
    type: 'script',
    tags: params.tags || [],
    shortcut: params.shortcut,
    repeatCount: params.repeatCount ?? 1,
    scriptCode: params.scriptCode,
    createdAt: params.createdAt ?? now,
    updatedAt: params.updatedAt ?? now,
    version: params.version ?? 1,
  }) as ScriptMacro;
}

/* ========================================================================== */
/* 5. Type Guards                                                             */
/* ========================================================================== */

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isMacroAction(value: unknown): value is MacroAction {
  if (!isObject(value) || typeof value.type !== 'string') return false;
  if (value.repeat !== undefined) {
    if (
      typeof value.repeat !== 'number' ||
      !Number.isInteger(value.repeat) ||
      value.repeat < 1 ||
      value.repeat > 10000
    ) {
      return false;
    }
  }
  switch (value.type) {
    case 'type':
      return typeof value.text === 'string';
    case 'cursor':
      return (
        typeof value.command === 'string' &&
        SUPPORTED_CURSOR_COMMANDS.includes(value.command as CursorCommand)
      );
    case 'delete':
      return (
        typeof value.command === 'string' &&
        SUPPORTED_DELETE_COMMANDS.includes(value.command as DeleteCommand)
      );
    case 'action':
      return (
        typeof value.id === 'string' &&
        value.id.trim().length > 0 &&
        !BLOCKED_ACTION_IDS.has(value.id.trim())
      );
    case 'findReplace':
      return typeof value.find === 'string' && typeof value.replace === 'string';
    default:
      return false;
  }
}

export function isKeystrokeMacro(value: unknown): value is KeystrokeMacro {
  return isMacro(value) && value.type === 'keystroke';
}

export function isScriptMacro(value: unknown): value is ScriptMacro {
  return isMacro(value) && value.type === 'script';
}

export function isMacro(value: unknown): value is Macro {
  if (!isObject(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.name !== 'string' || !value.name) return false;
  if (value.type === 'keystroke') {
    return Array.isArray(value.actions) && value.actions.every(isMacroAction);
  }
  if (value.type === 'script') {
    return typeof value.scriptCode === 'string';
  }
  return false;
}

export function isLineNavigationCommand(cmd: string): cmd is LineNavigationCommand {
  return LINE_NAVIGATION_COMMANDS.includes(cmd as LineNavigationCommand);
}

/* ========================================================================== */
/* 6. Validation Functions                                                    */
/* ========================================================================== */

export function validateMacroAction(input: unknown): MacroAction {
  if (!isObject(input)) throw new Error('Macro action must be a non-null object.');
  const type = input.type;
  if (typeof type !== 'string') throw new Error('Macro action missing required string property "type".');

  switch (type) {
    case 'type': {
      if (typeof input.text !== 'string') throw new Error('Type action "text" must be a string.');
      if (input.text.length > 100000) throw new Error('Type action "text" exceeds maximum 100,000 characters limit.');
      return {
        type: 'type',
        text: input.text,
        timestamp: typeof input.timestamp === 'number' ? input.timestamp : undefined,
        label: typeof input.label === 'string' ? input.label : undefined,
      };
    }
    case 'cursor': {
      if (typeof input.command !== 'string') throw new Error('Cursor action "command" must be a string.');
      if (!SUPPORTED_CURSOR_COMMANDS.includes(input.command as CursorCommand)) {
        throw new Error(`Unsupported cursor command: "${input.command}".`);
      }
      let repeat = 1;
      if (input.repeat !== undefined) {
        if (!Number.isInteger(input.repeat) || Number(input.repeat) < 1 || Number(input.repeat) > 10000) {
          throw new Error('Cursor action "repeat" must be an integer between 1 and 10,000.');
        }
        repeat = Number(input.repeat);
      }
      return {
        type: 'cursor',
        command: input.command as CursorCommand,
        repeat,
        timestamp: typeof input.timestamp === 'number' ? input.timestamp : undefined,
        label: typeof input.label === 'string' ? input.label : undefined,
      };
    }
    case 'delete': {
      if (typeof input.command !== 'string') throw new Error('Delete action "command" must be a string.');
      if (!SUPPORTED_DELETE_COMMANDS.includes(input.command as DeleteCommand)) {
        throw new Error(`Unsupported delete command: "${input.command}".`);
      }
      let repeat = 1;
      if (input.repeat !== undefined) {
        if (!Number.isInteger(input.repeat) || Number(input.repeat) < 1 || Number(input.repeat) > 10000) {
          throw new Error('Delete action "repeat" must be an integer between 1 and 10,000.');
        }
        repeat = Number(input.repeat);
      }
      return {
        type: 'delete',
        command: input.command as DeleteCommand,
        repeat,
        timestamp: typeof input.timestamp === 'number' ? input.timestamp : undefined,
        label: typeof input.label === 'string' ? input.label : undefined,
      };
    }
    case 'action': {
      if (typeof input.id !== 'string' || !input.id.trim()) {
        throw new Error('Command action "id" must be a non-empty string.');
      }
      const trimmedId = input.id.trim();
      if (BLOCKED_ACTION_IDS.has(trimmedId)) {
        throw new Error(`Execution of command action "${trimmedId}" is forbidden in macros.`);
      }
      return {
        type: 'action',
        id: trimmedId,
        payload: input.payload !== undefined ? structuredClone(input.payload) : undefined,
        timestamp: typeof input.timestamp === 'number' ? input.timestamp : undefined,
        label: typeof input.label === 'string' ? input.label : undefined,
      };
    }
    case 'findReplace': {
      if (typeof input.find !== 'string') throw new Error('findReplace action "find" must be a string.');
      if (typeof input.replace !== 'string') throw new Error('findReplace action "replace" must be a string.');
      const isRegex = Boolean(input.isRegex);
      const replaceAll = Boolean(input.replaceAll);
      if (replaceAll && !isRegex && input.find.length === 0) {
        throw new Error('Cannot execute replaceAll with an empty match pattern.');
      }
      if (isRegex) {
        try {
          new RegExp(input.find);
        } catch (err) {
          throw new Error(`Invalid regular expression pattern in macro: ${(err as Error).message}`);
        }
      }
      return {
        type: 'findReplace',
        find: input.find,
        replace: input.replace,
        matchCase: Boolean(input.matchCase),
        wholeWord: Boolean(input.wholeWord),
        isRegex,
        replaceAll,
        timestamp: typeof input.timestamp === 'number' ? input.timestamp : undefined,
        label: typeof input.label === 'string' ? input.label : undefined,
      };
    }
    default:
      throw new Error(`Unknown macro action type: "${String(type)}".`);
  }
}

export function validateMacro(input: unknown): Macro {
  if (!isObject(input)) throw new Error('Macro must be an object.');
  if (typeof input.id !== 'string' || !input.id.trim()) throw new Error('Macro "id" must be a non-empty string.');
  if (typeof input.name !== 'string' || !input.name.trim()) throw new Error('Macro "name" must be a non-empty string.');

  const name = input.name.trim();
  if (name.length > 100) throw new Error('Macro "name" must not exceed 100 characters.');

  const type = input.type ?? (input.actions ? 'keystroke' : input.scriptCode ? 'script' : 'keystroke');
  if (type !== 'keystroke' && type !== 'script') throw new Error('Macro "type" must be "keystroke" or "script".');

  const createdAt = typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) ? input.createdAt : Date.now();
  const updatedAt = typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now();

  const tags: string[] = [];
  if (Array.isArray(input.tags)) {
    for (const tag of input.tags) {
      if (typeof tag === 'string' && tag.trim().length > 0 && tag.trim().length <= 30) {
        tags.push(tag.trim().toLowerCase());
      }
    }
  }

  const repeatCount =
    typeof input.repeatCount === 'number' && Number.isInteger(input.repeatCount) && input.repeatCount >= 1 && input.repeatCount <= 10000
      ? input.repeatCount
      : 1;

  if (type === 'keystroke') {
    if (!Array.isArray(input.actions)) throw new Error('Keystroke macro "actions" must be an array.');
    if (input.actions.length > 10000) throw new Error('Macro exceeds maximum 10,000 actions limit.');
    const validatedActions = input.actions.map(validateMacroAction);
    return {
      id: input.id.trim(),
      name,
      description: typeof input.description === 'string' ? input.description.slice(0, 500) : undefined,
      type: 'keystroke',
      tags: Array.from(new Set(tags)),
      shortcut: typeof input.shortcut === 'string' ? input.shortcut : undefined,
      repeatCount,
      actions: normalizeMacroActions(validatedActions),
      createdAt,
      updatedAt,
      version: typeof input.version === 'number' ? input.version : 1,
    };
  } else {
    if (typeof input.scriptCode !== 'string') throw new Error('Script macro "scriptCode" must be a string.');
    if (input.scriptCode.length > 1000000) throw new Error('Script macro "scriptCode" exceeds maximum 1,000,000 characters limit.');
    return {
      id: input.id.trim(),
      name,
      description: typeof input.description === 'string' ? input.description.slice(0, 500) : undefined,
      type: 'script',
      tags: Array.from(new Set(tags)),
      shortcut: typeof input.shortcut === 'string' ? input.shortcut : undefined,
      repeatCount,
      scriptCode: input.scriptCode,
      createdAt,
      updatedAt,
      version: typeof input.version === 'number' ? input.version : 1,
    };
  }
}

export function validateMacroBundle(input: unknown): MacroBundle {
  if (!isObject(input)) throw new Error('Macro bundle must be an object.');
  if (input.version !== '1.0') throw new Error('Unsupported macro bundle version; expected "1.0".');
  if (typeof input.exportDate !== 'number' || !Number.isFinite(input.exportDate)) {
    throw new Error('Macro bundle "exportDate" must be a valid timestamp.');
  }
  if (typeof input.generator !== 'string') throw new Error('Macro bundle "generator" must be a string.');
  if (!Array.isArray(input.macros)) throw new Error('Macro bundle "macros" must be an array.');
  if (input.macros.length > 1000) throw new Error('Macro bundle exceeds maximum 1,000 macros limit.');

  return {
    version: '1.0',
    exportDate: input.exportDate,
    generator: input.generator,
    macros: input.macros.map(validateMacro),
  };
}

/* ========================================================================== */
/* 7. Action Normalization & Coalescing                                       */
/* ========================================================================== */

/**
 * Normalizes an array of recorded macro actions:
 * 1. Prunes empty typing no-ops ({ type: 'type', text: '' }).
 * 2. Normalizes line breaks to '\n' within text blocks.
 * 3. Coalesces consecutive 'type' actions into single atomic text blocks.
 * 4. Coalesces consecutive identical single-direction cursor / delete actions into repeat counts.
 */
export function normalizeMacroActions(actions: MacroAction[]): MacroAction[] {
  if (actions.length === 0) return [];

  const intermediate: MacroAction[] = [];

  for (const action of actions) {
    if (action.type === 'type') {
      const normalizedText = action.text.replace(/\r\n/g, '\n');
      if (normalizedText.length === 0) continue; // Prune empty typing

      const prev = intermediate[intermediate.length - 1];
      if (prev && prev.type === 'type' && prev.text.length + normalizedText.length <= 100000) {
        prev.text += normalizedText;
      } else {
        if (normalizedText.length > 100000) {
          for (let i = 0; i < normalizedText.length; i += 100000) {
            intermediate.push({
              type: 'type',
              text: normalizedText.slice(i, i + 100000),
              timestamp: action.timestamp,
              label: action.label,
            });
          }
        } else {
          intermediate.push({
            type: 'type',
            text: normalizedText,
            timestamp: action.timestamp,
            label: action.label,
          });
        }
      }
    } else if (action.type === 'cursor') {
      const repeat = Math.min(10000, Math.max(1, action.repeat ?? 1));
      const prev = intermediate[intermediate.length - 1];
      if (prev && prev.type === 'cursor' && prev.command === action.command) {
        prev.repeat = Math.min(10000, (prev.repeat ?? 1) + repeat);
      } else {
        intermediate.push({
          type: 'cursor',
          command: action.command,
          repeat,
          timestamp: action.timestamp,
          label: action.label,
        });
      }
    } else if (action.type === 'delete') {
      const repeat = Math.min(10000, Math.max(1, action.repeat ?? 1));
      const prev = intermediate[intermediate.length - 1];
      if (prev && prev.type === 'delete' && prev.command === action.command) {
        prev.repeat = Math.min(10000, (prev.repeat ?? 1) + repeat);
      } else {
        intermediate.push({
          type: 'delete',
          command: action.command,
          repeat,
          timestamp: action.timestamp,
          label: action.label,
        });
      }
    } else {
      intermediate.push(action);
    }
  }

  return intermediate;
}

export function normalizeMacro(macro: Macro): Macro {
  return validateMacro(macro);
}

/* ========================================================================== */
/* 8. Serialization & Deserialization                                         */
/* ========================================================================== */

export function serializeMacro(macro: Macro, pretty = false): string {
  const validated = validateMacro(macro);
  return JSON.stringify(validated, null, pretty ? 2 : undefined);
}

export function deserializeMacro(json: string): Macro {
  if (typeof json !== 'string' || !json.trim()) {
    throw new Error('Cannot deserialize macro from empty JSON string.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Malformed macro JSON: ${(err as Error).message}`);
  }
  return validateMacro(parsed);
}

export function exportMacrosToBundle(macros: Macro[], generator = 'Oh My NotepadXX'): MacroBundle {
  return {
    version: '1.0',
    exportDate: Date.now(),
    generator,
    macros: macros.map(validateMacro),
  };
}

export function serializeMacroBundle(bundle: MacroBundle, pretty = false): string {
  const validated = validateMacroBundle(bundle);
  return JSON.stringify(validated, null, pretty ? 2 : undefined);
}

export function deserializeMacroBundle(json: string): MacroBundle {
  if (typeof json !== 'string' || !json.trim()) {
    throw new Error('Cannot deserialize macro bundle from empty JSON string.');
  }
  if (json.length > 50 * 1024 * 1024) {
    throw new Error('Macro bundle exceeds maximum 50 MB payload size limit.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Malformed macro bundle JSON: ${(err as Error).message}`);
  }
  return validateMacroBundle(parsed);
}
