/**
 * Update Checker Module for Oh My NotepadXX
 * Provides robust remote version checking with timeout, cancellation,
 * offline guard, and semantic version validation.
 */
import { APP_VERSION, compareVersions, isNewerVersion, isValidSemver, parseSemver, type VersionInfo } from './version';

export { APP_VERSION, compareVersions, isNewerVersion, isValidSemver, parseSemver };
export type { VersionInfo };

export type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'offline'
  | 'error';

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  message: string;
  version?: string;
  releaseDate?: string;
  notes?: string;
  commitHash?: string;
  error?: string;
}

export interface CheckUpdateOptions {
  baseUrl?: string;
  timeoutMs?: number;
  currentVersion?: string;
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 7000;

/**
 * Checks the remote version.json endpoint with timeout and abort support.
 */
export async function checkRemoteVersion(
  options: CheckUpdateOptions = {}
): Promise<UpdateCheckResult> {
  const {
    baseUrl = typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : '/',
    timeoutMs = DEFAULT_TIMEOUT_MS,
    currentVersion = APP_VERSION,
    signal,
  } = options;

  // 1. Connectivity check
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      status: 'offline',
      message: 'You are currently offline. Update check requires an internet connection.',
    };
  }

  // 2. AbortController with timeout
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  if (signal) {
    if (signal.aborted) {
      return {
        status: 'error',
        message: 'Update check was cancelled.',
        error: 'Aborted',
      };
    }
    signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const url = `${cleanBase}version.json?_t=${Date.now()}`;
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
      headers: { 'Cache-Control': 'no-cache, no-store' },
      signal: controller.signal,
    });

    if (timer) clearTimeout(timer);

    const isRedirectStatus = typeof res.status === 'number' && res.status >= 300 && res.status < 400;
    const isAuthStatus = res.status === 401 || res.status === 403;
    if (res.type === 'opaqueredirect' || isRedirectStatus || isAuthStatus) {
      return {
        status: 'error',
        message: 'Sign-in required to check updates on this protected preview. Reload the page to refresh your session.',
        error: 'AUTH_REQUIRED',
      };
    }

    if (!res.ok) {
      return {
        status: 'error',
        message: `Update server returned HTTP ${res.status} (${res.statusText || 'Error'}).`,
        error: `HTTP_${res.status}`,
      };
    }

    const contentType = res.headers?.get?.('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('text/html')) {
      return {
        status: 'error',
        message: 'Received unexpected HTML instead of version metadata. Reload the page and try again.',
        error: 'UNEXPECTED_HTML_RESPONSE',
      };
    }

    const data = (await res.json()) as VersionInfo;
    if (!data || typeof data.version !== 'string' || !isValidSemver(data.version)) {
      return {
        status: 'error',
        message: 'Received invalid version data from update server.',
        error: 'INVALID_VERSION_SCHEMA',
      };
    }

    const remoteVer = data.version.trim();
    if (isNewerVersion(remoteVer, currentVersion)) {
      return {
        status: 'update-available',
        message: `Version v${remoteVer} is available!`,
        version: remoteVer,
        releaseDate: data.releaseDate,
        notes: data.notes,
        commitHash: data.commitHash,
      };
    }

    return {
      status: 'up-to-date',
      message: `Oh My NotepadXX is up to date (v${currentVersion}).`,
      version: currentVersion,
      releaseDate: data.releaseDate,
      commitHash: data.commitHash,
    };
  } catch (err: unknown) {
    if (timer) clearTimeout(timer);

    if (signal?.aborted && !timedOut) {
      return {
        status: 'error',
        message: 'Update check was cancelled.',
        error: 'Aborted',
      };
    }

    if (err instanceof Error && err.name === 'AbortError') {
      return {
        status: 'error',
        message: 'Update check timed out. Please check your connection and try again.',
        error: 'TIMEOUT',
      };
    }

    const errorMsg = err instanceof Error ? err.message : String(err);
    return {
      status: 'error',
      message: `Unable to contact update server: ${errorMsg}`,
      error: errorMsg,
    };
  }
}
