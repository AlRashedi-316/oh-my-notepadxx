import { PWA_MESSAGES } from './pwa-worker-source'
export { pwaWorkerSource } from './pwa-worker-source'

const registrations = new WeakMap<ServiceWorkerContainer, Promise<ServiceWorkerRegistration>>()

/** One native registration even when React StrictMode replays the effect. */
export function registerPWA(container: ServiceWorkerContainer, url: string): Promise<ServiceWorkerRegistration> {
  const existing = registrations.get(container)
  if (existing) return existing
  const pending = container.register(url, { scope: import.meta.env.BASE_URL, updateViaCache: 'none' })
  registrations.set(container, pending)
  void pending.catch(() => { if (registrations.get(container) === pending) registrations.delete(container) })
  return pending
}

export function askWorker(worker: ServiceWorker, type: string, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel()
    const finish = (error?: Error) => {
      clearTimeout(timer)
      channel.port1.close()
      channel.port2.close()
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => finish(new Error('The service worker did not respond. Keep editing and retry the update.')), timeoutMs)
    channel.port1.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (typeof data !== 'object' || data === null || !('ok' in data) || data.ok !== true) {
        const message = typeof data === 'object' && data !== null && 'error' in data && typeof data.error === 'string'
          ? data.error : 'Application assets or update safety could not be verified.'
        finish(new Error(message))
      } else finish()
    }
    try {
      worker.postMessage({ type, clientBuild: import.meta.env.VITE_PWA_BUILD_ID }, [channel.port2])
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

/** Subscribe before sending activation, and only accept the exact waiting worker. */
export function activateWaitingWorker(
  container: ServiceWorkerContainer,
  worker: ServiceWorker,
  signal: AbortSignal,
  timeoutMs = 15000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let activated = false
    let acknowledged = false
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      container.removeEventListener('controllerchange', changed)
      worker.removeEventListener('statechange', changed)
      signal.removeEventListener('abort', aborted)
      if (error) reject(error)
      else resolve()
    }
    const changed = () => {
      if (container.controller === worker && worker.state === 'activated') activated = true
      else if (worker.state === 'redundant') {
        finish(new Error('The update was replaced or failed. Retry when a new update is ready.'))
        return
      }
      if (activated && acknowledged) finish()
    }
    const aborted = () => finish(new Error('Update cancelled because the application closed.'))
    const timer = setTimeout(() => finish(new Error('Update activation timed out. Your workspace was persisted; retry or reload manually.')), timeoutMs)
    container.addEventListener('controllerchange', changed)
    worker.addEventListener('statechange', changed)
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) {
      aborted()
      return
    }
    void askWorker(worker, PWA_MESSAGES.apply).then(() => {
      acknowledged = true
      changed()
    }, error => finish(error instanceof Error ? error : new Error(String(error))))
  })
}

export async function applyPersistedUpdate(options: {
  worker: ServiceWorker;
  getWaiting: () => ServiceWorker | null;
  beforeUpdate: () => Promise<void>;
  activate: () => Promise<void>;
  signal: AbortSignal;
}) {
  await askWorker(options.worker, PWA_MESSAGES.check)
  if (options.signal.aborted) throw new Error('Update cancelled.')
  await options.beforeUpdate()
  if (options.signal.aborted || options.getWaiting() !== options.worker) {
    throw new Error('The waiting update changed. Your workspace was persisted; retry the latest update.')
  }
  // The worker repeats its client census immediately before skipWaiting.
  await options.activate()
}
