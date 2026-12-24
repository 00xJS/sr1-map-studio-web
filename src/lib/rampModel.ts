// The invisible stair ramps (stairRamps.ts) as the map's objects: see-through ramps players run up in game and never
// see. Made from site recipes (open ramp shapes and the generated "invisible" texture), so a map with them can still
// be shared. Pure: the editor's Check tab (stairActions.ts) and the map builder (samples.ts) both store these.
import { rampPieces, type StairRun } from './stairRamps'
import { compoundObj, type CompoundPiece } from './shapes'
import type { SceneItem, Vec3 } from './project'

/** The object the ramps go in; adding them again replaces every one of this name. */
export const RAMPS_NAME = 'Invisible stair ramps'
export const RAMP_MAT = 'stair_ramp'
/** Its texture: the generated see-through one, as small as they come. */
export const RAMP_TEXTURE = { kind: 'invisible', size: 16, seed: 1 } as const
/** Most ramps in one object: what a shared recipe may hold (recipes.ts); a city has more, in several objects. */
const MOST = 400

export const isRamps = (it: Pick<SceneItem, 'name'>) => it.name === RAMPS_NAME

export interface RampModel { name: string; origin: Vec3; pieces: CompoundPiece[]; text: string; alpha: Record<string, boolean> }

export function rampModels(runs: readonly StairRun[]): RampModel[] {
  const out: RampModel[] = []
  for (let i = 0; i < runs.length; i += MOST) {
    const some = runs.slice(i, i + MOST)
    const sum = some.reduce((a, r) => [a[0] + r.from[0], a[1] + r.from[1], a[2] + r.from[2]], [0, 0, 0])
    const origin = sum.map((v) => +(v / some.length).toFixed(2)) as Vec3
    const pieces = rampPieces(some, origin, RAMP_MAT)
    out.push({ name: RAMPS_NAME, origin, pieces, text: compoundObj(pieces), alpha: { [RAMP_MAT]: true } })
  }
  return out
}

/** The scene object of one of them, once its model and texture are stored. */
export const rampItem = (r: RampModel, uid: string, path: string, texture: string): SceneItem => ({
  uid, name: r.name, path, source_path: path, position: r.origin, rotation: [0, 0, 0], scale: 1,
  textures: { [RAMP_MAT]: texture }, alpha: { ...r.alpha }, surface_ids: { [RAMP_MAT]: 0 }, physics_intent: 'Static',
})
