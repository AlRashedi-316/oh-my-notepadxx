/// <reference types="node" />
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { activateWaitingWorker, applyPersistedUpdate, askWorker, registerPWA } from '@/lib/pwa-lifecycle'
import { pwaWorkerSource } from '@/lib/pwa-worker-source'

class TestPort {
  peer?: TestPort
  onmessage: ((event: { data: unknown }) => void) | null = null
  close = vi.fn()
  postMessage(data: unknown) { queueMicrotask(() => this.peer?.onmessage?.({ data })) }
}
class TestChannel {
  port1 = new TestPort()
  port2 = new TestPort()
  constructor() { this.port1.peer = this.port2; this.port2.peer = this.port1 }
}

function makeWorker(reply: unknown = { ok: true }) {
  const worker = Object.assign(new EventTarget(), {
    state: 'installed',
    postMessage: vi.fn((_data: unknown, ports: TestPort[]) => ports[0].postMessage(reply)),
  })
  return { worker, sw: worker as unknown as ServiceWorker }
}

function workerHarness(windows: Array<{ id: string; type?: string }> = [{ id: 'one', type: 'window' }], cached = true, options: {
  buildId?: string;
  cacheNames?: string[];
  versions?: { current?: string; previous?: string };
  installing?: unknown;
  waiting?: unknown;
  openError?: Error;
  putError?: Error;
} = {}) {
  let handler: (event: unknown) => void = () => { throw new Error('Missing worker handler') }
  let activate: (event: unknown) => void = () => { throw new Error('Missing activation handler') }
  let fetchHandler: (event: unknown) => void = () => { throw new Error('Missing fetch handler') }
  const scope = 'http://127.0.0.1:4173/'
  const buildId = options.buildId || 'test-build'
  let versions = options.versions || { current: buildId }
  const names = options.cacheNames || [`${buildId}-precache-v2-${scope}`]
  const match = vi.fn(async () => cached ? {} : undefined)
  const skipWaiting = vi.fn(async () => {})
  const matchAll = vi.fn(async () => windows)
  const deleteCache = vi.fn(async (name: string) => { const index = names.indexOf(name); if (index >= 0) names.splice(index, 1); return true })
  runInNewContext(pwaWorkerSource(buildId, ['index.html', 'assets/editor.js']), {
    console,
    URL, Response,
    self: {
      addEventListener: (name: string, listener: typeof handler) => {
        if (name === 'activate') activate = listener
        else if (name === 'message') handler = listener
        else if (name === 'fetch') fetchHandler = listener
      },
      clients: { matchAll, claim: vi.fn(async () => {}) },
      registration: { scope, installing: options.installing || null, waiting: options.waiting || null },
      location: { origin: 'http://127.0.0.1:4173' },
      skipWaiting,
    },
    caches: {
      keys: async () => [...names], delete: deleteCache, match,
      open: async (name: string) => {
        if (options.openError && name.startsWith('notepadxx-pwa-lifecycle-')) {
          throw options.openError
        }
        return name.startsWith('notepadxx-pwa-lifecycle-') ? {
          match: async () => new Response(JSON.stringify(versions)),
          put: async (_url: string, response: Response) => {
            if (options.putError) throw options.putError
            versions = await response.json()
          },
        } : { match }
      },
    },
  })
  return {
    skipWaiting, match, deleteCache, matchAll,
    versions: () => versions,
    async activate() {
      let pending: Promise<void> | undefined
      activate({ waitUntil: (promise: Promise<void>) => { pending = promise } })
      await pending
    },
    async fetch(url: string) {
      let response: Promise<unknown> | undefined
      const stopped = vi.fn()
      fetchHandler({ request: new Request(url), stopImmediatePropagation: stopped, respondWith: (result: Promise<unknown>) => { response = result } })
      return { response: await response, stopped }
    },
    async message(type: string, sourceId = 'one', clientBuild: string = buildId) {
      let result: unknown
      let pending: Promise<void> | undefined
      const stopped = vi.fn()
      handler({
        data: { type, clientBuild }, source: { id: sourceId },
        ports: [{ postMessage: (data: unknown) => { result = data } }],
        waitUntil: (promise: Promise<void>) => { pending = promise },
        stopImmediatePropagation: stopped,
      })
      await pending
      return { result, stopped }
    },
  }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('waiting worker safety protocol (actual emitted source)', () => {
  it('refuses a second controlled or uncontrolled window', async () => {
    const harness = workerHarness([{ id: 'one' }, { id: 'other' }])
    expect((await harness.message('NOTEPAD_APPLY_UPDATE')).result).toMatchObject({ ok: false, error: expect.stringContaining('Close other') })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('refuses an unknown requester even when only one client exists', async () => {
    const harness = workerHarness()
    expect((await harness.message('NOTEPAD_APPLY_UPDATE', 'not-one')).result).toMatchObject({ ok: false })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('checks safety without activation, then rechecks during activation', async () => {
    const windows = [{ id: 'one' }]
    const harness = workerHarness(windows)
    expect((await harness.message('NOTEPAD_CHECK_UPDATE')).result).toEqual({ ok: true })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
    windows.push({ id: 'late-window' })
    expect((await harness.message('NOTEPAD_APPLY_UPDATE')).result).toMatchObject({ ok: false })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('activates only a sole requesting window', async () => {
    const harness = workerHarness()
    expect((await harness.message('NOTEPAD_APPLY_UPDATE')).result).toEqual({ ok: true })
    expect(harness.skipWaiting).toHaveBeenCalledOnce()
  })
  it('blocks the unguarded Workbox SKIP_WAITING message', async () => {
    const harness = workerHarness()
    const result = await harness.message('SKIP_WAITING')
    expect(result.stopped).toHaveBeenCalledOnce()
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('refuses a client without the active build protocol token', async () => {
    const harness = workerHarness()
    expect((await harness.message('NOTEPAD_APPLY_UPDATE', 'one', '')).result).toMatchObject({ ok: false, error: expect.stringContaining('Back up or download') })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('refuses a legacy active worker without lifecycle metadata', async () => {
    const harness = workerHarness(undefined, true, { versions: {} })
    expect((await harness.message('NOTEPAD_APPLY_UPDATE')).result).toMatchObject({ ok: false })
    expect(harness.skipWaiting).not.toHaveBeenCalled()
  })
  it('accepts the active predecessor token, not a fabricated waiting-build token', async () => {
    const harness = workerHarness(undefined, true, { buildId: 'notepadxx-3', versions: { current: 'notepadxx-2' } })
    expect((await harness.message('NOTEPAD_APPLY_UPDATE', 'one', 'notepadxx-3')).result).toMatchObject({ ok: false })
    expect((await harness.message('NOTEPAD_APPLY_UPDATE', 'one', 'notepadxx-2')).result).toEqual({ ok: true })
    expect(harness.skipWaiting).toHaveBeenCalledOnce()
  })
  it('serves revision-query cache keys for previous local immutable assets', async () => {
    const harness = workerHarness()
    const result = await harness.fetch('http://127.0.0.1:4173/assets/old-worker.js')
    expect(result.response).toEqual({})
    expect(result.stopped).toHaveBeenCalledOnce()
    expect(harness.match).toHaveBeenCalledWith(expect.any(Request), { ignoreSearch: true, ignoreVary: true })
  })
  it('leaves external resources and navigation to their normal handlers', async () => {
    const harness = workerHarness()
    expect((await harness.fetch('https://external.invalid/assets/worker.js')).stopped).not.toHaveBeenCalled()
    expect((await harness.fetch('http://127.0.0.1:4173/')).stopped).not.toHaveBeenCalled()
    expect(harness.match).not.toHaveBeenCalled()
  })
  it('requires every currently emitted asset, not an old readiness flag', async () => {
    const harness = workerHarness()
    expect((await harness.message('NOTEPAD_ASSETS_READY')).result).toEqual({ ok: true })
    expect(harness.match.mock.calls).toHaveLength(2)
    expect((await workerHarness([{ id: 'one' }], false).message('NOTEPAD_ASSETS_READY')).result).toEqual({ ok: false })
  })
  it('checks NOTEPAD_ASSETS_READY via a single cache.keys() call without cache.match and fails if any asset is missing', async () => {
    const scope = 'http://127.0.0.1:4173/'
    const buildId = 'notepadxx-7'
    const cacheName = `${buildId}-precache-v2-${scope}`
    const cachedRequests = [
      { url: `${scope}index.html?__WB_REVISION__=abc123` },
      { url: `${scope}assets/editor.js?__WB_REVISION__=def456` },
    ]
    const cacheKeys = vi.fn(async () => cachedRequests)
    const cacheMatch = vi.fn(async () => {
      throw new Error('cache.match should not be called when cache.keys exists')
    })

    let messageHandler: (event: unknown) => void = () => {}
    runInNewContext(pwaWorkerSource(buildId, ['index.html', 'assets/editor.js']), {
      console,
      URL,
      Response,
      self: {
        addEventListener: (name: string, listener: typeof messageHandler) => {
          if (name === 'message') messageHandler = listener
        },
        clients: { matchAll: vi.fn(async () => []), claim: vi.fn(async () => {}) },
        registration: { scope, installing: null, waiting: null },
        location: { origin: 'http://127.0.0.1:4173' },
        skipWaiting: vi.fn(async () => {}),
      },
      caches: {
        keys: async () => [cacheName],
        open: async (name: string) =>
          name.startsWith('notepadxx-pwa-lifecycle-')
            ? { match: async () => new Response(JSON.stringify({ current: buildId })) }
            : { keys: cacheKeys, match: cacheMatch },
      },
    })

    const sendReady = async () => {
      let result: unknown
      let pending: Promise<void> | undefined
      messageHandler({
        data: { type: 'NOTEPAD_ASSETS_READY', clientBuild: buildId },
        source: { id: 'one' },
        ports: [{ postMessage: (data: unknown) => { result = data } }],
        waitUntil: (promise: Promise<void>) => { pending = promise },
        stopImmediatePropagation: vi.fn(),
      })
      await pending
      return result
    }

    expect(await sendReady()).toEqual({ ok: true })
    expect(cacheKeys).toHaveBeenCalledTimes(1)
    expect(cacheMatch).not.toHaveBeenCalled()

    cachedRequests.pop()
    expect(await sendReady()).toEqual({ ok: false })
    expect(cacheKeys).toHaveBeenCalledTimes(2)
    expect(cacheMatch).not.toHaveBeenCalled()
  })
  it('records previous activated build and never retires assets during old-client takeover', async () => {
    const harness = workerHarness(undefined, true, { buildId: 'notepadxx-3', versions: { current: 'notepadxx-2', previous: 'notepadxx-1' } })
    await harness.activate()
    expect(harness.versions()).toEqual({ current: 'notepadxx-3', previous: 'notepadxx-2' })
    expect(harness.deleteCache).not.toHaveBeenCalled()
  })
  it('bounds retained builds to current/previous when the current-build requester is the sole client', async () => {
    const scope = 'http://127.0.0.1:4173/'
    const owned = [1, 2, 3].map(id => `notepadxx-${id}-precache-v2-${scope}`)
    const names = [...owned, 'unrelated-cache', 'notepadxx-1-precache-v2-http://other-scope/']
    const harness = workerHarness(undefined, true, { buildId: 'notepadxx-3', cacheNames: names, versions: { current: 'notepadxx-3', previous: 'notepadxx-2' } })
    await harness.message('NOTEPAD_ASSETS_READY', 'one', 'notepadxx-3')
    expect(harness.matchAll).toHaveBeenCalledWith({ type: 'all', includeUncontrolled: true })
    expect(harness.deleteCache.mock.calls).toEqual([[owned[0]]])
    expect(names).toContain(owned[1])
    expect(names).toContain(owned[2])
  })
  it.each([
    { label: 'another window', windows: [{ id: 'one', type: 'window' }, { id: 'two', type: 'window' }], clientBuild: 'notepadxx-3' },
    { label: 'an unknown worker', windows: [{ id: 'one', type: 'window' }, { id: 'worker', type: 'sharedworker' }], clientBuild: 'notepadxx-3' },
    { label: 'an older page adopted by a new controller', windows: [{ id: 'one', type: 'window' }], clientBuild: 'notepadxx-2' },
  ])('defers retirement with $label', async ({ windows, clientBuild }) => {
    const harness = workerHarness(windows, true, { buildId: 'notepadxx-3', versions: { current: 'notepadxx-3', previous: 'notepadxx-2' }, cacheNames: ['notepadxx-1-precache-v2-http://127.0.0.1:4173/', 'notepadxx-3-precache-v2-http://127.0.0.1:4173/'] })
    await harness.message('NOTEPAD_ASSETS_READY', 'one', clientBuild)
    expect(harness.deleteCache).not.toHaveBeenCalled()
  })
  it.each(['installing', 'waiting'] as const)('does not retire a %s replacement cache', async (state) => {
    const harness = workerHarness(undefined, true, { buildId: 'notepadxx-3', [state]: {}, versions: { current: 'notepadxx-3' }, cacheNames: ['notepadxx-3-precache-v2-http://127.0.0.1:4173/', 'notepadxx-4-precache-v2-http://127.0.0.1:4173/'] })
    await harness.message('NOTEPAD_ASSETS_READY', 'one', 'notepadxx-3')
    expect(harness.deleteCache).not.toHaveBeenCalled()
  })
  it('retires older orphan caches with zero clients but protects a future install', async () => {
    const names = [1, 2, 3, 4].map(id => `notepadxx-${id}-precache-v2-http://127.0.0.1:4173/`)
    const harness = workerHarness([], true, { buildId: 'notepadxx-3', versions: { current: 'notepadxx-2' }, cacheNames: names })
    await harness.activate()
    expect(harness.deleteCache.mock.calls).toEqual([['notepadxx-1-precache-v2-http://127.0.0.1:4173/']])
    expect(names).toContain('notepadxx-4-precache-v2-http://127.0.0.1:4173/')
  })
  it('retires failed intermediate builds after a later successful activation', async () => {
    const names = [1, 2, 3, 4, 5].map(id => `notepadxx-${id}-precache-v2-http://127.0.0.1:4173/`)
    const harness = workerHarness([], true, { buildId: 'notepadxx-5', versions: { current: 'notepadxx-2' }, cacheNames: names })
    await harness.activate()
    expect(names).toEqual(['notepadxx-2-precache-v2-http://127.0.0.1:4173/', 'notepadxx-5-precache-v2-http://127.0.0.1:4173/'])
  })
  it('stops retirement if a new unknown client appears during deletion', async () => {
    const windows = [{ id: 'one', type: 'window' }]
    const names = [1, 2, 3, 4].map(id => `notepadxx-${id}-precache-v2-http://127.0.0.1:4173/`)
    const harness = workerHarness(windows, true, { buildId: 'notepadxx-4', versions: { current: 'notepadxx-4', previous: 'notepadxx-3' }, cacheNames: names })
    harness.deleteCache.mockImplementationOnce(async () => { windows.push({ id: 'late', type: 'window' }); return true })
    await harness.message('NOTEPAD_ASSETS_READY', 'one', 'notepadxx-4')
    expect(harness.deleteCache).toHaveBeenCalledOnce()
  })
  it('does not let a superseded worker delete the active build caches', async () => {
    const harness = workerHarness(undefined, true, { buildId: 'notepadxx-2', versions: { current: 'notepadxx-3' }, cacheNames: ['notepadxx-2-precache-v2-http://127.0.0.1:4173/', 'notepadxx-3-precache-v2-http://127.0.0.1:4173/'] })
    await harness.message('NOTEPAD_ASSETS_READY', 'one', 'notepadxx-2')
    expect(harness.deleteCache).not.toHaveBeenCalled()
  })
  it('rejects activation when caches.open rejects and does not swallow the error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const openError = new Error('caches.open failure')
    const harness = workerHarness(undefined, true, { openError })
    await expect(harness.activate()).rejects.toThrow('caches.open failure')
    expect(consoleSpy).toHaveBeenCalledWith('[Oh My NotepadXX PWA] Activation error:', openError)
    consoleSpy.mockRestore()
  })
  it('rejects activation when cache.put rejects and does not swallow the error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const putError = new Error('cache.put failure')
    const harness = workerHarness(undefined, true, { putError })
    await expect(harness.activate()).rejects.toThrow('cache.put failure')
    expect(consoleSpy).toHaveBeenCalledWith('[Oh My NotepadXX PWA] Activation error:', putError)
    consoleSpy.mockRestore()
  })
  it('reports activation error to subsequent messages when activation fails', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const openError = new Error('Activation cache failure')
    const harness = workerHarness(undefined, true, { openError })
    await expect(harness.activate()).rejects.toThrow('Activation cache failure')
    const checkUpdate = await harness.message('NOTEPAD_CHECK_UPDATE')
    expect(checkUpdate.result).toEqual({
      ok: false,
      error: 'Service worker activation failed: Activation cache failure',
    })
    const assetsReady = await harness.message('NOTEPAD_ASSETS_READY')
    expect(assetsReady.result).toEqual({
      ok: false,
      error: 'Service worker activation failed: Activation cache failure',
    })
    consoleSpy.mockRestore()
  })
})

describe('registration, persistence and activation boundary', () => {
  it('registers once across concurrent StrictMode subscriptions', async () => {
    const result = {} as ServiceWorkerRegistration
    const register = vi.fn(async () => result)
    const container = { register } as unknown as ServiceWorkerContainer
    expect(await Promise.all([registerPWA(container, '/sw.js'), registerPWA(container, '/sw.js')])).toEqual([result, result])
    expect(register).toHaveBeenCalledOnce()
    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/', updateViaCache: 'none' })
  })
  it('allows retry after registration rejects', async () => {
    const register = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue({})
    const container = { register } as unknown as ServiceWorkerContainer
    await expect(registerPWA(container, '/sw.js')).rejects.toThrow('network')
    await expect(registerPWA(container, '/sw.js')).resolves.toEqual({})
    expect(register).toHaveBeenCalledTimes(2)
  })
  it('does not activate before the latest persistence promise settles', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw } = makeWorker()
    let persisted = false
    let finish: () => void = () => {}
    const beforeUpdate = vi.fn(() => new Promise<void>(resolve => { finish = () => { persisted = true; resolve() } }))
    const activate = vi.fn(async () => { expect(persisted).toBe(true) })
    const pending = applyPersistedUpdate({ worker: sw, getWaiting: () => sw, beforeUpdate, activate, signal: new AbortController().signal })
    await vi.waitFor(() => expect(beforeUpdate).toHaveBeenCalledOnce())
    expect(activate).not.toHaveBeenCalled()
    finish()
    await pending
    expect(activate).toHaveBeenCalledOnce()
  })
  it('keeps a failed persistence barrier from activating, and permits a retry', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw } = makeWorker()
    const beforeUpdate = vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(undefined)
    const activate = vi.fn(async () => {})
    const options = { worker: sw, getWaiting: () => sw, beforeUpdate, activate, signal: new AbortController().signal }
    await expect(applyPersistedUpdate(options)).rejects.toThrow('quota')
    expect(activate).not.toHaveBeenCalled()
    await applyPersistedUpdate(options)
    expect(activate).toHaveBeenCalledOnce()
  })
  it('does not lock/persist when the worker refuses multiple windows', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw } = makeWorker({ ok: false, error: 'Close other windows' })
    const beforeUpdate = vi.fn()
    const activate = vi.fn()
    await expect(applyPersistedUpdate({ worker: sw, getWaiting: () => sw, beforeUpdate, activate, signal: new AbortController().signal })).rejects.toThrow('Close other')
    expect(beforeUpdate).not.toHaveBeenCalled()
    expect(activate).not.toHaveBeenCalled()
  })
  it('refuses a worker replaced during persistence', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw } = makeWorker()
    const activate = vi.fn()
    await expect(applyPersistedUpdate({ worker: sw, getWaiting: () => null, beforeUpdate: async () => {}, activate, signal: new AbortController().signal })).rejects.toThrow('waiting update changed')
    expect(activate).not.toHaveBeenCalled()
  })
  it('times out missing replies without hanging a user update', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    vi.useFakeTimers()
    const { worker, sw } = makeWorker()
    worker.postMessage.mockImplementation(() => {})
    const expectation = expect(askWorker(sw, 'NOTEPAD_CHECK_UPDATE', 20)).rejects.toThrow('did not respond')
    await vi.advanceTimersByTimeAsync(20)
    await expectation
  })
  it('cleans up activation listeners and accepts only the expected active controller', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { worker, sw } = makeWorker()
    const container = Object.assign(new EventTarget(), { controller: null as ServiceWorker | null })
    const remove = vi.spyOn(container, 'removeEventListener')
    const pending = activateWaitingWorker(container as unknown as ServiceWorkerContainer, sw, new AbortController().signal)
    let complete = false
    void pending.then(() => { complete = true })
    container.controller = makeWorker().sw
    container.dispatchEvent(new Event('controllerchange'))
    await Promise.resolve()
    expect(complete).toBe(false)
    worker.state = 'activated'
    container.controller = sw
    container.dispatchEvent(new Event('controllerchange'))
    await pending
    expect(remove).toHaveBeenCalledWith('controllerchange', expect.any(Function))
  })
  it('rejects activation timeout and removes listeners', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    vi.useFakeTimers()
    const { sw } = makeWorker()
    const container = Object.assign(new EventTarget(), { controller: null })
    const remove = vi.spyOn(container, 'removeEventListener')
    const expectation = expect(activateWaitingWorker(container as unknown as ServiceWorkerContainer, sw, new AbortController().signal, 20)).rejects.toThrow('activation timed out')
    await vi.advanceTimersByTimeAsync(20)
    await expectation
    expect(remove).toHaveBeenCalledOnce()
  })
  it('does not activate an already-aborted lifecycle', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw, worker } = makeWorker()
    const abort = new AbortController()
    abort.abort()
    await expect(activateWaitingWorker(new EventTarget() as ServiceWorkerContainer, sw, abort.signal)).rejects.toThrow('cancelled')
    expect(worker.postMessage).not.toHaveBeenCalled()
  })
  it('rejects a replaced/redundant worker without reloading', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { worker, sw } = makeWorker()
    const container = new EventTarget() as ServiceWorkerContainer
    const pending = activateWaitingWorker(container, sw, new AbortController().signal)
    worker.state = 'redundant'
    worker.dispatchEvent(new Event('statechange'))
    await expect(pending).rejects.toThrow('replaced or failed')
  })
  it('cancels after persistence if the application lifecycle ends', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { sw } = makeWorker()
    const abort = new AbortController()
    const activate = vi.fn()
    await expect(applyPersistedUpdate({
      worker: sw, getWaiting: () => sw, beforeUpdate: async () => { abort.abort() }, activate, signal: abort.signal,
    })).rejects.toThrow('waiting update changed')
    expect(activate).not.toHaveBeenCalled()
  })
  it('rejects synchronous messaging failures without leaking an unhandled promise', async () => {
    vi.stubGlobal('MessageChannel', TestChannel)
    const { worker, sw } = makeWorker()
    worker.postMessage.mockImplementation(() => { throw new Error('worker gone') })
    await expect(askWorker(sw, 'NOTEPAD_CHECK_UPDATE')).rejects.toThrow('worker gone')
  })
})
