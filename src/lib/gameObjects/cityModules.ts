// Building maps the way Stilwater is built: the shared shapes three pieces of work meet on.
//
//   - City modules: real pieces of Stilwater kept exactly as the game placed them (a corner shop with its
//     sidewalk, an alley, a gas station, a row of houses), with the edges they can join on and where players get
//     in and out. The big, fixed parts of a map.
//   - Groups: things the game keeps placing together in the same arrangement (a bus stop: shelter, bench, sign,
//     trash can; a back alley: dumpster, boxes, light), to fill open ground and give cover the way the city does.
//   - Placement rules: what each single model needs (stands on the ground, hangs on a wall facing out, only with
//     its own building, never alone, needs floor in front, needs stairs to reach) and what can't change.
//
// Phase A (the Stilwater study) fills cityModules() and groups() from the city chunks; phase B fills placementOf()
// and the review page; phase C builds new maps from them in the map wizard. Each reads only these shapes, so
// they can be done side by side. Everything here comes from the player's own game files at run time (origin
// 'game'): never stored in the repository, never shared.
import type { Vec3 } from '../project'
import type { WizardSetting } from '../mapWizard'
import type { GameObjectEntry } from './indexer'
import { asSeen, type Corrected } from './checkedSets'
import { identify } from './identity'
import { placementRule, type Library } from './placement'

/** A side of a module or group in its own frame. */
export type Side = '+x' | '-x' | '+z' | '-z'

/** What a model is in a module: the building's shell, its own kit, a detail layer on it, or something standing on its own. */
export type PartLayer = 'shell' | 'kit' | 'detail' | 'prop' | 'ground' | 'fence'

/** One placed model in a module or group, in that module's or group's own frame (metres, game frame). */
export interface ModulePart {
  /** The library entry (GameObjectEntry.id). */
  id: string
  at: Vec3
  /** Turn about the vertical, degrees. */
  yaw: number
  layer: PartLayer
  /** Its size across x and z in its own (cut-out) frame, metres: what it covers before it is turned. */
  ext?: [number, number]
}

/** What a module's edge is, so modules join where they make sense (street to street, back to back). */
export type EdgeKind = 'street' | 'sidewalk' | 'alley' | 'yard' | 'wall' | 'open' | 'water'

export interface ModuleEdge {
  side: Side
  kind: EdgeKind
  /** Where along the side (metres from its middle) players can pass, and how wide; empty: they can't. */
  openings: { at: number; width: number }[]
}

export type ModuleKind = 'block' | 'corner' | 'street' | 'alley' | 'yard' | 'plaza' | 'lot' | 'landmark'

/** A real piece of Stilwater, as the game placed it. */
export interface CityModule {
  id: string
  /** A plain name ("Corner shop with sidewalk", "Back alley with fire escapes"). */
  name: string
  kind: ModuleKind
  /** The Stilwater district it was cut from, and the new-map settings it suits. */
  district: string
  settings: WizardSetting[]
  /**
   * Where it was cut from: packfile, chunk and the rectangle (game metres, [minX, minZ, maxX, maxZ]); `y`: the height
   * in the game of the module's floor (its own y = 0, the building's feet).
   */
  source: { pack: string; chunk: string; rect: [number, number, number, number]; y?: number }
  /** Across (x) and deep (z), metres, in its own frame; floor height range. */
  size: [number, number]
  floor: [number, number]
  edges: ModuleEdge[]
  /** Points (own frame) players can stand on that connect to the rest of the map: doors, gaps, stair tops. */
  entrances: Vec3[]
  parts: ModulePart[]
  /** Upper floors or roofs players can reach, and how (stairs, ramp, fire escape, ladder: 'none' means fenced off). */
  levels: { height: number; reach: 'stairs' | 'ramp' | 'fire escape' | 'ladder' | 'jump' | 'none' }[]
  /** Triangles, for the export budget. */
  tris: number
}

export type GroupKind = 'street' | 'cover' | 'alley' | 'shop front' | 'yard' | 'industrial' | 'parking' | 'decor' | 'other'

/** Things the game keeps placing together in the same arrangement. */
export interface CityGroup {
  id: string
  /** A plain name ("Bus stop", "Dumpster and boxes"). */
  name: string
  kind: GroupKind
  settings: WizardSetting[]
  /** Where it goes: on open ground, against a wall (its back to the wall on `back`), on a roof. */
  anchor: 'ground' | 'wall' | 'roof'
  back?: Side
  size: [number, number]
  parts: ModulePart[]
  /** How many times the game places it, and a few of them (pack, chunk, where), to look at. */
  seen: number
  examples: { pack: string; chunk: string; at: Vec3 }[]
  /**
   * 'fixed' (or absent): the game places the parts at these spots and turns every time. 'varies': the same things
   * stand together, but where each stands varies (a bus stop's sign at one end or the other); the parts are one
   * real example.
   */
  arrangement?: 'fixed' | 'varies'
}

