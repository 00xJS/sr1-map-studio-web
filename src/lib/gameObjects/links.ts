// What joins what: the pieces of the world that stand on no building (el tracks, bridges, stairs and their rails,
// the rooms of an interior, the walls of a multiplayer map) and the models each one touches where the game put it.
// relate() and kits() (indexer.ts) only know a joint the game repeats, or a piece on a building; most of these are
// placed once, so what holds them together is read from one placement: two pieces are joined when their surfaces
// come within JOINT of each other, by their triangles, not their boxes (the box of an L-shaped wall is mostly air).
//
//   - linkChunk (indexer.ts, once per chunk): which placements touch, kept on the candidates as small lists;
//   - linkCity (mergeCandidates, once): GameObjectEntry.joins on each piece and fence, and the structures they make
//     together (GameObjectEntry.structures, on each structure's biggest part).
//
// Pure: chunks and candidates in, numbers out.
import type { Chunk } from './chunk'
import type { CityStructure, ModulePart, StructureKind } from './cityModules'
import { identify } from './identity'
import type { Candidate, GameObjectEntry, Joint, Placement } from './indexer'
import { buildBvh, meshTris, type Bvh } from './sits'

type Vec3 = [number, number, number]

/** Surfaces this close (metres) are joined. */
export const JOINT = 0.15
/** Edges are looked at every this many metres. */
const STEP = 0.5
/** Grid cell for finding pairs, metres. */
const CELL = 8
/** Wider than this (metres) is a backdrop or a whole district's sheet, not a piece that joins others. */
const HUGE = 250

export interface InstBox { min: Vec3; max: Vec3 }

const apart = (a: ArrayLike<number>, b: ArrayLike<number>, gap: number) =>
  a[0] - gap > b[3] || b[0] - gap > a[3] || a[1] - gap > b[4] || b[1] - gap > a[4] || a[2] - gap > b[5] || b[2] - gap > a[5]

/** The square of the distance from a point to a triangle (9 numbers from `o`). */
export function pointTriangle2(x: number, y: number, z: number, T: ArrayLike<number>, o: number): number {
  const ax = T[o], ay = T[o + 1], az = T[o + 2]
  const abx = T[o + 3] - ax, aby = T[o + 4] - ay, abz = T[o + 5] - az, acx = T[o + 6] - ax, acy = T[o + 7] - ay, acz = T[o + 8] - az
  const apx = x - ax, apy = y - ay, apz = z - az
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz
  const at = (v: number, w: number) => { const dx = apx - abx * v - acx * w, dy = apy - aby * v - acy * w, dz = apz - abz * v - acz * w; return dx * dx + dy * dy + dz * dz }
  if (d1 <= 0 && d2 <= 0) return at(0, 0)
  const bpx = apx - abx, bpy = apy - aby, bpz = apz - abz
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return at(1, 0)
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(d1 - d3 ? d1 / (d1 - d3) : 0, 0)
  const cpx = apx - acx, cpy = apy - acy, cpz = apz - acz
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz
  if (d6 >= 0 && d5 <= d6) return at(0, 1)
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(0, d2 - d6 ? d2 / (d2 - d6) : 0)
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6) || 1); return at(1 - w, w) }
  const k = 1 / (va + vb + vc || 1)
  return at(vb * k, vc * k)
}

const stack = new Int32Array(256)

/** Whether a point (the mesh's own frame) is within `gap` of the mesh's surface. */
function nearSurface(h: Bvh, x: number, y: number, z: number, gap: number): boolean {
  if (!h.kids.length) return false
  const g2 = gap * gap, N = h.nodes
  let top = 0
  stack[top++] = 0
  while (top) {
    const n = stack[--top], b = 6 * n
    if (x < N[b] - gap || x > N[b + 3] + gap || y < N[b + 1] - gap || y > N[b + 4] + gap || z < N[b + 2] - gap || z > N[b + 5] + gap) continue
    const a = h.kids[2 * n]
    if (a >= 0) { if (top < 254) { stack[top++] = a; stack[top++] = h.kids[2 * n + 1] } continue }
    for (let q = -1 - a, e = q + h.kids[2 * n + 1]; q < e; q++) if (pointTriangle2(x, y, z, h.tri, 9 * h.order[q]) <= g2) return true
  }
  return false
}

