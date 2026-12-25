/** Read-only comparisons consume saved bytes; a saved hash is not a baseline. */
export interface DiffFile {
  id: number;
  name: string;
  language: string;
  content: string;
  /** Exact last loaded/downloaded bytes. Undefined means unavailable; '' is valid. */
  savedContent?: string;
}

export type DiffTarget = { kind: 'file'; fileId: number } | { kind: 'saved' };

export type DiffComparison =
  | { available: false; reason: string }
  | {
      available: true;
      original: string;
      modified: string;
      originalLabel: string;
      modifiedLabel: string;
      originalLanguage: string;
      modifiedLanguage: string;
      identical: boolean;
    };

/**
 * Detects whether a string represents binary content rather than plain text.
 * Checks for null bytes (`\0`) across the entire string and inspects
 * the first 8,000 bytes (and entire content if needed) for byte distribution
 * (non-printable control characters other than tab, newline, carriage return).
 */
export function isBinaryContent(content: string): boolean {
  if (!content) return false;

  // Immediate null byte check across full file
  if (content.includes('\0')) return true;

  // Inspect first 8,000 characters
  const sampleLength = Math.min(content.length, 8000);
  let nonPrintableInSample = 0;

  for (let i = 0; i < sampleLength; i++) {
    const code = content.charCodeAt(i);
    // Non-printable control characters (0-31), excluding \t (9), \n (10), \r (13)
    if (code === 0) return true;
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 65533 || code === 127) {
      nonPrintableInSample++;
    }
  }

  // If > 10% non-printable characters in initial 8KB sample
  if (sampleLength > 0 && nonPrintableInSample / sampleLength > 0.1) {
    return true;
  }

  // For files larger than 8KB without null bytes in initial 8KB, check the full file
  if (content.length > 8000) {
    let totalNonPrintable = nonPrintableInSample;
    for (let i = sampleLength; i < content.length; i++) {
      const code = content.charCodeAt(i);
      if (code === 0) return true;
      if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 65533 || code === 127) {
        totalNonPrintable++;
      }
    }
    if (totalNonPrintable / content.length > 0.1) {
      return true;
    }
  }

  return false;
}

export const isBinary = isBinaryContent;

/** Original is the chosen tab/baseline; modified is the selected current tab. */
export function resolveDiffComparison(files: readonly DiffFile[], fileId: number, target: DiffTarget): DiffComparison {
  const modified = files.find((file) => file.id === fileId);
  if (!modified) return { available: false, reason: 'The selected file is no longer open.' };
  const original = target.kind === 'file' ? files.find((file) => file.id === target.fileId) : modified;
  if (!original) return { available: false, reason: 'The comparison file is no longer open.' };
  const content = target.kind === 'saved' ? original.savedContent : original.content;
  if (content === undefined) {
    return { available: false, reason: 'Saved baseline unavailable: no saved content bytes were retained. Compare with another tab instead.' };
  }
  if (isBinaryContent(content)) {
    return { available: false, reason: 'Binary file comparison is not supported for original baseline content.' };
  }
  if (isBinaryContent(modified.content)) {
    return { available: false, reason: 'Binary file comparison is not supported for modified content.' };
  }
  return {
    available: true,
    original: content,
    modified: modified.content,
    originalLabel: target.kind === 'saved' ? `${original.name} — saved baseline` : original.name,
    modifiedLabel: `${modified.name} — current`,
    originalLanguage: original.language,
    modifiedLanguage: modified.language,
    identical: content === modified.content,
  };
}
