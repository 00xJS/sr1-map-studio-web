// Invisible ramps over stairs too tall to walk up (lib/stairRamps.ts): found in the map's solid objects, added as one
// object of see-through ramps that players run up in game. Made from site recipes (open ramp shapes and the
// generated "invisible" texture), so a map with them can still be shared.
import { useEditor, currentProject, isCurrent, startRun, stillCurrent, MapChanged } from './store'
import { cacheModel } from '../lib/assets'
import { parseObj } from '../lib/geometry'
import { storeFileIf } from '../lib/files'
import { importImage } from '../lib/importers'
import { tagRecipe } from '../lib/recipes'
import { solidTriangles } from '../lib/finishProject'
import { rampsFor } from '../lib/finishMap'
import { RAMPS_NAME, RAMP_TEXTURE, isRamps, rampItem, rampModels } from '../lib/rampModel'
import { uid, type FileRef, type SceneItem } from '../lib/project'

export { RAMPS_NAME, isRamps, solidTriangles }

/** Ramps go over the stairs this map has: mirror mode doesn't copy them (there may be no stairs across the middle). */
const NOT_MIRRORED = { noMirror: true }

/** Finds the stairs too tall to walk up and puts a ramp over each. Returns how many ramps (0: none needed). */
export async function addStairRamps(): Promise<number> {
  const project = currentProject()
  if (!project) return 0
  const run = startRun()
  const input = await solidTriangles(project, (it) => !isRamps(it))
  const runs = rampsFor(input, project.settings.world_scale)
  const state = useEditor.getState()
  stillCurrent(run)
  if (!runs.length) {
    state.update('Remove invisible stair ramps', (d) => { d.scene_items = d.scene_items.filter((it) => !isRamps(it)) }, NOT_MIRRORED)
    state.log('No stairs with steps too tall to walk up (over about 0.28 m each).')
    return 0
  }
  // The shared invisible picture first, then the ramps: a run stopped meanwhile leaves no ramp file of its own behind.
  const tex = await invisibleTexture()
  stillCurrent(run)
  const items: SceneItem[] = [], files: Record<string, FileRef> = { [tex.vpath]: tex.ref }
  for (const r of rampModels(runs)) {
    const obj = await storeFileIf(tagRecipe(new Blob([r.text], { type: 'model/obj' }), { kind: 'compound', pieces: r.pieces }), 'stair_ramps.obj', () => isCurrent(run))
    if (!obj) throw new MapChanged()
    cacheModel(obj.vpath, parseObj(r.text))
    files[obj.vpath] = obj.ref
    items.push(rampItem(r, uid(), obj.vpath, tex.vpath))
  }
  state.update('Add invisible stair ramps', (d) => {
    d.scene_items = [...d.scene_items.filter((it) => !isRamps(it)), ...items]
    Object.assign(d.files, files)
  }, NOT_MIRRORED)
  const steps = runs.reduce((a, r) => a + r.steps, 0)
  const m = (u: number) => (u * (project.settings.world_scale || 0.5)).toFixed(2)
  state.log(`Invisible stair ramps: ${runs.length} flight${runs.length === 1 ? '' : 's'} of stairs (${steps} steps, ` +
    `${runs.map((r) => `${m(r.rise)} m high`).join(', ')}) get a ramp players can run up; you won't see them in game. ` +
    `Select "${RAMPS_NAME}" in the scene list to see where they are.`)
  return runs.length
}

async function invisibleTexture() {
  const { generate, defaultParams } = await import('../lib/procedural')
  const { pixelsToPng } = await import('../lib/images')
  const { kind, size, seed } = RAMP_TEXTURE
  const params = { ...defaultParams(kind, size), seed }
  return importImage(tagRecipe(await pixelsToPng(generate(params), size, 'invisible.png'), { kind: 'generated', params }), size)
}
