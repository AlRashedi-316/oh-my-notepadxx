/**
 * Oh My NotepadXX — Custom Vite Preload Helper & Asset Load Diagnostics
 * Ensures preload helper is routed through a concrete module chunk
 * so that async vendor chunks (Monaco, Mermaid) do not hoist into index.html's modulepreloads,
 * and classifies dynamic JS/CSS preload failures for offline recovery.
 */

export type AssetLoadClassification =
  | 'not-installed'
  | 'corrupted'
  | 'incompatible'
  | 'download-failed'
  | 'init-failed'
  | 'unknown';

export function classifyAssetLoadError(
  error: unknown,
  isOffline?: boolean
): AssetLoadClassification {
  const message = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  const name = (error instanceof Error ? error.name : '').toLowerCase();
  const offline = isOffline ?? (typeof navigator !== 'undefined' && navigator.onLine === false);

  if (
    message.includes('not cached') ||
    message.includes('not installed') ||
    message.includes('offline cache manager') ||
    message.includes('cache miss')
  ) {
    return 'not-installed';
  }

  if (
    /incompatible|version mismatch|manifest mismatch|stale version|asset version/.test(
      message
    )
  ) {
    return 'incompatible';
  }

  if (
    name === 'syntaxerror' ||
    /unexpected token|text\/html|mime type|corrupt|truncated|invalid wasm|invalid woff2|magic header|invalid json|html fallback|unexpected end of json/.test(
      message
    ) ||
    (!offline && message.includes('unable to preload css'))
  ) {
    return 'corrupted';
  }

  const isNetworkOrChunkFailure =
    name === 'chunkloaderror' ||
    /failed to fetch|dynamically imported module|importing a module script failed|unable to preload css|networkerror|network error|err_network|load failed|loading chunk|loading css chunk|\bhttp\s*(404|408|429|500|502|503|504)\b|\bstatus\s*(404|408|429|500|502|503|504)\b|\boffline\b/.test(
      message
    );

  if (isNetworkOrChunkFailure) {
    return offline ? 'not-installed' : 'download-failed';
  }

  if (
    name === 'compileerror' ||
    name === 'linkerror' ||
    name === 'runtimeerror' ||
    /init-failed|initialization failed|failed to initialize|init failed|failed to init|webassembly|compileerror|instantiate|webgl|worker failed|runtime initialization/.test(
      message
    )
  ) {
    return 'init-failed';
  }

  return 'unknown';
}

const scriptRel =
  typeof document !== 'undefined' &&
  document.createElement('link').relList?.supports?.('modulepreload')
    ? 'modulepreload'
    : 'preload';

const seen: Record<string, boolean> = {};

function assetsURL(dep: string, importerUrl?: string): string {
  if (importerUrl) {
    try {
      return new URL(dep, importerUrl).href;
    } catch {
      if (typeof window !== 'undefined' && window.location?.href) {
        try {
          const resolvedBase = new URL(importerUrl, window.location.href).href;
          return new URL(dep, resolvedBase).href;
        } catch {
          // Fall through to safe relative normalization
        }
      }
    }
  }
  if (dep.startsWith('/') || /^(?:https?:|data:|blob:|\/\/)/i.test(dep)) {
    return dep;
  }
  return dep.startsWith('./') ? dep.slice(1) : `/${dep}`;
}

function dispatchPreloadError(err: unknown): never {
  if (typeof window !== 'undefined') {
    const e = new Event('vite:preloadError', { cancelable: true }) as Event & {
      payload?: unknown;
    };
    e.payload = err;
    window.dispatchEvent(e);
  }
  throw err;
}

export function __vitePreload<T>(
  baseModule: () => Promise<T>,
  deps?: string[],
  importerUrl?: string
): Promise<T> {
  if (typeof document === 'undefined') {
    return baseModule().catch(dispatchPreloadError);
  }

  const addedNonCssDeps: Array<{ resolvedDep: string; link: HTMLLinkElement }> = [];
  let promise: Promise<PromiseSettledResult<void>[]> = Promise.resolve([]);
  if (deps && deps.length > 0) {
    const links = document.getElementsByTagName('link');
    const cspNonceMeta = document.querySelector('meta[property=csp-nonce]');
    const cspNonce =
      (cspNonceMeta as HTMLMetaElement)?.nonce ||
      cspNonceMeta?.getAttribute('nonce');

    promise = Promise.allSettled(
      deps.map((dep) => {
        const resolvedDep = assetsURL(dep, importerUrl);
        if (resolvedDep in seen) return Promise.resolve();
        seen[resolvedDep] = true;
        const isCss = resolvedDep.split(/[?#]/)[0].endsWith('.css');

        for (let i = links.length - 1; i >= 0; i--) {
          const existingLink = links[i];
          if (
            (existingLink.href === resolvedDep || existingLink.getAttribute('href') === resolvedDep) &&
            (!isCss || existingLink.rel === 'stylesheet')
          ) {
            return Promise.resolve();
          }
        }

        const link = document.createElement('link');
        link.rel = isCss ? 'stylesheet' : scriptRel;
        if (!isCss) link.as = 'script';
        link.crossOrigin = '';
        link.href = resolvedDep;
        if (cspNonce) link.setAttribute('nonce', cspNonce);
        document.head.appendChild(link);

        if (isCss) {
          return new Promise<void>((res, rej) => {
            link.addEventListener('load', () => res());
            link.addEventListener('error', () => {
              delete seen[resolvedDep];
              link.remove();
              rej(new Error(`Unable to preload CSS for ${resolvedDep}`));
            });
          });
        }

        addedNonCssDeps.push({ resolvedDep, link });
        link.addEventListener('error', () => {
          delete seen[resolvedDep];
          link.remove();
        });
        return Promise.resolve();
      })
    );
  }

  const cleanupNonCssDeps = () => {
    for (const { resolvedDep, link } of addedNonCssDeps) {
      delete seen[resolvedDep];
      link.remove();
    }
  };

  return promise.then((res): Promise<T> => {
    if (Array.isArray(res)) {
      for (const item of res) {
        if (item.status === 'rejected') {
          cleanupNonCssDeps();
          dispatchPreloadError(item.reason);
        }
      }
    }
    return baseModule().catch((err) => {
      cleanupNonCssDeps();
      return dispatchPreloadError(err);
    });
  });
}

export async function retryDynamicImport<T>(
  importer: () => Promise<T>,
  retries = 2,
  delayMs = 200
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await importer();
    } catch (err) {
      lastError = err;
      const classification = classifyAssetLoadError(err);
      if (attempt >= retries || classification === 'not-installed') {
        break;
      }
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

export type PreloadErrorCallback = (
  classification: AssetLoadClassification,
  error: unknown
) => void;

export function setupPreloadErrorListener(
  onPreloadError?: PreloadErrorCallback
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handler = (event: Event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    const classification = classifyAssetLoadError(payload);
    onPreloadError?.(classification, payload);
  };

  window.addEventListener('vite:preloadError', handler);
  return () => {
    window.removeEventListener('vite:preloadError', handler);
  };
}

if (typeof window !== 'undefined') {
  setupPreloadErrorListener((classification, error) => {
    console.warn(`[preload-helper] Asset preload failed (${classification}):`, error);
  });
}
