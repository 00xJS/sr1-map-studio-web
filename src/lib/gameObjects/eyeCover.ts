// How solid a model is at eye height: the check that keeps see-through "buildings" (a canopy on posts, a billboard
// frame, a building's front without its sides) out of the new map wizard. Pure, so the index's worker measures every
// building once as it reads the game files (GameObjectEntry.eye), and the map builder checks each model it brings in.
import type { ObjModel } from '../geometry'

/** Eye height band players look through, editor units above the model's feet (0.3 to 2.5 m). */
const EYE: [number, number] = [0.6, 5]
const CELLS = 24

/**
 * How much of the model, seen side-on from X and from Z, is solid at eye height (0..1, the less of the two): a
 * building is nearly 1; a canopy on posts, a billboard frame or a light rig is far less.
 */
export function eyeCover(m: Pick<ObjModel, 'positions' | 'faces'>): number {
  const P = m.positions
  let lo = Infinity
  for (const axis of [0, 2]) {
    let a0 = Infinity, a1 = -Infinity
    for (let i = 0; i < P.length; i += 3) { a0 = Math.min(a0, P[i + axis]); a1 = Math.max(a1, P[i + axis]) }
    const span = a1 - a0
    if (!(span > 0)) return 0
    // Cells across the side view (along `axis`) and up the eye band; a cell is solid when a triangle covers its middle.
    const hit = new Uint8Array(CELLS * CELLS)
    const cu = (u: number) => ((u - a0) / span) * CELLS - 0.5, cv = (v: number) => ((v - EYE[0]) / (EYE[1] - EYE[0])) * CELLS - 0.5
    for (let t = 0; t < m.faces.length; t += 3) {
      const ia = m.faces[t] * 3, ib = m.faces[t + 1] * 3, ic = m.faces[t + 2] * 3
      const ax = cu(P[ia + axis]), ay = cv(P[ia + 1]), bx = cu(P[ib + axis]), by = cv(P[ib + 1]), cx = cu(P[ic + axis]), cy = cv(P[ic + 1])
      const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
      if (Math.abs(d) < 1e-9) continue
      const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), i1 = Math.min(CELLS - 1, Math.floor(Math.max(ax, bx, cx)))
      const j0 = Math.max(0, Math.ceil(Math.min(ay, by, cy))), j1 = Math.min(CELLS - 1, Math.floor(Math.max(ay, by, cy)))
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const w1 = ((bx - i) * (cy - j) - (cx - i) * (by - j)) / d, w2 = ((cx - i) * (ay - j) - (ax - i) * (cy - j)) / d
        if (w1 >= 0 && w2 >= 0 && w1 + w2 <= 1) hit[j * CELLS + i] = 1
      }
    }
    let n = 0
    for (const h of hit) n += h
    lo = Math.min(lo, n / hit.length)
  }
  return lo
}

/** This much of a side missing (openSides) or more, and it needs something against it. */
export const OPEN_SIDE = 0.4

/** Lines looked through each way: this many across the side, this many up it. */
const ACROSS = 12, UP = 5
/** Metres: the lowest line, and how thick everything on one line may be and still be a single wall. */
const LOWEST_LINE = 1.2, ONE_WALL = 1.5

/**
 * Straight lines through a model along `axis` (0: x, 2: z), ACROSS side by side at each height of `ys` (metres): the
 * nearest and farthest surface on each, row by row (Infinity and -Infinity where there is none).
 */
