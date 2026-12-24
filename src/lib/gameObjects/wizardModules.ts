// The new map wizard's "Game pieces", built the way Stilwater is built (cityModules.ts): the layout decides only the
// map's shape and fairness (its size, streets or lanes, spawns, mirroring, how busy), and its big areas are filled
// with whole city modules, real pieces of Stilwater kept exactly as the game placed them. Modules stand in rows
// facing the streets, joined edge to edge only where their edges suit each other (street to street, back to
// back) and their openings line up; anywhere else an alley is left between them. Open ground and cover come from
// the groups the game keeps placing together (on the ground, or with their back to a module's wall), and single
// props come last, only where their placement rule allows (wizardPieces.ts swap).
//
// Everything goes in as stand-in boxes (Parts with `game`, `exact`), so the passes that follow (dressing, spawns,
// weapons, lights) work round them; the map builder puts each model exactly where its stand-in says
// (wizardBuild.ts). Until the Stilwater study fills cityModules(), there is nothing to build from and the wizard
// falls back to single game models in the layout's own plots (wizardPieces.ts), as before.
import { PB, box, mirror, turn, type Part } from '../sampleKit'
import { over } from '../sampleScale'
import type { Vec3 } from '../project'
import { KEEP_OUT, busyness, busyOf, rng, type Half, type Rng, type WizardOptions, type WizardSetting } from '../mapWizard'
import { UNITS_PER_M } from '../player'
import { cityModules, groups as cityGroups, structures as cityStructures, type CityGroup, type CityStructure, type CityModule, type EdgeKind, type ModuleEdge, type ModulePart, type PartLayer, type PlacementRule, type Side } from './cityModules'
import type { GameObjectEntry } from './indexer'
import { PAINT_LAYER, identify, type GameIdentity } from './identity'
import { placementRules } from './placement'
import { correctionsTo, matchCity, withCityLabels, withLabels, withPlacementLabels, type CityLabels } from './labels'
import { GamePieces, TEXTURE_BUDGET, TRI_BUDGET, exactStandIn, type CityHooks, type PiecesOptions } from './wizardPieces'
import { sinkOf } from './stand'
import { chunkSettings, completeParts, groundRound, held, onOwnGround, openOf, sheetOf, sheetSinks, streetsByName, structureGroups, structureModules, units } from './wholes'

const M = UNITS_PER_M
const EPS = 0.05
const r2 = (v: number) => +v.toFixed(2)

/** Narrowest gap (units) players can use between two modules that don't join: an alley. */
export const ALLEY = 3 * M
/** Least overlap (units) for two openings to count as lined up. */
const PASS = 1 * M
/** Metres up or down a player gets from one level to the next without stairs (a jump, a drop onto a ledge). */
const JUMP = 1.2
/** Units a module with a fenced-off level keeps from a neighbour players could jump across from. */
const FENCE_GAP = 4 * M
/** Share of the triangle budget modules may take, so groups and props are left some. */
const MODULE_SHARE = 0.75
/** Most distinct modules in one map (reusing a few is cheaper to export than many used once). */
const MODULE_PALETTE = 6
const GROUP_PALETTE = 6
/** Single things for the outside of a wall: what they are, how low (metres) the game hangs them at least, and the tallest. */
const WALL_THING = { outside: /sign|poster|billboard|lamp|light|vent|alarm|camera|electrical|utility|meter|air condition|ac unit|speaker|plaque|graffiti|flag|banner|awning/i, low: 1, tall: 4 }
/** Street width (metres) between areas, per setting. */
const STREET: Record<WizardSetting, number> = {
  downtown: 11, rundown: 10, suburbs: 10, industrial: 10, docks: 10, construction: 9, military: 9, paintball: 7, cyber: 8,
}
/** Block width to aim for (metres) when splitting red's half into areas. */
const BLOCK: Record<WizardSetting, number> = {
  downtown: 34, rundown: 30, suburbs: 30, industrial: 34, docks: 34, construction: 30, military: 28, paintball: 22, cyber: 24,
}

// ---------------- directions ----------------

/** World directions in the editor: east +X, west −X, south +Z (the middle, from red's half), north −Z. */
export type Dir = 'E' | 'W' | 'S' | 'N'
const OPP: Record<Dir, Dir> = { E: 'W', W: 'E', S: 'N', N: 'S' }
const DIRS: Dir[] = ['E', 'W', 'S', 'N']
const SIDES: Side[] = ['+x', '-x', '+z', '-z']
const dirOf = (x: number, z: number): Dir => (Math.abs(x) > Math.abs(z) ? (x > 0 ? 'E' : 'W') : z > 0 ? 'S' : 'N')

/** A game-frame point (metres, in a module's or group's own frame) in the editor, turned `rot` about its origin (units). */
export function gamePoint(gx: number, gz: number, rot: number): [number, number] {
  // The game's +X is the editor's −X (models are mirrored into editor space); turns carry over as they are.
  return turn(-gx * M, gz * M, rot)
}

/** The way a side of a module (its own frame) faces once the module stands turned `rot`. */
export function sideDir(side: Side, rot: number): Dir {
  const [gx, gz] = ({ '+x': [1, 0], '-x': [-1, 0], '+z': [0, 1], '-z': [0, -1] } as const)[side]
  return dirOf(...gamePoint(gx, gz, rot))
}

/** The turn (0, 90, 180, 270) that makes `side` face `want`. */
export const rotFor = (side: Side, want: Dir) => [0, 90, 180, 270].find((r) => sideDir(side, r) === want)!

/** The side of a thing turned `rot` that faces `want`. */
export const sideFacing = (rot: number, want: Dir) => SIDES.find((s) => sideDir(s, rot) === want)!

const along = (d: Dir) => (d === 'N' || d === 'S' ? 0 : 2)

// ---------------- placed modules ----------------

export interface Rect { x0: number; x1: number; z0: number; z1: number }

/** A module standing on red's half: its middle (units), turn, and footprint as it stands. */
export interface Placed extends Rect {
  m: CityModule
  rot: number
  x: number
  z: number
  /** The area it was placed in (index into the frame's areas). */
  area: number
}

const rectOf = (x: number, z: number, w: number, d: number): Rect => ({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 })

/** A module's footprint (units, across X and Z) standing turned `rot`. */
export function footprintOf(size: [number, number], rot: number): [number, number] {
  const [w, d] = [size[0] * M, size[1] * M]
  return rot % 180 === 90 ? [d, w] : [w, d]
}

export const edgeOf = (m: Pick<CityModule, 'edges'>, side: Side): ModuleEdge =>
  m.edges.find((e) => e.side === side) ?? { side, kind: 'wall', openings: [] }

/** A placed module's edge facing `dir`, with its openings as spans along that side (world units: X for N/S, Z for E/W). */
export function edgeToward(p: Placed, dir: Dir): { kind: EdgeKind; spans: [number, number][]; from: number; to: number; at: number } {
  const side = sideFacing(p.rot, dir), e = edgeOf(p.m, side)
  const [sx, sz] = p.m.size
  const k = along(dir)
  const spans = e.openings.map((o): [number, number] => {
    const [gx, gz] = side === '+x' ? [sx / 2, o.at] : side === '-x' ? [-sx / 2, o.at] : side === '+z' ? [o.at, sz / 2] : [o.at, -sz / 2]
    const [dx, dz] = gamePoint(gx, gz, p.rot)
    const c = k === 0 ? p.x + dx : p.z + dz
    return [c - (o.width * M) / 2, c + (o.width * M) / 2]
  })
  const [from, to] = k === 0 ? [p.x0, p.x1] : [p.z0, p.z1]
  const at = dir === 'E' ? p.x1 : dir === 'W' ? p.x0 : dir === 'S' ? p.z1 : p.z0
  return { kind: e.kind, spans, from, to, at }
}

/** Which edge kinds may touch: street to street, back to back, a yard against a wall. */
export const JOIN: Record<EdgeKind, EdgeKind[]> = {
  street: ['street', 'sidewalk', 'open'],
  sidewalk: ['street', 'sidewalk', 'open'],
  alley: ['alley', 'open', 'yard'],
  yard: ['yard', 'wall', 'open', 'alley'],
  wall: ['wall', 'yard'],
  open: ['street', 'sidewalk', 'alley', 'yard', 'open'],
  water: ['water'],
}

const overlap = (a: [number, number], b: [number, number]) => Math.min(a[1], b[1]) - Math.max(a[0], b[0])

/**
 * Whether openings in `mine` (spans) still let players through where the side meets a neighbour over `shared`:
 * each opening either reaches past the neighbour by a player's width or lines up with one of the neighbour's.
 */
function openingsMeet(mine: [number, number][], theirs: [number, number][], shared: [number, number]): boolean {
  return mine.every((o) => {
    const inside = Math.max(0, overlap(o, shared))
    if (inside <= EPS) return true
    if (o[1] - o[0] - inside >= PASS) return true
    return theirs.some((t) => overlap(o, t) >= Math.min(PASS, o[1] - o[0] - EPS))
  })
}

/** Gap between two footprints (negative: they overlap), and whether they face each other across it. */
function apart(a: Rect, b: Rect): { gap: number; dir: Dir | null; shared: [number, number] } {
  const gx = Math.max(b.x0 - a.x1, a.x0 - b.x1), gz = Math.max(b.z0 - a.z1, a.z0 - b.z1)
  if (gx >= gz) {
    const shared: [number, number] = [Math.max(a.z0, b.z0), Math.min(a.z1, b.z1)]
    return { gap: gx, dir: shared[1] - shared[0] > EPS ? (b.x0 >= a.x1 - EPS ? 'E' : 'W') : null, shared }
  }
  const shared: [number, number] = [Math.max(a.x0, b.x0), Math.min(a.x1, b.x1)]
  return { gap: gz, dir: shared[1] - shared[0] > EPS ? (b.z0 >= a.z1 - EPS ? 'S' : 'N') : null, shared }
}