/**
 * Which of a chunk's placements touch, onto the candidates: Candidate.stands (five numbers each: a number for the
 * placement in this chunk, x, y, z, turn) for those that take part, and Candidate.touches (pairs of those numbers).
 * Only joints with a piece or a fence that stands on no building here are looked for (`hosted`: it stands on one);
 * what is on a building is its kit and layout already.
 */
export function linkChunk(ch: Chunk, places: Placement[], out: Map<string, Candidate>, hosted: (p: Placement) => boolean, boxOf: (inst: number) => InstBox | null) {
  interface Node { n: number; p: Placement; loose: boolean; box: number[]; insts: { i: number; box: number[] }[] }
  const nodes: Node[] = []
  places.forEach((p, n) => {
    const role = identify(out.get(p.key)!).role
    if (role !== 'piece' && role !== 'fence' && role !== 'building') return
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    const insts: Node['insts'] = []
    for (const i of p.inst) {
      const b = boxOf(i)
      if (!b) continue
      insts.push({ i, box: [...b.min, ...b.max] })
      for (let k = 0; k < 3; k++) { box[k] = Math.min(box[k], b.min[k]); box[3 + k] = Math.max(box[3 + k], b.max[k]) }
    }
    if (!insts.length || box[3] - box[0] > HUGE || box[5] - box[2] > HUGE) return
    nodes.push({ n, p, loose: role !== 'building' && !hosted(p), box, insts })
  })
  if (!nodes.some((a) => a.loose)) return
  const grid = new Map<string, number[]>()
  const cells = function* (b: number[], gap: number) {
    for (let x = Math.floor((b[0] - gap) / CELL); x <= Math.floor((b[3] + gap) / CELL); x++) for (let z = Math.floor((b[2] - gap) / CELL); z <= Math.floor((b[5] + gap) / CELL); z++) yield x + ',' + z
  }
  nodes.forEach((a, i) => { for (const k of cells(a.box, 0)) { const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]) } })

  const trees = new Map<number, Bvh>()
  const treeOf = (mesh: number) => { let t = trees.get(mesh); if (!t) trees.set(mesh, (t = buildBvh(meshTris(ch, mesh)))); return t }
  /** Whether an edge of instance `a` comes within JOINT of instance `b`'s surface. */
  const edgesMeet = (a: number, b: number, bBox: number[]) => {
    const A = ch.instances[a], B = ch.instances[b], T = treeOf(A.mesh).tri, R = A.rotation, P = A.position, S = B.rotation, Q = B.position, tree = treeOf(B.mesh)
    const v = new Float64Array(9)
    for (let t = 0; t < T.length; t += 9) {
      for (let c = 0; c < 9; c += 3) for (let j = 0; j < 3; j++) v[c + j] = P[j] + T[t + c] * R[j] + T[t + c + 1] * R[3 + j] + T[t + c + 2] * R[6 + j]
      let out = false
      for (let j = 0; j < 3 && !out; j++) out = Math.min(v[j], v[3 + j], v[6 + j]) - JOINT > bBox[3 + j] || Math.max(v[j], v[3 + j], v[6 + j]) + JOINT < bBox[j]
      if (out) continue
      for (let e = 0; e < 3; e++) {
        const p = 3 * e, q = 3 * ((e + 1) % 3)
        const dx = v[q] - v[p], dy = v[q + 1] - v[p + 1], dz = v[q + 2] - v[p + 2], steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) / STEP))
        for (let s = 0; s < steps; s++) {
          const f = s / steps, x = v[p] + dx * f, y = v[p + 1] + dy * f, z = v[p + 2] + dz * f
          if (x < bBox[0] - JOINT || x > bBox[3] + JOINT || y < bBox[1] - JOINT || y > bBox[4] + JOINT || z < bBox[2] - JOINT || z > bBox[5] + JOINT) continue
          // Into the other's own frame (placements are only ever turned, so the turn's transpose undoes it).
          const wx = x - Q[0], wy = y - Q[1], wz = z - Q[2]
          if (nearSurface(tree, S[0] * wx + S[1] * wy + S[2] * wz, S[3] * wx + S[4] * wy + S[5] * wz, S[6] * wx + S[7] * wy + S[8] * wz, JOINT)) return true
        }
      }
    }
    return false
  }
  const touch = (a: Node, b: Node) => a.insts.some((x) => !apart(x.box, b.box, JOINT) && b.insts.some((y) => !apart(x.box, y.box, JOINT) && (edgesMeet(x.i, y.i, y.box) || edgesMeet(y.i, x.i, x.box))))

  const kept = new Set<number>()
  const keep = (a: Node) => {
    if (kept.has(a.n)) return
    kept.add(a.n)
    const r = (v: number) => Math.round(v * 100) / 100
    const c = out.get(a.p.key)!
    c.foot ??= [r(a.p.ext[0]), r(a.p.ext[1])]
    ;(c.stands ??= []).push(a.n, r(a.p.at[0]), r(a.p.at[1]), r(a.p.at[2]), Math.round(a.p.yaw * 1000) / 1000)
  }
  nodes.forEach((a, i) => {
    if (!a.loose) return
    const done = new Set<number>([i])
    // (A loose piece with no joint stands on its own; it is kept so that can be told from never having looked.)
    keep(a)
    for (const k of cells(a.box, JOINT)) for (const j of grid.get(k) ?? []) {
      if (done.has(j)) continue
      done.add(j)
      const b = nodes[j]
      if ((b.loose && j < i) || apart(a.box, b.box, JOINT) || !touch(a, b)) continue
      keep(b)
      ;(out.get(a.p.key)!.touches ??= []).push(a.n, b.n)
    }
  })
}
// ---------------- the whole library ----------------

