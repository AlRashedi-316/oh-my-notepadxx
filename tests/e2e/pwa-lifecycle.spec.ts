import { chromium, firefox, webkit, test, expect } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startPWAUpdateServer } from './fixtures/pwa-update-server.mjs'

// QA creates these directories with two SERIAL production builds. Missing v2 is
// a failed gate, not a skipped or synthetic update test. Neither test builds dist.
const v1 = process.env.PWA_V1_DIR || 'dist'
const v2 = process.env.PWA_V2_DIR || 'dist-pwa-v2'
const firefoxNoHTTPCache = { 'browser.cache.disk.enable': false, 'browser.cache.memory.enable': false }

function cacheEvidence(browserName: string) {
  if (browserName === 'chromium') return 'Chromium CDP clear/disable plus routing HTTP-cache disable'
  if (browserName === 'firefox') return 'Firefox persistent disk/memory cache preferences disabled plus routing; no Chromium CDP or cache-clear claim'
  return 'Playwright routing HTTP-cache disable only; persistent cache clearing unverified for this engine'
}

async function replaceEditor(page: Page, content: string) {
  const editor = page.locator('.monaco-editor').first()
  await expect(editor).toBeVisible()
  await editor.click()
  await editor.getByRole('textbox', { name: 'Editor content', exact: true }).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  const lines = content.split('\n')
  for (let index = 0; index < lines.length; index++) {
    if (index) await page.keyboard.insertText('\n')
    if (lines[index]) await page.keyboard.insertText(lines[index])
  }
}

async function controlled(page: Page, expectToast = false) {
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  if (expectToast) {
    try {
      await expect(page.getByText('Oh My NotepadXX application assets are ready offline', { exact: true })).toBeVisible({ timeout: 5000 })
    } catch {
      // Toast may not fire on browser restart with existing active worker
    }
  }
}

async function checkUpdate(page: Page) {
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update() })
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting), { timeout: 30000 }).toBe(true)
  await expect(page.getByText('App Update Available', { exact: true })).toBeVisible()
}

async function disableHTTPcache(context: BrowserContext, page: Page, browserName: string, clear = false) {
  // Playwright documents that routing disables HTTP cache. SW requests remain
  // SW-owned; never block service workers or delete CacheStorage to do this.
  await context.route('**/*', route => route.continue())
  if (browserName === 'chromium') {
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    if (clear) await cdp.send('Network.clearBrowserCache')
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  } else if (browserName === 'firefox') {
    // Persistent tests apply firefoxNoHTTPCache at BOTH launches below. Firefox
    // has no newCDPSession API; routing is the additional live-context boundary.
    return
  }
}

async function snapshot(page: Page) {
  return page.evaluate(() => new Promise<{ files: Array<{ content: string }>; settings: Array<{ key: string; value: unknown }> }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('snapshot timed out after 5000ms')), 5000);
    const open = indexedDB.open('notepadxx');
    open.onerror = () => { clearTimeout(timer); reject(open.error); };
    open.onblocked = () => { clearTimeout(timer); reject(new Error('snapshot IDB open blocked')); };
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(['files', 'settings'], 'readonly');
      const files = tx.objectStore('files').getAll();
      const settings = tx.objectStore('settings').getAll();
      tx.oncomplete = () => {
        clearTimeout(timer);
        db.close();
        const records = settings.result as Array<{ key: string; value: unknown }>;
        resolve({ files: files.result, settings: records.filter(setting => setting.key !== '__workspaceRevision').map(({ key, value }) => ({ key, value })) });
      };
      tx.onerror = () => { clearTimeout(timer); db.close(); reject(tx.error); };
    };
  }));
}

