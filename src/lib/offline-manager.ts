/**
 * Oh My NotepadXX — Modular Offline Cache Manager.
 * Detects offline cache readiness and enables checklist-driven downloading,
 * caching, and uninstalling of optional and recommended asset groups.
 */

import { parseSemver, isValidSemver } from './version';

export type AssetGroupPriority = 'essential' | 'recommended' | 'optional';
export type AssetGroupStatus = 'installed' | 'available' | 'partial' | 'downloading';
export type AssetDiagnosticState =
  | 'not-installed'
  | 'installed'
  | 'corrupted'
  | 'incompatible'
  | 'download-failed'
  | 'init-failed';

export type AssetGroupId =
  | 'core-shell'
  | 'typography-fonts'
  | 'diagram-engines'
  | 'syntax-highlighters'
  | 'locale-packs';

export interface AssetGroup {
  id: string;
  name: string;
  description: string;
  priority: AssetGroupPriority;
  estimatedSizeBytes: number;
  totalAssets: number;
  cachedAssets: number;
  status: AssetGroupStatus;
  progressPercent: number;
  isLocked?: boolean;
  cacheName?: string;
  diagnosticState?: AssetDiagnosticState;
  diagnosticReason?: string;
}

export type AssetGroupInfo = AssetGroup;

export interface AssetGroupDiagnostic {
  id: AssetGroupId;
  state: AssetDiagnosticState;
  installedCount: number;
  corruptedCount: number;
  missingUrls: string[];
  corruptedUrls: string[];
  reason?: string;
}

export interface CachedResponseValidationResult {
  valid: boolean;
  state: 'installed' | 'corrupted' | 'incompatible' | 'download-failed';
  reason?: string;
}

export interface InspectAssetOptions {
  validateBytes?: boolean;
  purgeCorrupted?: boolean;
  expectedVersion?: string;
}

export interface OptionalAssetManifest {
  version: string;
  description?: string;
  assets: string[];
  categories?: {
    'typography-fonts'?: string[];
    'diagram-engines'?: string[];
    'syntax-highlighters'?: string[];
    'locale-packs'?: string[];
    [key: string]: string[] | undefined;
  };
  groups?: Array<{
    id: string;
    name: string;
    urls: string[];
    estimatedSizeBytes?: number;
  }>;
}

export interface OfflineCacheStatus {
  coreReady: boolean;
  optionalReady: boolean;
  totalOptionalAssets: number;
  cachedOptionalAssets: number;
  optionalSizeEstimatedBytes: number;
  isDownloading: boolean;
}

export type OfflineProgressCallback = (
  progress: number,
  status: string,
  loadedBytes?: number,
  totalBytes?: number
) => void;

export type OfflineGroupProgressCallback = (
  groupId: string,
  progress: number,
  statusText: string,
  completedInGroup?: number,
  totalInGroup?: number,
  loadedBytes?: number,
  totalBytes?: number
) => void;

export type PackageProgressCallback = (
  progress: number,
  statusText: string,
  loadedBytes: number,
  totalBytes: number,
  completedAssets?: number,
  totalAssets?: number
) => void;

export interface StorageQuotaEstimate {
  quota: number;
  usage: number;
  percentUsed: number;
  remainingBytes: number;
}

export const FONTS_CACHE_NAME = 'notepadxx-fonts-cache';
export const DIAGRAMS_CACHE_NAME = 'notepadxx-diagrams-cache';
export const SYNTAX_CACHE_NAME = 'notepadxx-syntax-cache';
export const LOCALES_CACHE_NAME = 'notepadxx-locales-cache';
export const AUXILIARY_CACHE_NAME = 'notepadxx-auxiliary-assets';

export const ESTIMATED_OPTIONAL_SIZE_BYTES = 14 * 1024 * 1024; // ~14 MB

export const GROUP_DEFINITIONS: Record<
  string,
  {
    name: string;
    description: string;
    priority: AssetGroupPriority;
    estimatedSizeBytes: number;
    isLocked?: boolean;
    cacheName?: string;
    defaultAssetUrls?: string[];
  }
> = {
  'core-shell': {
    name: 'Core Application Shell',
    description: 'Essential workspace, split-screen editor, and document tools required to open, write, and save files offline.',
    priority: 'essential',
    estimatedSizeBytes: Math.round(2.8 * 1024 * 1024),
    isLocked: true,
  },
  'typography-fonts': {
    name: 'Typography & Fonts (Additional Offline Assets)',
    description: 'Extra international and handwriting font packs so multilingual text and whiteboard sketches look crisp without internet.',
    priority: 'recommended',
    estimatedSizeBytes: 14 * 1024 * 1024,
    cacheName: FONTS_CACHE_NAME,
  },
  'diagram-engines': {
    name: 'Diagram Engines',
    description: 'Visual flowchart and whiteboard tools (Mermaid and Excalidraw) for drawing architecture diagrams and sketches offline.',
    priority: 'recommended',
    estimatedSizeBytes: Math.round(3.5 * 1024 * 1024),
    cacheName: DIAGRAMS_CACHE_NAME,
    defaultAssetUrls: [
      '/assets/diagram-mermaid.js',
      '/assets/diagram-excalidraw.js',
    ],
  },
  'syntax-highlighters': {
    name: 'Syntax Highlighters',
    description: 'Code color-coding and structure outlines for Python, C++, Rust, Go, Java, and SQL documents.',
    priority: 'optional',
    estimatedSizeBytes: Math.round(2.1 * 1024 * 1024),
    cacheName: SYNTAX_CACHE_NAME,
    defaultAssetUrls: [
      '/assets/syntax-python.js',
      '/assets/syntax-cpp.js',
      '/assets/syntax-rust.js',
      '/assets/syntax-sql.js',
    ],
  },
  'locale-packs': {
    name: 'Locale Packs',
    description: 'Translated menus and interface labels for working in French, German, Japanese, Arabic, and 45+ other languages.',
    priority: 'optional',
    estimatedSizeBytes: Math.round(1.2 * 1024 * 1024),
    cacheName: LOCALES_CACHE_NAME,
    defaultAssetUrls: [],
  },
};

interface AssetStateError {
  state: Extract<AssetDiagnosticState, 'download-failed' | 'init-failed' | 'incompatible' | 'corrupted'>;
  reason: string;
  timestamp: number;
}

const runtimeAssetErrors = new Map<string, AssetStateError>();

export function markAssetStateError(
  groupId: string,
  state: AssetStateError['state'],
  reason: string
): void {
  runtimeAssetErrors.set(groupId, { state, reason, timestamp: Date.now() });
}

export const recordAssetFailure = markAssetStateError;

export function clearAssetStateError(groupId: string): void {
  runtimeAssetErrors.delete(groupId);
}

export function getAssetStateError(groupId: string): AssetStateError | undefined {
  return runtimeAssetErrors.get(groupId);
}

let activeAbortController: AbortController | null = null;
let activeInstallPromise: Promise<void> | null = null;
let activeDownloadingGroupIds = new Set<string>();
let readinessCheckSeq = 0;

let cachedStatus: OfflineCacheStatus = {
  coreReady: true,
  optionalReady: false,
  totalOptionalAssets: 209,
  cachedOptionalAssets: 0,
  optionalSizeEstimatedBytes: ESTIMATED_OPTIONAL_SIZE_BYTES,
  isDownloading: false,
};

let statusListeners: Array<(status: OfflineCacheStatus) => void> = [];
let inMemoryManifest: OptionalAssetManifest | null = null;

export function clearManifestCache(): void {
  inMemoryManifest = null;
}

export function resetOfflineStatusForTesting(): void {
  cachedStatus = {
    coreReady: true,
    optionalReady: false,
    totalOptionalAssets: 209,
    cachedOptionalAssets: 0,
    optionalSizeEstimatedBytes: ESTIMATED_OPTIONAL_SIZE_BYTES,
    isDownloading: false,
  };
  inMemoryManifest = null;
  activeAbortController = null;
  activeInstallPromise = null;
  activeDownloadingGroupIds.clear();
  readinessCheckSeq = 0;
  runtimeAssetErrors.clear();
}

export function subscribeOfflineStatus(listener: (status: OfflineCacheStatus) => void): () => void {
  statusListeners.push(listener);
  listener(cachedStatus);
  return () => {
    statusListeners = statusListeners.filter((l) => l !== listener);
  };
}

function notifyStatus(): void {
  for (const listener of statusListeners) {
    try {
      listener({ ...cachedStatus });
    } catch (err) {
      console.warn('[offline-manager] Listener threw error:', err);
    }
  }
}

function isSafeSameOriginPath(url: string): boolean {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//');
}

function isRedirectResponse(res: Response): boolean {
  return (
    res.type === 'opaqueredirect' ||
    (typeof res.status === 'number' && res.status >= 300 && res.status < 400)
  );
}

function sanitizeManifestUrls(urls: string[]): string[] {
  return urls.filter(isSafeSameOriginPath);
}

function sanitizeManifest(data: OptionalAssetManifest): OptionalAssetManifest {
  const sanitizedCategories = data.categories
    ? Object.fromEntries(
        Object.entries(data.categories).map(([key, list]) => [
          key,
          Array.isArray(list) ? sanitizeManifestUrls(list) : list,
        ])
      )
    : undefined;
  return {
    ...data,
    assets: Array.isArray(data.assets) ? sanitizeManifestUrls(data.assets) : [],
    ...(sanitizedCategories ? { categories: sanitizedCategories } : {}),
  };
}

