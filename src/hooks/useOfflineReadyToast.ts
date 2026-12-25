import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

export function useOfflineReadyToast(offlineReady: boolean): void {
  const shown = useRef(false)
  useEffect(() => {
    if (!offlineReady || shown.current) return
    shown.current = true
    toast.success('Oh My NotepadXX application assets are ready offline', {
      id: 'notepadxx-offline-ready',
      description: 'Note recovery still depends on browser storage. Download or back up important notes.',
      duration: 5000,
    })
  }, [offlineReady])
}
