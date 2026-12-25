/**
 * Validates a link against safe protocols (http:, https:, mailto: only).
 * Strictly rejects javascript:, data:, vbscript:, file:, relative URLs,
 * and URLs containing control characters or whitespace manipulation.
 */
export function isSafeLibraryLink(link: unknown): boolean {
  if (typeof link !== 'string') return false;
  const trimmed = link.trim();
  if (!trimmed) return false;
  // Disallow ASCII control characters (0x00-0x1F, 0x7F)
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === 'mailto:') {
      return Boolean(parsed.pathname && parsed.pathname.length > 0);
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns the sanitized link string if safe, or null if invalid or unsafe.
 */
export function sanitizeLibraryLink(link: unknown): string | null {
  if (typeof link !== 'string') return null;
  const trimmed = link.trim();
  return isSafeLibraryLink(trimmed) ? trimmed : null;
}
