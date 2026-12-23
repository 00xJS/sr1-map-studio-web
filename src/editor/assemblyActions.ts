// Whole assemblies from the player's game, placed as the city has them: a structure (stairs with their rails, a run of
// track, a room), a group (a bus stop) or a module (a building with what stands round it), and one model joined to
// another exactly where the game joins them (gameObjects/fit.ts). Each is one group in the editor and one undo step.
import { command, currentProject, mapRun, stillCurrent, useEditor, type Edits, type Run } from './store'
import { loadIndex, useGameObjects } from '../lib/gameObjects/client'
import { cityModules, groups, structures, type ModulePart } from '../lib/gameObjects/cityModules'
import { partnersOf, withNeeds, withoutStrays } from '../lib/gameObjects/fit'
import { gameObjectItem, gameRefOf } from '../lib/gameObjects/place'
import { correctionsTo, loadLabels, useCityLabels, useGameLabels, withCityLabels, withLabels, withPlacementLabels, type GameLabels } from '../lib/gameObjects/labels'
import type { GameObjectEntry } from '../lib/gameObjects/indexer'
import { UNITS_PER_M } from '../lib/player'
import { uid, type FileRef, type SceneItem, type Vec3 } from '../lib/project'

export type AssemblyKind = 'structure' | 'group' | 'module'
export interface Assembly {
  id: string; what: AssemblyKind; name: string; kind: string
  /** Across and deep, metres. */
  size: [number, number]
  parts: ModulePart[]; settings: string[]
  /** How many times the game builds it (groups and structures). */
  seen?: number
  tris?: number
}

/** The most models one assembly may bring: more than this is a district, not a set piece. */
export const MOST_PARTS = 200

let cache: { entries: GameObjectEntry[]; labels: number; all: Assembly[] } | null = null
/** Every assembly the library knows, with the player's corrections (renamed, or marked as wrong and left out). */
export function assembliesOf(entries: GameObjectEntry[]): Assembly[] {
  const labels = useCityLabels.getState()
  if (cache?.entries === entries && cache.labels === labels.version) return cache.all
  const tris = new Map(entries.map((e) => [e.id, e.tris ?? 0]))
  const count = (parts: ModulePart[]) => parts.reduce((n, p) => n + (tris.get(p.id) ?? 0), 0)
  const all: Assembly[] = [
    ...structures(entries).map((s): Assembly => ({ id: s.id, what: 'structure', name: s.name, kind: s.kind, size: s.size, parts: s.parts, settings: [], seen: s.seen, tris: s.tris })),
    ...withCityLabels(groups(entries, correctionsTo(labels.groups)), labels.groups).map((g): Assembly => ({ id: g.id, what: 'group', name: g.name, kind: g.kind, size: g.size, parts: g.parts, settings: g.settings, seen: g.seen, tris: count(g.parts) })),
    ...withCityLabels(cityModules(entries, correctionsTo(labels.modules)), labels.modules).map((m): Assembly => ({ id: m.id, what: 'module', name: m.name, kind: m.kind, size: m.size, parts: m.parts, settings: m.settings, tris: m.tris })),
  ].filter((a) => a.parts.length <= MOST_PARTS)
  cache = { entries, labels: labels.version, all }
  return all
}

const placed = new WeakMap<Assembly, { labels: number; parts: ModulePart[] }>()
/**
 * The parts an assembly really places, by the player's corrections: its own with what they can't stand without, and
 * for a group or module without those cut off from what they belong to. A structure keeps every part: its pieces were
 * found by touching each other.
 */
export function partsPlaced(a: Assembly, lib: ReadonlyMap<string, GameObjectEntry>): ModulePart[] {
  const { labels, version } = useGameLabels.getState(), hit = placed.get(a)
  if (hit?.labels === version) return hit.parts
  const { rule, who } = asCorrected(labels, lib), all = withNeeds(a.parts, lib, rule)
  const parts = (a.what === 'structure' ? all : withoutStrays(all, lib, rule)).filter((p) => { const e = lib.get(p.id); return e && who(e).role !== 'skip' })
  placed.set(a, { labels: version, parts })
  return parts
}
/** What a model is and where it goes, with the player's corrections. */
const asCorrected = (labels: GameLabels, lib: ReadonlyMap<string, GameObjectEntry>) => {
  const fixed = withPlacementLabels(labels)
  return { who: withLabels(labels), rule: (e: GameObjectEntry) => fixed(e, lib) }
}

async function library() {
  await loadLabels()
  const entries = useGameObjects.getState().entries ?? await loadIndex()
  if (!entries?.length) throw new Error('The game library has not been read yet (Connect, Game library).')
  return { entries, lib: new Map(entries.map((e) => [e.id, e])) }
}

const ws = () => currentProject()?.settings.world_scale || 0.5

