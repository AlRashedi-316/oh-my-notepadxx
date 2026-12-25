/**
 * Oh My NotepadXX — Macro Bundle Import/Export Engine (Milestone 3).
 *
 * Provides JSON serialization, schema validation, payload size sanitization,
 * and conflict resolution ('rename' | 'overwrite' | 'skip') for offline portability.
 */

import {
  type MacroAction,
  generateMacroId,
  isMacroAction,
  normalizeMacroActions,
  BLOCKED_ACTION_IDS,
} from './macro';
import { type MacroRecord, cleanMacroAction, normalizeStoredMacro } from './macro-storage';

/* ========================================================================== */
/* 1. Bundle Schema Constants & Types                                         */
/* ========================================================================== */

export const BUNDLE_APP_NAME = 'notepadxx';
export const BUNDLE_SCHEMA_VERSION = 1;
export const MAX_BUNDLE_PAYLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_BUNDLE_MACRO_COUNT = 5000;

export interface MacroBundleSchema {
  schemaVersion: number;
  version?: string;
  app: string;
  generator?: string;
  exportedAt: number;
  exportDate?: number;
  macros: MacroRecord[];
}

export type ConflictStrategy = 'rename' | 'overwrite' | 'skip';

export interface ImportMacroBundleOptions {
  conflictStrategy?: ConflictStrategy;
  existingMacros?: MacroRecord[];
}

export interface ImportMacroBundleResult {
  valid: boolean;
  macros: MacroRecord[];
  skipped: number;
  errors?: string[];
}

/* ========================================================================== */
/* 2. Export Engine                                                           */
/* ========================================================================== */

/**
 * Serializes an array of MacroRecord objects into an indented JSON bundle string.
 */
export function exportMacroBundle(macros: MacroRecord[]): string {
  const normalizedMacros = macros.map(normalizeStoredMacro);
  const now = Date.now();
  const bundle: MacroBundleSchema = {
    schemaVersion: BUNDLE_SCHEMA_VERSION,
    version: '1.0.0',
    app: BUNDLE_APP_NAME,
    generator: 'Oh My NotepadXX',
    exportedAt: now,
    exportDate: now,
    macros: normalizedMacros,
  };

  return JSON.stringify(bundle, null, 2);
}

/* ========================================================================== */
/* 3. Import & Validation Engine                                              */
/* ========================================================================== */

/**
 * Validates an individual candidate macro item from bundle.
 * Returns normalized MacroRecord or throws an informative Error.
 */
