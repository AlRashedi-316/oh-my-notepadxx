// Pure build-time module: browser APIs below are generated strings, never Node
// runtime expressions or browser types. Vite config must import ONLY this module.
export const PWA_MESSAGES = {
  check: 'NOTEPAD_CHECK_UPDATE',
  apply: 'NOTEPAD_APPLY_UPDATE',
  ready: 'NOTEPAD_ASSETS_READY',
} as const

export function pwaWorkerSource(cacheId: string, assetPaths: string[] = ['index.html']) {
  return `
const notepadBuild = ${JSON.stringify(cacheId)};
let notepadActivationError = null;
const notepadMetadataCache = 'notepadxx-pwa-lifecycle-' + self.registration.scope;
const notepadMetadataURL = new URL('__pwa_lifecycle', self.registration.scope).href;
const notepadRequiredAssets = ${JSON.stringify(assetPaths)};
const notepadBuildCache = (name, id) => !!id && name.startsWith(id + '-precache-') && name.endsWith(self.registration.scope);
const notepadKnownWorker = client => client && client.type === 'worker' && typeof client.url === 'string' && notepadRequiredAssets.some(path => new URL(path, self.registration.scope).href === client.url);
async function notepadReadVersions() {
  const cache = await caches.open(notepadMetadataCache);
  const entry = await cache.match(notepadMetadataURL);
  return entry ? await entry.json() : {};
}
async function notepadRetireCaches(source, clientBuild) {
  // Unknown worker/shared-worker clients defer retirement; never guess ownership.
  if (self.registration.installing || self.registration.waiting) return;
  const safe = async () => {
    const clients = (await self.clients.matchAll({ type: 'all', includeUncontrolled: true })).filter(client => !notepadKnownWorker(client));
    return clients.length === 0 || (clients.length === 1 && clients[0].type === 'window' && source && clients[0].id === source.id && clientBuild === notepadBuild);
  };
  let isSafe = await safe();
  if (!isSafe && source && clientBuild === notepadBuild && typeof setTimeout === 'function') {
    for (let attempt = 0; attempt < 20 && !isSafe; attempt++) {
      if (self.registration.installing || self.registration.waiting) return;
      await new Promise(resolve => setTimeout(resolve, 150));
      isSafe = await safe();
    }
  }
  if (!isSafe) return;
  const versions = await notepadReadVersions();
  if (versions.current !== notepadBuild) return;
  for (const name of await caches.keys()) {
    const owned = /^notepadxx-([0-9]+)-precache-/.exec(name);
    if (!owned || !name.endsWith(self.registration.scope)) continue;
    if (notepadBuildCache(name, versions.current) || notepadBuildCache(name, versions.previous)) continue;
    // Protect a later install even if it starts in parallel. Failed future builds
    // retire after a later successful activation, never via an expiry guess.
    if (Number(owned[1]) >= Number(notepadBuild.slice('notepadxx-'.length))) continue;
    if (self.registration.installing || self.registration.waiting || !await safe() || (await notepadReadVersions()).current !== notepadBuild) return;
    await caches.delete(name);
  }
}
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    if (self.clients && self.clients.claim) await self.clients.claim();
    const versions = await notepadReadVersions();
    const cache = await caches.open(notepadMetadataCache);
    await cache.put(notepadMetadataURL, new Response(JSON.stringify({
      current: notepadBuild,
      previous: versions.current === notepadBuild ? versions.previous : versions.current,
    })));
    await notepadRetireCaches(null, null);
  })().catch(error => {
    notepadActivationError = error ? (error.message || String(error)) : 'Unknown activation error';
    console.error('[Oh My NotepadXX PWA] Activation error:', error);
    throw error;
  }));
});
self.addEventListener('message', event => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    event.stopImmediatePropagation(); // Capture phase precedes Workbox's stock listener.
    return;
  }
  if (!${JSON.stringify(Object.values(PWA_MESSAGES))}.includes(type)) return;
  event.stopImmediatePropagation();
  const port = event.ports[0];
  if (!port) return;
  event.waitUntil((async () => {
    try {
      if (notepadActivationError) {
        port.postMessage({ ok: false, error: 'Service worker activation failed: ' + notepadActivationError });
        return;
      }
      if (type === ${JSON.stringify(PWA_MESSAGES.ready)}) {
        const names = await caches.keys();
        const name = names.find(name => notepadBuildCache(name, notepadBuild));
        const cache = name && await caches.open(name);
        let ready = false;
        if (cache) {
          if (typeof cache.keys === 'function') {
            const cachedPaths = new Set((await cache.keys()).map(req => new URL(typeof req === 'string' ? req : req.url, self.registration.scope).pathname));
            ready = notepadRequiredAssets.every(path => cachedPaths.has(new URL(path, self.registration.scope).pathname));
          } else {
            ready = (await Promise.all(notepadRequiredAssets.map(path => cache.match(new URL(path, self.registration.scope).href, { ignoreSearch: true })))).every(Boolean);
          }
        }
        port.postMessage({ ok: ready });
        if (ready) await notepadRetireCaches(event.source, event.data.clientBuild).catch(() => {});
        return;
      }
      const versions = await notepadReadVersions();
      if (typeof event.data.clientBuild !== 'string' || !versions.current || event.data.clientBuild !== versions.current) {
        port.postMessage({ ok: false, error: 'This window uses an older or unverified update protocol. Back up or download notes, close all app windows, then reopen. Update refused.' });
        return;
      }
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows.length !== 1 || !event.source || windows[0].id !== event.source.id) {
        port.postMessage({ ok: false, error: 'Close other Oh My NotepadXX windows before updating. Their editing safety cannot be verified.' });
        return;
      }
      if (type === ${JSON.stringify(PWA_MESSAGES.apply)}) await self.skipWaiting();
      port.postMessage({ ok: true });
    } catch (error) {
      port.postMessage({ ok: false, error: String(error) });
    }
  })());
}, { capture: true });
// Own only local, immutable build assets; leave navigation/precache installation
// to Workbox. Capture avoids a second respondWith from its later fetch listener.
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith('/assets/')) return;
  event.stopImmediatePropagation();
  // Immutable local build bytes do not vary with the module request's Origin.
  // Preview/hosting CORS middleware can otherwise make URL-only readiness true
  // while the actual module/style Request misses a Vary: Origin cache entry.
  event.respondWith(caches.match(event.request, { ignoreSearch: true, ignoreVary: true }).then(response => response || fetch(event.request)));
}, { capture: true });
`;
}
