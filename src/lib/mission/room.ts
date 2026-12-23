// Whether there is room at a place of the city, from the game's own geometry: nothing solid where the body goes, and
// not inside a building that is only a shell.
//
// A surface has one side. A building nobody can enter is made of outsides only, so from within it every wall shows
// its back; a real interior shows its own walls. That tells the two apart where a floor and a roof can't, and needs no
// way through doors and lifts. Of 975 places the game's own missions use, two are taken for a shell by it, both
// under a roof, and four stand this close to something, at counters and in a lift (tests/missionGame.test.ts).
import { forEachTriangle } from '../city/city'
import type { Chunk } from '../gameObjects/chunk'

/** 'wall': something solid is where the body goes. 'shell': inside a building there is no way into. */
export type Room = 'ok' | 'wall' | 'shell'
/** What goes there. 'spot': only a point, like a place to reach or a thing to pick up. */
export type Body = 'person' | 'vehicle' | 'spot'
export interface RoomAsk { x: number; y: number; z: number; yaw: number; body: Body }

/** The metres round a person, and half the width and length of a vehicle, that have to be free. */
const ROUND = 0.3, WIDE = 0.9, LONG = 2.2
/** The heights over the floor (m) where that is looked at: over a kerb, under a roof. */
const AT: Record<Body, number[]> = { person: [0.6, 0.9, 1.2, 1.5, 1.8], vehicle: [0.6, 0.9, 1.2], spot: [] }
/** Looks round from this height (m), this far (m), in this many directions. */
const EYE = 1.2
export const SIGHT = 28
const LOOKS = 24
/** This many backs of walls make a shell: half of them, or a third with something overhead. */
const BACKS = 12, BACKS_ROOFED = 8
/** Two faces this close (m) are the two sides of one thing, which has no inside. */
const THIN = 0.02

/** A triangle cut at one height: from (0, 1) to (2, 3), with the way it faces (4, 5). */
type Cut = [number, number, number, number, number, number]
function cutAt(p: Float64Array, y: number): Cut | null {
  const q: number[] = []
  for (let i = 0; i < 9; i += 3) {
    const j = (i + 3) % 9, u = p[i + 1] - y, v = p[j + 1] - y
    if (u >= 0 === v >= 0) continue
    const k = u / (u - v)
    q.push(p[i] + (p[j] - p[i]) * k, p[i + 2] + (p[j + 2] - p[i + 2]) * k)
  }
  if (q.length < 4) return null
  const ex = p[3] - p[0], ey = p[4] - p[1], ez = p[5] - p[2], fx = p[6] - p[0], fy = p[7] - p[1], fz = p[8] - p[2]
  return [q[0], q[1], q[2], q[3], ey * fz - ez * fy, ex * fy - ey * fx]
}

/** Whether a cut comes this close to someone standing at x, z. */
function byPerson(c: Cut, a: RoomAsk): boolean {
  const ux = c[2] - c[0], uz = c[3] - c[1], l = ux * ux + uz * uz, k = l ? Math.min(1, Math.max(0, ((a.x - c[0]) * ux + (a.z - c[1]) * uz) / l)) : 0
  return Math.hypot(c[0] + ux * k - a.x, c[1] + uz * k - a.z) < ROUND
}
/** Whether a cut runs through a vehicle standing at x, z, turned by its heading. */
function byVehicle(c: Cut, a: RoomAsk): boolean {
  const s = Math.sin(a.yaw), k = Math.cos(a.yaw)
  const side = (x: number, z: number) => (x - a.x) * k - (z - a.z) * s, along = (x: number, z: number) => (x - a.x) * s + (z - a.z) * k
  let from = 0, to = 1
  for (const [p, q, lim] of [[side(c[0], c[1]), side(c[2], c[3]), WIDE], [along(c[0], c[1]), along(c[2], c[3]), LONG]]) {
    const d = q - p
    if (Math.abs(d) < 1e-9) { if (Math.abs(p) > lim) return false; continue }
    const t = [(-lim - p) / d, (lim - p) / d].sort((x, y) => x - y)
    from = Math.max(from, t[0]); to = Math.min(to, t[1])
  }
  return from <= to
}

export function roomAt(chunks: Chunk[], a: RoomAsk): Room {
  const hits = a.body === 'vehicle' ? byVehicle : byPerson
  const seen: Cut[] = []
  let wall = false, roof = false
  for (const ch of chunks) {
    forEachTriangle(ch, (t) => {
      if (!t.solid) return
      const p = t.p
      const x0 = Math.min(p[0], p[3], p[6]), x1 = Math.max(p[0], p[3], p[6]), z0 = Math.min(p[2], p[5], p[8]), z1 = Math.max(p[2], p[5], p[8])
      if (x0 > a.x + SIGHT || x1 < a.x - SIGHT || z0 > a.z + SIGHT || z1 < a.z - SIGHT) return
      const top = Math.max(p[1], p[4], p[7])
      if (top < a.y + 0.5) return
      const c = cutAt(p, a.y + EYE)
      if (c) seen.push(c)
      if (!wall && x0 < a.x + 2.5 && x1 > a.x - 2.5 && z0 < a.z + 2.5 && z1 > a.z - 2.5) wall = AT[a.body].some((h) => { const b = cutAt(p, a.y + h); return !!b && hits(b, a) })
      if (!roof && top > a.y + 1.8 && Math.abs(t.ny) > 0.3 && x0 <= a.x && x1 >= a.x && z0 <= a.z && z1 >= a.z) {
        const s = (i: number, j: number) => (p[j] - p[i]) * (a.z - p[i + 2]) - (p[j + 2] - p[i + 2]) * (a.x - p[i])
        const u = s(0, 3), v = s(3, 6), w = s(6, 0)
        roof = (u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0)
      }
    }, { x0: a.x - SIGHT, z0: a.z - SIGHT, x1: a.x + SIGHT, z1: a.z + SIGHT })
  }
  let backs = 0
  for (let i = 0; i < LOOKS; i++) {
    const r = (i / LOOKS) * 2 * Math.PI + 0.05, dx = Math.sin(r), dz = Math.cos(r)
    let front = SIGHT, back = SIGHT
    for (const [x0, z0, x1, z1, nx, nz] of seen) {
      const ux = x1 - x0, uz = z1 - z0, den = dx * uz - dz * ux
      if (Math.abs(den) < 1e-9) continue
      const wx = x0 - a.x, wz = z0 - a.z, k = (wx * dz - wz * dx) / den, d = (wx * uz - wz * ux) / den
      if (k < -1e-6 || k > 1 + 1e-6 || d < 1e-4) continue
      if (dx * nx + dz * nz > 0) back = Math.min(back, d)
      else front = Math.min(front, d)
    }
    if (back < front - THIN) backs++
  }
  return backs >= BACKS || (roof && backs >= BACKS_ROOFED) ? 'shell' : wall ? 'wall' : 'ok'
}

/** One place, for remembering what was found there. */
export const roomKey = (a: RoomAsk) => [a.body, a.x.toFixed(2), a.y.toFixed(2), a.z.toFixed(2), a.body === 'vehicle' ? a.yaw.toFixed(2) : ''].join()
