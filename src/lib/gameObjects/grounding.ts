// The last look at a "Game pieces" map before it is made, on the models themselves: every loose thing stands on what is
// really under it. The city is full of slopes, porches and shelves; a prop cut out of it and put down on a flat map can
// end up in the air or under the floor, and the boxes the wizard works with (Part) can't tell a porch from nothing.
//
// What moves is only what the wizard marked (GamePart.stands): props, fences and their feet, each with the pieces that
// go with it (GamePart.unit). Buildings, their stairs and the ground stay where they are. A thing hangs over nothing:
// it comes down onto what is below. It is mostly under the floor: it comes up. Either further than STEP: it stood on
// something this map hasn't got, and is left out. A wall thing with no wall behind it is left out too.
//
// Pure: models and places in, places out. The preview (wizardPreview.ts) and the map builder (wizardBuild.ts) both use
// it, so the picture, its score and the map are the same.
import { Bvh } from '../analysis/bvh'
import { builtInput } from '../analysis/builtInput'
import { SOLID } from '../analysis/types'
import type { ObjModel } from '../geometry'
import type { Vec3 } from '../project'
import type { Part } from '../sampleKit'
import type { GameObjectEntry } from './indexer'
import { identify } from './identity'
import { sinkOf } from './stand'

/** A model where the wizard put it (editor units, degrees). `p`: the stand-in it came from (none: a building's own part). */
export interface Stood { id: string; at: Vec3; rot: number; p?: Part }

/** Metres. Touching; a foot this far off what it stands on is standing on it. */
const TOUCH = 0.03
/** Metres: anything thinner lies on the floor (a paper, a rug, a manhole's cover), and this far over it, or the two flicker through each other. */
const THIN = 0.06, OVER = 0.02
/** How far a thing may be moved to stand right. */
const STEP = 1.2
/** Under the floor: more than this much of it, and more than this share of its height, is too much. */
const UNDER = { metres: 0.12, share: 0.25, tall: 3 }
/** Looking down at a thing's feet: columns across its box, each way. */
const COLUMNS = 7
/** Feet this near its lowest point are what it stands on. */
const FEET = 0.15
/** How far outside its feet (share of their width) a thing's middle may be and still be held. */
const LEAN = 0.2
/** What a thing stands on, meant to be in the ground. */
const FEET_NAMES = /\b(base|foot|stem|footing)$/i
/** Metres: a piece of a building bigger than this stays, whatever is by it. */
const SMALL = 4
/** How near a wall thing's wall must be. */
const ON_WALL = 0.25
/** The map's floor (units). */
const FLOOR = 1

interface Solid { bvh: Bvh; b: number[] }
interface Thing extends Stood { s: Solid; box: number[]; e: GameObjectEntry; i: number }

/**
 * Where each of `items` really stands: its new place, or null when it is to be left out. Only the ones that change are
 * in the answer. `plain`: the map's own parts (its floor, walls and ramps); `ws`: metres per unit.
 */
