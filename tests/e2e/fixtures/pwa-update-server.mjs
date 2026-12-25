import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { resolve, sep, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

// Test-only instrumentation surrounds, but does not replace, the actual generated
// worker or its imported supervisor. Calls still reach native skipWaiting.
const workerDiagnostics = `
(() => {
  const nativeSkipWaiting = self.skipWaiting.bind(self);
  const nativeImportScripts = self.importScripts.bind(self);
  const nativeAddEventListener = self.addEventListener.bind(self);
  let source = 'generated sw.js';
  let skipWaitingCalls = 0;
  const messageListeners = [];
  self.skipWaiting = (...args) => { skipWaitingCalls++; return nativeSkipWaiting(...args); };
  self.importScripts = (...urls) => {
    const previous = source;
    source = urls.join(',');
    try { return nativeImportScripts(...urls); } finally { source = previous; }
  };
  self.addEventListener = (type, listener, ...options) => {
    if (type === 'message') {
      const code = typeof listener === 'function' ? Function.prototype.toString.call(listener) : '';
      const capture = options[0] === true || !!(options[0] && options[0].capture);
      messageListeners.push({ source, capture, handlesLegacy: code.includes('SKIP_WAITING'), stopsImmediatePropagation: code.includes('stopImmediatePropagation') });
    }
    return nativeAddEventListener(type, listener, ...options);
  };
  nativeAddEventListener('message', event => {
    if (event.data && event.data.type === 'PWA_FIXTURE_DIAGNOSTICS' && event.ports[0]) {
      event.ports[0].postMessage({ skipWaitingCalls, messageListeners });
    }
  });
})();
`

/** Serve two already-built, immutable directories. Never builds or changes dist. */
export async function startPWAUpdateServer({ v1, v2 = v1, port = 0, diagnostics = false }) {
  const roots = { v1: resolve(v1), v2: resolve(v2) }
  for (const root of Object.values(roots)) await stat(resolve(root, 'sw.js'))
  const identities = {}
  const expectedCore = {}
  for (const [version, root] of Object.entries(roots)) {
    identities[version] = {}
    expectedCore[version] = new Map()
    for (const path of ['sw.js', 'pwa-safety.js', 'index.html']) {
      const bytes = await readFile(resolve(root, path))
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      identities[version][path] = sha256
      expectedCore[version].set(`/${path}`, sha256)
    }
  }
  let version = 'v1'
  let failedPath = null
  const requests = []
  const mime = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
    '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  }
  const server = createServer(async (request, response) => {
    let path
    try { path = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname) }
    catch { response.writeHead(400).end(); return }
    const servedVersion = version
    const entry = { version: servedVersion, path, status: 0 }
    requests.push(entry)
    const send = (status, body = '', type = 'text/plain') => {
      entry.status = status
      response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Service-Worker-Allowed': '/', Vary: 'Origin' }).end(body)
    }
    if (path === failedPath) { send(503, 'Deliberately interrupted precache fixture'); return }
    const root = roots[servedVersion]
    const file = resolve(root, `.${path === '/' ? '/index.html' : path}`)
    if (!file.startsWith(`${root}${sep}`)) { send(403); return }
    try {
      const bytes = await readFile(file)
      const expected = expectedCore[servedVersion].get(path === '/' ? '/index.html' : path)
      if (expected && createHash('sha256').update(bytes).digest('hex') !== expected) {
        send(409, 'Snapshot changed since fixture startup; do not reuse a mutable build directory')
        return
      }
      const body = diagnostics && path === '/sw.js' ? workerDiagnostics + bytes.toString('utf8') : bytes
      send(200, body, mime[extname(file)] || 'application/octet-stream')
    }
    catch { send(404, 'Missing fixture asset') } // Never turn missing JS into HTML.
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    identities,
    setVersion(next) {
      if (!(next in roots)) throw new Error('Expected v1 or v2')
      version = next
    },
    /** @param {string | null} path */
    failAsset(path = null) { failedPath = path },
    async close() {
      server.closeAllConnections()
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    },
  }
}

// Optional QA launcher: node e2e/fixtures/pwa-update-server.mjs <v1-dir> <v2-dir> [port]
// Automated tests use the exported controller to switch/fail versions safely.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const fixture = await startPWAUpdateServer({ v1: process.argv[2], v2: process.argv[3], port: Number(process.argv[4] || 4175) })
  console.log(`PWA fixture (v1): ${fixture.url}`)
  process.on('SIGINT', async () => { await fixture.close(); process.exit(0) })
  process.on('SIGTERM', async () => { await fixture.close(); process.exit(0) })
}