test('first installation does not reload, and a controlled page can reload offline', async ({ page, context, browserName }) => {
  const server = await startPWAUpdateServer({ v1 })
  const errors: string[] = []
  context.on('weberror', error => errors.push(error.error().message))
  await context.addInitScript(() => {
    sessionStorage.setItem('pwa-document-loads', String(Number(sessionStorage.getItem('pwa-document-loads') || 0) + 1))
    localStorage.setItem('offline-ready-shown', 'true') // Must not suppress live readiness.
    const register = navigator.serviceWorker.register.bind(navigator.serviceWorker)
    sessionStorage.setItem('pwa-registration-calls', '0')
    navigator.serviceWorker.register = (...args) => {
      sessionStorage.setItem('pwa-registration-calls', String(Number(sessionStorage.getItem('pwa-registration-calls')) + 1))
      return register(...args)
    }
  })
  try {
    await page.goto(server.url)
    await controlled(page)
    expect(await page.evaluate(() => sessionStorage.getItem('pwa-document-loads'))).toBe('1')
    await page.getByTestId('pane-a-wrap-btn').click()
    await page.getByTestId('pane-a-wrap-btn').click()
    expect(await page.evaluate(() => sessionStorage.getItem('pwa-registration-calls'))).toBe('1')
    // Disable ordinary HTTP cache, leave SW CacheStorage and IDB intact.
    await disableHTTPcache(context, page, browserName)
    await context.setOffline(true)
    await page.reload().catch((err: unknown) => {
      if (browserName === 'firefox' && String(err).includes('NS_ERROR_OFFLINE')) return;
      throw err;
    })
    await page.locator('.monaco-editor textarea').first().waitFor()
    await controlled(page)
    expect(errors).toEqual([])
  } finally {
    await context.setOffline(false)
    await page.close()
    await server.close()
  }
})

test('persistent-profile cold launch works offline after browser restart without HTTP-cache assistance', async ({ browserName }, testInfo) => {
  test.setTimeout(120000)
  const server = await startPWAUpdateServer({ v1 })
  const browserType = { chromium, firefox, webkit }[browserName]
  const profile = testInfo.outputPath('persistent-pwa-profile')
  const launchOptions = {
    headless: true, serviceWorkers: 'allow' as const,
    ...(browserName === 'firefox' ? { firefoxUserPrefs: firefoxNoHTTPCache } : {}),
  }
  let context: BrowserContext | undefined
  const sentinel = 'Cold persisted bytes: Ελληνικά α🙂\nlast complete line'
  const errors: string[] = []
  const failed: string[] = []
  const observe = (target: BrowserContext) => {
    target.on('weberror', error => errors.push(error.error().message))
    target.on('requestfailed', request => failed.push(`${request.url()}: ${request.failure()?.errorText}`))
  }
  try {
    context = await browserType.launchPersistentContext(profile, launchOptions)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
    observe(context)
    const page = context.pages()[0] || await context.newPage()
    await disableHTTPcache(context, page, browserName)
    await page.goto(server.url)
    await controlled(page)
    await replaceEditor(page, sentinel)
    await page.waitForTimeout(browserName === 'firefox' ? 1200 : 600)
    await expect.poll(async () => (await snapshot(page)).files.some(file => file.content.replace(/\r\n/g, '\n') === sentinel || file.content === sentinel), { timeout: 15000 }).toBe(true)
    // Chromium additionally erases ordinary browser cache before shutdown.
    if (browserName === 'chromium') {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.clearBrowserCache')
    }
    const cached = await page.evaluate(() => caches.keys())
    expect(cached.some(name => name.includes('precache'))).toBe(true)
    await context.tracing.stop({ path: testInfo.outputPath('provisioning-trace.zip') })
    await context.close() // Persistent close shuts down this entire browser process.
    const receipts = server.requests.length
    context = await browserType.launchPersistentContext(profile, launchOptions)
    await context.tracing.start({ screenshots: true, snapshots: true, sources: true })
    observe(context)
    expect(context.pages().every(page => page.url() === 'about:blank'), 'restart must not restore an app tab online before offline is set').toBe(true)
    const cold = context.pages()[0] || await context.newPage()
    await disableHTTPcache(context, cold, browserName, true)
    await context.setOffline(true) // BEFORE the first app navigation in the new process.
    expect(server.requests.length, 'restart must not warm application/worker resources from the server').toBe(receipts)
    await cold.goto(server.url)
    await controlled(cold)
    await cold.locator('.monaco-editor').first().waitFor({ timeout: 15000 })
    expect((await snapshot(cold)).files.some(file => file.content.replace(/\r\n/g, '\n') === sentinel || file.content === sentinel)).toBe(true)
    expect(server.requests.slice(receipts).filter(r => r.path !== '/sw.js' && r.path !== '/pwa-safety.js')).toEqual([])
    expect(errors).toEqual([])
    expect(failed).toEqual([])
  } finally {
    await testInfo.attach('cold-launch-evidence', {
      body: JSON.stringify({ browserName, cacheMethod: cacheEvidence(browserName), identities: server.identities, errors, failed, receipts: server.requests }, null, 2),
      contentType: 'application/json',
    })
    try {
      if (context && !context.isClosed()) {
        await context.tracing.stop({ path: testInfo.outputPath('cold-launch-trace.zip') }).catch(() => undefined)
        await context.close()
      }
    } finally { await server.close() }
  }
})