/** Two placed modules side by side: may they touch where they do? Kinds that suit each other, and openings that meet. */
export function joinOk(a: Placed, b: Placed): boolean {
  const { dir, shared } = apart(a, b)
  if (!dir) return true
  const ea = edgeToward(a, dir), eb = edgeToward(b, OPP[dir])
  if (!JOIN[ea.kind].includes(eb.kind)) return false
  return openingsMeet(ea.spans, eb.spans, shared) && openingsMeet(eb.spans, ea.spans, shared)
}

/** Levels players can get up to, and those fenced off, as heights (metres) above the map's floor, which stands `down` above the building's feet. */
const levels = (m: CityModule, down: number) => m.levels.map((l) => ({ h: l.height - down, open: l.reach !== 'none' }))

/** A fenced-off level on one within reach (a jump up or across) of a level players get to on the other. */
function fencedReach(a: CityModule, b: CityModule, downA: number, downB: number): boolean {
  const la = levels(a, downA), lb = levels(b, downB)
  const hit = (x: typeof la, y: typeof lb) => x.some((f) => !f.open && f.h > JUMP && y.some((o) => o.open && o.h >= f.h - JUMP))
  return hit(la, lb) || hit(lb, la)
}

// ---------------- the frame: areas to fill, from the layout ----------------

/** What lies beyond an area's side: a street (or other open ground players use), or the map's outer wall. */
export type Beyond = 'lane' | 'edge'

export interface Area extends Rect {
  sides: Record<Dir, Beyond>
  /** Left open: a park or square (groups only). */
  park?: boolean
}

/**
 * Red's half split into areas for modules, with streets between them, from the wizard's layout; null for layouts
 * with no big areas (arena, maze, cover field), which keep the layout's own pieces.
 */
export function cityFrame(h: Pick<Half, 'W' | 'D' | 'strip'>, o: Pick<WizardOptions, 'layout' | 'setting'>): Area[] | null {
  const { W, D, strip } = h
  const X = W / 2 - 3, zBot = -D / 2 + strip + 2
  const S = STREET[o.setting] * M, B = BLOCK[o.setting] * M
  const side = (x0: number, x1: number, z0: number, z1: number): Area => ({
    x0, x1, z0, z1, sides: { W: x0 <= -X + EPS ? 'edge' : 'lane', E: x1 >= X - EPS ? 'edge' : 'lane', S: 'lane', N: 'lane' },
  })
  /** Columns across [a, b], streets between; rows down [z0, z1], a back street between when deep enough. */
  const grid = (a: number, b: number, z0: number, z1: number, cols?: number): Area[] => {
    // At least two across where there's room, so a cross street always runs from the spawns to the middle.
    const n = cols ?? Math.max((b - a - S) / 2 >= 12 * M ? 2 : 1, Math.round((b - a + S) / (B + S)))
    const cw = (b - a - (n - 1) * S) / n
    const deep = z1 - z0 > 2 * 26 * M + S
    const rows: [number, number][] = deep ? [[z0, (z0 + z1 - S) / 2], [(z0 + z1 + S) / 2, z1]] : [[z0, z1]]
    const out: Area[] = []
    for (let i = 0; i < n; i++) for (const [r0, r1] of rows) if (cw >= 8 * M && r1 - r0 >= 8 * M) out.push(side(a + i * (cw + S), a + i * (cw + S) + cw, r0, r1))
    return out
  }
  switch (o.layout) {
    case 'blocks': case 'compounds': case 'heights':
      // An avenue across the middle (half of it on each side), blocks between cross streets.
      return grid(-X, X, zBot, -S / 2)
    case 'neighbourhood': {
      const areas = grid(-X, X, zBot, -S / 2)
      // One block is the park (open ground and groups), as the site's neighbourhood has.
      if (areas.length >= 3) areas[Math.floor(areas.length / 2)].park = true
      return areas
    }
    case 'crossroads':
      // Two wide streets crossing in the middle: a corner block each side of the north-south one.
      return [...grid(-X, -S, zBot, -S, 1), ...grid(S, X, zBot, -S, 1)]
    case 'plaza': {
      // An open square in the middle, blocks round it: a back row, and a block each side reaching toward the middle.
      const R = Math.min(W, D) * 0.22
      const back = grid(-X, X, zBot, -R)
      const sides = X - R - S >= 12 * M ? [...grid(-X, -R - S / 2, -R + S, -S / 2, 1), ...grid(R + S / 2, X, -R + S, -S / 2, 1)] : []
      return [...back, ...sides]
    }
    case 'lanes': {
      // Two long rows of blocks splitting the map into three lanes, with crossings between blocks.
      const aw = Math.max(12 * M, Math.min(24 * M, W / 5))
      const out: Area[] = []
      for (const sx of [-1, 1]) {
        const cx = (sx * W) / 5
        out.push(...grid(cx - aw / 2, cx + aw / 2, zBot, -S / 2, 1).flatMap((a) => {
          // Long areas are cut with crossings every 40 m or so.
          const n = Math.max(1, Math.round((a.z1 - a.z0 + S) / (40 * M + S))), len = (a.z1 - a.z0 - (n - 1) * S) / n
          return [...Array(n)].map((_, k): Area => ({ ...a, z0: a.z0 + k * (len + S), z1: a.z0 + k * (len + S) + len, sides: { ...a.sides, E: 'lane', W: 'lane' } }))
        }))
      }
      return out
    }
    default:
      return null
  }
}

// ---------------- the library, sorted for the wizard ----------------

interface ModuleCand {
  m: CityModule
  tris: number
  tex: Set<string>
  /** How well it suits the setting. */
  weight: number
}

interface GroupCand { g: CityGroup; tris: number; tex: Set<string>; weight: number }

export interface CityStats {
  /** Modules placed (both halves), and how many different ones. */
  modules: number
  kinds: number
  groups: number
  wallProps: number
  /** Things put on flat roofs. */
  roofProps: number
  /** Modules for this setting left out because their walls are missing (hollow()), and why each was. */
  hollow: number
  leftOut: { name: string; why: string }[]
  /** Pieces that came with one they are never without, and pieces left out for want of theirs (wholes.ts). */
  completed: number
  dropped: number
  /** Areas left open (a park, how busy, nothing fitting, or the budget spent). */
  open: number
  triangles: number
  textures: number
  /** The modules' names, most used first. */
  names: string[]
}

export interface CityOptions extends PiecesOptions {
  /** What to build from (the tests pass their own; by default the Stilwater study's, cityModules.ts). */
  modules?: CityModule[]
  groups?: CityGroup[]
  /** Joined pieces to place as one (the library's own by default; none when the tests pass their own modules). */
  structures?: CityStructure[]
  rule?: (e: GameObjectEntry) => PlacementRule
  /** The player's corrections to modules and groups (labels.ts: the ones marked wrong are left out). */
  cityLabels?: CityLabels
}

/** Every model's placement rule, worked out once per library (placement.ts), with the player's corrections. */
const rulesFor = new WeakMap<GameObjectEntry[], Map<string, PlacementRule>>()
function libraryRule(entries: GameObjectEntry[], o: CityOptions): (e: GameObjectEntry) => PlacementRule {
  let rules = rulesFor.get(entries)
  if (!rules) rulesFor.set(entries, rules = placementRules(entries))
  const base = (e: GameObjectEntry) => rules!.get(e.id) ?? { attach: 'ground', mayVary: ['turn'] } as PlacementRule
  return o.labels ? withPlacementLabels(o.labels, base) : base
}

/** The structures that stand on their own, as the wizard places them: buildings, and things for open ground. */
const standing = (all: CityStructure[], lib: Map<string, GameObjectEntry>, mods: CityModule[]) => {
  const where = all.length ? chunkSettings(mods) : new Map<string, WizardSetting[]>()
  return { modules: structureModules(all, lib, where), groups: structureGroups(all, lib, where) }
}
/** The library's own, worked out once per library. */
const ownStructures = new WeakMap<GameObjectEntry[], ReturnType<typeof standing>>()
function librarysOwn(entries: GameObjectEntry[], lib: Map<string, GameObjectEntry>, mods: CityModule[]) {
  let s = ownStructures.get(entries)
  if (!s) ownStructures.set(entries, s = standing(cityStructures(entries), lib, mods))
  return s
}

/** How solid (GameObjectEntry.eye) a shell or a hull has to be to count as walls. */
const SOLID_WALLS = 0.7
/** Share of the shell's plan its hull pieces have to cover to be its walls. */
const HULL_SHARE = 0.4
/** Pictures that are only windows and glass: what shows on a wall, not a wall. */
const WINDOW_PICTURE = /(^|_)(lrg|sm|up|big)?win(dow)?\d*[a-z]{0,3}[_.]|_g[hlm]\.\w+$/i
/** Pictures only walls and roofs wear. */
const WALL_PICTURE = /plaster|brick|stucco|siding|concrete|roof|shingle|wall\d*_/i
/** Shells open at street level by design, though nothing measured says so: a shed raised on legs, a radio mast. */
const OPEN_BY_DESIGN = /^(shack|rdrap\d+[a-z])$/
/** Shells whose measures look sound but which the game completes from pieces in other chunks: bare balcony rings, upper floors with nothing below. */
const leftInPieces = (e: GameObjectEntry) => (/^cdvk6a$/.test(e.name) && e.size[2] < 55) || /^(mallher1d|intolddwnt7a_hull)$/.test(e.name)

