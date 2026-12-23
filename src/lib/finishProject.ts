// The finishing steps (finishMap.ts) on a map that is already built: its models read from this device, its markers and
// objects changed in place. For a map not open yet (startBuild.ts, in a worker where it can) and for the editor's own
// "Fix spawns and weapons" (editor/spawnActions.ts), which makes the same changes as an undo step.
import { loadModel } from './assets'
import { SIGHT_FROM } from './analysis/analyze'
import { collisionFromProject, waterAreas } from './analysis/collision'
import { planFor, rampsFor, withRamps, type OnFinish } from './finishMap'
import type { ObjModel } from './geometry'
import type { MarkerPlan } from './markerPlan'
import { newMarker, type Project, type SceneItem } from './project'
import { isRamps } from './rampModel'
import { buildRamps } from './samples'

/** What the fix would do to a project, in its own units: markers to move and markers to add. `uids` are the
 *  planned project's markers, in the order the plan's indices count them. */
export interface SpawnFixPlan { plan: MarkerPlan; scale: number; uids: string[] }

/** The project's solid triangles as the exporter makes them solid (analysis/collision.ts), editor units. */
export async function solidTriangles(project: Project, keep: (it: SceneItem) => boolean = () => true) {
  const items = project.scene_items.filter(keep)
  const models = new Map<string, ObjModel>()
  await Promise.all([...new Set(items.filter((it) => !it.collision_disabled).map((it) => it.path))].map(async (p) => {
    try { models.set(p, await loadModel(project, p)) } catch { /* missing file: left out, as the checks do */ }
  }))
  return collisionFromProject({ ...project, scene_items: items }, (p) => models.get(p))
}

/** The project's swimmable water: its seabed is no place for a spawn or a gun. */
async function waterOf(project: Project) {
  const models = new Map<string, ObjModel>()
  await Promise.all([...new Set(project.scene_items.filter((it) => it.swimmable_water).map((it) => it.path))].map(async (p) => {
    try { models.set(p, await loadModel(project, p)) } catch { /* missing: left out */ }
  }))
  return waterAreas(project, (p) => models.get(p))
}

const markersOf = (project: Project) => project.markers.map((m) => ({ type: m.type, position: m.position, weapon: m.weapon }))

/** Plans the fix on the open map's real collision without touching it. Reads its models from this device. */
export async function planSpawnFix(project: Project): Promise<SpawnFixPlan> {
  const { plan, scale } = planFor(await solidTriangles(project), markersOf(project), { ws: project.settings.world_scale, wet: await waterOf(project) })
  return { plan, scale, uids: project.markers.map((m) => m.uid) }
}

/**
 * Finishes a map just built and not open yet (finishMap.ts): the stairs too tall to run up get their invisible ramps,
 * then its spawns and weapons are put where players can use them, with those ramps in place.
 */
export async function finishProject(project: Project, onProgress?: OnFinish) {
  onProgress?.('Looking for steep stairs…', 0)
  const input = await solidTriangles(project, (it) => !isRamps(it))
  const runs = rampsFor(input, project.settings.world_scale)
  onProgress?.('Checking the spawns and weapons…', 0.15)
  const { plan, scale } = planFor(withRamps(input, runs), markersOf(project), {
    ws: project.settings.world_scale, wet: await waterOf(project),
    // (The floor is the long part of it: the first fifth of the check's own steps.)
    onProgress: (_, done) => onProgress?.('Checking the spawns and weapons…', 0.15 + 0.8 * Math.min(1, done / SIGHT_FROM)),
  })
  applySpawnFix(project, { plan, scale, uids: project.markers.map((m) => m.uid) })
  const ramps = await buildRamps(runs)
  project.scene_items = [...project.scene_items.filter((it) => !isRamps(it)), ...ramps.items]
  Object.assign(project.files, ramps.files)
}

/** Makes the planned moves and additions on `d` (a draft inside an undo step, or a project not open yet). */
export function applySpawnFix(d: Project, { plan, scale: k, uids }: SpawnFixPlan) {
  const back = (p: [number, number, number]) => p.map((v) => +(v / k).toFixed(3)) as [number, number, number]
  // By uid: a marker added, deleted or reordered since the plan was made moves only itself (or nothing).
  for (const mv of plan.moved) {
    const m = d.markers.find((x) => x.uid === uids[mv.index])
    if (m) m.position = back(mv.to)
  }
  for (const a of plan.added) {
    const m = newMarker(a.type, back(a.at))
    m.yaw = a.yaw
    if (a.weapon) { m.weapon = a.weapon; m.label = a.weapon }
    d.markers.push(m)
  }
}