function validateBundleMacroItem(item: unknown, index: number): MacroRecord {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`Macro at index ${index} is not an object.`);
  }

  const raw = item as Record<string, unknown>;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) {
    throw new Error(`Macro at index ${index} is missing a required "name".`);
  }
  if (name.length > 100) {
    throw new Error(`Macro at index ${index} name exceeds 100 characters limit.`);
  }

  const type = raw.type;
  if (type !== 'keystroke' && type !== 'script') {
    throw new Error(`Macro "${name}" has unsupported type "${String(type)}". Expected "keystroke" or "script".`);
  }

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateMacroId();
  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : undefined;
  const shortcut = typeof raw.shortcut === 'string' && raw.shortcut.trim() ? raw.shortcut.trim() : undefined;
  const hotkey = typeof raw.hotkey === 'string' && raw.hotkey.trim() ? raw.hotkey.trim() : shortcut;

  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    for (const tag of raw.tags) {
      if (typeof tag === 'string' && tag.trim()) {
        tags.push(tag.trim().toLowerCase());
      }
    }
  }

  if (raw.repeatCount !== undefined) {
    if (
      typeof raw.repeatCount !== 'number' ||
      !Number.isInteger(raw.repeatCount) ||
      raw.repeatCount < 1 ||
      raw.repeatCount > 10000
    ) {
      throw new Error(`Macro "${name}" has invalid repeatCount: ${String(raw.repeatCount)}. Must be an integer between 1 and 10,000.`);
    }
  }
  const repeatCount = raw.repeatCount ?? 1;

  const now = Date.now();
  const createdAt = typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : now;
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : now;
  const version = typeof raw.version === 'number' ? raw.version : 1;

  if (type === 'keystroke') {
    if (!Array.isArray(raw.actions)) {
      throw new Error(`Keystroke macro "${name}" must have an "actions" array.`);
    }
    if (raw.actions.length > 10000) {
      throw new Error(`Keystroke macro "${name}" exceeds 10,000 actions limit.`);
    }

    const validatedActions: MacroAction[] = [];
    for (let aIdx = 0; aIdx < raw.actions.length; aIdx++) {
      const act = raw.actions[aIdx];
      if (
        act &&
        typeof act === 'object' &&
        (act as { type?: unknown }).type === 'action' &&
        typeof (act as { id?: unknown }).id === 'string' &&
        BLOCKED_ACTION_IDS.has(((act as { id: string }).id).trim())
      ) {
        throw new Error(`Macro "${name}" contains forbidden action ID "${(act as { id: string }).id}".`);
      }
      if (!isMacroAction(act)) {
        throw new Error(`Macro "${name}" action at index ${aIdx} is malformed.`);
      }
      if ((act.type === 'cursor' || act.type === 'delete') && act.repeat !== undefined) {
        if (
          typeof act.repeat !== 'number' ||
          !Number.isInteger(act.repeat) ||
          act.repeat < 1 ||
          act.repeat > 10000
        ) {
          throw new Error(
            `Macro "${name}" action at index ${aIdx} has invalid repeat count: ${act.repeat}. Must be between 1 and 10,000.`
          );
        }
      }
      validatedActions.push(act);
    }

    return {
      id,
      name,
      description,
      type: 'keystroke',
      tags: Array.from(new Set(tags)),
      createdAt,
      updatedAt,
      shortcut: shortcut ?? hotkey,
      hotkey: hotkey ?? shortcut,
      repeatCount,
      version,
      actions: normalizeMacroActions(validatedActions).map(cleanMacroAction),
    };
  } else {
    const scriptCode =
      typeof raw.scriptCode === 'string'
        ? raw.scriptCode
        : typeof raw.scriptContent === 'string'
          ? raw.scriptContent
          : '';

    if (typeof scriptCode !== 'string') {
      throw new Error(`Script macro "${name}" must contain string scriptCode.`);
    }
    if (scriptCode.length > 1000000) {
      throw new Error(`Script macro "${name}" exceeds 1,000,000 characters limit.`);
    }

    return {
      id,
      name,
      description,
      type: 'script',
      tags: Array.from(new Set(tags)),
      createdAt,
      updatedAt,
      shortcut: shortcut ?? hotkey,
      hotkey: hotkey ?? shortcut,
      repeatCount,
      version,
      scriptCode,
      scriptContent: scriptCode,
    };
  }
}

/**
 * Imports a JSON macro bundle with schema verification, structure validation,
 * input sanitization, and duplicate conflict handling ('rename' | 'overwrite' | 'skip').
 */
