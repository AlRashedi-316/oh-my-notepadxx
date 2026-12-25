import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  checkRemoteVersion,
  compareVersions,
  isNewerVersion,
  parseSemver,
} from '@/lib/update-checker';
import { APP_VERSION } from '@/lib/version';

describe('Semantic Version Utilities (version.ts / update-checker.ts)', () => {
  describe('parseSemver', () => {
    it('parses standard semver strings with and without leading v', () => {
      expect(parseSemver('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
      expect(parseSemver('v1.2.3')).toEqual({ major: 1, minor: 2, patch: 3, prerelease: [] });
      expect(parseSemver('V2.0.0')).toEqual({ major: 2, minor: 0, patch: 0, prerelease: [] });
    });

    it('parses prerelease tags and ignores build metadata', () => {
      expect(parseSemver('1.2.0-beta.1')).toEqual({
        major: 1,
        minor: 2,
        patch: 0,
        prerelease: ['beta', '1'],
      });
      expect(parseSemver('1.2.0-rc.2+sha.12345')).toEqual({
        major: 1,
        minor: 2,
        patch: 0,
        prerelease: ['rc', '2'],
      });
    });

    it('handles malformed or partial versions safely', () => {
      expect(parseSemver('')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [] });
      expect(parseSemver('2')).toEqual({ major: 2, minor: 0, patch: 0, prerelease: [] });
      expect(parseSemver('2.1')).toEqual({ major: 2, minor: 1, patch: 0, prerelease: [] });
      expect(parseSemver('2junk.0.0')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [] });
      expect(parseSemver('1.3junk.0')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [] });
      expect(parseSemver('1.2.1junk')).toEqual({ major: 0, minor: 0, patch: 0, prerelease: [] });
    });
  });

  describe('compareVersions', () => {
    it('correctly compares major, minor, and patch levels', () => {
      expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
      expect(compareVersions('1.9.9', '2.0.0')).toBe(-1);
      expect(compareVersions('1.3.0', '1.2.9')).toBe(1);
      expect(compareVersions('1.2.1', '1.2.0')).toBe(1);
      expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    });

    it('prioritizes normal releases over prerelease versions with identical core numbers', () => {
      expect(compareVersions('1.2.0', '1.2.0-rc.1')).toBe(1);
      expect(compareVersions('1.2.0-rc.1', '1.2.0')).toBe(-1);
      expect(compareVersions('1.2.1-beta', '1.2.0')).toBe(1);
    });

    it('compares prerelease identifiers numerically and lexically', () => {
      expect(compareVersions('1.2.0-beta.2', '1.2.0-beta.1')).toBe(1);
      expect(compareVersions('1.2.0-beta.10', '1.2.0-beta.2')).toBe(1);
      expect(compareVersions('1.2.0-beta', '1.2.0-alpha')).toBe(1);
      expect(compareVersions('1.2.0-rc.1', '1.2.0-beta.9')).toBe(1);
    });

    it('ignores build metadata for precedence', () => {
      expect(compareVersions('1.2.0+build.1', '1.2.0+build.2')).toBe(0);
      expect(compareVersions('1.2.0+build.1', '1.2.0')).toBe(0);
    });
  });

  describe('isNewerVersion', () => {
    it('returns true only when remote is strictly higher', () => {
      expect(isNewerVersion('1.3.0', '1.2.0')).toBe(true);
      expect(isNewerVersion('v1.2.1', '1.2.0')).toBe(true);
      expect(isNewerVersion('1.2.0', '1.2.0')).toBe(false);
      expect(isNewerVersion('1.1.9', '1.2.0')).toBe(false);
      expect(isNewerVersion('1.2.0-beta', '1.2.0')).toBe(false);
      expect(isNewerVersion('2junk.0.0', '1.2.0')).toBe(false);
      expect(isNewerVersion('1.3junk.0', '1.2.0')).toBe(false);
      expect(isNewerVersion('1.2.1junk', '1.2.0')).toBe(false);
    });
  });
});