/**
 * Whether a city module has walls: something to build with, not a building's window frames, awnings or graffiti
 * left hanging where the game keeps its walls in another chunk. Null when it does, else why it doesn't.
 *
 * Its walls are its own shell when that is solid at eye height, or the solid hull pieces standing on it (the game
 * often keeps the walls as a kit piece). A shell open at street level still counts when it has floors of its own (an
 * arcade, a parking garage, a tower on columns).
 */
export function hollow(m: CityModule, lib: Map<string, GameObjectEntry>): string | null {
  const shell = m.parts.find((p) => p.layer === 'shell'), e = shell && lib.get(shell.id)
  if (!shell || !e) return null
  const foot = shell.at[1] + (e.sink ?? 0) + 1
  let hull = 0
  for (const p of m.parts) {
    if (p.layer !== 'kit' && p.layer !== 'detail') continue
    const q = lib.get(p.id)
    if (q && (q.eye ?? 0) >= SOLID_WALLS && q.size[2] >= 2 && p.at[1] <= foot) hull += Math.min(1, (q.size[0] * q.size[1]) / (e.size[0] * e.size[1]))
  }
  if (hull >= HULL_SHARE) return null
  if (identify(e).name === PAINT_LAYER) return 'Only the paint on walls that are not there'
  if (leftInPieces(e)) return 'Its walls are not in this piece of the city'
  const floors = m.levels.length
  if (!floors && e.tex.length && e.tex.every((t) => WINDOW_PICTURE.test(t))) return 'Only windows, without their walls'
  if (e.eye === undefined || e.eye >= SOLID_WALLS || OPEN_BY_DESIGN.test(e.name)) return null
  if (identify(e).building?.type === 'gas station') return null
  // Half open: any floor or flat roof of its own makes it a building; one under a pitched roof shows its walls' or roof's pictures.
  if (e.eye >= 0.5) return floors || e.tex.some((t) => WALL_PICTURE.test(t)) ? null : 'Pieces of a front, with no floor or roof'
  return floors >= 4 ? null : 'Open at street level, with no walls or floors of its own'
}

/** A group standing on red's half. */
export interface PlacedGroup extends Rect { g: CityGroup; rot: number; x: number; z: number; wall?: Dir }

/**
 * Builds wizard maps from city modules and groups; a new one per map (it keeps the palettes and the budget). Its
 * `pieces` go to wizardSample(): they fill the layout's areas with modules (fill), and fall back to single game
 * models in the layout's own plots when there is nothing to build from.
 */
export class GameCity implements CityHooks {
  readonly pieces: GamePieces
  readonly stats: CityStats = { modules: 0, kinds: 0, groups: 0, wallProps: 0, roofProps: 0, open: 0, triangles: 0, textures: 0, names: [], hollow: 0, leftOut: [], completed: 0, dropped: 0 }
  /** What the build found wrong, in plain words (shown in the wizard's summary). */
  readonly problems: string[] = []
  /** Red's half, as placed (the tests look at it). */
  readonly placed: Placed[] = []
  readonly placedGroups: PlacedGroup[] = []
  areas: Area[] = []
  /** Whether the last map was built from modules (false: it fell back to single game models). */
  used = false
  private readonly lib = new Map<string, GameObjectEntry>()
  private readonly modules: ModuleCand[]
  private readonly groupList: GroupCand[]
  /** Each model's placement rule (placement.ts, with the player's corrections). */
  readonly rule: (e: GameObjectEntry) => PlacementRule
  /** What each model is, with the player's corrections. */
  private readonly who: (e: GameObjectEntry) => GameIdentity
  private readonly r: Rng
  private readonly palette = new Map<string, number>()
  private readonly groupPalette = new Set<string>()
  /** Modules with a side that has no wall (openOf), by id: the game stands another building against it. */
  private readonly openTo = new Map<string, Side[]>()
  /** What completeParts did, by the parts it made. */
  private readonly mended = new Map<ModulePart[], { added: number; dropped: number }>()
  /** How high (metres) the street stood above a module's feet, where its ground or the library says (onOwnGround), by its parts. */
  private readonly streets = new Map<ModulePart[], number | undefined>()
  /** The parts of joined structures: a deck comes down with the posts it stands on, not to the floor by itself. */
  private readonly asOne = new Set<ModulePart[]>()
  /** Half the map's width and depth (units), to its outer wall. */
  private wall: [number, number] | null = null

  constructor(entries: GameObjectEntry[], o: CityOptions) {
    for (const e of entries) this.lib.set(e.id, e)
    this.rule = o.rule ?? libraryRule(entries, o)
    this.who = o.labels ? withLabels(o.labels, o.identify ?? identify) : o.identify ?? identify
    this.pieces = new GamePieces(entries, { ...o, rule: this.rule })
    this.pieces.city = this
    this.r = rng((o.seed ^ 0x2c1b3c6d) >>> 0)
    const suits = (s: WizardSetting[]) => (s.includes(o.setting) ? 2 : s.length ? 0 : 1)
    const cost = (parts: ModulePart[]) => {
      const tex = new Set<string>()
      let tris = 0
      for (const p of parts) {
        const e = this.lib.get(p.id)
        if (!e) return null
        tris += e.tris
        for (const t of e.tex) tex.add(t.toLowerCase())
      }
      return { tris, tex }
    }
    this.modules = []
    const cl = o.cityLabels
    const cut = o.modules ?? cityModules(entries, cl && correctionsTo(cl.modules))
    // (By what a correction was made for: a module's id can go to another one when the library is rebuilt.)
    const mine = cl ? matchCity(cut, cl.modules).keys : null
    // Loose pieces the city joins into something whole: buildings for the plots, free-standing things for open ground.
    const own = o.structures || o.modules ? standing(o.structures ?? [], this.lib, cut) : librarysOwn(entries, this.lib, cut)
    const copies = streetsByName(cut, this.lib)
    /** With every part's partners, and nothing that needs one it can't have (as the player left it when they checked it). */
    const whole = <T extends { parts: ModulePart[]; size: [number, number] }>(g: T): T => {
      const own = onOwnGround(g.parts, g.size, this.lib, this.who, copies), c = completeParts(own.parts, this.lib, this.rule, this.who)
      this.streets.set(c.parts, own.street)
      if (!c.added && !c.dropped) return own.parts === g.parts ? g : { ...g, parts: c.parts }
      const out = { ...g, parts: c.parts }
      this.mended.set(out.parts, c)
      return out
    }
    for (const m0 of [...(o.modules ?? (cl ? withCityLabels(cut, cl.modules) : cut)), ...own.modules]) {
      const checked = !!cl?.modules[mine?.get(m0.id) ?? '']?.ok
      if (!suits(m0.settings) && !(o.setting === 'docks' && m0.settings.includes('industrial'))) continue
      const m = checked || !m0.parts.every((p) => this.lib.has(p.id)) ? m0 : whole(m0)
      if (checked) this.streets.set(m.parts, onOwnGround(m.parts, m.size, this.lib, this.who, copies).street)
      // (The docks have few whole buildings of their own: the industrial yards' sheds and warehouses fill in, half as often.)
      const c = cost(m.parts), weight = suits(m.settings) || (o.setting === 'docks' && m.settings.includes('industrial') ? 1 : 0)
      // Every part must be in this player's library, or the module isn't whole.
      if (!c || !weight || !m.parts.length) continue
      // Bits of a building whose walls are elsewhere stay out, unless the player has checked it and says it is right.
      const open = openOf(m.parts, this.lib)
      if (open.length && !checked) this.openTo.set(m.id, open)
      const why = checked ? null : hollow(m, this.lib) ?? (open.length > 1 ? 'Only whole with other buildings against it on more than one side' : null)
        ?? (this.standsHigh(m) ? 'It stood far below its street in the city, and there is no telling how far' : null)
      if (why) { this.stats.hollow++; this.stats.leftOut.push({ name: m.name, why }); continue }
      this.modules.push({ m, tris: Math.max(m.tris, c.tris), tex: c.tex, weight })
    }
    this.groupList = []
    const cutGroups = o.groups ?? cityGroups(entries, cl && correctionsTo(cl.groups)), mineG = cl ? matchCity(cutGroups, cl.groups).keys : null
    for (const g00 of [...(o.groups ?? (cl ? withCityLabels(cutGroups, cl.groups) : cutGroups)), ...own.groups]) {
      if (!suits(g00.settings)) continue
      const g0 = !cl?.groups[mineG?.get(g00.id) ?? '']?.ok && g00.parts.every((p) => this.lib.has(p.id)) ? whole(g00) : g00
      const g = onItsWall(g0, (id) => { const e = this.lib.get(id); return !!e && this.rule(e).attach === 'wall' })
      // Roof things (a rooftop's lamps) don't go on the ground, whatever the study called where they stood.
      if (!g || g.parts.some((p) => { const e = this.lib.get(p.id); return !!e && this.rule(e).attach === 'roof' })) continue
      const c = cost(g.parts), weight = suits(g.settings)
      if (!c || !weight || !g.parts.length || g.anchor === 'roof') continue
      if (own.groups.includes(g00)) this.asOne.add(g.parts)
      this.groupList.push({ g, tris: c.tris, tex: c.tex, weight: weight * (1 + Math.log10(1 + g.seen) / 2) })
    }
  }

