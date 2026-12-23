// The ways to start a mission (My work's buttons): each saves it and gives its id to open.
import { requestPersistence } from '../lib/db'
import { freeName } from '../lib/myWork'
import { newMission, readMission, type Mission } from '../lib/mission/model'
import { listMissions, saveMission } from '../lib/mission/store'

/** Saved as a mission of its own: an id and a slot no other has, and a name none has. */
async function save(make: (used: string[]) => Mission): Promise<string> {
  const all = await listMissions(), used = all.map((m) => m.slot)
  const m = make(used), id = crypto.randomUUID()
  await saveMission({ ...m, id, name: freeName(m.name, all.map((o) => o.name)), slot: newMission('', used).slot, updated_at: new Date().toISOString() })
  void requestPersistence()
  return id
}

export const blankMission = () => save((used) => newMission('New mission', used))
export async function exampleMission() {
  const { proofMission } = await import('../lib/mission/proof')
  return save(() => ({ ...proofMission(), name: 'Example mission' }))
}
export async function missionFromFile(f: File) {
  let m: Mission
  try { m = readMission(JSON.parse(await f.text())) } catch (e) { throw e instanceof SyntaxError ? new Error("That file isn't a Map Studio mission.") : e }
  return save(() => m)
}
