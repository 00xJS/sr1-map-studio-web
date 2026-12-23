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

/** The mission is in Recently deleted, so it isn't saved: it only comes back when the player puts it back. */
export class MissionDeleted extends Error { constructor() { super("This mission is in Recently deleted, so changes to it aren't saved until you put it back.") } }

/** Saves a mission, and keeps what can't be read (saved by a newer version) as it is. Throws MissionDeleted for one in Recently deleted. */
export const saveMission = (m: Mission) => db.updateMeta<unknown[]>(MISSIONS, (all = [], binned) => {
  const others = all.filter((o) => !isMission(o, m.id))
  if (binned && others.length === all.length) throw new MissionDeleted()
  return [m, ...others]
}, { kind: 'mission', id: m.id })
