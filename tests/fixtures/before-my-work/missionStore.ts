// src/lib/mission/store.ts exactly as it was at ce51e42 (see db.ts here).
// Missions saved on this device (one list in the "meta" store: they're a few kilobytes each).
import { db } from './db'
import { readMission, type Mission } from '../../../src/lib/mission/model'

const KEY = 'missions'

export async function listMissions(): Promise<Mission[]> {
  const raw = (await db.getMeta<unknown[]>(KEY)) ?? []
  return raw.flatMap((m) => { try { return [readMission(m)] } catch { return [] } }).sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}
export const getMission = async (id: string) => (await listMissions()).find((m) => m.id === id)

// What can't be read (saved by a newer version) is kept as it is. One write at a time: two quick saves would each
// start from the same list.
let last: Promise<unknown> = Promise.resolve()
const unread = (raw: unknown[]) => raw.filter((m) => { try { readMission(m); return false } catch { return true } })
const change = (f: (all: Mission[]) => Mission[]) => {
  const p = last.then(async () => db.setMeta(KEY, [...f(await listMissions()), ...unread((await db.getMeta<unknown[]>(KEY)) ?? [])]))
  last = p.catch(() => {})
  return p
}
export const saveMission = (m: Mission) => change((all) => [m, ...all.filter((o) => o.id !== m.id)])
export const deleteMission = (id: string) => change((all) => all.filter((o) => o.id !== id))