export function groundThings<T extends Stood>(items: T[], plain: Part[], model: (id: string) => ObjModel | null | undefined, entry: (id: string) => GameObjectEntry | null | undefined, ws: number): Map<T, Vec3 | null> {
  const M = 1 / ws, out = new Map<T, Vec3 | null>()
  if (!items.some((x) => x.p?.game?.stands)) return out
  const solids = new Map<string, Solid | null>()
  const solidOf = (id: string) => {
    let s = solids.get(id)
    if (s === undefined) { const m = model(id); solids.set(id, s = m && m.faces.length ? solid(m) : null) }
    return s
  }
  const things: Thing[] = items.flatMap((x, i) => { const s = solidOf(x.id), e = entry(x.id); return s && e ? [{ ...x, at: [...x.at] as Vec3, s, e, i, box: boxAt(s.b, x.at, x.rot) }] : [] })
  const site = builtInput({ parts: plain, markers: [] }), ground = site.flags.length ? new Bvh(site.tris, site.flags) : null
  const gone = new Set<Thing>(), near = grid(things)
  const ys: number[] = [], tris: number[] = []
  /** The highest surface at (x, z) no higher than `top`, of the map and of everything but `not`. */
  const under = (x: number, z: number, top: number, not: Set<Thing>): number => {
    let best = -Infinity
    if (ground) { ground.column(x, z, top, top - 40, SOLID, ys, tris); if (ys.length) best = ys[0] }
    for (const t of near(x, z)) {
      if (not.has(t) || gone.has(t) || t.box[1] > top || t.box[4] < best || x < t.box[0] || x > t.box[3] || z < t.box[2] || z > t.box[5]) continue
      const [lx, lz] = toOwn(t, x, z)
      t.s.bvh.column(lx, lz, top - t.at[1], best === -Infinity ? t.s.b[1] - 1 : best - t.at[1], SOLID, ys, tris)
      if (ys.length) best = Math.max(best, ys[0] + t.at[1])
    }
    return best
  }
  /** Where a unit's feet are, and the lowest of them. */
  const feet = (u: Thing[]) => {
    const low = Math.min(...u.map((t) => t.box[1])), at: [number, number, number][] = []
    for (const t of u) {
      if (t.box[1] > low + FEET * M) continue
      const [x0, , z0, x1, , z1] = t.box
      for (let a = 0; a < COLUMNS; a++) for (let b = 0; b < COLUMNS; b++) {
        const x = x0 + ((x1 - x0) * (a + 0.5)) / COLUMNS, z = z0 + ((z1 - z0) * (b + 0.5)) / COLUMNS, [lx, lz] = toOwn(t, x, z)
        t.s.bvh.column(lx, lz, t.s.b[4] + 1, t.s.b[1] - 1, SOLID, ys, tris)
        if (ys.length && ys[ys.length - 1] + t.at[1] <= low + FEET * M) at.push([x, z, ys[ys.length - 1] + t.at[1]])
      }
    }
    // (Too thin for the columns: its middle.)
    if (!at.length) { const t = u.reduce((p, q) => (q.box[1] < p.box[1] ? q : p)); at.push([(t.box[0] + t.box[3]) / 2, (t.box[2] + t.box[5]) / 2, low]) }
    return at
  }
  const move = (u: Thing[], dy: number) => { for (const t of u) { t.at[1] += dy; t.box[1] += dy; t.box[4] += dy } }

  // Bottom up, so what a thing stands on has moved before it.
  const loose = unitsOf(things.filter((t) => t.p?.game?.stands === 'floor')).sort((a, b) => low(a) - low(b) || a[0].i - b[0].i)
  for (const u of loose) {
    const own = new Set(u), bottom = low(u)
    // The things themselves, not their feet: a lamp's post, a table and its umbrella, a bench but not the block it is on.
    const bodies = u.length > 1 ? u.filter((t) => !FEET_NAMES.test(identify(t.e).name)) : u
    const floorAt = (t: Thing) => { const y = ground ? topOf(ground, (t.box[0] + t.box[3]) / 2, (t.box[2] + t.box[5]) / 2, ys, tris) : FLOOR; return Number.isFinite(y) ? y : FLOOR }
    const floor = floorAt(u[0])
    // How far each has to come up: one lying flat to just over the floor, one mostly under it to where a thing like it
    // stands in the ground.
    let up = 0
    for (const t of bodies.length ? bodies : u) {
      const tall = t.box[4] - t.box[1], deep = floorAt(t) - t.box[1]
      if (tall < THIN * M ? deep > -OVER * M : t.box[4] <= floorAt(t) + 0.02 * M || (tall < UNDER.tall * M && deep > UNDER.metres * M && deep > UNDER.share * tall))
        up = Math.max(up, tall < THIN * M ? deep + OVER * M : deep - Math.min(sinkOf(t.e) * M, 0.2 * tall))
    }
    if (up > 0) {
      if (up > STEP * M) u.forEach((t) => gone.add(t))
      else move(u, up)
      continue
    }
    // (A foot on the ground or in it.)
    if (bottom <= floor + TOUCH * M) continue
    const at = feet(u), gaps = at.map(([x, z, y]) => y - under(x, z, y + 0.3 * M, own))
    if (holds(at, gaps, TOUCH * M)) continue
    // Down until it touches.
    const down = Math.min(...gaps)
    if (!Number.isFinite(down) || down > STEP * M || !holds(at, gaps.map((g) => g - down), 0.15 * M)) { u.forEach((t) => gone.add(t)); continue }
    move(u, -down)
  }
  for (const t of things) {
    const kind = t.p?.game?.stands
    if (kind !== 'wall' && kind !== 'set') continue
    // Ended up below the map's floor (its street's paving, a cellar's steps): nobody sees it.
    if (t.box[4] <= FLOOR + 0.05) gone.add(t)
    // On nothing: a sign without its wall; a door handle, a window's frame whose building keeps its walls elsewhere.
    // (What reaches the floor stands on it.)
    else if (t.box[1] > FLOOR + TOUCH * M && (kind === 'wall' || Math.max(t.box[3] - t.box[0], t.box[4] - t.box[1], t.box[5] - t.box[2]) < SMALL * M) && !walled(t, near, gone, ground, M)) gone.add(t)
  }
  for (const t of things) {
    const x = items[t.i]
    if (gone.has(t)) out.set(x, null)
    else if (Math.abs(t.at[1] - x.at[1]) > 0.005) out.set(x, [t.at[0], +t.at[1].toFixed(3), t.at[2]])
  }
  return out
}

/** Whether what is near enough under its feet (`gaps`, one per foot) holds a thing up: on both sides of its middle. */
function holds(at: [number, number, number][], gaps: number[], touch: number): boolean {
  const on = at.filter((_, i) => gaps[i] <= touch)
  return on.length > 0 && ([0, 1] as const).every((k) => {
    const a = Math.min(...at.map((p) => p[k])), b = Math.max(...at.map((p) => p[k])), mid = (a + b) / 2, slack = LEAN * (b - a) + 0.01
    return Math.min(...on.map((p) => p[k])) <= mid + slack && Math.max(...on.map((p) => p[k])) >= mid - slack
  })
}

