// The same change on every object picked: size, look, solid or not. And finding the others like one.
import { command, currentProject, mapRun, stillCurrent, type Edits, type Run, type Swatch } from '../store'
import { hiddenSet, layerHidden } from '../../lib/layers'
import { loadModel } from '../../lib/assets'
import { importImage } from '../../lib/importers'
import { shapeLabel, shapeName, type Shape } from '../../lib/shapes'
import { isCustomNative, isGlass, type Project, type SceneItem, type Vec3 } from '../../lib/project'
import { isRamps } from '../../lib/rampModel'
import { pruneFiles, update, UserError } from './core'
import type { BoundsOf } from './arrange'
import { storeShape } from './shapes'

/** Glass windows keep their own size and look. */
const fixed = (it: SceneItem) => isGlass(it) && !isCustomNative(it)

const items = (p: Project | null, indices: number[]) => indices.flatMap((i) => (p?.scene_items[i] ? [{ i, it: p.scene_items[i] }] : []))

/** Painted, the invisible stair ramps would show in the game; not solid, they'd do nothing. */
const painted = (it: SceneItem) => !fixed(it) && !isRamps(it)
const solidable = (it: SceneItem) => !isGlass(it) && !isRamps(it)

/** How many of them can be resized and painted. */
export const changeable = (p: Project, indices: number[]) => items(p, indices).filter(({ it }) => !fixed(it)).length

// ---------------- size ----------------

const LIMIT = { least: 0.1, most: 2000 }

/** A shape `f` times the size: its rounding and outline go with it, its pattern stays the size it was. */
const grown = (s: Shape, f: number): Shape => ({
  ...s, size: s.size.map((v) => +(v * f).toFixed(4)) as Vec3,
  ...(s.bevel ? { bevel: s.bevel * f } : {}), ...(s.outline ? { outline: s.outline.map(([x, z]) => [x * f, z * f] as [number, number]) } : {}),
})

const footOf = (b: [Vec3, Vec3][]): Vec3 => {
  const lo = (k: number) => Math.min(...b.map((x) => x[0][k])), hi = (k: number) => Math.max(...b.map((x) => x[1][k]))
  return [(lo(0) + hi(0)) / 2, lo(1), (lo(2) + hi(2)) / 2]
}

/**
 * Makes objects `f` times the size they are. `apart`: each stays where it stands; else they grow as one thing, with
 * the gaps between them. Either way what stood on the floor still does. Returns how many changed.
 */
export const resizeItems = command(async (e: Edits, indices: number[], f: number, apart: boolean, boundsOf: BoundsOf, run: Run = mapRun()): Promise<number> => {
  const p = currentProject()
  if (!p || !(f > 0) || f === 1) return 0
  const list = items(p, indices).filter(({ it }) => !fixed(it)).map((x) => ({ ...x, box: boundsOf(x.i) ?? [x.it.position, x.it.position] as [Vec3, Vec3] }))
  if (!list.length) throw new UserError('Glass windows keep their size.')
  const all = footOf(list.map((x) => x.box))
  const shapes = new Map<string, { shape: Shape; stored: Awaited<ReturnType<typeof storeShape>> }>()
  for (const { it } of list) {
    if (!it.shape || it.shape.kind === 'terrain') {
      if (it.scale * f < 0.001 || it.scale * f > 10000) throw new UserError(`“${it.name}” can't go ${f > 1 ? 'bigger' : 'smaller'} than that.`)
      continue
    }
    const shape = grown(it.shape, f)
    if (shape.size.some((v) => v < LIMIT.least || v > LIMIT.most)) throw new UserError(`“${it.name}” can't go ${f > 1 ? 'bigger' : 'smaller'} than that.`)
    const key = JSON.stringify(it.shape)
    if (!shapes.has(key)) shapes.set(key, { shape, stored: await storeShape(shape) })
  }
  stillCurrent(run)
  const uids = new Map(list.map(({ it, box }) => [it.uid, { foot: apart ? footOf([box]) : all, was: it }]))
  let n = 0
  e.update(`Resize ${list.length} objects`, (d) => {
    for (const x of d.scene_items) {
      const at = uids.get(x.uid)
      if (!at) continue
      n++
      x.position = x.position.map((v, k) => +(at.foot[k] + (v - at.foot[k]) * f).toFixed(4)) as Vec3
      const made = at.was.shape && shapes.get(JSON.stringify(at.was.shape))
      if (!made) { x.scale = +(x.scale * f).toFixed(5); continue }
      x.shape = structuredClone(made.shape)
      x.path = x.source_path = made.stored.vpath
      // The point it turns about is measured on the model, which grew.
      if (x.pivot) x.pivot = x.pivot.map((v) => v * f) as Vec3
      const label = shapeLabel(x.name)
      if (label) x.name = shapeName(label, made.shape, d.settings.world_scale)
      d.files[made.stored.vpath] = made.stored.ref
    }
    pruneFiles(d as Project)
  })
  return n
})