  /** Anything to build from for this setting: false until the Stilwater study fills cityModules(). */
  get ready() { return this.modules.length > 0 }

  // ---- budget ----

  private fits(tris: number, tex: Set<string>, share = 1) {
    const st = this.pieces.stats
    if (st.triangles + tris > TRI_BUDGET * share) return false
    let fresh = 0
    for (const t of tex) if (!this.pieces.hasTexture(t)) fresh++
    return st.textures + fresh <= TEXTURE_BUDGET
  }

  keepOut(): Part[] {
    if (!this.used) return []
    return mirror(...this.placed.map((p) => box(KEEP_OUT, [r2(p.x1 - p.x0), 8, r2(p.z1 - p.z0)], [r2(p.x), 1, r2(p.z)], PB.concrete)))
  }

  edgeAt(x: number, z: number, nx: number, nz: number): EdgeKind | undefined {
    if (!this.used) return undefined
    // (Blue's half is red's turned round.)
    for (const [px, pz, d] of [[x, z, dirOf(nx, nz)], [-x, -z, dirOf(-nx, -nz)]] as [number, number, Dir][]) for (const p of this.placed) {
      const e = edgeToward(p, d), [u, v] = along(d) === 0 ? [px, pz] : [pz, px]
      if (Math.abs(v - e.at) <= 1 && u >= e.from - 1 && u <= e.to + 1) return e.kind
    }
    return undefined
  }

  // ---- filling the layout ----

  fill(h: Half, o: WizardOptions): boolean {
    this.used = false
    if (!this.ready) return false
    const areas = cityFrame(h, o)
    if (!areas?.length) return false
    this.areas = areas
    this.wall = [h.W / 2, h.D / 2]
    const fill = busyness(busyOf(o)).fill
    // Busier maps build on more of their areas; the rest are open lots.
    const build = Math.min(1, fill + (o.layout === 'heights' ? 0.05 : 0.35))
    areas.forEach((a, i) => {
      if (a.park || !this.r.chance(build)) { this.stats.open++; return }
      if (!this.fillArea(a, i)) this.stats.open++
    })
    if (!this.placed.length) return false
    this.used = true
    for (const p of this.placed) h.take({ x: p.x, z: p.z, w: p.x1 - p.x0, d: p.z1 - p.z0 })
    this.placeGroups(h, fill)
    this.wallProps(h, fill)
    this.roofProps(fill)
    this.check(h)
    for (const p of this.placed) h.parts.push(...this.standIns(p.m.parts, p.x, p.z, p.rot, p.m.name))
    for (const g of this.placedGroups) h.parts.push(...this.standIns(g.g.parts, g.x, g.z, g.rot, g.g.name, !!g.wall))
    h.parts.push(...this.onRoofs)
    for (const c of [...this.placed.map((p) => p.m.parts), ...this.placedGroups.map((g) => g.g.parts)].map((l) => this.mended.get(l))) if (c) { this.stats.completed += 2 * c.added; this.stats.dropped += 2 * c.dropped }
    const counts = [...this.palette.entries()].sort((a, b) => b[1] - a[1])
    this.stats.kinds = counts.length
    this.stats.names = counts.map(([id]) => this.modules.find((c) => c.m.id === id)!.m.name)
    this.stats.triangles = this.pieces.stats.triangles
    this.stats.textures = this.pieces.stats.textures
    return true
  }

  /** Rows of modules along an area's street sides: the front row facing its main street, a back row facing the other. */
  private fillArea(a: Area, index: number): boolean {
    const before = this.placed.length
    const fronts = (DIRS.filter((d) => a.sides[d] === 'lane') as Dir[])
      // The longest street side first, the middle of the map (south) on a tie.
      .sort((x, y) => sideLen(a, y) - sideLen(a, x) || (y === 'S' ? 1 : 0) - (x === 'S' ? 1 : 0))
    if (!fronts.length) return false
    const F = fronts[0]
    this.row(a, index, F)
    if (a.sides[OPP[F]] === 'lane') this.row(a, index, OPP[F])
    return this.placed.length > before
  }

  /** One row: modules with a street-ish side facing `F`, from one end of the area to the other. */
  private row(a: Area, index: number, F: Dir) {
    const L = sideLen(a, F), Dp = F === 'N' || F === 'S' ? a.z1 - a.z0 : a.x1 - a.x0
    // u runs along the row, v from the front edge into the area.
    const rect = (u0: number, u1: number, v0: number, v1: number): Rect =>
      F === 'S' ? { x0: a.x0 + u0, x1: a.x0 + u1, z0: a.z1 - v1, z1: a.z1 - v0 }
        : F === 'N' ? { x0: a.x1 - u1, x1: a.x1 - u0, z0: a.z0 + v0, z1: a.z0 + v1 }
          : F === 'E' ? { x0: a.x1 - v1, x1: a.x1 - v0, z0: a.z0 + u0, z1: a.z0 + u1 }
            : { x0: a.x0 + v0, x1: a.x0 + v1, z0: a.z1 - u1, z1: a.z1 - u0 }
    let u = 0
    for (let guard = 0; guard < 40 && u < L - 4 * M; guard++) {
      const options: { p: Placed; w: number; width: number }[] = []
      for (const c of this.modules) {
        const fresh = !this.palette.has(c.m.id)
        if (fresh && this.palette.size >= MODULE_PALETTE) continue
        if (!this.fits(c.tris * 2, c.tex, MODULE_SHARE)) continue
        // Its best side for a street faces the street (a shop front, not its back wall).
        const best = Math.max(...SIDES.map((s) => FRONT[edgeOf(c.m, s).kind] ?? 0))
        for (const s of SIDES) {
          const e = edgeOf(c.m, s), pref = FRONT[e.kind]
          if (!pref || pref < best) continue
          const rot = rotFor(s, F)
          const [fw, fd] = footprintOf(c.m.size, rot)
          const [width, depth] = F === 'N' || F === 'S' ? [fw, fd] : [fd, fw]
          if (depth > Dp + EPS) continue
          for (const gap of [0, ALLEY]) {
            if (u + gap + width > L + EPS) continue
            // Against the front street, or against the back when that leaves too thin a slot behind it.
            for (const v0 of Dp - depth < ALLEY ? [0, Dp - depth] : [0]) {
              const r = rect(u + gap, u + gap + width, v0, v0 + depth)
              const p: Placed = { ...r, m: c.m, rot, x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, area: index }
              if (!this.allowed(p, a)) continue
              const fill = (depth / Dp) * Math.min(1, width / Math.max(1, L - u))
              options.push({ p, width: gap + width, w: c.weight * pref * (0.2 + fill) * (gap ? 1 : 1.5) * (fresh ? 1 : 2) })
            }
          }
        }
      }
      if (!options.length) { u += ALLEY; continue }
      let x = this.r.next() * options.reduce((t, q) => t + q.w, 0)
      const pick = options.find((q) => (x -= q.w) <= 0) ?? options[options.length - 1]
      this.place(pick.p)
      u += pick.width
    }
  }

  private place(p: Placed) {
    const c = this.modules.find((q) => q.m.id === p.m.id)!
    this.placed.push(p)
    this.palette.set(p.m.id, (this.palette.get(p.m.id) ?? 0) + 2)
    this.pieces.spend(c.tris * 2, c.tex)
    this.stats.modules += 2
  }

  /**
   * Whether a module may stand here: inside its area, clear of the others (touching only where their edges join, or
   * an alley apart), its openings onto ground players can use, and no fenced-off level within a jump of a neighbour's.
   */
  allowed(p: Placed, a: Area): boolean {
    if (p.x0 < a.x0 - EPS || p.x1 > a.x1 + EPS || p.z0 < a.z0 - EPS || p.z1 > a.z1 + EPS) return false
    if (!this.insideWall(p.m, p.x, p.z, p.rot)) return false
    for (const q of this.placed) {
      const { gap, dir } = apart(p, q)
      if (gap < -EPS) return false
      if (gap <= EPS) { if (!joinOk(p, q)) return false }
      // Facing each other across a slot too narrow to walk down.
      else if (dir && gap < ALLEY - EPS) return false
      if (dir && gap < FENCE_GAP && fencedReach(p.m, q.m, this.downOf(p.m), this.downOf(q.m))) return false
    }
    if (this.openTo.has(p.m.id) && !this.openTo.get(p.m.id)!.every((s) => this.closed(p, sideDir(s, p.rot)))) return false
    // Each keeps a way out onto open ground: openings that only lead into each other close both in.
    const all = [...this.placed, p]
    for (const x of [p, ...this.placed.filter((q) => apart(p, q).gap <= EPS && apart(p, q).dir)]) if (hasOpenings(x.m) && !freeOpening(x, all)) return false
    // Openings toward the area's outer wall need room to walk out of them.
    for (const d of DIRS) {
      if (a.sides[d] !== 'edge') continue
      const room = d === 'E' ? a.x1 - p.x1 : d === 'W' ? p.x0 - a.x0 : d === 'S' ? a.z1 - p.z1 : p.z0 - a.z0
      if (room + 3 < ALLEY && edgeToward(p, d).spans.length) return false
    }
    return true
  }

