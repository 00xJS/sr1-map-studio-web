// Saving the mission that is open: a moment after each change, and when it is left. A change stays noted here until the
// browser has kept it, so nothing is lost when a save is refused or the mission was deleted in another tab: the note on
// the page says which, and what to do (as editor/SaveNotice.tsx does for maps).
import { useEffect } from 'react'
import { create } from 'zustand'
import { STORAGE_FULL } from '../lib/db'
import { downloadBlob } from '../lib/exporter'
import type { Mission } from '../lib/mission/model'
import { getMission, MissionDeleted, saveMission } from '../lib/mission/store'
import { DELETED, keepInBin, putBackById } from '../lib/myWork'
import { toast, useBusy } from '../ui'

/** Missions with changes that aren't on disk yet, as they are now. */
const unsaved = new Map<string, Mission>()
/** The missions open in this tab. */
const open = new Set<string>()
/** Why a mission can't be saved: the browser refused it, or it is in Recently deleted. */
const useProblems = create<Record<string, 'failed' | 'deleted' | undefined>>(() => ({}))
const problem = (id: string) => useProblems.getState()[id]

export const unsavedMission = (id: string) => unsaved.get(id)
export const missionChanged = (m: Mission) => { unsaved.set(m.id, m) }

const RETRY_MS = 15_000
let retry: ReturnType<typeof setTimeout> | undefined

/** Saves a mission as it is now; false when it couldn't be, and then the page says why. */
export async function saveMissionNow(id: string): Promise<boolean> {
  const m = unsaved.get(id)
  try {
    if (m) await saveMission(m)
    // (Changed again meanwhile: that is still to be saved.)
    if (m && unsaved.get(id) === m) unsaved.delete(id)
    useProblems.setState({ [id]: undefined })
    return true
  } catch (e) {
    useProblems.setState({ [id]: e instanceof MissionDeleted ? 'deleted' : 'failed' })
    again()
    return false
  }
}
/** Room may be made meanwhile: what the browser refused is tried again by itself. */
function again() {
  clearTimeout(retry)
  retry = setTimeout(() => { for (const id of [...unsaved.keys()]) if (!open.has(id)) void settle(id); else if (problem(id) === 'failed') void saveMissionNow(id) }, RETRY_MS)
}

/** Keeps the last changes somewhere as the mission is left: saved, or with the mission in Recently deleted. */
async function settle(id: string): Promise<'saved' | 'kept' | 'failed'> {
  const m = unsaved.get(id)
  if (!m || (problem(id) !== 'deleted' && (await saveMissionNow(id)))) return 'saved'
  if (problem(id) !== 'deleted') return 'failed'
  try {
    if (!(await keepInBin(m))) return (await saveMissionNow(id)) ? 'saved' : 'failed'
    if (unsaved.get(id) === m) unsaved.delete(id)
    return 'kept'
  } catch { again(); return 'failed' }
}

export async function leaveMission(id: string) {
  open.delete(id)
  const m = unsaved.get(id)
  if (!m) return
  const how = await settle(id)
  if (how === 'kept') toast('This mission is in Recently deleted. Your last changes are kept with it, for when you put it back.', 'info', 12000)
  if (how === 'failed') toast(`Your last changes to “${m.name || 'Untitled'}” aren't saved: the browser refused, and its storage may be full. Keep this tab open: it goes on trying. Open the mission again to download a backup.`, 'bad', 12000)
}

/** Takes the mission out of Recently deleted, with what was changed here. */
export async function putMissionBack(m: Mission) {
  await putBackById('mission', m.id)
  // Deleted for good meanwhile: what is on screen is all there is.
  if (!unsaved.has(m.id) && !(await getMission(m.id))) unsaved.set(m.id, m)
  if (await saveMissionNow(m.id)) toast('The mission is back on My work, and saved.', 'ok')
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => { for (const id of unsaved.keys()) void settle(id) })
  // Saving takes a moment the page may not get, so with something wrong it asks before it goes.
  window.addEventListener('beforeunload', (e) => { for (const id of unsaved.keys()) { if (problem(id)) e.preventDefault(); void settle(id) } })
  if (typeof BroadcastChannel === 'function') {
    // Deleted, or put back, on My work (lib/myWork.ts), in this tab or another.
    const c = new BroadcastChannel('sr1ms.saved')
    ;(c as { unref?: () => void }).unref?.() // Node (the tests) would wait for it
    c.onmessage = (e: MessageEvent<{ id: string; at: string }>) => {
      const id = e.data?.id
      if (e.data?.at !== DELETED) { if (problem(id) === 'deleted') void saveMissionNow(id) }
      else if (open.has(id)) useProblems.setState({ [id]: 'deleted' })
      else if (unsaved.has(id)) void settle(id)
    }
  }
}

/** Saves the open mission `m` a moment after each change (missionChanged), and as it is left. */
export function useMissionSaves(id: string, m: Mission | null | undefined) {
  useEffect(() => {
    open.add(id)
    if (!unsaved.has(id)) useProblems.setState({ [id]: undefined })
    return () => { void leaveMission(id) }
  }, [id])
  useEffect(() => {
    if (!unsaved.has(id)) return
    const t = setTimeout(() => void saveMissionNow(id), 500)
    return () => clearTimeout(t)
  }, [id, m])
}

export function MissionNotice({ mission }: { mission: Mission }) {
  const why = useProblems((s) => s[mission.id])
  const [run, busy] = useBusy()
  if (!why) return null
  const backup = () => downloadBlob(new Blob([JSON.stringify(mission, null, 1)], { type: 'application/json' }), `${mission.name.replace(/[^\w -]+/g, '').trim() || 'mission'}.sr1mission.json`)
  return (
    <div className="save-notice" role="alert">
      {why === 'failed' ? <>
        <span className="grow"><b>Your changes aren't being saved.</b> {STORAGE_FULL}</span>
        <button className="sm" disabled={busy} onClick={() => run(async () => { if (await saveMissionNow(mission.id)) toast('Saved in this browser', 'ok', 1800) })}>Try again</button>
        <button className="sm primary" onClick={backup}>Download a backup</button>
      </> : <>
        <span className="grow"><b>This mission is in Recently deleted.</b> Nothing here is saved until you put it back.</span>
        <button className="sm primary" disabled={busy} onClick={() => run(() => putMissionBack(mission))}>Put it back</button>
      </>}
    </div>
  )
}