export type StructureKind = 'building' | 'track' | 'bridge' | 'stairs' | 'room' | 'walls' | 'rails' | 'frame' | 'other'

/**
 * Pieces of the world that belong to no building, as the game joined them: a run of el track on its supports, a
 * flight of stairs with its rails, the walls and floors of a room (links.ts). Found from what touches what, so one
 * placement is enough. Long runs are cut into lengths a map can hold.
 */
export interface CityStructure {
  id: string
  /** A plain name ("Stairs: railings, posts"). */
  name: string
  kind: StructureKind
  /** Where its example stands: packfile, chunk and the game position of its own frame's origin (the middle of its footprint, at its lowest feet). */
  source: { pack: string; chunk: string; at: Vec3 }
  /** Across (x) and deep (z), and its height, metres. */
  size: [number, number]
  height: number
  /** In its own frame (the game's axes); a fence that touches it comes along as layer 'fence'. */
  parts: ModulePart[]
  /** How many times the game builds the same set of pieces. */
  seen: number
  tris: number
}

/** What a single model needs to stand right, and what about it can't change. */
export interface PlacementRule {
  /** Where it goes: on the ground, mounted on a wall, on a roof, hanging from above, or only on its own building. */
  attach: 'ground' | 'wall' | 'roof' | 'hang' | 'building'
  /** It sits on another object (a table, a counter, a shelf), not on the floor itself. */
  onTop?: boolean
  /** For wall and building parts: which side of the model faces out from the wall. */
  facing?: Side
  /** Models it is never placed without (ids): a lamp's pole and base, a fence panel's feet. */
  needs?: string[]
  /** Only on these buildings (ids): its kit. */
  onlyOn?: string[]
  /** Needs this much clear floor in front (metres): doors, shop counters, stairs. */
  clearFront?: number
  /** Players reach it only by stairs, a ramp or a ladder (a roof, an upper floor). */
  reach?: 'stairs' | 'ramp' | 'ladder'
  /** What may vary when it is placed (turned, mirrored, a colour variant, nudged); everything else stays as the game has it. */
  mayVary: ('turn' | 'mirror' | 'variant' | 'nudge')[]
  /** Wall and hanging things: how high the game mostly has their feet above the ground (metres). */
  mountHeight?: number
  /** For cover and sight: how high it is and whether players can see or shoot through it. */
  coverHeight?: number
  seeThrough?: boolean
}

/** Each model's plain name by its id. */
function namesOf(entries: GameObjectEntry[]) {
  let by: Map<string, GameObjectEntry> | undefined
  return (id: string) => { const e = (by ??= new Map(entries.map((x) => [x.id, x]))).get(id); return e && identify(e).name }
}

/**
 * The city's modules (phase A): each building of Stilwater's streets cut out with what stands on and around it,
 * as the library found them while reading the city chunks (cityStudy.ts). Only modules whose every part is in
 * `entries` are given; empty for a library built before the study.
 */
export function cityModules(entries: GameObjectEntry[], mine?: Corrected): CityModule[] {
  const cut = cutModules(entries)
  return asSeen(cut, namesOf(entries), mine?.(cut))
}
/** The same as the study cut them, the ones seen to be broken among them. */
export function cutModules(entries: GameObjectEntry[]): CityModule[] {
  const have = new Set(entries.map((e) => e.id))
  return entries.flatMap((e) => e.modules ?? []).filter((m) => m.parts.every((p) => have.has(p.id)))
}

/** The city's recurring groups (phase A), most seen first; see cityStudy.ts findGroups(). Only groups whose every part is in `entries`. */
export function groups(entries: GameObjectEntry[], mine?: Corrected): CityGroup[] {
  const cut = cutGroups(entries)
  return asSeen(cut, namesOf(entries), mine?.(cut)).sort((a, b) => b.seen - a.seen)
}
/** The same as the study found them, the ones seen to be broken among them. */
export function cutGroups(entries: GameObjectEntry[]): CityGroup[] {
  const have = new Set(entries.map((e) => e.id))
  return entries.flatMap((e) => e.groups ?? []).filter((g) => g.parts.every((p) => have.has(p.id)))
}

/** The structures loose pieces make together (links.ts), biggest first. Only those whose every part is in `entries`. */
export function structures(entries: GameObjectEntry[]): CityStructure[] {
  const have = new Set(entries.map((e) => e.id))
  return asSeen(entries.flatMap((e) => e.structures ?? []).filter((s) => s.parts.every((p) => have.has(p.id))), namesOf(entries)).sort((a, b) => b.parts.length - a.parts.length || (a.id < b.id ? -1 : 1))
}

/**
 * A model's placement rule, from how the game stands it in the city and what identify() says about it
 * (placement.ts). Pass the library by id (`lib`) so a part is checked against its whole and variants are found;
 * placementRules(entries) in placement.ts answers for every model at once. The player's corrections go on top
 * with withPlacementLabels (labels.ts).
 */
export function placementOf(entry: GameObjectEntry, lib?: Library, looked = true): PlacementRule {
  return placementRule(entry, lib, looked)
}