/** Whether something solid is right beside, over or under a thing. */
function walled(t: Thing, near: (x: number, z: number) => Thing[], gone: Set<Thing>, ground: Bvh | null, M: number): boolean {
  const [x0, y0, z0, x1, y1, z1] = t.box, x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2
  // (Off its middle too: a sign may hang by its ends.)
  for (const [px, pz] of [[x, z], [x0 + (x1 - x0) * 0.1, z0 + (z1 - z0) * 0.1], [x1 - (x1 - x0) * 0.1, z1 - (z1 - z0) * 0.1], [x0 + (x1 - x0) * 0.1, z1 - (z1 - z0) * 0.1], [x1 - (x1 - x0) * 0.1, z0 + (z1 - z0) * 0.1]]) for (const h of [y, y0 + (y1 - y0) * 0.1, y1 - (y1 - y0) * 0.1]) for (const [dx, dy, dz, half] of [[1, 0, 0, x1 - px], [-1, 0, 0, px - x0], [0, 0, 1, z1 - pz], [0, 0, -1, pz - z0], [0, 1, 0, y1 - h], [0, -1, 0, h - y0]]) {
    const far = half + ON_WALL * M
    if (ground && ground.closest(px, h, pz, dx, dy, dz, far, SOLID) >= 0) return true
    for (const q of near(px, pz)) {
      if (q === t || gone.has(q) || px < q.box[0] - far || px > q.box[3] + far || pz < q.box[2] - far || pz > q.box[5] + far || h < q.box[1] - far || h > q.box[4] + far) continue
      const [lx, lz] = toOwn(q, px, pz), a = (-q.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
      if (q.s.bvh.closest(lx, h - q.at[1], lz, dx * c + dz * s, dy, -dx * s + dz * c, far, SOLID) >= 0) return true
    }
  }
  return false
}

const low = (u: Thing[]) => Math.min(...u.map((t) => t.box[1]))

/** The map's own highest surface at or below its floor there (a harbour's bed), else -Infinity. */
function topOf(ground: Bvh, x: number, z: number, ys: number[], tris: number[]): number {
  ground.column(x, z, FLOOR + 0.1, FLOOR - 40, SOLID, ys, tris)
  return ys.length ? ys[0] : -Infinity
}

/** The things that move together: the same unit, on the same team's half (the other's is this one turned round). */
function unitsOf(things: Thing[]): Thing[][] {
  const by = new Map<string, Thing[]>()
  for (const t of things) {
    const u = t.p!.game!.unit
    const side = u && Math.hypot(t.at[0] - u.x, t.at[2] - u.z) <= Math.hypot(t.at[0] + u.x, t.at[2] + u.z) ? '+' : '-'
    const key = u ? `${u.n}${side}` : `#${t.i}`
    ;(by.get(key) ?? by.set(key, []).get(key)!).push(t)
  }
  return [...by.values()]
}

/** A point of the map in a thing's own frame (across and deep). */
function toOwn(t: Stood, x: number, z: number): [number, number] {
  const a = (t.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), dx = x - t.at[0], dz = z - t.at[2]
  return [dx * c - dz * s, dx * s + dz * c]
}

function solid(m: ObjModel): Solid {
  const P = m.positions, F = m.faces, tris = new Float32Array(F.length * 3), b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
  for (let i = 0; i < F.length; i++) for (let k = 0; k < 3; k++) {
    const v = P[3 * F[i] + k]
    tris[3 * i + k] = v
    b[k] = Math.min(b[k], v); b[k + 3] = Math.max(b[k + 3], v)
  }
  return { bvh: new Bvh(tris, new Uint8Array(F.length / 3).fill(SOLID)), b }
}

/** A model's box as it stands. */
function boxAt(b: number[], at: Vec3, rot: number): number[] {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), xs: number[] = [], zs: number[] = []
  for (const x of [b[0], b[3]]) for (const z of [b[2], b[5]]) { xs.push(at[0] + x * c + z * s); zs.push(at[2] - x * s + z * c) }
  return [Math.min(...xs), at[1] + b[1], Math.min(...zs), Math.max(...xs), at[1] + b[4], Math.max(...zs)]
}

/** The things whose box is over (or within a cell of) a point: a coarse grid, as things only move up and down. */
function grid(things: Thing[]): (x: number, z: number) => Thing[] {
  const C = 8, cells = new Map<string, Thing[]>()
  for (const t of things) for (let i = Math.floor((t.box[0] - 1) / C); i <= Math.floor((t.box[3] + 1) / C); i++) for (let j = Math.floor((t.box[2] - 1) / C); j <= Math.floor((t.box[5] + 1) / C); j++) {
    const k = i + ',' + j
    ;(cells.get(k) ?? cells.set(k, []).get(k)!).push(t)
  }
  return (x, z) => cells.get(Math.floor(x / C) + ',' + Math.floor(z / C)) ?? []
}