function linesThrough(P: ArrayLike<number>, faces: ArrayLike<number>, axis: 0 | 2, lo: number[], hi: number[], ys: number[]) {
  const b = 2 - axis, wide = hi[b] - lo[b], near = new Float64Array(ACROSS * ys.length).fill(Infinity), far = new Float64Array(ACROSS * ys.length).fill(-Infinity)
  const us = Array.from({ length: ACROSS }, (_, c) => lo[b] + wide * (0.02 + (0.96 * (c + 0.5)) / ACROSS))
  for (let t = 0; t < faces.length; t += 3) {
    const i = faces[t] * 3, j = faces[t + 1] * 3, k = faces[t + 2] * 3
    const u0 = P[i + b], u1 = P[j + b], u2 = P[k + b], y0 = P[i + 1], y1 = P[j + 1], y2 = P[k + 1]
    const den = (u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)
    if (Math.abs(den) < 1e-9) continue
    for (let r = 0; r < ys.length; r++) {
      const y = ys[r]
      if (Math.min(y0, y1, y2) > y || Math.max(y0, y1, y2) < y) continue
      for (let c = 0; c < ACROSS; c++) {
        const u = us[c], p = ((u - u0) * (y2 - y0) - (u2 - u0) * (y - y0)) / den, q = ((u1 - u0) * (y - y0) - (u - u0) * (y1 - y0)) / den
        if (p < -1e-6 || q < -1e-6 || p + q > 1 + 1e-6) continue
        const v = P[i + axis] + p * (P[j + axis] - P[i + axis]) + q * (P[k + axis] - P[i + axis]), n = r * ACROSS + c
        near[n] = Math.min(near[n], v); far[n] = Math.max(far[n], v)
      }
    }
  }
  return { near, far }
}

const boundsOf = (P: ArrayLike<number>) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]) }
  return { lo, hi }
}
const r2 = (v: number) => Math.round(v * 100) / 100

/**
 * How much of each side (+x, -x, +z, -z) of a building is missing, 0..1: the game leaves out a wall nobody sees (one
 * against the next building, or the other half of a building it keeps elsewhere), and draws the others from outside
 * only, so from that side players look straight through it. Told by lines straight through the building: a closed one
 * has at least two walls on each, one with a side missing only the far one. `positions`: metres, feet at 0.
 */
export function openSides(positions: ArrayLike<number>, faces: ArrayLike<number>): [number, number, number, number] {
  const { lo, hi } = boundsOf(positions), out: [number, number, number, number] = [0, 0, 0, 0]
  const from = lo[1] + LOWEST_LINE, top = Math.max(from, lo[1] + (hi[1] - lo[1]) * 0.75), ys = Array.from({ length: UP }, (_, r) => from + (r / (UP - 1)) * (top - from))
  for (const axis of [0, 2] as const) {
    const deep = hi[axis] - lo[axis], mid = (lo[axis] + hi[axis]) / 2, { near, far } = linesThrough(positions, faces, axis, lo, hi, ys)
    for (let n = 0; n < near.length; n++) if (far[n] > -Infinity && far[n] - near[n] <= Math.min(ONE_WALL, 0.3 * deep)) out[axis + ((near[n] + far[n]) / 2 < mid ? 0 : 1)] += 1 / near.length
  }
  return out.map(r2) as [number, number, number, number]
}

/** Heights things hang on a wall at (metres), how even it has to be, and over how much of the side. */
const HANG_AT = [1.2, 2.2], EVEN = 0.1, MOST = 0.7
/**
 * How far in (metres) from each side (+x, -x, +z, -z) of a building its wall is at the height things hang on it: a roof
 * or a ledge reaches out past it. -1 where there is no even wall along most of the side.
 */
export function wallsIn(positions: ArrayLike<number>, faces: ArrayLike<number>): [number, number, number, number] {
  const { lo, hi } = boundsOf(positions), out: [number, number, number, number] = [-1, -1, -1, -1]
  for (const axis of [0, 2] as const) {
    const { near, far } = linesThrough(positions, faces, axis, lo, hi, HANG_AT.map((y) => lo[1] + y))
    for (const [side, at] of [[0, (n: number) => hi[axis] - far[n]], [1, (n: number) => near[n] - lo[axis]]] as const) {
      const ins = Array.from(near, (_, n) => at(n)).sort((a, b) => a - b), middle = ins[ins.length >> 1]
      if (isFinite(middle) && ins.filter((v) => Math.abs(v - middle) <= EVEN).length >= MOST * ins.length) out[axis + side] = r2(middle)
    }
  }
  return out
}