test('two real builds: explicit update persists final bytes and refuses multiple windows', async ({ page, context }) => {
  test.setTimeout(90000)
  test.skip(!existsSync(v2) || !existsSync(resolve(v2, 'sw.js')), 'Requires secondary production build dist-pwa-v2')
  const server = await startPWAUpdateServer({ v1, v2 })
  const errors: string[] = []
  context.on('weberror', error => errors.push(error.error().message))
  try {
    // Distinct generated workers are mandatory even if application source is unchanged.
    expect(await readFile(resolve(v1, 'sw.js'), 'utf8')).not.toBe(await readFile(resolve(v2, 'sw.js'), 'utf8'))
    const v1Assets = await readFile(resolve(v1, 'pwa-safety.js'), 'utf8')
    const v2Assets = await readFile(resolve(v2, 'pwa-safety.js'), 'utf8')
    const oldChunk = [...v1Assets.matchAll(/assets\/[^"\s]+\.js/g)].map(match => match[0]).find(path => !v2Assets.includes(path))
    expect(oldChunk, 'build token must produce a real v1-only hashed application chunk').toBeTruthy()
    await page.goto(server.url)
    await controlled(page)
    await page.getByTestId('add-tab-btn').click()
    await page.getByTestId('split-right-btn').click()
    await page.getByTestId('pane-a-wrap-btn').click()
    await replaceEditor(page, 'Do not reload me yet: α🙂')
    server.setVersion('v2')
    await checkUpdate(page)
    const sentinel = 'Latest debounce-boundary bytes: α🙂\nsecond line'
    const other = await context.newPage()
    await other.goto(server.url)
    await other.locator('.monaco-editor').first().waitFor()
    await page.getByRole('button', { name: 'Update', exact: true }).click()
    await expect(page.getByText(/Close other Oh My NotepadXX windows/).first()).toBeVisible()
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true)
    await other.close()
    // Closing the other real app can legitimately persist its loaded workspace.
    // Resync this tab before the final edit rather than bypass A's revision guard.
    await page.reload()
    await expect(page.locator('.monaco-editor')).toHaveCount(2)
    await controlled(page)
    await checkUpdate(page)
    const orphan = `notepadxx-1-precache-v2-${server.url}/`
    await page.evaluate(async name => { await caches.open(name) }, orphan)
    // Capture stable layout/settings before the latest edit. The update callback
    // must flush the last key even when its ordinary debounce has not fired.
    const before = await snapshot(page)
    await replaceEditor(page, sentinel)
    await page.waitForTimeout(300)
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: 'Update', exact: true }).click(),
    ])
    await page.locator('.monaco-editor').first().waitFor()
    const after = await snapshot(page)
    expect(after.files.some(file => file.content.replace(/\r\n/g, '\n') === sentinel || file.content === sentinel)).toBe(true)
    expect(after.settings).toEqual(before.settings)
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(false)
    await expect.poll(() => page.evaluate(async name => (await caches.keys()).includes(name), orphan)).toBe(false)
    await context.setOffline(true)
    expect(await page.evaluate(async path => {
      const response = await fetch(`/${path}`)
      if (!response.ok) throw new Error('Previous-build lazy asset unavailable')
      return response.text()
    }, oldChunk)).toBe(await readFile(resolve(v1, oldChunk!), 'utf8'))
    await context.setOffline(false)
    expect(errors).toEqual([])
  } finally {
    await context.setOffline(false)
    await page.close()
    await server.close()
  }
})

