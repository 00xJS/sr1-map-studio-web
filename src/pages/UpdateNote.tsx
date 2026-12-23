// "There's a new version", when the player has asked to be told at start (Settings).
import { useEffect } from 'react'
import { toast } from '../ui'
import { checkForUpdate, checksAtStart, useUpdate } from '../lib/updates'

export function UpdateNote() {
  useEffect(() => {
    if (!checksAtStart()) return
    const off = useUpdate.subscribe(({ status }) => {
      if (status?.state === 'checking') return
      off()
      if (status?.state === 'available') toast(`Version ${status.latest} is out. Get it in Settings.`, 'info', 12000)
    })
    void checkForUpdate().catch(() => {})
    return off
  }, [])
  return null
}