// ---------------- solid ----------------

/** Whether players are stopped by them: all, none or some; null when there is nothing it can be set on. */
export function solidOf(p: Project, indices: number[]): boolean | 'some' | null {
  const list = items(p, indices).filter(({ it }) => solidable(it))
  if (!list.length) return null
  const n = list.filter(({ it }) => !it.collision_disabled).length
  return n === list.length ? true : n ? 'some' : false
}

export function setSolid(indices: number[], solid: boolean) {
  update(solid ? 'Make solid' : 'Make pass-through', (d) => { for (const { it } of items(d as Project, indices)) if (solidable(it) && !it.collision_disabled !== solid) it.collision_disabled = !solid })
}

// ---------------- look ----------------

const texturesOf = (it: SceneItem): string[] => (!painted(it) ? [] : isCustomNative(it) ? [it.glass_custom_texture ?? ''] : Object.values(it.textures ?? {})).filter(Boolean)

/** The textures on them, the one on most objects first. */
export function looksOf(p: Project, indices: number[]): { path: string; count: number }[] {
  const n = new Map<string, number>()
  for (const { it } of items(p, indices)) for (const t of new Set(texturesOf(it))) n.set(t, (n.get(t) ?? 0) + 1)
  return [...n].map(([path, count]) => ({ path, count })).sort((a, b) => b.count - a.count)
}

/** Puts one texture on all of them: in place of the texture `was`, or on every surface. */
export const paintItems = command(async (e: Edits, indices: number[], swatch: Swatch, file: (s: Swatch) => Promise<File>, was?: string, run: Run = mapRun()) => {
  const p = currentProject()
  const list = items(p, indices).filter(({ it }) => painted(it))
  if (!p || !list.length) return
  // Every surface: the ones with no texture yet are only in the model.
  const mats = new Map<string, string[]>()
  if (was === undefined) for (const { it } of list) if (!isCustomNative(it)) mats.set(it.uid, (await loadModel(p, it.path)).mats.map((m) => m || 'default'))
  const made = swatch.source.kind === 'file' ? null : await importImage(await file(swatch))
  stillCurrent(run)
  const path = made ? made.vpath : (swatch.source as { vpath: string }).vpath
  const uids = new Set(list.map(({ it }) => it.uid))
  e.update(`Paint ${list.length} objects`, (d) => {
    if (made) d.files[made.vpath] = made.ref
    for (const x of d.scene_items) {
      if (!uids.has(x.uid)) continue
      if (isCustomNative(x)) { if (was === undefined || x.glass_custom_texture === was) x.glass_custom_texture = path; continue }
      const on = was === undefined ? mats.get(x.uid) ?? [] : Object.keys(x.textures ?? {}).filter((m) => x.textures[m] === was)
      for (const m of on) { (x.textures ||= {})[m] = path; (x.surface_ids ||= {})[m] = swatch.surface }
    }
  })
})

// ---------------- others like it ----------------

/** What makes two objects the same kind of thing: one prefab, one kind of shape of the same size, or one model. */
function kindOf(it: SceneItem): string {
  if (it.prefab) return 'prefab:' + it.prefab.key
  if (it.shape) return `shape:${it.shape.kind}:${it.shape.lie ? 'lie' : ''}:${it.shape.size.map((v) => v.toFixed(2)).join('x')}`
  return 'model:' + (it.native_mesh_obj || it.source_path || it.path)
}

/** Every object like the ones picked, themselves included; none a hidden layer holds. `by`: the same thing, or anything that wears one of their textures. */
export function similarItems(p: Project, indices: number[], by: 'kind' | 'look'): number[] {
  const mine = items(p, indices).map(({ it }) => it)
  const want = new Set(by === 'kind' ? mine.map(kindOf) : mine.flatMap(texturesOf))
  const hidden = hiddenSet(p), picked = new Set(indices)
  return p.scene_items.flatMap((it, i) => (picked.has(i) || (!layerHidden(hidden, it) && (by === 'kind' ? want.has(kindOf(it)) : texturesOf(it).some((t) => want.has(t)))) ? [i] : []))
}
