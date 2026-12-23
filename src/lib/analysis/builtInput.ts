// The health check's input for a sample exactly as it will be built: the same objects, shapes, nudges and
// see-through materials the map builder makes (mapUnits.ts), read back the way the editor's check reads the open map
// (collision.ts). A map scores the same here, before it exists, as in the editor's Check tab once it is open.
// (sampleInput.ts is the rough one the generators place spawns with: plain parts, terrain as flat blocks.)
import { parseObj, type ObjModel } from '../geometry'
import { mapUnit, partGroups } from '../mapUnits'
import { newMarker, newProject, type SceneItem, type Vec3 } from '../project'
import type { MarkerSpec, Sample } from '../sampleKit'
import type { StairRun } from '../stairRamps'
import { rampModels } from '../rampModel'
import { collisionFromProject, waterAreas } from './collision'
import type { AnalysisInput } from './types'

/** Markers of a sample as the map gets them: a little above the surface, as the editor's "snap to surface" puts them. */
export const builtMarkers = (specs: readonly MarkerSpec[]) =>
  specs.map(([type, at, patch]) => ({ ...newMarker(type, [at[0], at[1] + 0.1, at[2]] as Vec3), ...patch }))

export type Wet = ReturnType<typeof waterAreas>

/** What the check looks at, and where the swimmable water is (no place for a spawn or a gun). */
export function builtInput(s: Pick<Sample, 'parts' | 'markers' | 'ramps'>): AnalysisInput & { wet: Wet } {
  const project = newProject('built')
  const models = new Map<string, ObjModel>()
  // Equal shapes share one parsed model.
  const parsed = new Map<string, ObjModel>()
  const model = (text: string) => { let m = parsed.get(text); if (!m) parsed.set(text, m = parseObj(text)); return m }
  const add = (text: string, it: Omit<SceneItem, 'path' | 'uid' | 'scale' | 'textures'>) => {
    const i = String(project.scene_items.length)
    models.set(i, model(text))
    project.scene_items.push({ uid: i, path: i, scale: 1, textures: {}, ...it } as SceneItem)
  }
  for (const group of partGroups(s.parts)) {
    const u = mapUnit(group)
    add(u.text(), { name: u.name, position: u.position, rotation: [0, u.turn, 0], alpha: u.alpha, ...u.extra })
  }
  for (const r of rampModels(s.ramps ?? [])) add(r.text, { name: r.name, position: r.origin, rotation: [0, 0, 0], alpha: r.alpha })
  project.markers = builtMarkers(s.markers)
  const read = (path: string) => models.get(path)
  return { ...collisionFromProject(project, read), wet: waterAreas(project, read) }
}

/** Just the ramps' own solid triangles, to lay over a map's (editor units at world scale `ws`). */
export function rampInput(runs: StairRun[]): Pick<AnalysisInput, 'tris' | 'flags'> {
  const { tris, flags } = builtInput({ parts: [], markers: [], ramps: runs })
  return { tris, flags }
}
