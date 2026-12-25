import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { activateWaitingWorker, applyPersistedUpdate, askWorker, registerPWA } from '../lib/pwa-lifecycle'
import {
  APP_VERSION,
  checkRemoteVersion,
  isNewerVersion,
  type UpdateCheckResult,
  type UpdateCheckStatus,
} from '../lib/update-checker'

export { APP_VERSION, checkRemoteVersion, isNewerVersion }
export type { UpdateCheckResult, UpdateCheckStatus }

export interface BeforeInstallPromptEvent extends Event {
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
  prompt(): Promise<void>
}

export function isAppInstalled(): boolean {
  if (typeof window === 'undefined') return false
  return (
    (typeof window.matchMedia === 'function' && (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: window-controls-overlay)').matches
    )) ||
    (typeof navigator !== 'undefined' && (navigator as unknown as { standalone?: boolean }).standalone === true) ||
    (typeof document !== 'undefined' && document.referrer.includes('android-app://'))
  )
}

let capturedPrompt: BeforeInstallPromptEvent | null = null
const promptListeners = new Set<(prompt: BeforeInstallPromptEvent | null) => void>()

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    capturedPrompt = event as BeforeInstallPromptEvent
    promptListeners.forEach((listener) => listener(capturedPrompt))
  })

  window.addEventListener('appinstalled', () => {
    capturedPrompt = null
    promptListeners.forEach((listener) => listener(null))
  })
}

interface PWAOptions {
  beforeUpdate: () => Promise<void>
  onUpdateError: (error: unknown) => void
  checkTimeoutMs?: number
}