/** A structure is cut where it would grow wider than this (metres): an el track or a highway runs on for a kilometre. */
export const WIDEST = 70
/** Smaller than this every way (metres), touching pieces are bits of one small thing, not a structure. */
const SPECK = 0.5
/** Joints kept per piece. */
const JOINTS = 8

const r2 = (v: number) => Math.round(v * 100) / 100
const wrap = (t: number) => { t %= 2 * Math.PI; if (t > Math.PI) t -= 2 * Math.PI; if (t <= -Math.PI) t += 2 * Math.PI; return t }

/** What each kind of structure is made of, most telling first: the first kind with enough of its own parts names it. */
const KINDS: [StructureKind, RegExp, number][] = [
  ['track', /^(el track|rail track)/i, 0.12],
  ['bridge', /^(bridge|highway|support pillar)/i, 0.2],
  ['stairs', /^(stairs|steps|ladder|fire escape)/i, 0.12],
  ['room', /^(floor|ceiling|light switch|wall lamp|radiator|baseboard)/i, 0.15],
  ['walls', /^(wall|window|door|trim|roof|building detail|store ?front|wood panel|metal panel|structure)/i, 0.4],
  ['rails', /^railing/i, 0.4],
  ['frame', /^(post|girder|pipe|chain|metal piece|support)/i, 0.4],
]
const KIND_NAMES: Record<StructureKind, string> = { track: 'El track', bridge: 'Bridge or highway', stairs: 'Stairs', room: 'Room', walls: 'Walls', rails: 'Railings', frame: 'Frame', building: 'Building', other: 'Structure' }

/** Kinds one piece is enough for, when railings or fences stand on it. */
const RAILED = new Set<StructureKind>(['stairs', 'bridge', 'track'])