  /** How far everything of a set reaches from its middle, standing turned `rot` (units), worked out once per turn. */
  private reachOf(s: CityModule | CityGroup, rot: number): Rect {
    const key = s.id + '@' + rot
    let r = this.reaches.get(key)
    if (!r) {
      const b = this.standIns(s.parts, 0, 0, rot, s.name, true).map((p) => { const [w, d] = across(p); return rectOf(p.at[0], p.at[2], w, d) })
      this.reaches.set(key, r = { x0: Math.min(0, ...b.map((q) => q.x0)), x1: Math.max(0, ...b.map((q) => q.x1)), z0: Math.min(0, ...b.map((q) => q.z0)), z1: Math.max(0, ...b.map((q) => q.z1)) })
    }
    return r
  }
  private readonly reaches = new Map<string, Rect>()

  /** Whether nothing of a set standing here (its fences, its awnings, its paving) reaches into the map's outer wall. */
  private insideWall(s: CityModule | CityGroup, x: number, z: number, rot: number): boolean {
    if (!this.wall) return true
    const r = this.reachOf(s, rot), [X, Z] = this.wall
    return x + r.x0 >= -X && x + r.x1 <= X && z + r.z0 >= -Z && z + r.z1 <= Z
  }

  /** How far (metres) a module's building goes down into the floor (settle), worked out once. */
  private downOf(m: CityModule): number {
    let d = this.downs.get(m)
    if (d === undefined) {
      const id = m.parts.find((p) => p.layer === 'shell')?.id, shell = this.standIns(m.parts, 0, 0, 0, m.name).find((p) => p.game!.id === id)
      this.downs.set(m, d = shell ? Math.max(0, FLOOR - shell.at[1]) / M : 0)
    }
    return d
  }
  private readonly downs = new WeakMap<CityModule, number>()

  /**
   * Whether what stands round a building says its street was far above where it would stand here: nothing says how far
   * for sure, or the library says one height and most of the things round it another.
   */
  private standsHigh(m: CityModule): boolean {
    const g = groundRound(m.parts, this.lib)
    if (!g || (this.streets.get(m.parts) !== undefined && (g.n < 3 || 2 * g.n < g.of))) return false
    return g.at > STANDS_HIGH && g.at - this.downOf(m) > STANDS_HIGH
  }

  /** A placed module's stand-ins, worked out once. */
  private partsOf(p: Placed): Part[] {
    let parts = this.settled.get(p)
    if (!parts) { parts = this.standIns(p.m.parts, p.x, p.z, p.rot, p.m.name); this.settled.set(p, parts) }
    return parts
  }

  /**
   * Whether a building with no wall on the side facing `d` has another building's wall right against it there, all
   * along and nearly as high (one with a wall on that side of its own): then nobody sees in.
   */
  private closed(p: Placed, d: Dir): boolean {
    const next = this.placed.filter((q) => apart(p, q).gap <= EPS && !this.openTo.get(q.m.id)?.some((s) => sideDir(s, q.rot) === OPP[d]))
    if (!next.length) return false
    const id = p.m.parts.find((q) => q.layer === 'shell')?.id, shell = this.standIns(p.m.parts, p.x, p.z, p.rot, p.m.name).find((q) => q.game!.id === id)
    if (!shell) return false
    const flat = (shell.rot ?? 0) % 180 === 90, [w, dp] = flat ? [shell.size[2], shell.size[0]] : [shell.size[0], shell.size[2]]
    const by = next.flatMap((q) => this.partsOf(q))
      .filter((q) => (this.lib.get(q.game!.id)?.eye ?? 0) >= SOLID_WALLS && q.at[1] <= FLOOR + 0.3 * M && q.at[1] + q.size[1] >= FLOOR + 0.8 * (shell.at[1] + shell.size[1] - FLOOR))
    const out = 0.4 * M
    return [-0.45, -0.2, 0, 0.2, 0.45].every((f) => {
      const x = shell.at[0] + (d === 'E' ? w / 2 + out : d === 'W' ? -w / 2 - out : f * w), z = shell.at[2] + (d === 'S' ? dp / 2 + out : d === 'N' ? -dp / 2 - out : f * dp)
      return by.some((q) => over(q, x, z, 0.1 * M))
    })
  }

  // ---- groups and wall things ----

  /** Open ground the groups and props may take: clear of modules, other groups, the layout's pieces and every opening's way in. */
  private free(h: Half, r: Rect, margin: number, own?: Placed): boolean {
    // Inside red's half, off the spawn strip and the middle, clear of what the layout took (touching is fine).
    if (!h.fits({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, w: r.x1 - r.x0, d: r.z1 - r.z0 }, 0)) return false
    for (const q of this.placed) {
      const { gap } = apart(r, q)
      if (gap < (q === own ? -EPS : margin)) return false
      // The way into every opening stays clear (an alley's width out from it).
      for (const d of DIRS) {
        const e = edgeToward(q, d)
        for (const s of e.spans) {
          const zone: Rect = d === 'N' || d === 'S'
            ? { x0: s[0] - M, x1: s[1] + M, z0: d === 'S' ? q.z1 : q.z0 - ALLEY, z1: d === 'S' ? q.z1 + ALLEY : q.z0 }
            : { x0: d === 'E' ? q.x1 : q.x0 - ALLEY, x1: d === 'E' ? q.x1 + ALLEY : q.x0, z0: s[0] - M, z1: s[1] + M }
          if (apart(r, zone).gap < -EPS) return false
        }
      }
    }
    return this.placedGroups.every((g) => apart(r, g).gap >= margin)
  }

  private pickGroup(anchor: CityGroup['anchor']): GroupCand | null {
    const ok = this.groupList.filter((c) => c.g.anchor === anchor && (this.groupPalette.has(c.g.id) || this.groupPalette.size < GROUP_PALETTE)
      && this.fits(c.tris * 2, c.tex))
    if (!ok.length) return null
    let x = this.r.next() * ok.reduce((t, c) => t + c.weight * (this.groupPalette.has(c.g.id) ? 3 : 1), 0)
    return ok.find((c) => (x -= c.weight * (this.groupPalette.has(c.g.id) ? 3 : 1)) <= 0) ?? ok[ok.length - 1]
  }

  private useGroup(c: GroupCand, pg: PlacedGroup) {
    this.placedGroups.push(pg)
    this.groupPalette.add(c.g.id)
    this.pieces.spend(c.tris * 2, c.tex)
    this.stats.groups += 2
  }

  /** Spots along modules' outside walls (no openings there), facing open ground: where wall groups and wall things go. */
  private wallSpots(): { p: Placed; d: Dir; from: number; to: number }[] {
    const out: { p: Placed; d: Dir; from: number; to: number }[] = []
    for (const p of this.placed) for (const d of DIRS) {
      const e = edgeToward(p, d)
      if (e.kind !== 'wall') continue
      // Runs of the wall between its openings (and a metre clear of each).
      const cuts = [...e.spans].sort((a, b) => a[0] - b[0])
      let from = e.from
      for (const s of [...cuts, [e.to + M, e.to + M] as [number, number]]) {
        const to = Math.min(e.to, s[0] - M)
        if (to - from >= 2 * M) out.push({ p, d, from, to })
        from = Math.max(from, s[1] + M)
      }
    }
    return out
  }

  /**
   * How far in from `spot`'s side the module's own wall is behind a thing w across (units) at `t` along it, from the
   * floor to `top` metres; null when there is none right behind it: a side the study calls a wall may be a low kit
   * wall, or the building set back from it. The thing goes flush on that wall, not on the module's edge.
   */
  private walled(spot: { p: Placed; d: Dir }, t: number, w: number, top: number): number | null {
    const { p, d } = spot
    const parts = this.partsOf(p)
    const out = d === 'S' || d === 'E' ? 1 : -1, edge = d === 'S' ? p.z1 : d === 'N' ? p.z0 : d === 'E' ? p.x1 : p.x0, k = along(d) === 0 ? 2 : 0
    // The outermost solid model behind each of three points across it.
    const face = (u: number) => {
      let best = Infinity
      for (const q of parts) {
        if (q.at[1] > FLOOR + 0.3 * M || q.at[1] + q.size[1] < FLOOR + top * M || this.wallEye(q.game!.id) < SOLID_WALLS || Math.min(q.size[0], q.size[2]) < 0.1 * M) continue
        const turned = (q.rot ?? 0) % 180 === 90, half = (k === 2) === turned ? q.size[0] / 2 : q.size[2] / 2, own = this.lib.get(q.game!.id)?.walls?.[SIDES.indexOf(sideFacing(q.rot ?? 0, d))] ?? 0, in_ = (edge - (q.at[k] + out * half)) * out + own * M
        if (own < 0) continue
        if (in_ < -0.1 * M || in_ > WALL_SET_BACK * M || in_ >= best) continue
        const at = edge - out * (in_ + 0.1 * M)
        if (over(q, k === 2 ? u : at, k === 2 ? at : u, 0)) best = in_
      }
      return best
    }
    const f = [-0.4, 0, 0.4].map((s) => face(t + s * w))
    return Math.max(...f) - Math.min(...f) <= 0.1 * M ? Math.max(...f) : null
  }
  private readonly settled = new Map<Placed, Part[]>()
  /** How solid a model is as a wall: as measured; what is too small to have been measured is none (a building is). */
  private wallEye(id: string): number { const e = this.lib.get(id); return e?.eye ?? (e && this.who(e).role === 'building' ? 1 : 0) }

  /** A thing w across and dep deep (units) with its back to `spot`'s wall, at `t` along it. */
  private againstWall(spot: { p: Placed; d: Dir }, t: number, w: number, dep: number): Rect {
    const { p, d } = spot
    return d === 'S' ? { x0: t - w / 2, x1: t + w / 2, z0: p.z1, z1: p.z1 + dep } : d === 'N' ? { x0: t - w / 2, x1: t + w / 2, z0: p.z0 - dep, z1: p.z0 }
      : d === 'E' ? { x0: p.x1, x1: p.x1 + dep, z0: t - w / 2, z1: t + w / 2 } : { x0: p.x0 - dep, x1: p.x0, z0: t - w / 2, z1: t + w / 2 }
  }

