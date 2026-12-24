// Floors standing in the air: a sheet of ground or a deck too low to walk under and too high to step onto, open
// round its edge, with no way to walk up onto it. From above it looks like the ground it covers, so players run at it
// and stop dead at its edge. A stage or a crate has sides to be seen by, and a deck with steps can be walked onto:
// neither is one of these. (Steps too tall to walk up are no way up.)
import type { Bvh } from './bvh'
import { PLAYER, type FloorGraph } from './floor'
import { SOLID, type MoveFinding } from './types'
import { UNITS_PER_M } from '../player'

/** Across, metres, that such a floor must hold a square of: less is a table, a trailer or a roof rack. */
const ACROSS_M = 4
/** Share of its edge that must be open underneath: of what stands beside ground, and of all of it (the rest is in a wall or over a drop). */
const OPEN_EDGE = 0.5, OPEN_ROUND = 0.2
/** Two surfaces nearer than this are one thing's top and bottom, editor units (0.15 m). */
const SKIN = 0.3

export interface RaisedFloor extends MoveFinding {
  /** Its size, square metres. */
  m2: number
}

/** Every such floor next to ground players can reach, the biggest first. `starts`: the floor spots players start at. */
export function raisedFloors(bvh: Bvh, g: FloorGraph, starts: readonly number[] = []): RaisedFloor[] {
  const { pos, count, crouchOnly, reachable, cell } = g.grid
  const { nx, colStart, edgeStart, edgeTo, edgeCost } = g
  const ys: number[] = [], tris: number[] = []
  // What lies under each spot of floor: the next solid thing down, past the spot's own thickness, when that is ground
  // more than a step below and too near to stand under. (Something facing down is the bottom of a solid thing, lying on
  // the ground or not: what is inside it is no air.)
  const under = new Float32Array(count).fill(NaN)
  for (let n = 0; n < count; n++) {
    const y = pos[n * 3 + 1]
    bvh.column(pos[n * 3], pos[n * 3 + 2], y + 0.01, y - PLAYER.stand - SKIN, SOLID, ys, tris)
    // (A sheet drawn on both sides has a face each way at the same height.)
    if (!ys.some((h, k) => y - h < 0.02 && bvh.normalY(tris[k]) > 0)) continue
    let last = y
    for (let k = 0; k < ys.length; k++) {
      const h = ys[k]
      if (last - h > SKIN) { if (!ys.some((q, i) => Math.abs(q - h) < 0.02 && bvh.normalY(tris[i]) <= 0) && y - h > PLAYER.step && last - h < PLAYER.stand) under[n] = h; break }
      last = h
    }
  }
  const col = new Int32Array(count)
  for (let c = 0; c + 1 < colStart.length; c++) for (let n = colStart[c]; n < colStart[c + 1]; n++) col[n] = c
  /** Whether the way from a to b is walked: floor.ts prices a walk at its length, and a jump or a drop at more or less than that. */
  const walked = (a: number, b: number, cost: number) => {
    const dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], dz = pos[b * 3 + 2] - pos[a * 3 + 2]
    const slow = crouchOnly[a] || crouchOnly[b] ? PLAYER.walk / PLAYER.crouchSpeed : 1
    return dy >= -PLAYER.step && Math.abs(cost - Math.hypot(dx, dy, dz) * slow) < 1e-2
  }
  /** Floor joined by walking alone (ramps, steps, level ground), and the floor of those spots standing over something. */
  const all = joined(count), sheets = joined(count)
  for (let a = 0; a < count; a++) for (let e = edgeStart[a]; e < edgeStart[a + 1]; e++) {
    const v = edgeTo[e]
    if (!walked(a, v, edgeCost[e])) continue
    all.join(a, v)
    if (!Number.isNaN(under[a]) && !Number.isNaN(under[v])) sheets.join(a, v)
  }
  // Where most of the walking is done: a pier joined to it by its quay is no trap, whatever lies under the pier. (Not
  // where most of it is the floor in the air itself, unless that is where players start: a map built on a deck.)
  const spots = new Map<number, number>()
  let main = -1
  for (let n = 0; n < count; n++) if (reachable[n]) { const r = all.root(n), k = (spots.get(r) ?? 0) + 1; spots.set(r, k); if (main < 0 || k > spots.get(main)!) main = r }
  const by = new Map<number, number[]>()
  for (let n = 0; n < count; n++) if (!Number.isNaN(under[n])) { const r = sheets.root(n); (by.get(r) ?? by.set(r, []).get(r)!).push(n) }
  const need = Math.ceil((ACROSS_M * UNITS_PER_M) / cell)
  const out: RaisedFloor[] = []
  for (const [s, mine] of by) {
    if (mine.length < need * need || !holdsSquare(mine.map((n) => col[n]), nx, need)) continue
    const way = all.root(s)
    if (way === main && (mine.length <= spots.get(main)! / 2 || 2 * starts.filter((n) => all.root(n) === way).length > starts.length)) continue
    let round = 0, edges = 0, open = 0, best = Infinity, at = -1, to = -1
    sheet: for (const n of mine) for (const d of [1, -1, nx, -nx]) {
      const c = col[n] + d
      if (c < 0 || c + 1 >= colStart.length || (Math.abs(d) === 1 && Math.floor(c / nx) !== Math.floor(col[n] / nx))) continue
      let ground = -1, inside = false
      for (let v = colStart[c]; v < colStart[c + 1]; v++) {
        if (!Number.isNaN(under[v]) && sheets.root(v) === s) inside = true
        else if (ground < 0 && Math.abs(pos[v * 3 + 1] - under[n]) <= PLAYER.step) ground = v
      }
      if (inside) continue
      round++
      if (ground < 0 || !reachable[ground]) continue
      // (Walked up to from the ground beside it: it has a way on.)
      if (all.root(ground) === way) { edges = Infinity; break sheet }
      edges++
      const h = (Math.max(pos[ground * 3 + 1], under[n]) + pos[n * 3 + 1]) / 2
      if (bvh.blocked(pos[ground * 3], h, pos[ground * 3 + 2], pos[n * 3], h, pos[n * 3 + 2], SOLID)) continue
      open++
      const far = Math.hypot(pos[n * 3], pos[n * 3 + 2])
      if (far < best) { best = far; at = ground; to = n }
    }
    if (!open || open < edges * OPEN_EDGE || open < round * OPEN_ROUND) continue
    const metres = Math.round(((pos[to * 3 + 1] - pos[at * 3 + 1]) / UNITS_PER_M) * 10) / 10, m2 = Math.round((mine.length * cell * cell) / UNITS_PER_M ** 2)
    out.push({
      kind: 'raised-floor', at: [pos[at * 3], pos[at * 3 + 1], pos[at * 3 + 2]], to: [pos[to * 3], pos[to * 3 + 1], pos[to * 3 + 2]], metres, m2,
      text: `A floor of about ${m2} m² stands ${metres} m in the air, with nothing players can walk up onto it by (steps can be 0.28 m high at most): they run into its edge and stop. Lower it to the ground, or take it out.`,
    })
  }
  return out.sort((a, b) => b.m2 - a.m2 || a.at[0] - b.at[0])
}

/** Sets of spots, joined two at a time. */
function joined(count: number) {
  const of = Int32Array.from({ length: count }, (_, i) => i)
  const root = (i: number) => { while (of[i] !== i) i = of[i] = of[of[i]]; return i }
  return { root, join: (a: number, b: number) => { of[root(a)] = root(b) } }
}

/** Whether columns `cols` (numbers in a grid `nx` wide) hold a full square `k` across. */
function holdsSquare(cols: number[], nx: number, k: number): boolean {
  // The biggest square ending at each column, from its three neighbours before it.
  const best = new Map<number, number>()
  for (const c of [...cols].sort((a, b) => a - b)) {
    const left = c % nx ? best.get(c - 1) ?? 0 : 0
    const v = 1 + Math.min(left, best.get(c - nx) ?? 0, c % nx ? best.get(c - nx - 1) ?? 0 : 0)
    if (v >= k) return true
    best.set(c, v)
  }
  return false
}