/** Kinds that are really a building when one big hollow part holds most of the rest (a shell the game cut up without building names). */
const SHELLED = new Set<StructureKind>(['walls', 'frame', 'other'])

/** What a structure is, from its parts' plain names, and a plain name for it ("Stairs: railings, posts"). `shell`: one part of it is as big as a building and fills most of it. */
export function structureName(names: string[], shell = false): { kind: StructureKind; name: string } {
  const found = KINDS.find(([, re, share]) => names.filter((n) => re.test(n)).length >= share * names.length)?.[0] ?? 'other'
  const kind = shell && SHELLED.has(found) ? 'building' : found
  const count = new Map<string, number>()
  const own = KINDS.find(([k]) => k === kind)?.[1]
  for (const n of names) if (kind === 'building' || kind === 'walls' || kind === 'frame' || !own?.test(n)) count.set(n, (count.get(n) ?? 0) + 1)
  const top = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([n]) => n.toLowerCase())
  return { kind, name: KIND_NAMES[kind] + (top.length ? ': ' + top.join(', ') : '') }
}

const grow = (b: number[], c: number[]) => [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[2]), Math.max(b[3], c[3])]
const wide = (b: number[]) => Math.max(b[2] - b[0], b[3] - b[1])

/** A placement, with its size in its own frame and the box round its footprint (x0, z0, x1, z1). */
interface Stand { id: string; e: GameObjectEntry; at: Vec3; yaw: number; ext: [number, number]; box: number[] }

/**
 * Cuts a set of joined placements into runs no wider than WIDEST: grown from its westmost part through the joints,
 * nearest first, so each run holds together. A leftover single part goes with a run it touches.
 */
function runs(members: number[], stands: Map<number, Stand>, next: Map<number, number[]>): number[][] {
  const box = (n: number) => stands.get(n)!.box
  if (wide(members.map(box).reduce(grow)) <= WIDEST) return [members]
  const left = new Set([...members].sort((a, b) => box(a)[0] - box(b)[0] || a - b))
  const run = new Map<number, number>(), out: number[][] = []
  /** A run the lone part `n` touches and can join without making it much longer. */
  const hostOf = (n: number, i = -1) => (next.get(n) ?? []).map((m) => run.get(m)).find((h) => h !== undefined && h !== i && out[h].length > 1 && wide(grow(out[h].map(box).reduce(grow), box(n))) <= 1.3 * Math.max(WIDEST, wide(box(n))))
  while (left.size) {
    const first = left.values().next().value as number
    left.delete(first)
    // (A part wider than the limit by itself takes in only what stands along it.)
    let b = box(first)
    const most = Math.max(WIDEST, wide(b)), mine = [first], queue = [first]
    while (queue.length) {
      const n = queue.shift()!
      for (const m of next.get(n) ?? []) {
        if (!left.has(m)) continue
        const g = grow(b, box(m))
        if (wide(g) > most) continue
        b = g; left.delete(m); mine.push(m); queue.push(m)
      }
    }
    if (mine.length === 1) {
      const host = hostOf(first)
      if (host !== undefined) { out[host].push(first); run.set(first, host); continue }
    }
    for (const m of mine) run.set(m, out.length)
    out.push(mine)
  }
  // Singles cut off before the run they touch was made.
  return out.flatMap((r, i) => {
    if (r.length !== 1) return [r]
    const host = hostOf(r[0], i)
    if (host === undefined) return [r]
    out[host].push(r[0])
    return []
  })
}