  private placeGroups(h: Half, fill: number) {
    if (!this.groupList.length) return
    // Against walls: the group's back to a module's wall, an alley's width left clear in front of it.
    const walls = this.wallSpots()
    const wallCount = Math.round(1 + 4 * fill)
    for (let k = 0, tries = 0; k < wallCount && tries < 40 && walls.length; tries++) {
      const spot = walls[Math.floor(this.r.next() * walls.length)]
      const c = this.pickGroup('wall')
      if (!c) break
      const rot = rotFor(c.g.back ?? '-z', OPP[spot.d])
      const [fw, fd] = footprintOf(c.g.size, rot)
      const w = spot.d === 'N' || spot.d === 'S' ? fw : fd, dep = spot.d === 'N' || spot.d === 'S' ? fd : fw
      if (spot.to - spot.from < w) continue
      const t = spot.from + w / 2 + this.r.next() * (spot.to - spot.from - w)
      const r = this.againstWall(spot, t, w, dep)
      // Room to walk past in front of it.
      const ahead = this.againstWall(spot, t, w, dep + ALLEY)
      let back: number | null
      if (!this.free(h, r, M, spot.p) || !this.free(h, ahead, 0, spot.p) || (back = this.walled(spot, t, w, wallTop(c.g, this.lib))) === null) continue
      const mid = against(r, spot.d, back)
      if (!this.insideWall(c.g, mid.x, mid.z, rot)) continue
      this.useGroup(c, { ...r, g: c.g, rot, ...mid, wall: spot.d })
      h.take({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, w: r.x1 - r.x0, d: r.z1 - r.z0 })
      k++
    }
    // On open ground: lots, yards, the edges of streets.
    const groundCount = Math.round(2 + 6 * fill)
    const { W, D, strip } = h
    for (let k = 0, tries = 0; k < groundCount && tries < 120; tries++) {
      const c = this.pickGroup('ground')
      if (!c) break
      const rot = [0, 90, 180, 270][Math.floor(this.r.next() * 4)]
      const [fw, fd] = footprintOf(c.g.size, rot)
      const x = this.r.range(-W / 2 + 6 + fw / 2, W / 2 - 6 - fw / 2), z = this.r.range(-D / 2 + strip + 4 + fd / 2, -6 - fd / 2)
      const r = rectOf(x, z, fw, fd)
      if (!this.free(h, r, ALLEY) || !this.insideWall(c.g, x, z, rot)) continue
      this.useGroup(c, { ...r, g: c.g, rot, x, z })
      h.take({ x, z, w: fw, d: fd })
      k++
    }
  }

  /** Single wall things (their rule says 'wall'), with their back to a module's wall, facing out. */
  private wallProps(h: Half, fill: number) {
    // At the height the game mostly hangs them.
    const mount = (e: GameObjectEntry) => this.rule(e).mountHeight ?? 0
    const things = [...this.lib.values()].filter((e) => {
      const rl = this.rule(e)
      // (Never a loose piece of a building: a window, a handrail; nor what hangs on the walls of rooms: a power socket, a
      // clock, a gun. Without a height the game hangs it at, there is no telling where it goes.)
      return rl.attach === 'wall' && this.who(e).role === 'prop' && !rl.onlyOn?.length && !rl.needs?.length && mount(e) >= WALL_THING.low && WALL_THING.outside.test(this.who(e).name) && e.size[2] <= WALL_THING.tall && e.seen >= 2 && e.tris <= 4000
    }).sort((a, b) => b.seen - a.seen || a.id.localeCompare(b.id)).slice(0, 40)
    if (!things.length) return
    const walls = this.wallSpots()
    const count = Math.round(2 * fill * 3)
    const used = new Set<string>()
    for (let k = 0, tries = 0; k < count && tries < 40 && walls.length; tries++) {
      const pool = things.filter((e) => used.has(e.id) || used.size < 3)
      const e = pool[Math.floor(this.r.next() * pool.length)], rl = this.rule(e)
      if (!this.fits(e.tris * 2, new Set(e.tex.map((t) => t.toLowerCase())))) continue
      const spot = walls[Math.floor(this.r.next() * walls.length)]
      // Only on a wall tall enough to hold it (its module's roof).
      const top = Math.max(3, ...levels(spot.p.m, this.downOf(spot.p.m)).map((l) => l.h))
      if (mount(e) + e.size[2] > top) continue
      // The side that faces out from the wall faces away from it.
      const facing = rl.facing ?? '+z'
      const rot = rotFor(facing, spot.d)
      // Its long side along the wall: across its own X when it faces ±Z, across Z when it faces ±X.
      const own: [number, number] = facing === '+x' || facing === '-x' ? [e.size[1], e.size[0]] : [e.size[0], e.size[1]]
      const [fw, fd] = footprintOf(own, rot)
      const w = spot.d === 'N' || spot.d === 'S' ? fw : fd, dep = spot.d === 'N' || spot.d === 'S' ? fd : fw
      if (spot.to - spot.from < w) continue
      const t = spot.from + w / 2 + this.r.next() * (spot.to - spot.from - w)
      const r = this.againstWall(spot, t, w, dep)
      const clear = this.againstWall(spot, t, w, dep + Math.max(ALLEY, (rl.clearFront ?? 0) * M))
      let back: number | null
      if (!this.free(h, r, M, spot.p) || !this.free(h, clear, 0, spot.p) || (back = this.walled(spot, t, w, mount(e) + e.size[2])) === null) continue
      const g: CityGroup = { id: 'wall:' + e.id, name: e.name, kind: 'decor', settings: [], anchor: 'wall', size: own, parts: [{ id: e.id, at: [0, mount(e), 0], yaw: 0, layer: 'prop', ext: own }], seen: e.seen, examples: [] }
      this.placedGroups.push({ ...r, g, rot, ...against(r, spot.d, back), wall: spot.d })
      h.take({ x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, w: r.x1 - r.x0, d: r.z1 - r.z0 })
      this.pieces.spend(e.tris * 2, new Set(e.tex.map((t) => t.toLowerCase())))
      used.add(e.id)
      this.stats.wallProps += 2
      k++
    }
  }

  /** Stand-ins on the modules' roofs (red's half). */
  private readonly onRoofs: Part[] = []

  /**
   * Roof things (an air conditioner, a vent: their rule says 'roof') on the flat roofs of modules that have few of
   * their own, where the building's middle is: a roof is flat when one of the module's levels is just under its top.
   */
  private roofProps(fill: number) {
    const things = [...this.lib.values()].filter((e) => {
      const rl = this.rule(e)
      return rl.attach === 'roof' && this.who(e).role === 'prop' && !rl.needs?.length && !rl.onlyOn?.length && e.seen >= 3 && e.tris <= 1500
        && e.size[0] <= ROOF_THING.long && e.size[2] >= ROOF_THING.low && e.size[2] <= ROOF_THING.high
    }).sort((a, b) => b.seen - a.seen || a.id.localeCompare(b.id)).slice(0, 12)
    if (!things.length) return
    const used = new Set<string>()
    for (const p of this.placed) {
      const shellPart = p.m.parts.find((q) => q.layer === 'shell'), e = shellPart && this.lib.get(shellPart.id)
      if (!e || (e.eye ?? 0) < SOLID_WALLS || !this.r.chance(0.4 + fill / 2)) continue
      const roof = Math.max(0, ...p.m.levels.map((l) => l.height)), top = shellPart.at[1] + e.size[2]
      if (!roof || top - roof > PARAPET || top - roof < -0.1) continue
      const parts = this.partsOf(p), shell = parts.find((q) => q.game!.id === e.id)
      if (!shell) continue
      const y = shell.at[1] + (roof - shellPart.at[1]) * M
      const pool = things.filter((t) => used.has(t.id) || used.size < 2), t = pool[Math.floor(this.r.next() * pool.length)]
      const tex = new Set(t.tex.map((x) => x.toLowerCase()))
      if (!this.fits(t.tris * 2, tex)) continue
      const x = shell.at[0], z = shell.at[2], clear = t.size[0] * M
      if (parts.some((q) => q !== shell && q.at[1] + q.size[1] > y + 0.2 * M && over(q, x, z, clear))) continue
      this.onRoofs.push(exactStandIn(t, 'Stilwater prop', [x, y, z], p.rot, p.m.name))
      this.pieces.spend(t.tris * 2, tex)
      used.add(t.id)
      this.stats.roofProps += 2
    }
  }

  // ---- checks ----

  /**
   * Every module whose upper levels players can reach must be reachable from the spawns: across open ground to one
   * of its openings, or through a neighbour whose opening lines up with it. Open ground nobody can get to is noted.
   */
  private check(h: Half) {
    const reach = reachability(h, this.placed, this.placedGroups)
    for (const [i, p] of this.placed.entries()) {
      const up = levels(p.m, this.downOf(p.m)).filter((l) => l.open && l.h > JUMP)
      if (!reach.modules[i] && up.length) this.problems.push(`${p.m.name}: its upper floors can be reached from inside it, but players can't get into it from the rest of the map.`)
    }
    if (!reach.middle) this.problems.push('Modules wall the spawns off from the middle of the map: players can\'t get from one to the other.')
    if (reach.pocketsM2 >= 20) this.problems.push(`About ${Math.round(reach.pocketsM2)} m² of ground on each side is closed in by modules, out of players' reach.`)
    if (this.stats.open && this.pieces.stats.triangles >= TRI_BUDGET * MODULE_SHARE * 0.9) this.problems.push('The triangle budget ran out before every area had a module: the rest are left as open lots.')
  }