describe('checkRemoteVersion Network & Error Matrix', () => {
  const originalOnLine = navigator.onLine;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = originalFetch;
  });

  it('immediately returns offline status without fetching when navigator.onLine is false', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const result = await checkRemoteVersion();
    expect(result.status).toBe('offline');
    expect(result.message).toContain('offline');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns up-to-date when version.json matches current version', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: APP_VERSION,
        releaseDate: '2026-11-12',
        commitHash: 'f1b60eb',
      }),
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion({ currentVersion: APP_VERSION });
    expect(result.status).toBe('up-to-date');
    expect(result.version).toBe(APP_VERSION);
    expect(result.commitHash).toBe('f1b60eb');
  });

  it('returns update-available when version.json has a newer version', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: '1.3.0',
        releaseDate: '2026-11-20',
        notes: 'Stage 1 v1.3.0 release',
        commitHash: 'abcdef1',
      }),
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion({ currentVersion: '1.2.0' });
    expect(result.status).toBe('update-available');
    expect(result.version).toBe('1.3.0');
    expect(result.notes).toBe('Stage 1 v1.3.0 release');
  });

  it('handles HTTP error responses (e.g. 500 Internal Server Error)', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion();
    expect(result.status).toBe('error');
    expect(result.message).toContain('HTTP 500');
    expect(result.error).toBe('HTTP_500');
  });

  it('handles malformed / invalid schema version.json responses', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ corrupted: true }),
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion();
    expect(result.status).toBe('error');
    expect(result.error).toBe('INVALID_VERSION_SCHEMA');

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: '2junk.0.0' }),
    }) as unknown as typeof fetch;

    const junkResult = await checkRemoteVersion({ currentVersion: '1.2.0' });
    expect(junkResult.status).toBe('error');
    expect(junkResult.error).toBe('INVALID_VERSION_SCHEMA');
  });

  it('handles request timeout via AbortController', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockImplementation((_url, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
      });
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion({ timeoutMs: 50 });
    expect(result.status).toBe('error');
    expect(result.error).toBe('TIMEOUT');
    expect(result.message).toContain('timed out');
  });

  it('handles manual signal abortion', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const controller = new AbortController();
    controller.abort();

    const result = await checkRemoteVersion({ signal: controller.signal });
    expect(result.status).toBe('error');
    expect(result.error).toBe('Aborted');
  });

  it('reports manual in-flight signal abortion as Aborted instead of TIMEOUT', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const controller = new AbortController();
    globalThis.fetch = vi.fn().mockImplementation((_url, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) {
          signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
        queueMicrotask(() => controller.abort());
      });
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion({ signal: controller.signal, timeoutMs: 5000 });
    expect(result.status).toBe('error');
    expect(result.error).toBe('Aborted');
    expect(result.message).toBe('Update check was cancelled.');
  });

  it('passes credentials: same-origin and redirect: manual to fetch', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: APP_VERSION }),
    });
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await checkRemoteVersion({ currentVersion: APP_VERSION });
    expect(fetchSpy).toHaveBeenCalledOnce();
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(init.credentials).toBe('same-origin');
    expect(init.redirect).toBe('manual');
  });

  it('returns AUTH_REQUIRED when response type is opaqueredirect', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      type: 'opaqueredirect',
      ok: false,
      status: 0,
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion();
    expect(result.status).toBe('error');
    expect(result.error).toBe('AUTH_REQUIRED');
  });

  it('returns AUTH_REQUIRED on HTTP 302, 401, and 403 responses', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });

    for (const status of [302, 401, 403]) {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status,
        statusText: 'Auth or Redirect',
      }) as unknown as typeof fetch;

      const result = await checkRemoteVersion();
      expect(result.status).toBe('error');
      expect(result.error).toBe('AUTH_REQUIRED');
    }
  });

  it('returns UNEXPECTED_HTML_RESPONSE when ok response serves text/html', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
      json: async () => ({ version: APP_VERSION }),
    }) as unknown as typeof fetch;

    const result = await checkRemoteVersion();
    expect(result.status).toBe('error');
    expect(result.error).toBe('UNEXPECTED_HTML_RESPONSE');
  });
});