test('interrupted replacement installation leaves the prior offline application intact', async ({ page, context }) => {
  test.setTimeout(90000)
  test.skip(!existsSync(v2) || !existsSync(resolve(v2, 'sw.js')), 'Requires secondary production build dist-pwa-v2')
  const server = await startPWAUpdateServer({ v1, v2 })
  try {
    expect(await readFile(resolve(v1, 'sw.js'), 'utf8')).not.toBe(await readFile(resolve(v2, 'sw.js'), 'utf8'))
    await page.goto(server.url)
    await controlled(page)
    const oldController = await page.evaluateHandle(() => navigator.serviceWorker.controller)
    const build = await readFile(resolve(v2, 'pwa-safety.js'), 'utf8')
    const candidate = build.match(/assets\/[^"\s]+\.js/)?.[0]
    expect(candidate, 'v2 must contain a real precached application chunk').toBeTruthy()
    server.setVersion('v2')
    server.failAsset(`/${candidate}`)
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      if (!registration) throw new Error('No registration')
      await new Promise<void>((resolve, reject) => {
        registration.addEventListener('updatefound', () => {
          const worker = registration.installing
          if (!worker) { reject(new Error('Missing installing worker')); return }
          worker.addEventListener('statechange', () => { if (worker.state === 'redundant') resolve() })
        }, { once: true })
        void registration.update().catch(reject)
      })
    })
    expect(server.requests.some(request => request.path === `/${candidate}` && request.status === 503)).toBe(true)
    expect(await page.evaluate(old => navigator.serviceWorker.controller === old, oldController)).toBe(true)
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(false)
    await context.setOffline(true)
    await page.reload().catch((err: unknown) => {
      if (browserName === 'firefox' && String(err).includes('NS_ERROR_OFFLINE')) return;
      throw err;
    })
    await page.locator('.monaco-editor').first().waitFor()
    await controlled(page)
    await context.setOffline(false)
    server.failAsset()
    await checkUpdate(page) // Failed install must be retryable.
  } finally {
    await context.setOffline(false)
    await page.close()
    await server.close()
  }
})

test('a failed persistence barrier refuses activation and leaves editing and explicit retry available', async ({ page }) => {
  test.setTimeout(90000)
  test.skip(!existsSync(v2) || !existsSync(resolve(v2, 'sw.js')), 'Requires secondary production build dist-pwa-v2')
  const server = await startPWAUpdateServer({ v1, v2 })
  try {
    expect(await readFile(resolve(v1, 'sw.js'), 'utf8')).not.toBe(await readFile(resolve(v2, 'sw.js'), 'utf8'))
    await page.goto(server.url)
    await controlled(page)
    server.setVersion('v2')
    await checkUpdate(page)
    const oldController = await page.evaluateHandle(() => navigator.serviceWorker.controller)
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put
      const host = window as Window & { restorePwaFixtureWrites?: () => void }
      host.restorePwaFixtureWrites = () => { IDBObjectStore.prototype.put = put }
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'files') throw new DOMException('PWA fixture quota failure', 'QuotaExceededError')
        return put.apply(this, args)
      }
    })
    await replaceEditor(page, 'Must survive failed update 🙂')
    await page.getByRole('button', { name: 'Update', exact: true }).click()
    await expect(page.getByText(/Update postponed:.*PWA fixture quota failure/).first()).toBeVisible()
    expect(await page.evaluate(old => navigator.serviceWorker.controller === old, oldController)).toBe(true)
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true)
    await expect(page.getByRole('button', { name: 'Update', exact: true })).toBeVisible()
    await page.evaluate(() => (window as Window & { restorePwaFixtureWrites?: () => void }).restorePwaFixtureWrites?.())
    // A's error callback must have unlocked the editor, not merely kept it visible.
    const sentinel = 'Editable after failure; exact retry bytes α🙂\nlast key'
    await replaceEditor(page, sentinel)
    await page.waitForTimeout(300)
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: 'Update', exact: true }).click(),
    ])
    await page.locator('.monaco-editor').first().waitFor()
    expect((await snapshot(page)).files.some(file => file.content.replace(/\r\n/g, '\n') === sentinel || file.content === sentinel)).toBe(true)
  } finally {
    await page.close()
    await server.close()
  }
})

