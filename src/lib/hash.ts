/**
 * Oh My NotepadXX — Fast 32-bit FNV-1a hash implementation and dirty state helper.
 */

const FNV1A_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;

/**
 * Computes a 32-bit FNV-1a hash of a UTF-16 string.
 * Returns an 8-character zero-padded lowercase hex string.
 */
export function fnv1a(str: string): string {
  let hash = FNV1A_OFFSET_BASIS;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, FNV1A_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Determines whether a file's content has changed compared to its saved state.
 * If savedContentHash is undefined, the file is treated as clean (e.g. legacy tabs).
 */
export function isDirty(currentContent: string, savedContentHash?: string): boolean {
  if (savedContentHash === undefined) {
    return false;
  }
  return fnv1a(currentContent) !== savedContentHash;
}
