import { chromium, firefox } from '@playwright/test'
import { preview } from 'vite'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

// Serial, artifact-only diagnostic. No builds, mutations of input dist, or HTTP
// routing mocks. Actual Vite preview headers and native SW/CacheStorage behavior.
const [artifact, output] = process.argv.slice(2)
if (!artifact || !output) throw new Error('Expected immutable dist directory and fresh evidence directory')
await mkdir(output, { recursive: true })
const identities = {}
for (const path of ['sw.js', 'pwa-safety.js', 'index.html']) {
  identities[path] = createHash('sha256').update(await readFile(resolve(artifact, path))).digest('hex')
}
const receipts = []
let denyNetwork = false
const port = Number(process.env.PWA_DIAG_PORT || 4185)
const server = await preview({ configFile: resolve('vite.config.ts'), build: { outDir: resolve(artifact) }, preview: { host: '127.0.0.1', port, strictPort: true },
  plugins: [{ name: 'pwa-request-provenance', configurePreviewServer(server) {
    server.middlewares.use((request, response, next) => {
      receipts.push({ url: request.url, denied: denyNetwork, time: Date.now() })
      if (denyNetwork) { response.writeHead(503).end('Offline diagnostic: server deliberately denies all network'); return }
      next()
    })
  } }],
})
const origin = `http://127.0.0.1:${port}`
const results = { artifact: resolve(artifact), identities, runs: [] }
const workerInstrument = () => {
  if (self.__pwaDiagnostic) return
  const logs = self.__pwaDiagnostic = { matches: [], errors: [] }
  self.addEventListener('error', event => logs.errors.push({ error: event.message, filename: event.filename }))
  self.addEventListener('unhandledrejection', event => logs.errors.push({ rejection: String(event.reason) }))
  const record = async (owner, original, receiver, request, options) => {
    const exact = await original.call(receiver, request, options)
    const relaxed = await original.call(receiver, request, { ...options, ignoreVary: true })
    const url = typeof request === 'string' ? request : request.url
    if (/index|workbox|pwa-safety/.test(url)) {
      logs.matches.push({ owner, url, options, exact: !!exact, ignoreVary: !!relaxed,
        requestHeaders: typeof request === 'string' ? null : [...request.headers],
        requestMode: typeof request === 'string' ? null : request.mode,
        responseVary: relaxed?.headers.get('vary'),
      })
    }
    return exact // Observe only. Do not fix the behavior being diagnosed.
  }
  const storageMatch = CacheStorage.prototype.match
  CacheStorage.prototype.match = function (request, options) { return record('CacheStorage', storageMatch, this, request, options) }
  const cacheMatch = Cache.prototype.match
  Cache.prototype.match = function (request, options) { return record('Cache', cacheMatch, this, request, options) }
}
async function cacheState(page) {
  return page.evaluate(async () => ({
    registrations: await Promise.all((await navigator.serviceWorker.getRegistrations()).map(async registration => ({
      scope: registration.scope, active: registration.active?.scriptURL, state: registration.active?.state,
      waiting: registration.waiting?.scriptURL, controller: navigator.serviceWorker.controller?.scriptURL,
    }))),
    caches: await Promise.all((await caches.keys()).map(async name => ({ name, entries: await Promise.all((await (await caches.open(name)).keys()).map(async request => {
      const response = await (await caches.open(name)).match(request, { ignoreVary: true })
      return { url: request.url, headers: [...request.headers], responseHeaders: [...response.headers] }
    })) }))),
  }))
}
async function stored(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('notepadxx')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = db.transaction('files').objectStore('files').getAll()
      request.onsuccess = () => { db.close(); resolve(request.result) }
      request.onerror = () => { db.close(); reject(request.error) }
    }
  }))
}
try {
  for (const [name, browserType] of Object.entries({ chromium, firefox })) {
    const run = { name, events: [], workers: [], warm: {}, cold: {} }
    results.runs.push(run)
    const options = { headless: true, acceptDownloads: true,
      ...(name === 'firefox' ? { firefoxUserPrefs: { 'browser.cache.disk.enable': false, 'browser.cache.memory.enable': false } } : {}),
    }
    let context
    const watch = target => {
      target.on('dialog', dialog => { run.events.push({ type: 'dialog', kind: dialog.type(), message: dialog.message() }); void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()) })
      target.on('response', response => run.events.push({ type: 'response', url: response.url(), status: response.status(), fromSW: response.fromServiceWorker() }))
      target.on('requestfailed', request => run.events.push({ type: 'failed', url: request.url(), error: request.failure()?.errorText }))
      target.on('console', message => { if (message.type() === 'error') run.events.push({ type: 'console', text: message.text() }) })
      target.on('weberror', error => run.events.push({ type: 'error', message: error.error().message }))
      target.on('serviceworker', worker => {
        run.workers.push({ url: worker.url() })
        if (!process.env.PWA_DIAG_NO_INSTRUMENT) void worker.evaluate(workerInstrument).catch(error => run.events.push({ type: 'worker-instrument-error', message: error.message }))
      })
    }
    try {
      denyNetwork = false
      context = await browserType.launchPersistentContext(resolve(output, `${name}-profile`), options)
      watch(context)
      await context.tracing.start({ snapshots: true, screenshots: true, sources: true })
      let page = context.pages()[0] || await context.newPage()
      await page.goto(origin)
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated', null, { timeout: 60000 })
      // A five-second UI toast can expire while instrumentation is attaching.
      // Ask the REAL controlling worker for its full-build readiness instead.
      await page.waitForFunction(() => new Promise(resolve => {
        const channel = new MessageChannel()
        const timeout = setTimeout(() => { channel.port1.close(); resolve(false) }, 5000)
        channel.port1.onmessage = event => { clearTimeout(timeout); channel.port1.close(); resolve(event.data?.ok === true) }
        navigator.serviceWorker.controller.postMessage({ type: 'NOTEPAD_ASSETS_READY' }, [channel.port2])
      }), null, { timeout: 60000 })
      const suffix = 'final edit Ω🚀'
      const base = 'Offline bytes: العربية Ελληνικά 中文 🚀\nline two\tspaces  \n' + '0123456789🙂\n'.repeat(4096)
      const sentinel = base + suffix
      await page.getByTestId('hidden-file-input').setInputFiles({ name: 'pwa-byte-proof.txt', mimeType: 'text/plain', buffer: Buffer.from(base) })
      await page.locator('.monaco-editor').first().click()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText(suffix)
      const download = page.waitForEvent('download')
      await page.getByTestId('save-btn').click()
      const onlineBytes = await readFile(await (await download).path())
      run.onlineDownloadExact = onlineBytes.equals(Buffer.from(sentinel))
      await page.getByRole('button', { name: 'Data & Backup', exact: true }).click()
      const exported = page.waitForEvent('download')
      await page.getByRole('menuitem', { name: 'Backup to File', exact: true }).click()
      const backup = JSON.parse(await readFile(await (await exported).path(), 'utf8'))
      run.onlineBackupExact = backup.backup.database.stores.files.some(file => file.content === sentinel)
      await page.waitForFunction(expected => new Promise(resolve => {
        const open = indexedDB.open('notepadxx')
        open.onsuccess = () => { const db = open.result; const request = db.transaction('files').objectStore('files').getAll(); request.onsuccess = () => { db.close(); resolve(request.result.some(file => file.content === expected)) } }
      }), sentinel)
      run.expectedBytes = Buffer.byteLength(sentinel)
      run.expectedSHA256 = createHash('sha256').update(sentinel).digest('hex')
      run.onlineState = await cacheState(page)
      if (name === 'chromium') {
        const internals = await context.newPage()
        try {
          await internals.goto('chrome://serviceworker-internals/')
          run.registrationInternals = await internals.locator('body').innerText()
        } catch (error) { run.registrationInternalsError = error.message }
        await internals.close()
      }
      if (name === 'chromium') {
        const cdp = await context.newCDPSession(page)
        await cdp.send('Network.enable')
        await cdp.send('Network.clearBrowserCache')
        await cdp.send('Network.setBypassServiceWorker', { bypass: false })
      }
      denyNetwork = true // Also block SW requests that a browser offline override might miss.
      const offlineReceiptStart = receipts.length
      await context.setOffline(true)
      try {
        await page.reload({ timeout: 15000 })
        await page.locator('.monaco-editor').first().waitFor({ timeout: 15000 })
        run.warm.ok = true
        const files = await stored(page)
        run.warm.exactBytes = files.some(file => file.content === sentinel)
      } catch (error) { run.warm.error = error.message }
      if (name === 'chromium') {
        run.warm.workerState = await Promise.all(context.serviceWorkers().map(async worker => ({ url: worker.url(), logs: await worker.evaluate(() => self.__pwaDiagnostic).catch(error => ({ error: error.message })) })))
      }
      await context.tracing.stop({ path: resolve(output, `${name}-warm.zip`) })
      await context.close()
      context = await browserType.launchPersistentContext(resolve(output, `${name}-profile`), { ...options, offline: true })
      watch(context)
      await context.tracing.start({ snapshots: true, screenshots: true, sources: true })
      page = context.pages()[0] || await context.newPage()
      try {
        await page.goto(origin, { timeout: 15000 })
        await page.locator('.monaco-editor').first().waitFor({ timeout: 15000 })
        run.cold.ok = true
        run.cold.state = await cacheState(page)
        run.cold.exactBytes = (await stored(page)).some(file => file.content === sentinel)
        const pending = page.waitForEvent('download')
        await page.getByTestId('save-btn').click()
        const bytes = await readFile(await (await pending).path())
        run.cold.downloadBytes = bytes.length
        run.cold.downloadSHA256 = createHash('sha256').update(bytes).digest('hex')
        run.cold.downloadExact = bytes.equals(Buffer.from(sentinel))
      } catch (error) { run.cold.error = error.message }
      if (name === 'chromium') run.cold.workerState = await Promise.all(context.serviceWorkers().map(async worker => ({ url: worker.url(), logs: await worker.evaluate(() => self.__pwaDiagnostic).catch(error => ({ error: error.message })) })))
      await context.tracing.stop({ path: resolve(output, `${name}-cold.zip`) })
      run.offlineReceipts = receipts.slice(offlineReceiptStart)
    } catch (error) { run.error = error.message }
    finally { if (context && !context.isClosed()) await context.close() }
    await writeFile(resolve(output, 'diagnosis.json'), JSON.stringify(results, null, 2))
    console.log(JSON.stringify({ name, warm: { ok: run.warm.ok, error: run.warm.error, exactBytes: run.warm.exactBytes }, cold: { ok: run.cold.ok, error: run.cold.error, exactBytes: run.cold.exactBytes, downloadExact: run.cold.downloadExact }, offlineReceipts: run.offlineReceipts, error: run.error }))
  }
} finally { await new Promise(resolve => server.httpServer.close(resolve)) }