  // ---- stand-ins ----

  /** Units numbered so far (below 0: GamePieces numbers its own above). */
  private unitsMade = 0

  /** How a part of a set settles once its model is in (GamePart.stands); undefined for its building. */
  private stands(q: ModulePart, paired: boolean): 'floor' | 'wall' | 'set' | undefined {
    const e = this.lib.get(q.id)!, role = this.who(e).role, a = this.rule(e).attach
    if (q.layer === 'shell' || role === 'building') return undefined
    // (A planter goes by "ground" too: a small thing with sides is a thing.)
    if (role === 'ground') return e.size[2] >= GROUND_THING.low && e.size[2] <= GROUND_THING.high && e.size[0] < GROUND_THING.wide ? 'floor' : 'set'
    // (An arena's upper ring, a run of train track: nothing anybody put down there.)
    if (e.size[0] > LOOSE_LONG && this.who(e).kind !== 'vehicle') return 'set'
    // (Hangs, as far as the city could tell, but down by the ground: a gravestone whose lawn is in another chunk.)
    if (role === 'prop' && a === 'hang' && q.at[1] < BY_THE_GROUND) return 'floor'
    if (a === 'wall' || a === 'hang') return role === 'prop' ? 'wall' : 'set'
    if (a !== 'ground') return 'set'
    return role === 'piece' && !paired && !BY_ITSELF.test(this.who(e).name) ? 'set' : 'floor'
  }

  /** Stand-ins for a module's or group's parts, its frame's origin at (x, z) turned `rot` (units, degrees), set down on the floor (settle), less what nothing holds up. `atWall`: its back is to a module's wall, which holds its wall things. */
  standIns(parts: ModulePart[], x: number, z: number, rot: number, from: string, atWall = false): Part[] {
    const shelled = parts.some((q) => q.layer === 'shell')
    const placed = parts.map((q) => {
      const [dx, dz] = gamePoint(q.at[0], q.at[2], rot)
      // The box only stands in for the model in the passes that follow; the model itself goes exactly here.
      // Its box the part's own size across, where the study gives it.
      return exactStandIn(this.lib.get(q.id)!, 'Stilwater ' + q.layer, [x + dx, FLOOR + q.at[1] * M, z + dz], rot + q.yaw, from, q.ext)
    })
    const unit = this.asOne.has(parts) ? parts.map(() => 0) : units(parts, this.lib, this.rule, this.who)
    if (!this.asOne.has(parts)) {
      const first = unit.map((u) => this.unitsMade + u)
      parts.forEach((q, i) => { const stands = this.stands(q, unit.filter((u) => u === unit[i]).length > 1); if (stands) placed[i].game = { ...placed[i].game!, stands, unit: { n: -1 - first[i], x: placed[unit[i]].at[0], z: placed[unit[i]].at[2] } } })
      this.unitsMade += parts.length
    }
    return held(settle(placed, parts.map((q) => q.layer), (p) => {
      const e = this.lib.get(p.game!.id), a = e && this.rule(e).attach
      return a === 'wall' || a === 'hang' || (a === 'building' && shelled) ? a : a === 'ground' || a === 'roof' || onGround(e) ? 'ground' : 'hang'
    }, unit, { street: ((v) => (v === undefined ? v : v * M))(this.streets.get(parts)), sheets: parts.map((q) => { const kind = sheetOf(q, parts, this.lib, this.who); return kind && { kind, deep: sheetSinks(this.lib.get(q.id)!) * M } }), sinks: parts.map((q) => { const e = this.lib.get(q.id)!, by = sinkOf(e); return { by: by * M, unsure: by !== (e.sits?.sink ?? 0) } }) }), FLOOR, atWall ? (p) => { const e = this.lib.get(p.game!.id); return !!e && this.rule(e).attach === 'wall' } : undefined)
  }
}

/** The map's floor (units): where a module's building feet go before settle() and what its yards come down onto. */
const FLOOR = 1
/** Ground round the building above its feet that the building goes down into the floor for, at most (metres). */
const MAX_SETTLE = 1.2
/** The same where the street's height is known (onOwnGround). */
const MAX_STREET = 4.2
/** Metres: ground no bigger than this, with sides this high, is a thing standing on it (a planter). */
const GROUND_THING = { low: 0.3, high: 3, wide: 8 }
/** Metres: nothing hangs this low. */
const BY_THE_GROUND = 0.8
/** Metres: a longer thing is a part of the place. */
const LOOSE_LONG = 12
/** Pieces that stand like things, not as a part of their building. */
const BY_ITSELF = / (base|lid|foot|pillar|post)$/i
/** Metres over the street a building may be left standing before it stays out. */
const STANDS_HIGH = 0.8
/** How far (metres) from that a sheet may lie and still be part of it. */
const SAME_GROUND = 0.35

/** What a set knows of its own ground: how high the street stood above its feet (units; undefined: nothing says), which parts are sheets of it (wholes.ts sheetOf), and how deep each part's foot goes in the ground (units, stand.ts; `unsure`: the city has it deeper, so it says nothing about the street). */
export interface OwnGround { street?: number; sheets: ({ kind: 'ground' | 'piece'; deep: number } | null)[]; sinks?: { by: number; unsure: boolean }[] }

/** A stand-in's size across X and Z as it stands, turned any way. */
function across(p: Part): [number, number] {
  const t = ((p.rot ?? 0) * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t))
  return [c * p.size[0] + s * p.size[2], s * p.size[0] + c * p.size[2]]
}

/** Stands on the floor (or a roof) rather than on a wall or hanging, where the city has it (sits.ts). */
const onGround = (e: GameObjectEntry | undefined) => !e?.sits?.n || e.sits.ground + e.sits.roof >= e.sits.wall + e.sits.hang

/**
 * A module's or group's stand-ins, placed as Stilwater has them, set down on the map's flat floor. Stilwater's
 * streets slope and step (a house's yard a metre above its foundations, a sidewalk climbing along a block), so
 * placed exactly as cut its yard's fences, tables and bins stand in the air or sink into the floor. The building
 * goes down as far as the ground round it stood above its feet (as it is sunk into the street in the city), with
 * all in and on it; every model standing on the ground outside it (`how`) comes down (or up) onto the floor, and
 * what stands on that model with it; what hangs on a model moves with the model. A module's wall things outside its
 * building with none of its models behind them (on a wall the study didn't cut out) are left out. (A group placed
 * against a wall has that wall behind it.) `unit`: parts with the same number come down as one, as their lowest does
 * (a fence and its posts).
 *
 * `own`: the ground the set brings. Every sheet of it lies on the map's floor, wherever its middle is, and the building
 * goes down to where it stood in the street; paving that belonged to another height is left out.
 */