export function usePWA(options: PWAOptions): {
  offlineReady: boolean;
  updateAvailable: boolean;
  applyingUpdate: boolean;
  applyUpdate: () => Promise<void>;
  isInstalled: boolean;
  canInstall: boolean;
  installApp: () => Promise<void>;
  checkForUpdates: () => Promise<UpdateCheckResult>;
  isCheckingUpdate: boolean;
  updateStatus: UpdateCheckStatus;
  updateCheckResult: UpdateCheckResult | null;
} {
  const callbacks = useRef(options)
  useLayoutEffect(() => { callbacks.current = options }, [options])
  const registration = useRef<ServiceWorkerRegistration | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const applying = useRef(false)
  const [offlineReady, setOfflineReady] = useState(false)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [applyingUpdate, setApplyingUpdate] = useState(false)
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false)
  const [updateStatus, setUpdateStatus] = useState<UpdateCheckStatus>('idle')
  const [updateCheckResult, setUpdateCheckResult] = useState<UpdateCheckResult | null>(null)
  const checkingRef = useRef(false)

  const [isInstalled, setIsInstalled] = useState(() => isAppInstalled())
  const [canInstall, setCanInstall] = useState(() => !isAppInstalled() && !!capturedPrompt)
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(capturedPrompt)

  const reportError = useCallback((error: unknown) => {
    // Error presentation must not turn an event-handler failure into an unhandled rejection.
    try { callbacks.current.onUpdateError(error) } catch (callbackError) { console.error(callbackError) }
  }, [])

  const installApp = useCallback(async () => {
    if (isAppInstalled() || isInstalled) {
      toast.success('Oh My NotepadXX is already installed', {
        id: 'notepadxx-already-installed',
        description: 'Running as a standalone PWA application with offline capabilities.',
        duration: 4000,
      })
      return
    }

    const prompt = deferredPromptRef.current || capturedPrompt
    if (prompt) {
      // Consume the prompt reference immediately so it cannot be invoked more than once
      deferredPromptRef.current = null
      capturedPrompt = null
      setCanInstall(false)
      promptListeners.forEach((listener) => listener(null))

      try {
        await prompt.prompt()
        const result = await prompt.userChoice
        if (result.outcome === 'accepted') {
          toast.success('Oh My NotepadXX installed successfully!', {
            id: 'notepadxx-install-success',
            description: 'You can now launch it directly from your desktop or home screen.',
            duration: 5000,
          })
          setIsInstalled(true)
          toast.dismiss('notepadxx-install')
        } else {
          toast.info('App installation was postponed', {
            id: 'notepadxx-install-dismissed',
            description: 'You can install it at any time from Help > Download App or your browser address bar.',
            duration: 4000,
          })
        }
      } catch (error) {
        toast.error('Unable to prompt for app installation', {
          id: 'notepadxx-install-error',
          description: error instanceof Error ? error.message : String(error),
        })
      }
    } else {
      // Fallback instructions for unsupported/already-prompted browsers
      const isIOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent)
      const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent)

      if (isIOS) {
        toast('Install Oh My NotepadXX', {
          id: 'notepadxx-install-guide',
          description: 'Tap the Share icon in Safari and select "Add to Home Screen".',
          duration: 8000,
        })
      } else if (isMac) {
        toast('Install Oh My NotepadXX', {
          id: 'notepadxx-install-guide',
          description: 'In Safari: File > "Add to Dock...". In Chrome/Edge: Click the install icon (⊕) in the URL bar.',
          duration: 8000,
        })
      } else {
        toast('Install Oh My NotepadXX', {
          id: 'notepadxx-install-guide',
          description: 'In Chrome/Edge/Brave: Click the install icon (⊕) in the address bar or Menu > "Install Oh My NotepadXX".',
          duration: 8000,
        })
      }
    }
  }, [isInstalled])

  // PWA installation & standalone listener effect
  useEffect(() => {
    if (typeof window === 'undefined') return

    const updatePrompt = (prompt: BeforeInstallPromptEvent | null) => {
      deferredPromptRef.current = prompt
      const installed = isAppInstalled()
      setIsInstalled(installed)
      setCanInstall(!installed && !!prompt)

      if (!installed && prompt) {
        toast('Install Oh My NotepadXX', {
          id: 'notepadxx-install',
          description: 'Add Oh My NotepadXX to your home screen for quick access',
          action: {
            label: 'Install',
            onClick: (e) => {
              e?.preventDefault?.()
              void installApp()
            },
          },
          duration: 10000,
        })
      }
    }

    promptListeners.add(updatePrompt)

    const mql = typeof window.matchMedia === 'function' ? window.matchMedia('(display-mode: standalone)') : null
    const handleMql = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true)
        setCanInstall(false)
        deferredPromptRef.current = null
      }
    }
    if (mql) {
      if (mql.addEventListener) mql.addEventListener('change', handleMql)
      else if ('addListener' in mql) (mql as unknown as { addListener: (cb: (e: MediaQueryListEvent) => void) => void }).addListener(handleMql)
    }

    const handleAppInstalled = () => {
      setIsInstalled(true)
      setCanInstall(false)
      deferredPromptRef.current = null
      toast.dismiss('notepadxx-install')
    }
    window.addEventListener('appinstalled', handleAppInstalled)

    // If prompt was already captured prior to mount and not installed, notify once
    if (capturedPrompt && !isAppInstalled()) {
      toast('Install Oh My NotepadXX', {
        id: 'notepadxx-install',
        description: 'Add Oh My NotepadXX to your home screen for quick access',
        action: {
          label: 'Install',
          onClick: (e) => {
            e?.preventDefault?.()
            void installApp()
          },
        },
        duration: 10000,
      })
    }

    return () => {
      promptListeners.delete(updatePrompt)
      if (mql) {
        if (mql.removeEventListener) mql.removeEventListener('change', handleMql)
        else if ('removeListener' in mql) (mql as unknown as { removeListener: (cb: (e: MediaQueryListEvent) => void) => void }).removeListener(handleMql)
      }
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [installApp])

  const applyUpdate = useCallback(async () => {
    if (applying.current) return
    let current = registration.current
    if (!current && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        current = (await navigator.serviceWorker.getRegistration()) || null
        if (current) registration.current = current
      } catch {
        // ignore
      }
    }
    const worker = current?.waiting
    if (!lifecycle.current || lifecycle.current.signal.aborted) {
      lifecycle.current = new AbortController()
    }
    const signal = lifecycle.current.signal

    applying.current = true
    setApplyingUpdate(true)
    toast.loading('Updating Oh My NotepadXX...', {
      id: 'notepadxx-applying-update',
      description: 'Saving workspace and activating new version...',
    })

    try {
      if (worker) {
        await applyPersistedUpdate({
          worker,
          getWaiting: () => current?.waiting ?? null,
          beforeUpdate: () => callbacks.current.beforeUpdate(),
          activate: () => activateWaitingWorker(navigator.serviceWorker, worker, signal),
          signal,
        })
      } else {
        await callbacks.current.beforeUpdate()
      }
      toast.success('Update installed', {
        id: 'notepadxx-applying-update',
        description: 'Reloading to complete update...',
      })
      if (!signal.aborted) window.location.reload()
    } catch (error) {
      toast.error('Update postponed', {
        id: 'notepadxx-applying-update',
        description: error instanceof Error ? error.message : String(error),
      })
      reportError(error)
      if (!signal.aborted) setUpdateAvailable(!!current?.waiting)
    } finally {
      applying.current = false
      if (!signal.aborted) setApplyingUpdate(false)
    }
  }, [reportError])

  const checkForUpdates = useCallback(async (): Promise<UpdateCheckResult> => {
    if (checkingRef.current) {
      return {
        status: 'up-to-date',
        message: 'Update check already in progress.',
      }
    }

    // Step 2: Check internet connectivity
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'You are currently offline. Update check requires an internet connection.'
      toast.info('You are currently offline', {
        id: 'notepadxx-check-update',
        description: 'Connect to the internet to check for updates.',
        duration: 5000,
      })
      const offlineResult: UpdateCheckResult = {
        status: 'offline',
        message: msg,
      }
      setUpdateStatus('offline')
      setUpdateCheckResult(offlineResult)
      return offlineResult
    }

    checkingRef.current = true
    setIsCheckingUpdate(true)
    setUpdateStatus('checking')

    try {
      let reg = registration.current
      if (!reg && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        try {
          reg = (await navigator.serviceWorker.getRegistration()) || null
          if (reg) registration.current = reg
        } catch {
          // ignore
        }
      }

      let checkError: Error | null = null

      // Step 3: Contact the service worker update source if available
      if (reg) {
        try {
          await reg.update()
          const installingWorker = reg.installing
          if (installingWorker) {
            await new Promise<void>((resolve) => {
              const onStateChange = () => {
                if (installingWorker.state === 'installed' || installingWorker.state === 'redundant') {
                  installingWorker.removeEventListener('statechange', onStateChange)
                  resolve()
                }
              }
              installingWorker.addEventListener('statechange', onStateChange)
              setTimeout(() => {
                installingWorker.removeEventListener('statechange', onStateChange)
                resolve()
              }, 7000)
            })
          }
        } catch (err) {
          checkError = err instanceof Error ? err : new Error(String(err))
          console.debug('ServiceWorker update check failed:', err)
        }
      }

      // Step 4: Compare versions using checkRemoteVersion with timeout
      const remoteResult = await checkRemoteVersion({
        baseUrl: import.meta.env.BASE_URL,
        timeoutMs: callbacks.current.checkTimeoutMs ?? 7000,
        currentVersion: APP_VERSION,
      })

      const hasWaitingWorker = !!reg?.waiting
      const hasNewRemoteVersion = remoteResult.status === 'update-available'
      const isUpdateAvailable = hasWaitingWorker || hasNewRemoteVersion

      // Dev mode handling: if in dev mode and update check returned error because SW or dev server endpoint is absent
      if (!isUpdateAvailable && remoteResult.status === 'error' && import.meta.env.DEV && import.meta.env.MODE !== 'test') {
        const devMsg = `Running in development mode (v${APP_VERSION}). Service Worker update checks are inactive in dev.`
        toast.info('Development Mode', {
          id: 'notepadxx-check-update',
          description: devMsg,
          duration: 4000,
        })
        const devResult: UpdateCheckResult = {
          status: 'up-to-date',
          message: devMsg,
          version: APP_VERSION,
        }
        setUpdateStatus('up-to-date')
        setUpdateCheckResult(devResult)
        return devResult
      }

      // If remote check failed with error
      if (!isUpdateAvailable && remoteResult.status === 'error') {
        const errorMsg =
          remoteResult.message ||
          checkError?.message ||
          'Unable to check for updates. Could not contact the update server.'
        toast.error('Unable to check for updates', {
          id: 'notepadxx-check-update',
          description: errorMsg,
          duration: 5000,
        })
        setUpdateStatus('error')
        setUpdateCheckResult(remoteResult)
        return remoteResult
      }

      // Step 5: Display results
      if (isUpdateAvailable) {
        setUpdateAvailable(true)
        setUpdateStatus('update-available')
        const remoteVersion = remoteResult.version
        const versionLabel = remoteVersion ? `v${remoteVersion}` : ''
        const desc = versionLabel
          ? `A newer version (${versionLabel}) of Oh My NotepadXX is available.`
          : 'A newer version of Oh My NotepadXX is available.'

        const updateAvailResult: UpdateCheckResult = {
          status: 'update-available',
          message: desc,
          version: remoteVersion,
          releaseDate: remoteResult.releaseDate,
          notes: remoteResult.notes,
          commitHash: remoteResult.commitHash,
        }
        setUpdateCheckResult(updateAvailResult)

        toast('App Update Available', {
          id: 'notepadxx-update',
          description: `${desc} Update when ready. Your current workspace will be persisted first.`,
          duration: Infinity,
          action: {
            label: 'Update Now',
            onClick: (event) => {
              event?.preventDefault?.()
              void applyUpdate()
            },
          },
        })

        return updateAvailResult
      }

      // Up to date
      setUpdateStatus('up-to-date')
      const upToDateMsg = `Oh My NotepadXX is up to date (v${APP_VERSION}).`
      const upToDateResult: UpdateCheckResult = {
        status: 'up-to-date',
        message: upToDateMsg,
        version: APP_VERSION,
        releaseDate: remoteResult.releaseDate,
        commitHash: remoteResult.commitHash,
      }
      setUpdateCheckResult(upToDateResult)

      toast.success('Application Up to Date', {
        id: 'notepadxx-check-update',
        description: upToDateMsg,
        duration: 4000,
      })
      return upToDateResult
    } catch (unexpectedError) {
      const msg = unexpectedError instanceof Error ? unexpectedError.message : String(unexpectedError)
      const errorResult: UpdateCheckResult = {
        status: 'error',
        message: `Unable to check for updates: ${msg}`,
        error: msg,
      }
      setUpdateStatus('error')
      setUpdateCheckResult(errorResult)
      toast.error('Unable to check for updates', {
        id: 'notepadxx-check-update',
        description: msg,
        duration: 5000,
      })
      return errorResult
    } finally {
      checkingRef.current = false
      setIsCheckingUpdate(false)
    }
  }, [applyUpdate])

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const abort = new AbortController()
    lifecycle.current = abort
    const container = navigator.serviceWorker
    const listeners: Array<() => void> = []
    const watched = new Set<ServiceWorker>()
    let announced: ServiceWorker | null = null
    let readinessGeneration = 0
    const updateToast = 'notepadxx-update'
    const listen = (target: EventTarget, name: string, handler: EventListener) => {
      target.addEventListener(name, handler)
      listeners.push(() => target.removeEventListener(name, handler))
    }
    const inspect = () => {
      if (abort.signal.aborted) return
      const current = registration.current
      const waiting = current?.waiting
      setUpdateAvailable(!!waiting)
      if (waiting) {
        setUpdateStatus('update-available')
      }
      if (waiting && waiting !== announced) {
        announced = waiting
        toast('App Update Available', {
          id: updateToast,
          description: 'Update when ready. Your current workspace will be persisted first. Close other app windows before updating.',
          duration: Infinity,
          action: { label: 'Update', onClick: event => {
            // Sonner otherwise dismisses the only retry action on every click.
            event.preventDefault()
            void applyUpdate()
          } },
        })
      } else if (!waiting) {
        announced = null
        toast.dismiss(updateToast)
      }
      const active = current?.active
      const generation = ++readinessGeneration
      if (!active || active.state !== 'activated' || container.controller !== active) {
        setOfflineReady(false)
      } else {
        void askWorker(active, 'NOTEPAD_ASSETS_READY').then(() => {
          if (!abort.signal.aborted && generation === readinessGeneration && container.controller === active) setOfflineReady(true)
        }, () => {
          if (!abort.signal.aborted && generation === readinessGeneration) setOfflineReady(false)
        })
      }
      const installing = current?.installing
      if (installing && !watched.has(installing)) {
        watched.add(installing)
        listen(installing, 'statechange', inspect)
      }
      if (active && !watched.has(active)) {
        watched.add(active)
        listen(active, 'statechange', inspect)
      }
    }
    const check = () => {
      inspect()
      if (registration.current && navigator.onLine) {
        void registration.current.update().catch(error => {
          // In offline or preview environments, opportunistic background update
          // checks can fail if the network, server, or script fetch is unreachable.
          // In an offline-first app, background checks must never display disruptive
          // error notifications on cold load or connection state changes.
          console.debug('Service worker background update check skipped or failed:', error)
        })
      }
    }
    listen(container, 'controllerchange', inspect) // First control/external updates never reload.
    listen(window, 'online', check)
    listen(document, 'visibilitychange', () => { if (document.visibilityState === 'visible') check() })
    const register = () => {
      void registerPWA(container, `${import.meta.env.BASE_URL}sw.js`).then(current => {
        if (abort.signal.aborted) return
        registration.current = current
        toast.dismiss('notepadxx-registration-error')
        listen(current, 'updatefound', inspect)
        check() // Includes an already-waiting update on cold startup.
      }, error => {
        if (abort.signal.aborted) return
        toast.error('Offline installation failed', {
          id: 'notepadxx-registration-error',
          description: `Keep editing; retry when the server or connection is available. ${error instanceof Error ? error.message : String(error)}`,
          action: { label: 'Retry', onClick: event => { event.preventDefault(); register() } },
        })
      })
    }
    register()
    return () => {
      abort.abort()
      for (const remove of listeners) remove()
      registration.current = null
      toast.dismiss(updateToast)
      toast.dismiss('notepadxx-registration-error')
      toast.dismiss('notepadxx-check-error')
    }
  }, [applyUpdate])

  return {
    offlineReady,
    updateAvailable,
    applyingUpdate,
    applyUpdate,
    isInstalled,
    canInstall,
    installApp,
    checkForUpdates,
    isCheckingUpdate,
    updateStatus,
    updateCheckResult,
  }
}