export function importMacroBundle(
  jsonContent: string,
  options: ImportMacroBundleOptions = {}
): ImportMacroBundleResult {
  const conflictStrategy = options.conflictStrategy || 'rename';
  const existingMacros = options.existingMacros || [];
  const errors: string[] = [];

  // 1. Basic Type check
  if (typeof jsonContent !== 'string') {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: ['Bundle JSON content must be a string.'],
    };
  }

  // 2. Oversized payload rejection
  if (jsonContent.length > MAX_BUNDLE_PAYLOAD_BYTES) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: [`Bundle payload size (${jsonContent.length} bytes) exceeds maximum limit of ${MAX_BUNDLE_PAYLOAD_BYTES} bytes.`],
    };
  }

  // 3. Empty check
  if (!jsonContent.trim()) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: ['Bundle JSON content cannot be empty.'],
    };
  }

  // 3. JSON parsing
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonContent);
  } catch (err) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: [`Invalid JSON syntax: ${(err as Error).message}`],
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: ['Bundle root must be a JSON object.'],
    };
  }

  const bundleObj = parsed as Record<string, unknown>;

  // 4. Schema version & App identifier validation
  const rawVersion = bundleObj.schemaVersion ?? bundleObj.version;
  const isValidVersion =
    rawVersion === 1 ||
    rawVersion === '1' ||
    rawVersion === '1.0' ||
    rawVersion === '1.0.0' ||
    (typeof rawVersion === 'string' && rawVersion.startsWith('1.'));
  if (!isValidVersion) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: [`Unsupported bundle schemaVersion: ${String(bundleObj.schemaVersion ?? bundleObj.version)}. Expected 1.`],
    };
  }

  const app = String(bundleObj.app || bundleObj.generator || '');
  if (!app.toLowerCase().includes('notepadxx')) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: [`Invalid bundle app: "${String(bundleObj.app ?? bundleObj.generator)}". Expected "${BUNDLE_APP_NAME}".`],
    };
  }

  if (!Array.isArray(bundleObj.macros)) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: ['Bundle "macros" must be an array.'],
    };
  }

  if (bundleObj.macros.length > MAX_BUNDLE_MACRO_COUNT) {
    return {
      valid: false,
      macros: [],
      skipped: 0,
      errors: [`Bundle exceeds maximum ${MAX_BUNDLE_MACRO_COUNT} macros limit.`],
    };
  }

  // 5. Duplicate Tracking & Conflict Strategy Resolution
  const existingIdMap = new Map<string, MacroRecord>();
  const existingNameMap = new Map<string, MacroRecord>();

  for (const ex of existingMacros) {
    existingIdMap.set(ex.id, ex);
    existingNameMap.set(ex.name.toLowerCase(), ex);
  }

  const importedMacros: MacroRecord[] = [];
  let skippedCount = 0;

  for (let i = 0; i < bundleObj.macros.length; i++) {
    const rawMacro = bundleObj.macros[i];
    let macro: MacroRecord;
    try {
      macro = validateBundleMacroItem(rawMacro, i);
    } catch (err) {
      errors.push((err as Error).message);
      skippedCount++;
      continue;
    }

    const hasIdConflict = existingIdMap.has(macro.id);
    const hasNameConflict = existingNameMap.has(macro.name.toLowerCase());

    if (hasIdConflict || hasNameConflict) {
      if (conflictStrategy === 'skip') {
        skippedCount++;
        continue;
      }

      if (conflictStrategy === 'overwrite') {
        // In overwrite mode, keep the incoming macro and update index maps
        existingIdMap.set(macro.id, macro);
        existingNameMap.set(macro.name.toLowerCase(), macro);
        // If it was already added to importedMacros in this same session, update it in place
        const existingIdx = importedMacros.findIndex((m) => m.id === macro.id || m.name.toLowerCase() === macro.name.toLowerCase());
        if (existingIdx >= 0) {
          importedMacros[existingIdx] = macro;
        } else {
          importedMacros.push(macro);
        }
        continue;
      }

      if (conflictStrategy === 'rename') {
        // In rename mode, allocate a new ID if ID collides, and generate unique name
        const finalId = hasIdConflict ? generateMacroId() : macro.id;
        const baseName = macro.name;
        let counter = 1;
        let candidateName = `${baseName} (Imported)`;
        while (existingNameMap.has(candidateName.toLowerCase())) {
          counter++;
          candidateName = `${baseName} (Imported ${counter})`;
        }

        const renamedMacro: MacroRecord = {
          ...macro,
          id: finalId,
          name: candidateName,
          updatedAt: Date.now(),
        };

        existingIdMap.set(renamedMacro.id, renamedMacro);
        existingNameMap.set(renamedMacro.name.toLowerCase(), renamedMacro);
        importedMacros.push(renamedMacro);
        continue;
      }
    }

    // No conflict: accept as-is
    existingIdMap.set(macro.id, macro);
    existingNameMap.set(macro.name.toLowerCase(), macro);
    importedMacros.push(macro);
  }

  const isOverallValid = errors.length === 0 || importedMacros.length > 0;

  return {
    valid: isOverallValid,
    macros: importedMacros,
    skipped: skippedCount,
    errors: errors.length > 0 ? errors : undefined,
  };
}

/* ========================================================================== */
/* 4. Namespace Export                                                        */
/* ========================================================================== */

export const macroBundle = {
  BUNDLE_APP_NAME,
  BUNDLE_SCHEMA_VERSION,
  MAX_BUNDLE_PAYLOAD_BYTES,
  MAX_BUNDLE_MACRO_COUNT,
  exportMacroBundle,
  importMacroBundle,
};
