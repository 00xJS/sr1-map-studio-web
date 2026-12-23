// Missions saved on this device (one list in the "meta" store: they're a few kilobytes each). Deleting one moves it to
// Recently deleted (lib/myWork.ts).
import { db } from '../db'
import { isMission, MISSIONS } from '../myWork'
import { readMission, type Mission } from './model'

export async function listMissions(): Promise<Mission[]> {
  const raw = (await db.getMeta<unknown[]>(MISSIONS)) ?? []
  return raw.flatMap((m) => { try { return [readMission(m)] } catch { return [] } }).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}
export const getMission = async (id: string) => (await listMissions()).find((m) => m.id === id)

/** Saves a mission, and keeps what can't be read (saved by a newer version) as it is. Not one in Recently deleted, which only comes back when the player puts it back. */
export const saveMission = (m: Mission) => db.updateMeta<unknown[]>(MISSIONS, (all = [], binned) => {
  const others = all.filter((o) => !isMission(o, m.id))
  if (binned && others.length === all.length) throw new Error('This mission is in Recently deleted, so changes to it aren\'t saved. Put it back on My work first.')
  return [m, ...others]
}, { kind: 'mission', id: m.id })
