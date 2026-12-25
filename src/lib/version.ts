/**
 * Oh My NotepadXX Application Version & Semantic Versioning Helpers
 */

declare const __APP_VERSION__: string | undefined;

export const APP_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.1';

export interface VersionInfo {
  version: string;
  name?: string;
  releaseDate?: string;
  notes?: string;
  commitHash?: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function isValidSemver(versionStr: string): boolean {
  if (typeof versionStr !== 'string') return false;
  const clean = versionStr.trim().replace(/^[vV]/, '');
  if (!clean) return false;
  const withoutBuild = clean.split('+')[0] ?? '';
  const [corePart, ...preParts] = withoutBuild.split('-');
  if (!corePart) return false;
  const parts = corePart.split('.');
  if (parts.length < 1 || parts.length > 3) return false;
  if (!parts.every((p) => /^\d+$/.test(p))) return false;
  if (preParts.length > 0) {
    const prereleaseStr = preParts.join('-');
    if (!prereleaseStr || prereleaseStr.split('.').some((id) => !id)) return false;
  }
  return true;
}

/**
 * Parses a semantic version string into major, minor, patch numbers and prerelease identifiers.
 * Strips optional leading 'v' or 'V' and ignores build metadata (+build).
 */
export function parseSemver(versionStr: string): ParsedSemver {
  const clean = versionStr.trim().replace(/^[vV]/, '');
  // Discard build metadata after '+'
  const withoutBuild = clean.split('+')[0] ?? clean;
  // Split prerelease tag after '-'
  const [corePart, ...preParts] = withoutBuild.split('-');
  const prereleaseStr = preParts.join('-');

  const parts = (corePart ?? '').split('.');
  if (parts.length > 3 || parts.some((p) => p !== '' && !/^\d+$/.test(p))) {
    return { major: 0, minor: 0, patch: 0, prerelease: [] };
  }
  const [majorStr = '0', minorStr = '0', patchStr = '0'] = parts;
  const major = /^\d+$/.test(majorStr) ? parseInt(majorStr, 10) : 0;
  const minor = /^\d+$/.test(minorStr) ? parseInt(minorStr, 10) : 0;
  const patch = /^\d+$/.test(patchStr) ? parseInt(patchStr, 10) : 0;

  const prerelease = prereleaseStr ? prereleaseStr.split('.') : [];

  return { major, minor, patch, prerelease };
}

/**
 * Compares two semantic version strings according to SemVer 2.0.0 specification:
 * - Compares major, minor, patch numbers numerically.
 * - When core numbers match, a normal release has higher precedence than a prerelease.
 * - Compares prerelease identifiers dot-separated:
 *   - Identifiers consisting of only digits are compared numerically.
 *   - Other identifiers are compared alphabetically.
 *   - Numeric identifiers have lower precedence than non-numeric identifiers.
 *   - A larger set of pre-release fields has a higher precedence if previous fields match.
 *
 * Returns 1 if v1 > v2, -1 if v1 < v2, and 0 if v1 === v2.
 */
export function compareVersions(v1: string, v2: string): number {
  const p1 = parseSemver(v1);
  const p2 = parseSemver(v2);

  if (p1.major !== p2.major) return p1.major > p2.major ? 1 : -1;
  if (p1.minor !== p2.minor) return p1.minor > p2.minor ? 1 : -1;
  if (p1.patch !== p2.patch) return p1.patch > p2.patch ? 1 : -1;

  // If both have no prerelease tags, they are equal
  if (p1.prerelease.length === 0 && p2.prerelease.length === 0) {
    return 0;
  }

  // A normal version has higher precedence than a pre-release version
  if (p1.prerelease.length === 0 && p2.prerelease.length > 0) return 1;
  if (p1.prerelease.length > 0 && p2.prerelease.length === 0) return -1;

  // Both have prerelease tags: compare each identifier
  const maxLen = Math.max(p1.prerelease.length, p2.prerelease.length);
  for (let i = 0; i < maxLen; i++) {
    const id1 = p1.prerelease[i];
    const id2 = p2.prerelease[i];

    if (id1 === undefined) return -1;
    if (id2 === undefined) return 1;
    if (id1 === id2) continue;

    const isNum1 = /^\d+$/.test(id1);
    const isNum2 = /^\d+$/.test(id2);

    if (isNum1 && isNum2) {
      const n1 = parseInt(id1, 10);
      const n2 = parseInt(id2, 10);
      if (n1 !== n2) return n1 > n2 ? 1 : -1;
    } else if (isNum1) {
      return -1; // Numeric identifiers have lower precedence than non-numeric
    } else if (isNum2) {
      return 1;
    } else {
      const cmp = id1.localeCompare(id2);
      if (cmp !== 0) return cmp > 0 ? 1 : -1;
    }
  }

  return 0;
}

/**
 * Returns true if remote version string is strictly newer than current version string.
 */
export function isNewerVersion(remote: string, current: string): boolean {
  return compareVersions(remote, current) > 0;
}