/** Fills GameObjectEntry.joins and .structures from what every chunk's placements touch (`all`: every candidate of every chunk). */
export function linkCity(entries: GameObjectEntry[], all: Iterable<Candidate>) {
  const byId = new Map(entries.map((e) => [e.id, e]))
  for (const e of entries) { delete e.joins; delete e.structures }
  const chunks = new Map<string, Candidate[]>()
  for (const c of all) if (c.stands) { const k = c.pack + '/' + c.chunk; const l = chunks.get(k); if (l) l.push(c); else chunks.set(k, [c]) }

  const volume = (e: GameObjectEntry) => e.size[0] * e.size[1] * Math.max(e.size[2], 0.05)
  const role = (e: GameObjectEntry) => identify(e).role
  /**
   * A piece with no building of its own: what structures are made of. (A copy rides with its model; a foot, a lid or
   * a fence's post belongs to the prop or fence it is a part of, not to the walls round it.)
   */
  const looseIds = new Map<string, boolean>()
  const loose = (e: GameObjectEntry) => {
    let l = looseIds.get(e.id)
    if (l === undefined) {
      const whole = e.partOf ? byId.get(e.partOf) : undefined
      looseIds.set(e.id, (l = role(e) === 'piece' && !e.kitOf && !e.copyOf && !(whole && role(whole) !== 'piece') && !/ (base|lid)$|fence/i.test(identify(e).name)))
    }
    return l
  }
  const joints = new Map<string, Map<string, number[]>>()
  const joint = (a: Stand, b: Stand) => {
    if ((role(a.e) !== 'piece' && role(a.e) !== 'fence') || a.e.copyOf || b.e.copyOf) return
    const d = [b.at[0] - a.at[0], b.at[1] - a.at[1], b.at[2] - a.at[2]], c = Math.cos(a.yaw), s = Math.sin(a.yaw)
    const o = [d[0] * c + d[2] * s, d[1], -d[0] * s + d[2] * c], t = wrap(b.yaw - a.yaw)
    const bin = `${b.id}|${o.map((v) => Math.round(v * 4)).join(',')}|${Math.round(t / (Math.PI / 12))}`
    const mine = joints.get(a.id) ?? joints.set(a.id, new Map()).get(a.id)!
    const v = mine.get(bin) ?? mine.set(bin, [0, 0, 0, 0, 0]).get(bin)!
    v[0]++; v[1] += o[0]; v[2] += o[1]; v[3] += o[2]; v[4] += t
  }

  const found = new Map<string, { s: CityStructure; host: string }>()
  // (In a fixed order, so the example a structure is taken from doesn't hang on which chunk was read first.)
  for (const key of [...chunks.keys()].sort()) {
    const stands = new Map<number, Stand>(), next = new Map<number, number[]>(), pairs: [number, number][] = []
    for (const c of chunks.get(key)!) {
      const e = byId.get(c.id)
      if (!e) continue
      const ext: [number, number] = c.foot ?? [e.size[0], e.size[1]]
      for (let i = 0; i + 4 < c.stands!.length; i += 5) {
        const [n, x, y, z, yaw] = c.stands!.slice(i, i + 5)
        const co = Math.abs(Math.cos(yaw)), si = Math.abs(Math.sin(yaw)), hx = (ext[0] * co + ext[1] * si) / 2, hz = (ext[0] * si + ext[1] * co) / 2
        stands.set(n, { id: e.id, e, at: [x, y, z], yaw, ext, box: [x - hx, z - hz, x + hx, z + hz] })
      }
      for (let i = 0; i + 1 < (c.touches?.length ?? 0); i += 2) pairs.push([c.touches![i], c.touches![i + 1]])
    }
    const link = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]) }
    const fences = new Map<number, number[]>()
    for (const [a, b] of pairs) {
      const A = stands.get(a), B = stands.get(b)
      if (!A || !B) continue
      joint(A, B); joint(B, A)
      if (loose(A.e) && loose(B.e)) { link(a, b); link(b, a) }
      else for (const [p, f, F] of [[a, b, B], [b, a, A]] as const) if (loose(stands.get(p)!.e) && role(F.e) === 'fence' && !F.e.kitOf && !F.e.copyOf) (fences.get(p) ?? fences.set(p, []).get(p)!).push(f)
    }
    const seen = new Set<number>()
    for (const first of [...new Set([...next.keys(), ...fences.keys()])].sort((a, b) => a - b)) {
      if (seen.has(first)) continue
      seen.add(first)
      const members = [first]
      for (let i = 0; i < members.length; i++) for (const m of next.get(members[i]) ?? []) if (!seen.has(m)) { seen.add(m); members.push(m) }
      for (const run of runs(members, stands, next)) {
        // (One piece alone is a structure only with the rails that belong on it: a flight of stairs, a bridge's deck.)
        if (run.length < 2 && !(fences.has(run[0]) && RAILED.has(structureName([identify(stands.get(run[0])!.e).name]).kind))) continue
        const ids = run.map((n) => stands.get(n)!.id).sort()
        const sign = ids.join(',')
        const had = found.get(sign)
        if (had) { had.s.seen++; continue }
        // (A fence that touches it comes along, unless it runs on far past the rest.)
        let around = run.map((n) => stands.get(n)!.box).reduce(grow)
        const most = Math.max(WIDEST, wide(around)), with_ = run.map((n) => stands.get(n)!)
        for (const n of new Set(run.flatMap((m) => fences.get(m) ?? []))) {
          const f = stands.get(n)!, g = grow(around, f.box)
          if (wide(g) <= most) { around = g; with_.push(f) }
        }
        const lo = Math.min(...with_.map((p) => p.at[1])), hi = Math.max(...with_.map((p) => p.at[1] + p.e.size[2]))
        const [x0, z0, x1, z1] = around
        if (with_.length < 2 || Math.max(x1 - x0, z1 - z0, hi - lo) < SPECK) continue
        const mid: Vec3 = [(x0 + x1) / 2, lo, (z0 + z1) / 2]
        const biggest = run.map((n) => stands.get(n)!.e).reduce((a, b) => (volume(b) > volume(a) || (volume(b) === volume(a) && b.id < a.id) ? b : a))
        const [, deep, tall] = biggest.size
        const shell = deep >= 5 && tall >= 3.5 && volume(biggest) >= 0.5 * (x1 - x0) * (z1 - z0) * (hi - lo) && biggest.tris >= 10
        const parts: ModulePart[] = with_.map((p) => ({ id: p.id, at: [r2(p.at[0] - mid[0]), r2(p.at[1] - mid[1]), r2(p.at[2] - mid[2])], yaw: Math.round((p.yaw * 180) / Math.PI), layer: role(p.e) === 'fence' ? 'fence' : 'kit', ext: p.ext }))
        const [pack, chunk] = key.split('/')
        found.set(sign, {
          host: biggest.id,
          s: {
            id: 'st-' + hash(sign), ...structureName(run.map((n) => identify(stands.get(n)!.e).name), shell),
            source: { pack, chunk, at: [r2(mid[0]), r2(mid[1]), r2(mid[2])] }, size: [r2(x1 - x0), r2(z1 - z0)], height: r2(hi - lo),
            parts, seen: 1, tris: with_.reduce((a, p) => a + p.e.tris, 0),
          },
        })
      }
    }
  }
  for (const { s, host } of found.values()) (byId.get(host)!.structures ??= []).push(s)
  for (const [id, mine] of joints) {
    const list: Joint[] = [...mine].map(([bin, v]) => ({ id: bin.slice(0, bin.indexOf('|')), at: [r2(v[1] / v[0]), r2(v[2] / v[0]), r2(v[3] / v[0])] as Vec3, yaw: r2(v[4] / v[0]), n: v[0] }))
    byId.get(id)!.joins = list.sort((a, b) => b.n - a.n || volume(byId.get(b.id)!) - volume(byId.get(a.id)!) || (a.id < b.id ? -1 : 1)).slice(0, JOINTS)
  }
}

/** A short id for a structure's list of parts (FNV-1a, 53 bits). */
function hash(s: string): string {
  let a = 0x811c9dc5, b = 0x5bd1e995
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193); b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995) ^ (b >>> 15) }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}
