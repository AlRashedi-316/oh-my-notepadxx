/**
 * Oh My NotepadXX — Tab and File Renaming Validation
 */

import type { Tab } from '../hooks/useTabOperations';

export interface TabRenameValidationResult {
  valid: boolean;
  error: string | null;
}

/**
 * Pure validation function for tab renaming.
 *
 * Rules:
 * - Rejects empty strings ("Filename cannot be empty.")
 * - Rejects directory traversal ("..")
 * - Rejects path separators ("/" or "\")
 * - Rejects illegal characters (< > : " | ? *)
 * - Rejects control characters (0-31, 127)
 * - Checks duplicate active tab names (case-insensitive) against other tabs
 * - If trimmed === current tab's name, valid: true with error: null
 */
export function validateTabRename(
  newName: string,
  currentTabId: number,
  existingTabs: Tab[]
): TabRenameValidationResult {
  const trimmed = newName.trim();
  if (!trimmed) {
    return { valid: false, error: 'Filename cannot be empty.' };
  }

  const currentTab = existingTabs.find((t) => t.id === currentTabId);
  if (currentTab && trimmed === currentTab.name) {
    return { valid: true, error: null };
  }

  if (trimmed.includes('..')) {
    return { valid: false, error: 'Filename cannot contain directory traversal ("..").' };
  }

  if (/[/\\]/.test(trimmed)) {
    return { valid: false, error: 'Filename cannot contain path separators ("/" or "\\").' };
  }

  if (/[<>:"|?*]/.test(trimmed)) {
    return { valid: false, error: 'Filename cannot contain illegal characters (< > : " | ? *).' };
  }

  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      return { valid: false, error: 'Filename cannot contain control characters.' };
    }
  }

  const isDuplicate = existingTabs.some(
    (t) => t.id !== currentTabId && t.name.toLowerCase() === trimmed.toLowerCase()
  );
  if (isDuplicate) {
    return { valid: false, error: 'A tab with this name already exists.' };
  }

  return { valid: true, error: null };
}