/** Where an assembly's parts go, its middle at (x, z) on a floor at `ground`, turned `rot`: units, degrees. */
export async function assemblyParts(a: Assembly, lib: ReadonlyMap<string, GameObjectEntry>, x: number, z: number, ground: number, rot: number, scale: number): Promise<{ id: string; at: Vec3; rot: number }[]> {
  const { gamePoint, settle } = await import('../lib/gameObjects/wizardModules')
  const { exactStandIn } = await import('../lib/gameObjects/wizardPieces')
  // The wizard's own numbers are for maps at 0.5 metres a unit.
  const k = 1 / (scale * UNITS_PER_M)
  const FLOOR = 1
  const usable = partsPlaced(a, lib), { rule } = asCorrected(useGameLabels.getState().labels, lib)
  const spots = usable.map((p) => {
    const [dx, dz] = gamePoint(p.at[0], p.at[2], rot)
    return exactStandIn(lib.get(p.id)!, p.layer, [dx, FLOOR + p.at[1] * UNITS_PER_M, dz], rot + p.yaw, a.id, p.ext)
  })
  // A structure stands on its own lowest feet; a group or module comes off a street that slopes, so it is set down flat.
  const down = a.what === 'structure' ? spots : settle(spots, usable.map((p) => p.layer), (p) => {
    const e = lib.get(p.game!.id)!, at = rule(e).attach
    if (at === 'wall' || at === 'hang') return at
    return at === 'ground' || at === 'roof' || !e.sits?.n || e.sits.ground + e.sits.roof >= e.sits.wall + e.sits.hang ? 'ground' : 'hang'
  })
  return down.map((p) => ({ id: p.game!.id, at: [x + p.at[0] * k, ground + (p.at[1] - FLOOR) * k, z + p.at[2] * k], rot: p.rot ?? 0 }))
}

/** Places a whole assembly (by its id) as one group. */
export const addAssembly = command(async (edits: Edits, id: string, x: number, z: number, ground: number, rot: number, run: Run = mapRun()) => {
  const { entries, lib } = await library()
  const a = assembliesOf(entries).find((s) => s.id === id)
  if (!a) throw new Error(`no assembly "${id}" in this game library`)
  const parts = await assemblyParts(a, lib, x, z, ground, rot, ws())
  if (!parts.length) throw new Error(`"${a.name}" has nothing to place`)
  const group = 'g-' + uid(), items: SceneItem[] = new Array(parts.length), files: Record<string, FileRef> = {}
  // Cutting a model out and storing its pictures takes a second or so: several at once.
  let next = 0
  await Promise.all(Array.from({ length: Math.min(4, parts.length) }, async () => {
    while (next < parts.length) {
      const i = next++, p = parts[i], made = await gameObjectItem(lib.get(p.id)!, p.at, p.rot, ws())
      stillCurrent(run)
      items[i] = { ...made.item, group }
      Object.assign(files, made.files)
    }
  }))
  edits.update('Add ' + a.name, (d) => { Object.assign(d.files, files); d.scene_items.push(...items) })
  useEditor.getState().log(`Added ${a.name}: ${items.length} models from your game files, as one group.`)
})

/** Puts library model `id` where the game joins it to placed object `index` (`spot`: which place, when it has several). */
export const joinObject = command(async (edits: Edits, index: number, id: string, spot: number, run: Run = mapRun()) => {
  const { lib } = await library()
  const it = currentProject()!.scene_items[index], host = lib.get(gameRefOf(it)?.id ?? '')
  if (!host) throw new Error(`object ${index} is not a model from the game library`)
  if (it.rotation[0] || it.rotation[2]) throw new Error(`object ${index} is tilted, so nothing can be joined to it`)
  const spots = partnersOf(host, lib).filter((p) => p.id === id), j = spots[spot]
  if (!j) throw new Error(spots.length ? `the game joins it there in ${spots.length} place${spots.length === 1 ? '' : 's'} (spot 0 to ${spots.length - 1})` : `the game never joins "${id}" to object ${index}`)
  const { gamePoint } = await import('../lib/gameObjects/wizardModules')
  const k = it.scale / (ws() * UNITS_PER_M), rot = it.rotation[1]
  const [dx, dz] = gamePoint(j.at[0], j.at[2], rot)
  const at: Vec3 = [it.position[0] + dx * k, it.position[1] + j.at[1] * UNITS_PER_M * k, it.position[2] + dz * k]
  const made = await gameObjectItem(lib.get(id)!, at, (((rot + j.turn) % 360) + 360) % 360, ws())
  stillCurrent(run)
  const group = it.group ?? 'g-' + uid()
  edits.update('Join ' + made.item.name, (d) => {
    Object.assign(d.files, made.files)
    const h = d.scene_items.find((s) => s.uid === it.uid)
    if (h) h.group = group
    d.scene_items.push({ ...made.item, scale: it.scale, group })
  })
})