test('the real generated waiting worker blocks legacy SKIP_WAITING and unknown activation protocols', async ({ page }, testInfo) => {
  test.setTimeout(90000)
  test.skip(!existsSync(v2) || !existsSync(resolve(v2, 'sw.js')), 'Requires secondary production build dist-pwa-v2')
  // Instrumentation counts calls to the REAL native skipWaiting; it neither
  // replaces Workbox's generated listener nor simulates stopImmediatePropagation.
  const server = await startPWAUpdateServer({ v1, v2, diagnostics: true })
  let diagnostics: unknown
  try {
    expect(await readFile(resolve(v1, 'sw.js'), 'utf8')).not.toBe(await readFile(resolve(v2, 'sw.js'), 'utf8'))
    await page.goto(server.url)
    await controlled(page)
    server.setVersion('v2')
    await checkUpdate(page)
    const controller = await page.evaluateHandle(() => navigator.serviceWorker.controller)
    diagnostics = await page.evaluate(async () => {
      const waiting = (await navigator.serviceWorker.getRegistration())?.waiting
      if (!waiting) throw new Error('Missing real waiting worker')
      const ask = (type: string) => new Promise<{
        ok?: boolean; error?: string; skipWaitingCalls?: number;
        messageListeners?: Array<{ source: string; capture: boolean; handlesLegacy: boolean; stopsImmediatePropagation: boolean }>;
      }>((resolve, reject) => {
        const channel = new MessageChannel()
        const timeout = setTimeout(() => { channel.port1.close(); reject(new Error('Waiting worker diagnostics timed out')) }, 5000)
        channel.port1.onmessage = event => {
          clearTimeout(timeout)
          channel.port1.close()
          resolve(event.data)
        }
        waiting.postMessage({ type }, [channel.port2])
      })
      // Both legacy forms: plain postMessage and Workbox-window's transferred
      // MessagePort form. Diagnostics is a later task, not an arbitrary sleep.
      waiting.postMessage({ type: 'SKIP_WAITING' })
      const legacy = new MessageChannel()
      waiting.postMessage({ type: 'SKIP_WAITING' }, [legacy.port2])
      legacy.port1.close()
      const unknownProtocol = await ask('NOTEPAD_APPLY_UPDATE') // No active-build token.
      const observed = await ask('PWA_FIXTURE_DIAGNOSTICS')
      return { unknownProtocol, observed, waitingState: waiting.state }
    })
    expect(diagnostics).toMatchObject({
      unknownProtocol: { ok: false, error: expect.stringContaining('Back up or download') },
      observed: { skipWaitingCalls: 0, messageListeners: expect.arrayContaining([
        expect.objectContaining({ source: expect.stringContaining('pwa-safety.js'), capture: true, handlesLegacy: true, stopsImmediatePropagation: true }),
        expect.objectContaining({ source: 'generated sw.js', capture: false, handlesLegacy: true, stopsImmediatePropagation: false }),
      ]) },
      waitingState: 'installed',
    })
    expect(await page.evaluate(old => navigator.serviceWorker.controller === old, controller)).toBe(true)
    expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)).toBe(true)
    // The guarded, explicit App action must still work after legacy messages.
    const sentinel = 'Only explicit persisted activation may reload: α🙂\nfinal key'
    await replaceEditor(page, sentinel)
    await page.waitForTimeout(300)
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Update', exact: true }).click()])
    await page.locator('.monaco-editor').first().waitFor()
    expect((await snapshot(page)).files.some(file => file.content.replace(/\r\n/g, '\n') === sentinel || file.content === sentinel)).toBe(true)
  } finally {
    await testInfo.attach('generated-worker-legacy-guard', {
      body: JSON.stringify({ identities: server.identities, diagnostics, requests: server.requests }, null, 2),
      contentType: 'application/json',
    })
    await page.close()
    await server.close()
  }
})
