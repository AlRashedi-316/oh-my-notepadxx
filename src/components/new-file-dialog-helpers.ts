export function validateFileName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (trimmed.includes('..')) {
    return 'Filename cannot contain directory traversal ("..").';
  }
  if (/[/\\]/.test(trimmed)) {
    return 'Filename cannot contain path separators ("/" or "\\").';
  }
  if (/[<>:"|?*]/.test(trimmed)) {
    return 'Filename cannot contain illegal characters (< > : " | ? *).';
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      return 'Filename cannot contain control characters.';
    }
  }
  return null;
}