export function settle(parts: Part[], layers: PartLayer[], how: (p: Part) => 'ground' | 'wall' | 'hang' | 'building', unit?: number[], own?: OwnGround): Part[] {
  const sheet = (i: number) => own?.sheets[i] ?? null
  const shells = parts.filter((_, i) => layers[i] === 'shell')
  const inShell = (p: Part, margin: number) => shells.some((s) => over(s, p.at[0], p.at[2], margin))
  const deep = (i: number) => sheet(i)?.deep ?? own?.sinks?.[i]?.by ?? 0
  const kinds = parts.map(how), ground = kinds.map((k, i) => k === 'ground' || !!sheet(i))
  // What a model stood on where it was cut: the highest model under its middle whose top is about at its feet.
  const support = (i: number) => {
    const p = parts[i], y = p.at[1]
    let best = -1
    parts.forEach((q, j) => {
      if (j === i || !ground[j] || q.at[1] >= y - 0.05 * M) return
      const top = q.at[1] + q.size[1]
      if (top < y - 0.4 * M || top > y + 0.25 * M || !over(q, p.at[0], p.at[2], 0.1 * M)) return
      if (best < 0 || top > parts[best].at[1] + parts[best].size[1]) best = j
    })
    return best
  }
  const outside = parts.map((p, i) => layers[i] !== 'shell' && !inShell(p, 0.3 * M))
  parts.forEach((_, i) => { if (sheet(i)) outside[i] = true })
  const held = parts.map((_, i) => (outside[i] && ground[i] && !sheet(i) ? support(i) : -1))
  // How high the ground round the building stood above its feet: the middle of what stood on it near the building.
  const feet = shells.length ? Math.min(...shells.map((s) => s.at[1])) : FLOOR
  const round = parts.map((p, i) => (outside[i] && ground[i] && !sheet(i) && !own?.sinks?.[i]?.unsure && (held[i] < 0 || sheet(held[i])) && inShell(p, 3 * M) ? p.at[1] + deep(i) - feet : NaN)).filter((v) => !isNaN(v)).sort((a, b) => a - b)
  const near = round.length ? round[Math.floor(round.length / 2)] : 0, street = own?.street
  // (Where the street is known it is the street: what stands near may be a post with its foot a metre down.)
  const yard = street === undefined || (round.length && Math.abs(near - street) <= SAME_GROUND * M) ? near : street
  const sinkBy = shells.length ? Math.min((street === undefined ? MAX_SETTLE : MAX_STREET) * M, Math.max(0, yard)) : 0
  // Paving of the building's kit that lay at another height than the street (a terrace, a car park up the hill).
  const elsewhere = (i: number) => shells.length > 0 && sheet(i)?.kind === 'piece' && Math.abs(parts[i].at[1] + sheet(i)!.deep - feet - sinkBy) > SAME_GROUND * M
  const lift = parts.map(() => NaN), joint: [number, number][] = []
  // The building with all in and on it, and what is made for it: its porch and its outside stairs, whose posts go down
  // into the ground past their lowest step.
  parts.forEach((_, i) => { if (!outside[i] || (kinds[i] === 'building' && !sheet(i) && shells.length)) lift[i] = FLOOR - feet - sinkBy })
  // Bottom up, so what a model stood on has moved before it.
  const order = parts.map((_, i) => i).filter((i) => outside[i] && ground[i]).sort((a, b) => parts[a].at[1] - parts[b].at[1])
  for (const i of order) lift[i] = held[i] >= 0 && !isNaN(lift[held[i]]) && !elsewhere(held[i]) ? lift[held[i]] : FLOOR - parts[i].at[1] - deep(i)
  // What hangs (a sign on a fence, a lamp on a post): with the nearest model it is on.
  parts.forEach((p, i) => {
    if (!isNaN(lift[i])) return
    let best = -1, bd = Infinity
    order.forEach((j) => {
      const q = parts[j]
      if (!over(q, p.at[0], p.at[2], 0.6 * M)) return
      const d = Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2])
      if (d < bd) { bd = d; best = j }
    })
    lift[i] = best >= 0 ? lift[best] : FLOOR - feet - sinkBy
  })
  if (unit) parts.forEach((_, i) => {
    let low = i
    unit.forEach((u, j) => { if (u === unit[i] && (ground[j] && !ground[low] || ground[j] === ground[low] && parts[j].at[1] < parts[low].at[1])) low = j })
    if (low !== i) joint.push([i, lift[low]])
  })
  for (const [i, l] of joint) lift[i] = l
  // On a wall that is there: a model standing next to it (within 0.4 m) as high as its middle.
  const backed = (p: Part) => parts.some((q, j) => ground[j] && q !== p && q.at[1] <= p.at[1] + 0.1 * M && q.at[1] + q.size[1] >= p.at[1] + p.size[1] / 2
    && over(q, p.at[0], p.at[2], 0.4 * M + Math.max(p.size[0], p.size[2]) / 2))
  return parts.flatMap((p, i) => (elsewhere(i) || shells.length && kinds[i] === 'wall' && outside[i] && !backed(p) ? []
    : Math.abs(lift[i]) < 0.005 ? [p] : [{ ...p, at: [p.at[0], r2(p.at[1] + lift[i]), p.at[2]] as Vec3 }]))
}

/**
 * A group with things on a wall among it (a pegboard, a poster over a workbench) goes against a wall: the study
 * cuts out what stands together, not the wall they hang on, so placed in the open they would hang in the air. Its
 * back is the side they are on, when they are all along one side (within WALL_EDGE of it); otherwise they are left
 * out, and so is the group when fewer than two models are left. Groups with nothing on a wall come back as they are.
 */
export function onItsWall(g: CityGroup, onWall: (id: string) => boolean): CityGroup | null {
  const hung = g.parts.filter((p) => onWall(p.id))
  if (!hung.length || g.anchor === 'wall') return g
  const [w, d] = g.size
  const gap: Record<Side, (p: ModulePart) => number> = { '+x': (p) => w / 2 - p.at[0], '-x': (p) => p.at[0] + w / 2, '+z': (p) => d / 2 - p.at[2], '-z': (p) => p.at[2] + d / 2 }
  const side = (Object.keys(gap) as Side[]).find((k) => hung.every((p) => gap[k](p) <= WALL_EDGE))
  if (side) return { ...g, anchor: 'wall', back: side }
  const parts = g.parts.filter((p) => !onWall(p.id))
  return parts.length >= 2 ? { ...g, parts } : null
}
/** How high (metres) a group put against a wall needs the wall: to the top of what hangs on it, or 1.5 m. */
function wallTop(g: CityGroup, lib: Map<string, GameObjectEntry>): number {
  return Math.max(1.5, ...g.parts.map((p) => p.at[1] + (lib.get(p.id)?.size[2] ?? 0)).filter((h) => h < 4))
}
/** How near a group's side (metres) its wall things must be for it to go with that side against a wall. */
const WALL_EDGE = 0.6

/** Metres: how far a flat roof may lie under the top of its building (its parapet), and what goes on it. */
const PARAPET = 1.3, ROOF_THING = { long: 4, low: 0.5, high: 3 }
/** How far (metres) a module's wall may stand in from its edge for things to go on it there. */
const WALL_SET_BACK = 0.7
/** The middle of a footprint `r` against a side facing `d`, moved `back` units in to where the wall itself is. */
const against = (r: Rect, d: Dir, back: number) => ({ x: (r.x0 + r.x1) / 2 - (d === 'E' ? back : d === 'W' ? -back : 0), z: (r.z0 + r.z1) / 2 - (d === 'S' ? back : d === 'N' ? -back : 0) })

/** How well each kind of edge does facing a street. */
const FRONT: Partial<Record<EdgeKind, number>> = { street: 3, sidewalk: 3, open: 1.5, alley: 1, yard: 1, wall: 0.3 }

const sideLen = (a: Rect, d: Dir) => (d === 'N' || d === 'S' ? a.x1 - a.x0 : a.z1 - a.z0)

/**
 * Which modules players can get into from the spawns (red's half): a 2-unit grid of open ground flooded from the
 * spawn strip, through each module reached to every one of its openings, and on through openings that line up.
 * `pocketsM2`: open ground left closed in; `middle`: the middle of the map reached.
 */
export function reachability(h: Pick<Half, 'W' | 'D' | 'strip'>, placed: Placed[], groups: Rect[] = []): { modules: boolean[]; pocketsM2: number; middle: boolean } {
  const C = 2, X = h.W / 2 - 3, z0 = -h.D / 2 + 1, nx = Math.ceil((2 * X) / C), nz = Math.ceil((-z0) / C)
  const idx = (i: number, j: number) => j * nx + i
  const cell = (x: number, z: number): [number, number] => [Math.floor((x + X) / C), Math.floor((z - z0) / C)]
  const blocked = new Uint8Array(nx * nz), seen = new Uint8Array(nx * nz)
  const inside = (r: Rect, x: number, z: number) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1
  const solids: Rect[] = [...placed, ...groups]
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = -X + (i + 0.5) * C, z = z0 + (j + 0.5) * C
    if (solids.some((r) => inside(r, x, z))) blocked[idx(i, j)] = 1
  }
  const queue: number[] = []
  const push = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= nx || j >= nz) return
    const k = idx(i, j)
    if (blocked[k] || seen[k]) return
    seen[k] = 1; queue.push(k)
  }
  // From the spawn strip (the other team's half is the same ground turned round).
  for (let i = 0; i < nx; i++) push(i, 0)
  const reached = placed.map(() => false)
  const doors = placed.map((p) => DIRS.flatMap((d) => edgeToward(p, d).spans.map((s) => {
    const m = (s[0] + s[1]) / 2, out = C * 0.75
    return d === 'S' ? cell(m, p.z1 + out) : d === 'N' ? cell(m, p.z0 - out) : d === 'E' ? cell(p.x1 + out, m) : cell(p.x0 - out, m)
  })))
  for (let changed = true; changed;) {
    changed = false
    while (queue.length) {
      const k = queue.pop()!, i = k % nx, j = (k - i) / nx
      push(i + 1, j); push(i - 1, j); push(i, j + 1); push(i, j - 1)
    }
    placed.forEach((p, n) => {
      if (reached[n]) return
      const viaGround = doors[n].some(([i, j]) => i >= 0 && j >= 0 && i < nx && j < nz && seen[idx(i, j)])
      const viaNeighbour = placed.some((q, m) => reached[m] && apart(p, q).gap <= EPS && apart(p, q).dir !== null && sharesOpening(p, q))
      if (!viaGround && !viaNeighbour) return
      reached[n] = changed = true
      for (const [i, j] of doors[n]) push(i, j)
    })
  }
  let pockets = 0
  for (let k = 0; k < nx * nz; k++) if (!blocked[k] && !seen[k]) pockets++
  let middle = false
  for (let i = 0; i < nx; i++) if (seen[idx(i, nz - 1)]) middle = true
  return { modules: reached, pocketsM2: (pockets * C * C) / (M * M), middle }
}

const hasOpenings = (m: CityModule) => m.edges.some((e) => e.openings.length)

/** Whether a module has an opening a player's width of which isn't against a touching neighbour. */
function freeOpening(p: Placed, all: Placed[]): boolean {
  return DIRS.some((d) => {
    const covered = all.filter((q) => q !== p).map((q) => apart(p, q)).filter((a) => a.gap <= EPS && a.dir === d).map((a) => a.shared)
    return edgeToward(p, d).spans.some((o) => {
      // What of the opening is left once every neighbour's stretch of the side is taken off.
      let left = o[1] - o[0]
      for (const c of covered) left -= Math.max(0, overlap(o, c))
      return left >= PASS
    })
  })
}

/** Two touching modules with openings that line up across their shared side. */
function sharesOpening(a: Placed, b: Placed): boolean {
  const { dir, shared } = apart(a, b)
  if (!dir) return false
  const ea = edgeToward(a, dir), eb = edgeToward(b, OPP[dir])
  return ea.spans.some((o) => eb.spans.some((t) => overlap(o, t) >= PASS && overlap(o, shared) >= PASS))
}