/**
 * Fetches the categorized optional asset manifest from /optional-assets.json
 * with CacheStorage fallback.
 */
export async function fetchOptionalAssetManifest(): Promise<OptionalAssetManifest | null> {
  if (inMemoryManifest) {
    return inMemoryManifest;
  }

  // Offline detection: try CacheStorage first
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
      try {
        const cached =
          (await caches.match('/optional-assets.json', { ignoreSearch: true }).catch(() => null)) ||
          (await caches.match('/optional-assets.json'));
        if (cached) {
          const data = (await cached.json()) as OptionalAssetManifest;
          if (data && (Array.isArray(data.assets) || data.categories)) {
            inMemoryManifest = sanitizeManifest(data);
            return inMemoryManifest;
          }
        }
      } catch (err) {
        console.warn('[offline-manager] Could not read cached optional-assets.json:', err);
      }
    }
    return null;
  }

  // Online: fetch with CacheStorage fallback
  if (typeof fetch !== 'undefined') {
    try {
      const res = await fetch('/optional-assets.json', {
        credentials: 'same-origin',
        redirect: 'manual',
      });
      if (!isRedirectResponse(res) && res.ok) {
        const data = (await res.json()) as OptionalAssetManifest;
        if (data && (Array.isArray(data.assets) || data.categories)) {
          inMemoryManifest = sanitizeManifest(data);
          return inMemoryManifest;
        }
      }
    } catch {
      // Fallback to cache match below
    }
  }

  if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
    try {
      const cached =
        (await caches.match('/optional-assets.json', { ignoreSearch: true }).catch(() => null)) ||
        (await caches.match('/optional-assets.json'));
      if (cached) {
        const data = (await cached.json()) as OptionalAssetManifest;
        if (data && (Array.isArray(data.assets) || data.categories)) {
          inMemoryManifest = sanitizeManifest(data);
          return inMemoryManifest;
        }
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Fetch list of optional asset URLs from manifest.
 * Preserves 100% backward compatibility for callers expecting typography font URLs.
 */
export async function fetchOptionalAssetList(): Promise<string[]> {
  const manifest = await fetchOptionalAssetManifest();
  if (manifest) {
    if (Array.isArray(manifest.assets) && manifest.assets.length > 0) {
      return manifest.assets;
    }
    if (manifest.categories && Array.isArray(manifest.categories['typography-fonts']) && manifest.categories['typography-fonts'].length > 0) {
      return manifest.categories['typography-fonts'];
    }
  }
  return [];
}

/**
 * Resolves asset URLs for a specific category from manifest or static defaults.
 */
export async function fetchOptionalAssetCategory(categoryId: string): Promise<string[]> {
  return (await resolveAssetCategory(categoryId)).urls;
}

/**
 * Like fetchOptionalAssetCategory, but also reports whether the URLs came from a
 * loaded manifest with a non-empty list for this category. Only then is it safe
 * to prune the cache: defaults and legacy manifests don't carry hashed names.
 */
async function resolveAssetCategory(
  categoryId: string
): Promise<{ urls: string[]; authoritative: boolean }> {
  const manifest = await fetchOptionalAssetManifest();
  if (manifest) {
    const list = manifest.categories?.[categoryId];
    if (Array.isArray(list)) {
      return { urls: list, authoritative: list.length > 0 };
    }
    if (categoryId === 'typography-fonts') {
      if (Array.isArray(manifest.assets) && manifest.assets.length > 0) {
        return { urls: manifest.assets, authoritative: false };
      }
    }
    // Manifest is present but has no categories (legacy font-only manifest)
    if (!manifest.categories) {
      return { urls: [], authoritative: false };
    }
  }
  return { urls: GROUP_DEFINITIONS[categoryId]?.defaultAssetUrls || [], authoritative: false };
}

const PRUNABLE_ASSET_CATEGORIES = new Set([
  'diagram-engines',
  'syntax-highlighters',
  'locale-packs',
]);

function toAssetPathname(urlOrPath: string): string {
  if (urlOrPath.startsWith('/')) {
    return urlOrPath;
  }
  try {
    return new URL(urlOrPath, 'http://localhost').pathname;
  } catch {
    return `/${urlOrPath}`;
  }
}

/**
 * Prunes stale hashed `/assets/*` entries from a category Cache whose pathname
 * is not present in `validUrls`. Preserves all valid current manifest entries
 * and non-`/assets/` entries (e.g. `/fonts/*`, `/locales/*`).
 */
export async function pruneStaleCategoryCacheEntries(
  cache: Cache,
  validUrls: readonly string[]
): Promise<number> {
  if (
    !cache ||
    typeof cache.keys !== 'function' ||
    typeof cache.delete !== 'function'
  ) {
    return 0;
  }

  const validSet = new Set(validUrls.map(toAssetPathname));
  let pruned = 0;

  try {
    const keys = await cache.keys();
    if (!Array.isArray(keys)) return 0;

    for (const req of keys as Array<Request | string>) {
      const rawUrl = typeof req === 'string' ? req : req?.url;
      if (!rawUrl) continue;
      const pathname = toAssetPathname(rawUrl);
      if (pathname.startsWith('/assets/') && !validSet.has(pathname)) {
        const deleted = await cache.delete(req as RequestInfo);
        if (deleted !== false) {
          pruned++;
        }
      }
    }
  } catch {
    // ignore cache inspection errors
  }

  return pruned;
}

/**
 * Filters CacheStorage names for inspection/repair, excluding internal PWA
 * lifecycle metadata caches and superseded build-stamped precaches.
 */
export function filterInspectableCaches(
  cacheNames: string[],
  currentBuildId?: string
): string[] {
  const buildId =
    currentBuildId ??
    (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_PWA_BUILD_ID : undefined);
  const hasCurrentBuildCache =
    typeof buildId === 'string' &&
    buildId.length > 0 &&
    cacheNames.some((n) => n.startsWith(`${buildId}-precache-`));

  let maxTs = -Infinity;
  if (!hasCurrentBuildCache) {
    for (const name of cacheNames) {
      const match = /^notepadxx-([0-9]+)-precache-/.exec(name);
      if (match) {
        const ts = Number(match[1]);
        if (ts > maxTs) maxTs = ts;
      }
    }
  }

  return cacheNames.filter((name) => {
    if (name.startsWith('notepadxx-pwa-lifecycle-')) return false;
    const match = /^notepadxx-([0-9]+)-precache-/.exec(name);
    if (!match) return true;
    if (hasCurrentBuildCache) {
      return name.startsWith(`${buildId}-precache-`);
    }
    if (maxTs !== -Infinity) {
      return Number(match[1]) >= maxTs;
    }
    return true;
  });
}

/**
 * Prunes stale `/assets/*` entries across `DIAGRAMS_CACHE_NAME`,
 * `SYNTAX_CACHE_NAME`, and `LOCALES_CACHE_NAME` against the current
 * `optional-assets.json` manifest and returns the updated readiness status.
 */
export async function verifyCacheIntegrity(): Promise<{
  prunedAssets: number;
  status: OfflineCacheStatus;
}> {
  if (typeof caches === 'undefined') {
    const status = await checkOfflineReadiness();
    return { prunedAssets: 0, status };
  }

  let prunedAssets = 0;
  try {
    const cacheNames: string[] = filterInspectableCaches(
      await caches.keys().catch(() => [] as string[])
    );
    for (const categoryId of PRUNABLE_ASSET_CATEGORIES) {
      const def = GROUP_DEFINITIONS[categoryId];
      if (!def?.cacheName || !cacheNames.includes(def.cacheName)) continue;
      if (typeof caches.has === 'function' && !(await caches.has(def.cacheName))) continue;
      const { urls, authoritative } = await resolveAssetCategory(categoryId);
      if (!authoritative) continue;
      const cache = await caches.open(def.cacheName);
      prunedAssets += await pruneStaleCategoryCacheEntries(cache, urls);
    }
  } catch (err) {
    console.warn('[offline-manager] Failed to verify cache integrity:', err);
  }

  const status = await checkOfflineReadiness();
  return { prunedAssets, status };
}

function isVersionCompatible(
  actualVersion: unknown,
  compatibleWith: unknown,
  expectedVersion: string
): boolean {
  const candidates: string[] = [];
  if (typeof compatibleWith === 'string' && compatibleWith.length > 0) {
    candidates.push(compatibleWith);
  } else if (Array.isArray(compatibleWith)) {
    for (const item of compatibleWith) {
      if (typeof item === 'string' && item.length > 0) candidates.push(item);
    }
  }
  if (candidates.length === 0 && typeof actualVersion === 'string' && actualVersion.length > 0) {
    candidates.push(actualVersion);
  }

  if (candidates.length === 0) return false;

  const expectedValid = isValidSemver(expectedVersion);
  const expectedParsed = expectedValid ? parseSemver(expectedVersion) : null;

  return candidates.some((candidate) => {
    if (expectedParsed && isValidSemver(candidate)) {
      const actualParsed = parseSemver(candidate);
      return (
        actualParsed.major === expectedParsed.major &&
        actualParsed.minor === expectedParsed.minor
      );
    }
    return candidate === expectedVersion;
  });
}

async function readResponseBytes(response: Response): Promise<Uint8Array | null> {
  const target = typeof response.clone === 'function' ? response.clone() : response;
  if (target === response && response.bodyUsed) {
    return null;
  }
  if (typeof target.arrayBuffer === 'function') {
    const buffer = await target.arrayBuffer();
    return new Uint8Array(buffer);
  }
  if (typeof target.text === 'function') {
    return new TextEncoder().encode(await target.text());
  }
  if (typeof target.json === 'function') {
    return new TextEncoder().encode(JSON.stringify(await target.json()));
  }
  return null;
}

function getCleanAssetPath(url: string): string {
  return url.split(/[?#]/)[0].toLowerCase();
}

function isNonHtmlAssetPath(cleanPath: string): boolean {
  return /\.(m?js|css|wasm|woff2?|json)$/i.test(cleanPath);
}

async function checkBasicResponseIntegrity(
  url: string,
  response: Response
): Promise<{ ok: boolean; bytes?: Uint8Array; cleanPath: string; reason?: string }> {
  const cleanPath = getCleanAssetPath(url);
  const hasStatus = typeof response?.status === 'number';
  if (!response || !response.ok || (hasStatus && response.status !== 200)) {
    return {
      ok: false,
      cleanPath,
      reason: `Invalid HTTP status ${response?.status ?? 'unknown'}`,
    };
  }

  const nonHtml = isNonHtmlAssetPath(cleanPath);
  const contentType = (response.headers?.get?.('content-type') || '').toLowerCase();
  if (nonHtml && contentType.includes('text/html')) {
    return {
      ok: false,
      cleanPath,
      reason: 'HTML fallback returned for non-HTML asset',
    };
  }

  let bytes: Uint8Array | null = null;
  try {
    bytes = await readResponseBytes(response);
  } catch {
    return { ok: false, cleanPath, reason: 'Failed to read cached response body' };
  }

  if (!bytes) {
    return { ok: false, cleanPath, reason: 'Unreadable response body' };
  }

  if (bytes.byteLength === 0) {
    return { ok: false, cleanPath, reason: 'Empty payload (0 bytes)' };
  }

  if (nonHtml) {
    const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
    if (head.startsWith('<!doctype') || head.startsWith('<html')) {
      return {
        ok: false,
        cleanPath,
        reason: 'HTML document payload returned for non-HTML asset',
      };
    }
  }

  return { ok: true, bytes, cleanPath };
}

/**
 * Validates a fetched or cached Response for HTTP status, non-empty payload,
 * absence of HTML SPA fallback on non-HTML assets, binary magic headers (.wasm / .woff2),
 * and JSON syntax + optional version compatibility.
 */
export async function validateCachedResponse(
  url: string,
  response: Response,
  expectedVersion?: string
): Promise<CachedResponseValidationResult> {
  const basic = await checkBasicResponseIntegrity(url, response);
  if (!basic.ok || !basic.bytes) {
    return {
      valid: false,
      state: 'corrupted',
      reason: basic.reason || 'Invalid response',
    };
  }

  const { bytes, cleanPath } = basic;

  if (cleanPath.endsWith('.wasm')) {
    if (
      bytes.length < 4 ||
      bytes[0] !== 0x00 ||
      bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 ||
      bytes[3] !== 0x6d
    ) {
      return { valid: false, state: 'corrupted', reason: 'Invalid WASM magic header' };
    }
  }

  if (cleanPath.endsWith('.woff2')) {
    if (
      bytes.length < 4 ||
      bytes[0] !== 0x77 ||
      bytes[1] !== 0x4f ||
      bytes[2] !== 0x46 ||
      bytes[3] !== 0x32
    ) {
      return { valid: false, state: 'corrupted', reason: 'Invalid WOFF2 magic header' };
    }
  }

  if (cleanPath.endsWith('.json')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return { valid: false, state: 'corrupted', reason: 'Invalid JSON payload' };
    }

    if (expectedVersion && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as { version?: unknown; compatibleWith?: unknown };
      const hasVersion = typeof obj.version === 'string' && obj.version.length > 0;
      const hasCompatibleWith =
        (typeof obj.compatibleWith === 'string' && obj.compatibleWith.length > 0) ||
        (Array.isArray(obj.compatibleWith) &&
          obj.compatibleWith.some((item) => typeof item === 'string' && item.length > 0));

      if (hasVersion || hasCompatibleWith) {
        if (!isVersionCompatible(obj.version, obj.compatibleWith, expectedVersion)) {
          return {
            valid: false,
            state: 'incompatible',
            reason: `Incompatible JSON version (expected ${expectedVersion}, got ${String(obj.version ?? obj.compatibleWith ?? 'unknown')})`,
          };
        }
      }
    }
  }

  return { valid: true, state: 'installed' };
}

interface CategoryMatchCollection {
  matchedUrls: Set<string>;
  corruptedUrls: Set<string>;
  incompatibleUrls: Set<string>;
  corruptedReason?: string;
  incompatibleReason?: string;
}

interface OpenedCacheSnapshot {
  cache: Cache;
  keyPathnames: Set<string> | null;
}

function normalizeCacheKeyPathname(urlOrPath: string): string {
  try {
    return new URL(urlOrPath, 'http://localhost').pathname;
  } catch {
    return toAssetPathname(urlOrPath).split(/[?#]/)[0];
  }
}

async function openCacheSnapshot(
  cname: string,
  cacheSnapshots?: Map<string, OpenedCacheSnapshot | null>
): Promise<OpenedCacheSnapshot | null> {
  if (cacheSnapshots?.has(cname)) {
    return cacheSnapshots.get(cname) ?? null;
  }
  try {
    if (typeof caches.has === 'function' && !(await caches.has(cname))) {
      cacheSnapshots?.set(cname, null);
      return null;
    }
    const cache = await caches.open(cname);
    if (!cache) {
      cacheSnapshots?.set(cname, null);
      return null;
    }
    let keyPathnames: Set<string> | null = null;
    if (typeof cache.keys === 'function') {
      try {
        const keys = await cache.keys();
        if (Array.isArray(keys)) {
          keyPathnames = new Set<string>();
          for (const req of keys as Array<Request | string>) {
            const rawUrl = typeof req === 'string' ? req : req?.url;
            if (rawUrl) {
              keyPathnames.add(normalizeCacheKeyPathname(rawUrl));
            }
          }
        }
      } catch {
        keyPathnames = null;
      }
    }
    const snapshot: OpenedCacheSnapshot = { cache, keyPathnames };
    cacheSnapshots?.set(cname, snapshot);
    return snapshot;
  } catch {
    cacheSnapshots?.set(cname, null);
    return null;
  }
}

const CACHE_VALIDATION_BATCH_SIZE = 16;

async function collectValidCategoryMatches(
  categoryId: string,
  urls: string[],
  authoritative: boolean,
  cacheNames: string[],
  primaryCacheName?: string,
  cacheSnapshots?: Map<string, OpenedCacheSnapshot | null>
): Promise<CategoryMatchCollection> {
  const matchedUrls = new Set<string>();
  const corruptedUrls = new Set<string>();
  const incompatibleUrls = new Set<string>();
  let corruptedReason: string | undefined;
  let incompatibleReason: string | undefined;

  const orderedCaches = primaryCacheName && cacheNames.includes(primaryCacheName)
    ? [primaryCacheName, ...cacheNames.filter((c) => c !== primaryCacheName)]
    : cacheNames;

  for (const cname of orderedCaches) {
    try {
      const snapshot = await openCacheSnapshot(cname, cacheSnapshots);
      if (!snapshot) continue;
      const { cache, keyPathnames } = snapshot;
      if (keyPathnames !== null && keyPathnames.size === 0) continue;

      if (cname === primaryCacheName && authoritative && PRUNABLE_ASSET_CATEGORIES.has(categoryId)) {
        await pruneStaleCategoryCacheEntries(cache, urls);
      }

      const candidateUrls = urls.filter(
        (url) =>
          !matchedUrls.has(url) &&
          (keyPathnames === null || keyPathnames.has(normalizeCacheKeyPathname(url)))
      );

      for (let i = 0; i < candidateUrls.length; i += CACHE_VALIDATION_BATCH_SIZE) {
        const batch = candidateUrls.slice(i, i + CACHE_VALIDATION_BATCH_SIZE);
        const results = await Promise.all(
          batch.map(async (url) => {
            const match = await cache.match(url);
            if (!match) return null;
            const validation = await validateCachedResponse(url, match);
            return { url, validation };
          })
        );
        for (const item of results) {
          if (!item) continue;
          const { url, validation } = item;
          if (validation.valid) {
            matchedUrls.add(url);
            corruptedUrls.delete(url);
            incompatibleUrls.delete(url);
          } else if (validation.state === 'incompatible') {
            incompatibleUrls.add(url);
            incompatibleReason ??= validation.reason;
          } else {
            corruptedUrls.add(url);
            corruptedReason ??= validation.reason;
          }
        }
      }
    } catch {
      // ignore
    }
    if (matchedUrls.size >= urls.length && urls.length > 0) break;
  }

  return {
    matchedUrls,
    corruptedUrls,
    incompatibleUrls,
    corruptedReason,
    incompatibleReason,
  };
}

/**
 * Detects offline cache readiness by inspecting CacheStorage across categories.
 */
export async function checkOfflineReadiness(): Promise<OfflineCacheStatus> {
  const seq = ++readinessCheckSeq;
  if (typeof caches === 'undefined') {
    cachedStatus = {
      coreReady: true,
      optionalReady: false,
      totalOptionalAssets: 0,
      cachedOptionalAssets: 0,
      optionalSizeEstimatedBytes: 0,
      isDownloading: false,
    };
    notifyStatus();
    return cachedStatus;
  }

  try {
    const cacheNames: string[] = filterInspectableCaches(
      await caches.keys().catch(() => [] as string[])
    );
    const cacheSnapshots = new Map<string, OpenedCacheSnapshot | null>();
    const hasPrecache = cacheNames.some((n) => n.includes('precache') || n.includes('notepadxx'));

    let coreReady = hasPrecache;
    if (typeof caches.match === 'function') {
      try {
        const indexMatch =
          (await caches.match('/index.html', { ignoreSearch: true })) ||
          (await caches.match('/index.html')) ||
          (await caches.match('/'));
        if (indexMatch) {
          const check = await validateCachedResponse('/index.html', indexMatch);
          coreReady = check.valid;
        } else {
          coreReady = false;
        }
      } catch {
        coreReady = false;
      }
    }

    const manifest = await fetchOptionalAssetManifest();
    const isCategorized = Boolean(manifest?.categories);

    // If manifest has no categories (legacy v1 or font-only mock in test), check only typography fonts
    const targetCategoryIds = isCategorized
      ? Object.keys(GROUP_DEFINITIONS).filter((id) => id !== 'core-shell')
      : ['typography-fonts'];

    let grandTotal = 0;
    let grandCached = 0;
    let allReady = true;
    let totalEstimatedSize = 0;

    for (const id of targetCategoryIds) {
      const def = GROUP_DEFINITIONS[id];
      if (!def) continue;

      totalEstimatedSize += def.estimatedSizeBytes;
      const { urls, authoritative } = await resolveAssetCategory(id);
      const total = id === 'typography-fonts' ? (urls.length || 209) : urls.length;
      grandTotal += total;

      const { matchedUrls } = await collectValidCategoryMatches(
        id,
        urls,
        authoritative,
        cacheNames,
        def.cacheName,
        cacheSnapshots
      );

      const matchedCount = Math.min(total, matchedUrls.size);
      grandCached += matchedCount;
      if (total > 0 && matchedCount < total) {
        allReady = false;
      }
    }

    if (seq !== readinessCheckSeq) {
      return cachedStatus;
    }

    cachedStatus = {
      coreReady,
      optionalReady: grandTotal > 0 && allReady,
      totalOptionalAssets: grandTotal,
      cachedOptionalAssets: grandCached,
      optionalSizeEstimatedBytes: totalEstimatedSize || ESTIMATED_OPTIONAL_SIZE_BYTES,
      isDownloading: activeAbortController !== null && !activeAbortController.signal.aborted,
    };
  } catch (err) {
    console.warn('[offline-manager] Failed to check offline readiness:', err);
  }

  if (seq === readinessCheckSeq) {
    notifyStatus();
  }
  return cachedStatus;
}

/**
 * Inspects all 5 asset categories and returns detailed status information.
 */
export async function getAssetGroups(): Promise<AssetGroup[]> {
  const groups: AssetGroup[] = [];
  const cacheNames: string[] =
    typeof caches !== 'undefined'
      ? filterInspectableCaches(await caches.keys().catch(() => [] as string[]))
      : [];
  const cacheSnapshots = new Map<string, OpenedCacheSnapshot | null>();

  for (const [id, def] of Object.entries(GROUP_DEFINITIONS)) {
    const runtimeErr = getAssetStateError(id);

    if (id === 'core-shell') {
      let cachedAssets = 1;
      let status: AssetGroupStatus = 'installed';
      let progressPercent = 100;
      let diagnosticState: AssetDiagnosticState = runtimeErr?.state ?? 'installed';
      let diagnosticReason: string | undefined = runtimeErr?.reason;

      if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
        try {
          const indexMatch =
            (await caches.match('/index.html', { ignoreSearch: true }).catch(() => null)) ||
            (await caches.match('/index.html').catch(() => null)) ||
            (await caches.match('/').catch(() => null));
          if (!indexMatch) {
            cachedAssets = 0;
            status = 'available';
            progressPercent = 0;
            if (runtimeErr?.state !== 'init-failed' && runtimeErr?.state !== 'incompatible') {
              diagnosticState = runtimeErr?.state ?? 'not-installed';
              diagnosticReason = runtimeErr?.reason ?? 'Core shell index.html is not cached';
            }
          } else {
            const check = await validateCachedResponse('/index.html', indexMatch);
            if (!check.valid) {
              cachedAssets = 0;
              status = 'available';
              progressPercent = 0;
              if (runtimeErr?.state !== 'init-failed' && runtimeErr?.state !== 'incompatible') {
                diagnosticState = check.state === 'incompatible' ? 'incompatible' : 'corrupted';
                diagnosticReason = check.reason;
              }
            }
          }
        } catch {
          cachedAssets = 0;
          status = 'available';
          progressPercent = 0;
          if (!runtimeErr) {
            diagnosticState = 'not-installed';
            diagnosticReason = 'Failed to inspect core shell cache';
          }
        }
      }

      groups.push({
        id,
        name: def.name,
        description: def.description,
        priority: def.priority,
        estimatedSizeBytes: def.estimatedSizeBytes,
        totalAssets: 1,
        cachedAssets,
        status,
        progressPercent,
        isLocked: true,
        diagnosticState,
        ...(diagnosticReason ? { diagnosticReason } : {}),
      });
      continue;
    }

    const { urls, authoritative } = await resolveAssetCategory(id);
    const total = id === 'typography-fonts' ? (urls.length || 209) : urls.length;
    let cachedCount = 0;
    let corruptedCount = 0;
    let incompatibleCount = 0;
    let corruptedReason: string | undefined;
    let incompatibleReason: string | undefined;

    if (typeof caches !== 'undefined' && cacheNames.length > 0) {
      const collection = await collectValidCategoryMatches(
        id,
        urls,
        authoritative,
        cacheNames,
        def.cacheName,
        cacheSnapshots
      );
      cachedCount = Math.min(total, collection.matchedUrls.size);
      corruptedCount = collection.corruptedUrls.size;
      incompatibleCount = collection.incompatibleUrls.size;
      corruptedReason = collection.corruptedReason;
      incompatibleReason = collection.incompatibleReason;
    }

    let status: AssetGroupStatus = 'available';
    if (activeAbortController && !activeAbortController.signal.aborted && activeDownloadingGroupIds.has(id)) {
      status = 'downloading';
    } else if (total === 0) {
      status = runtimeErr ? 'available' : 'installed';
    } else if (cachedCount >= total) {
      status = 'installed';
    } else if (cachedCount > 0) {
      status = 'partial';
    }

    let diagnosticState: AssetDiagnosticState;
    let diagnosticReason: string | undefined;

    if (runtimeErr?.state === 'init-failed' || runtimeErr?.state === 'incompatible') {
      diagnosticState = runtimeErr.state;
      diagnosticReason = runtimeErr.reason;
    } else if (incompatibleCount > 0) {
      diagnosticState = 'incompatible';
      diagnosticReason = incompatibleReason;
    } else if (corruptedCount > 0) {
      diagnosticState = 'corrupted';
      diagnosticReason = corruptedReason;
    } else if (runtimeErr?.state === 'download-failed') {
      diagnosticState = 'download-failed';
      diagnosticReason = runtimeErr.reason;
    } else if (status === 'installed') {
      diagnosticState = 'installed';
    } else {
      diagnosticState = runtimeErr?.state ?? 'not-installed';
      diagnosticReason = runtimeErr?.reason;
    }

    groups.push({
      id,
      name: def.name,
      description: def.description,
      priority: def.priority,
      estimatedSizeBytes: def.estimatedSizeBytes,
      totalAssets: total,
      cachedAssets: cachedCount,
      status,
      progressPercent:
        total > 0
          ? Math.min(100, Math.max(0, Math.round((cachedCount / total) * 100)))
          : status === 'installed'
            ? 100
            : 0,
      isLocked: false,
      cacheName: def.cacheName,
      diagnosticState,
      ...(diagnosticReason ? { diagnosticReason } : {}),
    });
  }

  return groups;
}

/**
 * Inspects a single asset group and returns its 6-state diagnostic summary.
 */
export async function inspectAssetGroup(
  groupId: AssetGroupId,
  options: InspectAssetOptions = {}
): Promise<AssetGroupDiagnostic> {
  const { validateBytes = true, purgeCorrupted = false, expectedVersion } = options;
  const runtimeErr = getAssetStateError(groupId);

  if (groupId === 'core-shell') {
    if (runtimeErr && (runtimeErr.state === 'init-failed' || runtimeErr.state === 'incompatible')) {
      return {
        id: 'core-shell',
        state: runtimeErr.state,
        installedCount: 0,
        corruptedCount: 0,
        missingUrls: [],
        corruptedUrls: [],
        reason: runtimeErr.reason,
      };
    }

    if (typeof caches === 'undefined') {
      return {
        id: 'core-shell',
        state: 'installed',
        installedCount: 1,
        corruptedCount: 0,
        missingUrls: [],
        corruptedUrls: [],
      };
    }

    if (typeof caches.match === 'function') {
      const indexMatch =
        (await caches.match('/index.html', { ignoreSearch: true }).catch(() => null)) ||
        (await caches.match('/index.html').catch(() => null)) ||
        (await caches.match('/').catch(() => null));
      if (!indexMatch) {
        return {
          id: 'core-shell',
          state: 'not-installed',
          installedCount: 0,
          corruptedCount: 0,
          missingUrls: ['/index.html'],
          corruptedUrls: [],
          reason: 'Core shell index.html is not cached',
        };
      }
      const check = validateBytes
        ? await validateCachedResponse('/index.html', indexMatch, expectedVersion)
        : await checkBasicResponseIntegrity('/index.html', indexMatch).then((r) => ({
            valid: r.ok,
            state: r.ok ? ('installed' as const) : ('corrupted' as const),
            reason: r.reason,
          }));
      if (!check.valid) {
        return {
          id: 'core-shell',
          state: check.state === 'incompatible' ? 'incompatible' : 'corrupted',
          installedCount: 0,
          corruptedCount: 1,
          missingUrls: [],
          corruptedUrls: ['/index.html'],
          reason: check.reason,
        };
      }
    }

    return {
      id: 'core-shell',
      state: 'installed',
      installedCount: 1,
      corruptedCount: 0,
      missingUrls: [],
      corruptedUrls: [],
    };
  }

  const manifest = await fetchOptionalAssetManifest();
  if (expectedVersion && manifest?.version && !isVersionCompatible(manifest.version, undefined, expectedVersion)) {
    return {
      id: groupId,
      state: 'incompatible',
      installedCount: 0,
      corruptedCount: 0,
      missingUrls: [],
      corruptedUrls: [],
      reason: `Manifest version ${manifest.version} is incompatible with ${expectedVersion}`,
    };
  }

  const def = GROUP_DEFINITIONS[groupId];
  const { urls } = await resolveAssetCategory(groupId);
  const missingUrls: string[] = [];
  const corruptedUrls: string[] = [];
  let installedCount = 0;
  let incompatibleReason: string | undefined;
  let corruptionReason: string | undefined;

  if (typeof caches !== 'undefined' && urls.length > 0) {
    const cacheNames: string[] = filterInspectableCaches(
      await caches.keys().catch(() => [] as string[])
    );
    const orderedCaches = def?.cacheName && cacheNames.includes(def.cacheName)
      ? [def.cacheName, ...cacheNames.filter((c) => c !== def.cacheName)]
      : cacheNames;
    const openedCaches: Array<{ name: string; cache: Cache }> = [];
    for (const cname of orderedCaches) {
      try {
        if (typeof caches.has === 'function' && !(await caches.has(cname))) continue;
        openedCaches.push({ name: cname, cache: await caches.open(cname) });
      } catch {
        // ignore
      }
    }

    for (const url of urls) {
      let foundValid = false;
      let anyHit = false;
      let primaryCorrupted = false;
      let urlIncompatibleReason: string | undefined;
      let urlCorruptionReason: string | undefined;

      for (const { name: cname, cache } of openedCaches) {
        if (primaryCorrupted && cname !== AUXILIARY_CACHE_NAME) continue;
        const hit = await cache.match(url).catch(() => null);
        if (!hit) continue;
        anyHit = true;

        const check = validateBytes
          ? await validateCachedResponse(url, hit, expectedVersion)
          : await checkBasicResponseIntegrity(url, hit).then((r) => ({
              valid: r.ok,
              state: r.ok ? ('installed' as const) : ('corrupted' as const),
              reason: r.reason,
            }));

        if (check.valid) {
          foundValid = true;
          break;
        }

        if (cname === def?.cacheName) {
          primaryCorrupted = true;
        }
        if (check.state === 'incompatible') {
          urlIncompatibleReason ??= check.reason;
        } else {
          urlCorruptionReason ??= check.reason;
        }
        if (purgeCorrupted && typeof cache.delete === 'function') {
          await cache.delete(url).catch(() => {});
        }
      }

      if (foundValid) {
        installedCount++;
      } else if (!anyHit) {
        missingUrls.push(url);
      } else {
        corruptedUrls.push(url);
        if (urlIncompatibleReason) {
          incompatibleReason ??= urlIncompatibleReason;
        } else if (urlCorruptionReason) {
          corruptionReason ??= urlCorruptionReason;
        }
      }
    }
  } else {
    missingUrls.push(...urls);
  }

  let state: AssetDiagnosticState;
  let reason: string | undefined;

  if (runtimeErr?.state === 'init-failed' || runtimeErr?.state === 'incompatible') {
    state = runtimeErr.state;
    reason = runtimeErr.reason;
  } else if (incompatibleReason) {
    state = 'incompatible';
    reason = incompatibleReason;
  } else if (corruptedUrls.length > 0) {
    state = 'corrupted';
    reason = corruptionReason;
  } else if (runtimeErr?.state === 'download-failed') {
    state = 'download-failed';
    reason = runtimeErr.reason;
  } else if (
    (urls.length === 0 && groupId !== 'typography-fonts') ||
    (urls.length > 0 && installedCount >= urls.length)
  ) {
    state = 'installed';
  } else {
    state = 'not-installed';
  }

  return {
    id: groupId,
    state,
    installedCount,
    corruptedCount: corruptedUrls.length,
    missingUrls,
    corruptedUrls,
    ...(reason ? { reason } : {}),
  };
}

/**
 * Runs 6-state diagnostics across all 5 asset groups.
 */
export async function inspectAllAssetGroups(
  options: InspectAssetOptions = {},
  onProgress?: (
    verifiedGroups: number,
    totalGroups: number,
    currentGroupId: AssetGroupId,
    overallPercent: number
  ) => void
): Promise<AssetGroupDiagnostic[]> {
  const ids = Object.keys(GROUP_DEFINITIONS) as AssetGroupId[];
  const results: AssetGroupDiagnostic[] = [];
  for (let index = 0; index < ids.length; index++) {
    const id = ids[index];
    results.push(await inspectAssetGroup(id, options));
    const verifiedGroups = index + 1;
    const overallPercent =
      ids.length > 0
        ? Math.min(100, Math.max(0, Math.round((verifiedGroups / ids.length) * 100)))
        : 100;
    onProgress?.(verifiedGroups, ids.length, id, overallPercent);
  }
  return results;
}

/**
 * Requests persistent storage from the browser to prevent eviction under storage pressure.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
    try {
      return await navigator.storage.persist();
    } catch (err) {
      console.warn('[offline-manager] Could not request persistent storage:', err);
      return false;
    }
  }
  return false;
}

/**
 * Checks whether persistent storage has been granted.
 */
export async function isStoragePersisted(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persisted === 'function') {
    try {
      return await navigator.storage.persisted();
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Estimates storage quota and usage.
 */
export async function getStorageQuota(): Promise<StorageQuotaEstimate> {
  if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
    try {
      const estimate = await navigator.storage.estimate();
      const quota = estimate.quota || 0;
      const usage = estimate.usage || 0;
      const percentUsed = quota > 0 ? Math.round((usage / quota) * 100) : 0;
      const remainingBytes = Math.max(0, quota - usage);
      return { quota, usage, percentUsed, remainingBytes };
    } catch (err) {
      console.warn('[offline-manager] Could not estimate storage quota:', err);
    }
  }
  return { quota: 0, usage: 0, percentUsed: 0, remainingBytes: 0 };
}

/**
 * Returns true if all assets for the given packageId are present in cache and valid.
 */
export async function isPackageCached(packageId: string): Promise<boolean> {
  if (packageId === 'core-shell') {
    if (typeof caches !== 'undefined' && typeof caches.match === 'function') {
      try {
        const indexMatch =
          (await caches.match('/index.html', { ignoreSearch: true }).catch(() => null)) ||
          (await caches.match('/index.html').catch(() => null)) ||
          (await caches.match('/').catch(() => null));
        if (!indexMatch) return false;
        const check = await validateCachedResponse('/index.html', indexMatch);
        return check.valid;
      } catch {
        return false;
      }
    }
    return true;
  }
  const def = GROUP_DEFINITIONS[packageId];
  if (!def || !def.cacheName) return false;
  if (typeof caches === 'undefined') return false;

  try {
    const urls = await fetchOptionalAssetCategory(packageId);
    if (urls.length === 0) return packageId !== 'typography-fonts';

    const cacheNames: string[] =
      typeof caches.keys === 'function'
        ? filterInspectableCaches(await caches.keys().catch(() => [] as string[]))
        : def.cacheName === AUXILIARY_CACHE_NAME
          ? [def.cacheName]
          : [def.cacheName, AUXILIARY_CACHE_NAME];
    if (cacheNames.length === 0) return false;

    const { matchedUrls } = await collectValidCategoryMatches(
      packageId,
      urls,
      false,
      cacheNames,
      def.cacheName
    );
    return urls.every((url) => matchedUrls.has(url));
  } catch {
    return false;
  }
}

/**
 * Retrieves a validated cached Response for a URL directly from CacheStorage without network access.
 * If the cached entry is corrupted (e.g. HTML fallback or invalid binary header), purges it and returns null.
 */
export async function getCachedAssetResponse(url: string, packageIdOrCacheName?: string): Promise<Response | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const targetCacheName = packageIdOrCacheName
      ? (GROUP_DEFINITIONS[packageIdOrCacheName]?.cacheName || packageIdOrCacheName)
      : undefined;

    if (targetCacheName && (typeof caches.has !== 'function' || (await caches.has(targetCacheName)))) {
      const cache = await caches.open(targetCacheName);
      const match = await cache.match(url);
      if (match) {
        const check = await validateCachedResponse(url, match);
        if (check.valid) return match;
        if (typeof cache.delete === 'function') {
          await cache.delete(url).catch(() => {});
        }
        if (packageIdOrCacheName && GROUP_DEFINITIONS[packageIdOrCacheName]) {
          markAssetStateError(
            packageIdOrCacheName,
            check.state === 'incompatible' ? 'incompatible' : 'corrupted',
            check.reason || `Corrupted cached asset: ${url}`
          );
        }
        return null;
      }
    }

    if (typeof caches.match === 'function') {
      const fallbackMatch = await caches.match(url);
      if (fallbackMatch) {
        const check = await validateCachedResponse(url, fallbackMatch);
        if (check.valid) return fallbackMatch;
        if (typeof caches.keys === 'function') {
          const cacheNames = filterInspectableCaches(
            await caches.keys().catch(() => [] as string[])
          );
          for (const cname of cacheNames) {
            if (cname === targetCacheName) continue;
            try {
              if (typeof caches.has === 'function' && !(await caches.has(cname))) continue;
              const cache = await caches.open(cname);
              const hit = await cache.match(url);
              if (hit) {
                const hitCheck = await validateCachedResponse(url, hit);
                if (!hitCheck.valid && typeof cache.delete === 'function') {
                  await cache.delete(url).catch(() => {});
                }
              }
            } catch {
              // ignore individual cache purge failures
            }
          }
        }
        if (packageIdOrCacheName && GROUP_DEFINITIONS[packageIdOrCacheName]) {
          markAssetStateError(
            packageIdOrCacheName,
            check.state === 'incompatible' ? 'incompatible' : 'corrupted',
            check.reason || `Corrupted cached asset: ${url}`
          );
        }
        return null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function isAbortError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Downloads and caches a single package with genuine streaming progress,
 * response validation (HTTP 200, non-empty, non-truncated), offline guard,
 * and atomic rollback on any failure.
 */
export async function downloadPackage(
  packageId: string,
  onProgress?: PackageProgressCallback,
  signal?: AbortSignal
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Device is offline. Please connect to the internet to download offline packages.');
  }

  if (typeof caches === 'undefined' || typeof fetch === 'undefined') {
    throw new Error('CacheStorage API is not supported in this environment.');
  }

  if (packageId === 'core-shell') {
    onProgress?.(
      100,
      'Core Application Shell is already cached.',
      GROUP_DEFINITIONS['core-shell'].estimatedSizeBytes,
      GROUP_DEFINITIONS['core-shell'].estimatedSizeBytes,
      1,
      1
    );
    return;
  }

  const def = GROUP_DEFINITIONS[packageId];
  if (!def || !def.cacheName) {
    throw new Error(`Unknown or uncacheable package ID: ${packageId}`);
  }

  const { urls, authoritative } = await resolveAssetCategory(packageId);
  const totalAssets = urls.length;
  if (totalAssets === 0) {
    onProgress?.(100, `No assets to download for ${def.name}.`, 0, 0, 0, 0);
    return;
  }

  clearAssetStateError(packageId);
  const cache = await caches.open(def.cacheName);
  if (authoritative && PRUNABLE_ASSET_CATEGORIES.has(packageId)) {
    await pruneStaleCategoryCacheEntries(cache, urls);
  }
  let completedInGroup = 0;
  const uncachedUrls: string[] = [];

  for (const url of urls) {
    const existing = await cache.match(url);
    if (existing) {
      const existingCheck = await validateCachedResponse(url, existing);
      if (existingCheck.valid) {
        completedInGroup++;
      } else {
        if (typeof cache.delete === 'function') {
          await cache.delete(url).catch(() => {});
        }
        uncachedUrls.push(url);
      }
    } else {
      uncachedUrls.push(url);
    }
  }

  const estimatedTotalBytes = def.estimatedSizeBytes;
  const estimatedPerAssetBytes = Math.round(estimatedTotalBytes / (urls.length || 1));
  let packageLoadedBytes = completedInGroup * estimatedPerAssetBytes;

  if (completedInGroup >= totalAssets) {
    onProgress?.(
      100,
      `All assets for ${def.name} are already cached.`,
      estimatedTotalBytes,
      estimatedTotalBytes,
      completedInGroup,
      totalAssets
    );
    return;
  }

  const initialPct = Math.min(100, Math.max(0, Math.round((completedInGroup / totalAssets) * 100)));
  let maxReportedPct = initialPct;
  onProgress?.(
    initialPct,
    `Preparing ${def.name} (${completedInGroup}/${totalAssets} cached)...`,
    packageLoadedBytes,
    estimatedTotalBytes,
    completedInGroup,
    totalAssets
  );

  const newlyWrittenUrls: string[] = [];

  try {
    for (const url of uncachedUrls) {
      if (signal?.aborted) {
        throw new DOMException('Offline download cancelled', 'AbortError');
      }

      if (!isSafeSameOriginPath(url)) {
        throw new Error(`Refusing unsafe asset URL: ${url}`);
      }

      let res: Response;
      try {
        res = await fetch(url, {
          signal,
          credentials: 'same-origin',
          redirect: 'manual',
        });
      } catch (fetchErr: unknown) {
        if (isAbortError(fetchErr)) {
          throw fetchErr;
        }
        const errMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
        throw new Error(`Failed to fetch ${url}: ${errMsg}`);
      }

      if (isRedirectResponse(res)) {
        throw new Error(`Failed to download ${url}: unexpected redirect response`);
      }

      if (!res.ok || res.status !== 200) {
        throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
      }

      const contentLengthHeader = res.headers.get('content-length');
      const expectedContentLength = contentLengthHeader !== null ? parseInt(contentLengthHeader, 10) : -1;
      if (expectedContentLength === 0) {
        throw new Error(`Failed to download ${url}: Empty content (0 bytes)`);
      }

      let assetBytes = 0;
      let cachedResponse: Response;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          if (signal?.aborted) {
            await reader.cancel();
            throw new DOMException('Offline download cancelled', 'AbortError');
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            assetBytes += value.byteLength;
            const hasExpectedLength = Number.isFinite(expectedContentLength) && expectedContentLength > 0;
            const denominator = hasExpectedLength ? expectedContentLength : Math.max(1, estimatedPerAssetBytes);
            const streamFraction = Math.min(0.99, Math.max(0, assetBytes / denominator));
            const assetProgress = (completedInGroup + streamFraction) / totalAssets;
            const boundedPct = Math.min(99, Math.max(0, Math.round(assetProgress * 100)));
            const streamPct = Math.max(maxReportedPct, boundedPct);
            maxReportedPct = streamPct;
            const currentTotal = Math.max(packageLoadedBytes + assetBytes, estimatedTotalBytes);
            const filename = url.split('/').pop() || url;
            onProgress?.(
              streamPct,
              `Streaming ${filename} (${assetBytes} bytes)...`,
              packageLoadedBytes + assetBytes,
              currentTotal,
              completedInGroup,
              totalAssets
            );
          }
        }

        if (expectedContentLength > 0 && assetBytes < expectedContentLength) {
          throw new Error(`Truncated stream for ${url}: expected ${expectedContentLength} bytes, received ${assetBytes} bytes`);
        }
        if (assetBytes === 0) {
          throw new Error(`Asset ${url} is empty (0 bytes received)`);
        }

        const blob = new Blob(chunks as unknown as BlobPart[], {
          type: res.headers.get('content-type') || 'application/octet-stream',
        });
        cachedResponse = new Response(blob, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      } else {
        const buffer = await res.arrayBuffer();
        assetBytes = buffer.byteLength;

        if (expectedContentLength > 0 && assetBytes < expectedContentLength) {
          throw new Error(`Truncated stream for ${url}: expected ${expectedContentLength} bytes, received ${assetBytes} bytes`);
        }
        if (assetBytes === 0) {
          throw new Error(`Asset ${url} is empty (0 bytes received)`);
        }

        cachedResponse = new Response(buffer, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      }

      const validation = await validateCachedResponse(url, cachedResponse);
      if (!validation.valid) {
        const failureState = validation.state === 'incompatible' ? 'incompatible' : 'download-failed';
        const reason = validation.reason || `Invalid asset response for ${url}`;
        markAssetStateError(packageId, failureState, reason);
        throw new Error(`Invalid asset ${url}: ${reason}`);
      }

      await cache.put(url, cachedResponse);
      newlyWrittenUrls.push(url);
      completedInGroup++;
      packageLoadedBytes += assetBytes;

      const nextCachedOptional = cachedStatus.cachedOptionalAssets + 1;
      cachedStatus = {
        ...cachedStatus,
        cachedOptionalAssets:
          cachedStatus.totalOptionalAssets > 0
            ? Math.min(cachedStatus.totalOptionalAssets, nextCachedOptional)
            : nextCachedOptional,
      };
      notifyStatus();

      const pct = Math.max(
        maxReportedPct,
        Math.min(100, Math.max(0, Math.round((completedInGroup / totalAssets) * 100)))
      );
      maxReportedPct = pct;
      const filename = url.split('/').pop() || url;
      onProgress?.(
        pct,
        `Caching ${filename} (${completedInGroup}/${totalAssets})...`,
        packageLoadedBytes,
        Math.max(packageLoadedBytes, estimatedTotalBytes),
        completedInGroup,
        totalAssets
      );
    }
  } catch (err: unknown) {
    if (!isAbortError(err)) {
      const existingErr = getAssetStateError(packageId);
      if (!existingErr) {
        const reason = err instanceof Error ? err.message : String(err);
        markAssetStateError(packageId, 'download-failed', reason);
      }
    }
    // Atomic Rollback: purge all partial writes from this cache bucket so corrupt assets never poison offline mode
    for (const writtenUrl of newlyWrittenUrls) {
      try {
        await cache.delete(writtenUrl);
      } catch {
        // ignore rollback errors
      }
    }
    // Revert cached optional asset count
    cachedStatus = {
      ...cachedStatus,
      cachedOptionalAssets: Math.max(0, cachedStatus.cachedOptionalAssets - newlyWrittenUrls.length),
      optionalReady: false,
    };
    notifyStatus();
    throw err;
  }

  clearAssetStateError(packageId);
  onProgress?.(
    100,
    `${def.name} cached successfully.`,
    packageLoadedBytes,
    Math.max(packageLoadedBytes, estimatedTotalBytes),
    completedInGroup,
    totalAssets
  );
}

/**
 * Downloads and caches selected asset categories with live progress reporting.
 * Validates real HTTP status (200 OK), streams data via ReadableStream,
 * and executes atomic rollback on failure.
 */
export async function installAssetGroups(
  groupIds: string[],
  onProgress?: OfflineGroupProgressCallback,
  signal?: AbortSignal
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Device is offline. Please connect to the internet to download offline packages.');
  }

  if (typeof caches === 'undefined' || typeof fetch === 'undefined') {
    throw new Error('CacheStorage API is not supported in this environment.');
  }

  const targets = groupIds.filter((id) => id !== 'core-shell');
  if (targets.length === 0) return;

  if (activeAbortController && !activeAbortController.signal.aborted) return;

  while (activeInstallPromise) {
    await activeInstallPromise.catch(() => {});
    if (activeAbortController && !activeAbortController.signal.aborted) return;
  }

  if (signal?.aborted) {
    throw new DOMException('Offline download cancelled', 'AbortError');
  }

  const controller = new AbortController();
  activeAbortController = controller;
  activeDownloadingGroupIds = new Set(targets);

  const abortHandler = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', abortHandler);
  }

  let runPromise: Promise<void> | null = null;
  runPromise = (async () => {
    try {
      // Reconcile baseline counts across all optional groups instead of overwriting
      // totalOptionalAssets with single-group counts (which causes runaway ratios like 45/2).
      await checkOfflineReadiness();
      if (!controller.signal.aborted && !cachedStatus.isDownloading) {
        cachedStatus = {
          ...cachedStatus,
          isDownloading: true,
        };
        notifyStatus();
      }

      for (const id of targets) {
        if (controller.signal.aborted) {
          throw new DOMException('Offline download cancelled', 'AbortError');
        }

        const def = GROUP_DEFINITIONS[id];
        if (!def || !def.cacheName) continue;

        const urls = await fetchOptionalAssetCategory(id);
        const totalInGroup = urls.length;

        await downloadPackage(
          id,
          (progress, statusText, loadedBytes, totalBytes, completedAssets, reportedTotalAssets) => {
            const effectiveTotal = typeof reportedTotalAssets === 'number' ? reportedTotalAssets : totalInGroup;
            const completed =
              typeof completedAssets === 'number'
                ? Math.min(effectiveTotal, Math.max(0, completedAssets))
                : Math.min(effectiveTotal, Math.round((progress / 100) * effectiveTotal));
            onProgress?.(id, progress, statusText, completed, effectiveTotal, loadedBytes, totalBytes);
          },
          controller.signal
        );
        activeDownloadingGroupIds.delete(id);
      }
    } finally {
      if (signal) {
        signal.removeEventListener('abort', abortHandler);
      }
      const isCurrent = activeAbortController === controller;
      if (isCurrent) {
        activeAbortController = null;
        activeDownloadingGroupIds.clear();
        if (cachedStatus.isDownloading) {
          cachedStatus = {
            ...cachedStatus,
            isDownloading: false,
          };
          notifyStatus();
        }
      }
      await checkOfflineReadiness();
      if (isCurrent && cachedStatus.isDownloading) {
        cachedStatus = {
          ...cachedStatus,
          isDownloading: false,
        };
        notifyStatus();
      }
      if (activeInstallPromise === runPromise) {
        activeInstallPromise = null;
      }
    }
  })();

  activeInstallPromise = runPromise;
  await runPromise;
}

/**
 * Downloads all uninstalled optional asset groups.
 */
export async function downloadFullOfflinePackage(
  onProgress?: OfflineProgressCallback,
  signal?: AbortSignal,
  onGroupProgress?: OfflineGroupProgressCallback
): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Device is offline. Please connect to the internet to download offline packages.');
  }

  if (typeof caches === 'undefined' || typeof fetch === 'undefined') {
    throw new Error('CacheStorage API is not supported in this environment.');
  }

  if (activeAbortController && !activeAbortController.signal.aborted) return;

  while (activeInstallPromise) {
    await activeInstallPromise.catch(() => {});
    if (activeAbortController && !activeAbortController.signal.aborted) return;
  }

  if (signal?.aborted) {
    throw new DOMException('Offline download cancelled', 'AbortError');
  }

  const groups = await getAssetGroups();
  const uninstalledGroups = groups.filter((g) => !g.isLocked && g.status !== 'installed' && g.totalAssets > 0);

  if (uninstalledGroups.length === 0) {
    const totalEst = groups.reduce((acc, g) => acc + (g.totalAssets > 0 ? g.estimatedSizeBytes : 0), 0);
    onProgress?.(100, 'All offline assets are already cached.', totalEst, totalEst);
    cachedStatus = {
      ...cachedStatus,
      optionalReady: true,
    };
    notifyStatus();
    return;
  }

  const uninstalledIds = uninstalledGroups.map((g) => g.id);
  const totalAssetsAcrossGroups = uninstalledGroups.reduce((acc, g) => acc + g.totalAssets, 0) || 1;
  const totalBytesAcrossGroups = uninstalledGroups.reduce((acc, g) => acc + g.estimatedSizeBytes, 0);
  const completedPerGroup = new Map<string, number>();
  const bytesPerGroup = new Map<string, number>();

  for (const g of uninstalledGroups) {
    completedPerGroup.set(g.id, g.cachedAssets);
    const estBytes = Math.round((g.cachedAssets / (g.totalAssets || 1)) * g.estimatedSizeBytes);
    bytesPerGroup.set(g.id, estBytes);
  }

  const initialCompleted = Array.from(completedPerGroup.values()).reduce((a, b) => a + b, 0);
  const initialBytes = Array.from(bytesPerGroup.values()).reduce((a, b) => a + b, 0);
  onProgress?.(
    Math.min(100, Math.max(0, Math.round((initialCompleted / totalAssetsAcrossGroups) * 100))),
    'Preparing full offline package download...',
    initialBytes,
    totalBytesAcrossGroups
  );

  try {
    await installAssetGroups(
      uninstalledIds,
      (groupId, groupProgress, statusText, completedInGroup, totalInGroup, loadedBytes, totalBytes) => {
        onGroupProgress?.(
          groupId,
          groupProgress,
          statusText,
          completedInGroup,
          totalInGroup,
          loadedBytes,
          totalBytes
        );
        if (typeof completedInGroup === 'number') {
          completedPerGroup.set(groupId, completedInGroup);
        }
        if (typeof loadedBytes === 'number') {
          bytesPerGroup.set(groupId, loadedBytes);
        }
        const totalDone = Array.from(completedPerGroup.values()).reduce((a, b) => a + b, 0);
        const totalLoaded = Array.from(bytesPerGroup.values()).reduce((a, b) => a + b, 0);
        const pct = Math.min(100, Math.round((totalDone / totalAssetsAcrossGroups) * 100));
        onProgress?.(pct, statusText, totalLoaded, Math.max(totalLoaded, totalBytesAcrossGroups));
      },
      signal
    );
    const finalLoaded = Array.from(bytesPerGroup.values()).reduce((a, b) => a + b, 0);
    const finalTotal = Math.max(finalLoaded, totalBytesAcrossGroups);
    onProgress?.(100, 'Full offline package cached successfully!', finalTotal, finalTotal);
  } catch (err: unknown) {
    const currentLoaded = Array.from(bytesPerGroup.values()).reduce((a, b) => a + b, 0);
    const reconciledPct = Math.min(
      100,
      Math.max(0, Math.round((cachedStatus.cachedOptionalAssets / (cachedStatus.totalOptionalAssets || 1)) * 100))
    );
    if (isAbortError(err)) {
      onProgress?.(
        reconciledPct,
        'Download cancelled.',
        currentLoaded,
        totalBytesAcrossGroups
      );
    } else {
      console.error('[offline-manager] Error downloading offline package:', err);
      onProgress?.(
        reconciledPct,
        `Download failed: ${err instanceof Error ? err.message : String(err)}`,
        currentLoaded,
        totalBytesAcrossGroups
      );
    }
    throw err;
  }
}

/**
 * Uninstalls selected asset groups from CacheStorage.
 */
export async function uninstallAssetGroups(groupIds: string[]): Promise<void> {
  if (typeof caches === 'undefined') return;

  const cacheNames: string[] = filterInspectableCaches(
    await caches.keys().catch(() => [] as string[])
  );

  for (const id of groupIds) {
    if (id === 'core-shell') continue; // Locked, cannot uninstall core shell
    clearAssetStateError(id);
    const def = GROUP_DEFINITIONS[id];
    if (def?.cacheName) {
      try {
        await caches.delete(def.cacheName);
      } catch (err) {
        console.warn(`[offline-manager] Failed to delete cache ${def.cacheName}:`, err);
      }
    }

    // Purge category URLs from auxiliary runtime cache if present
    if (cacheNames.includes(AUXILIARY_CACHE_NAME)) {
      try {
        if (typeof caches.has === 'function' && !(await caches.has(AUXILIARY_CACHE_NAME))) continue;
        const auxCache = await caches.open(AUXILIARY_CACHE_NAME);
        const urls = await fetchOptionalAssetCategory(id);
        for (const url of urls) {
          await auxCache.delete(url);
        }
      } catch {
        // ignore
      }
    }
  }

  await checkOfflineReadiness();
  notifyStatus();
}

async function purgeInvalidCacheEntries(
  cache: Cache,
  fallbackUrls?: readonly string[]
): Promise<number> {
  if (typeof cache.delete !== 'function') return 0;
  let purged = 0;

  if (typeof cache.keys === 'function') {
    const keys = await cache.keys();
    for (const req of keys as Array<Request | string>) {
      const url = typeof req === 'string' ? req : req?.url;
      if (!url) continue;
      const match = await cache.match(req as RequestInfo).catch(() => null);
      if (!match) continue;
      const check = await validateCachedResponse(url, match);
      if (!check.valid) {
        const deleted = await cache.delete(req as RequestInfo).catch(() => false);
        if (deleted !== false) purged++;
      }
    }
    return purged;
  }

  if (fallbackUrls) {
    for (const url of fallbackUrls) {
      const match = await cache.match(url).catch(() => null);
      if (!match) continue;
      const check = await validateCachedResponse(url, match);
      if (!check.valid) {
        const deleted = await cache.delete(url).catch(() => false);
        if (deleted !== false) purged++;
      }
    }
  }

  return purged;
}

/**
 * Purges corrupted entries and cached buckets solely for the specified asset group,
 * leaving unrelated healthy category caches intact.
 */
export async function repairAssetGroup(groupId: string): Promise<{
  purgedEntries: number;
  deletedCaches: string[];
}> {
  clearAssetStateError(groupId);

  if (typeof caches === 'undefined') {
    return { purgedEntries: 0, deletedCaches: [] };
  }

  let purgedEntries = 0;
  const deletedCaches: string[] = [];

  try {
    const cacheNames: string[] = filterInspectableCaches(
      await caches.keys().catch(() => [] as string[])
    );
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const def = GROUP_DEFINITIONS[groupId];
    const groupUrls = await fetchOptionalAssetCategory(groupId).catch(() => [] as string[]);
    const targetPathnames = new Set<string>(
      [...groupUrls, ...(def?.defaultAssetUrls || [])].map(toAssetPathname)
    );

    if (groupId === 'core-shell') {
      const precacheNames = cacheNames.filter(
        (n) =>
          n !== FONTS_CACHE_NAME &&
          n !== DIAGRAMS_CACHE_NAME &&
          n !== SYNTAX_CACHE_NAME &&
          n !== LOCALES_CACHE_NAME &&
          n !== AUXILIARY_CACHE_NAME &&
          (n.includes('precache') || n.includes('notepadxx'))
      );
      for (const cname of precacheNames) {
        try {
          if (typeof caches.has === 'function' && !(await caches.has(cname))) continue;
          const cache = await caches.open(cname);
          purgedEntries += await purgeInvalidCacheEntries(cache, ['/index.html', '/']);
        } catch {
          // ignore
        }
      }
      targetPathnames.add('/index.html');
      targetPathnames.add('/');
    } else if (def?.cacheName && cacheNames.includes(def.cacheName)) {
      if (
        isOnline &&
        (def.cacheName === DIAGRAMS_CACHE_NAME ||
          def.cacheName === SYNTAX_CACHE_NAME ||
          def.cacheName === LOCALES_CACHE_NAME)
      ) {
        const deleted = await caches.delete(def.cacheName).catch(() => false);
        if (deleted) deletedCaches.push(def.cacheName);
      } else {
        try {
          if (typeof caches.has !== 'function' || (await caches.has(def.cacheName))) {
            const cache = await caches.open(def.cacheName);
            purgedEntries += await purgeInvalidCacheEntries(cache, groupUrls);
          }
        } catch {
          // ignore single cache repair errors
        }
      }
    }

    if (cacheNames.includes(AUXILIARY_CACHE_NAME)) {
      try {
        if (typeof caches.has !== 'function' || (await caches.has(AUXILIARY_CACHE_NAME))) {
          const auxCache = await caches.open(AUXILIARY_CACHE_NAME);
          if (typeof auxCache.delete === 'function') {
            if (typeof auxCache.keys === 'function') {
              const keys = await auxCache.keys().catch(() => [] as Array<Request | string>);
              for (const req of keys as Array<Request | string>) {
                const url = typeof req === 'string' ? req : req?.url;
                if (!url || !targetPathnames.has(toAssetPathname(url))) continue;
                if (isOnline && groupId !== 'core-shell') {
                  const deleted = await auxCache.delete(req as RequestInfo).catch(() => false);
                  if (deleted !== false) purgedEntries++;
                } else {
                  const match = await auxCache.match(req as RequestInfo).catch(() => null);
                  if (!match) continue;
                  const check = await validateCachedResponse(url, match);
                  if (!check.valid) {
                    const deleted = await auxCache.delete(req as RequestInfo).catch(() => false);
                    if (deleted !== false) purgedEntries++;
                  }
                }
              }
            } else {
              for (const url of groupUrls) {
                const match = await auxCache.match(url).catch(() => null);
                if (!match) continue;
                if (isOnline && groupId !== 'core-shell') {
                  const deleted = await auxCache.delete(url).catch(() => false);
                  if (deleted !== false) purgedEntries++;
                } else {
                  const check = await validateCachedResponse(url, match);
                  if (!check.valid) {
                    const deleted = await auxCache.delete(url).catch(() => false);
                    if (deleted !== false) purgedEntries++;
                  }
                }
              }
            }
          }
        }
      } catch {
        // ignore auxiliary purge errors
      }
    }
  } catch (err) {
    console.warn(`[offline-manager] Failed to repair asset group ${groupId}:`, err);
  }

  await checkOfflineReadiness();
  return { purgedEntries, deletedCaches };
}

/**
 * Purges corrupted entries across all caches and clears runtime auxiliary caches
 * so subsequent fetches retrieve clean assets.
 */
export async function repairOfflineAssets(): Promise<{
  purgedEntries: number;
  deletedCaches: string[];
}> {
  runtimeAssetErrors.clear();
  clearManifestCache();

  if (typeof caches === 'undefined') {
    return { purgedEntries: 0, deletedCaches: [] };
  }

  let purgedEntries = 0;
  const deletedCaches: string[] = [];

  try {
    const cacheNames: string[] = filterInspectableCaches(
      await caches.keys().catch(() => [] as string[])
    );
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

    for (const cname of cacheNames) {
      if (cname === AUXILIARY_CACHE_NAME || (isOnline && (
        cname === DIAGRAMS_CACHE_NAME ||
        cname === SYNTAX_CACHE_NAME ||
        cname === LOCALES_CACHE_NAME
      ))) {
        const deleted = await caches.delete(cname).catch(() => false);
        if (deleted) deletedCaches.push(cname);
        continue;
      }

      try {
        if (typeof caches.has === 'function' && !(await caches.has(cname))) continue;
        const cache = await caches.open(cname);
        purgedEntries += await purgeInvalidCacheEntries(cache);
      } catch {
        // ignore single cache repair errors
      }
    }
  } catch (err) {
    console.warn('[offline-manager] Failed to repair offline assets:', err);
  }

  await checkOfflineReadiness();
  return { purgedEntries, deletedCaches };
}

/**
 * Repairs corrupted offline caches and reloads the page to re-fetch clean bundles.
 */
export async function repairOfflineAssetsAndReload(): Promise<void> {
  await repairOfflineAssets();
  if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
    window.location.reload();
  }
}

/**
 * Cancels any active offline package download.
 */
export function cancelDownload(): void {
  if (activeAbortController && !activeAbortController.signal.aborted) {
    activeAbortController.abort();
    activeDownloadingGroupIds.clear();
    cachedStatus = {
      ...cachedStatus,
      isDownloading: false,
    };
    notifyStatus();
  }
}

/**
 * Returns current snapshot of offline cache status.
 */
export function getOfflineStatus(): OfflineCacheStatus {
  return { ...cachedStatus };
}
