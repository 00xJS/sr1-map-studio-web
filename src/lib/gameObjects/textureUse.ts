// What each picture (texture) in the player's game is used for, and which pictures belong together. The city is
// mostly pieces wearing pictures from numbered sets ("B11_brick1_ce"), so a picture's use (a wall, a window, a
// roof, a road...) and its set say how the world is put together where the models' own names say nothing.
//
// Two halves, shaped like the library index (indexer.ts):
//   textureChunk(ch)       one chunk's sums per picture: how much of it faces up, sideways and down, how high above
//                          the ground and under what, how big its patches are, which shaders draw it, whose records
//                          wear it, what it is worn with. Small, plain JSON, added up in any order;
//   textureUses(all, lib)  the sums of every chunk and the library's entries in, one answer per picture out.
// Then sharedKinds() says which kinds of building a loose piece's pictures point at, and how telling that is.
//
// Pure: nothing here reads game files, and no names from the game live here, only rules over them.
import type { Chunk } from './chunk'
import { baseName, skipName } from './classify'
import { surfaceName, type Judged } from './catalog'
import { buildingKind, chunkDistricts, identify, pieceName, RULE_CATEGORIES } from './identity'
import type { GameObjectEntry } from './indexer'
import { EMPTY_TEXTURE, namedMaterial, shaderName } from './material'
import { INVISIBLE_TEXTURE } from './textures'

export const TEXTURE_USES = ['wall', 'window', 'door', 'roof', 'floor', 'ceiling', 'trim', 'ground', 'road', 'sidewalk', 'sign', 'foliage', 'prop', 'decal', 'unknown'] as const
export type TextureUse = (typeof TEXTURE_USES)[number]

// ---------------- one chunk's sums ----------------

/** What is summed per picture (square metres as placed, unless said otherwise). */
export const SUM = {
  /** Level, near the ground, nothing over it: ground, roads, sidewalks. */
  upLow: 0,
  /** Level, well above the ground, open to the sky: roofs, ledges. */
  upHigh: 1,
  /** Level with something over it (near the ground; higher up is `underHigh`): floors indoors, ground under a roof. */
  upUnder: 2,
  /** Sloping up, near the ground / high up. */
  slopeLow: 3,
  slopeHigh: 4,
  /** Facing sideways, and facing down. */
  side: 5,
  down: 6,
  /** In triangles under half a metre across: edges, frames, small things. */
  thin: 7,
  /** On models under 3 m whichever way: props and fittings. */
  small: 8,
  /** Sideways area times its height above the ground (m³): its mean height. */
  sideLift: 9,
  /** How much of the picture that area shows (whole pictures): metres per repeat. */
  repeats: 10,
  /** Log2 of its patches' height and length in metres, area weighted (a patch: one model's triangles wearing it). */
  patchTall: 11,
  patchLong: 12,
  /** All its area, and the area drawn self-lit. */
  area: 13,
  glow: 14,
  /** Placed models that wear it (a count). */
  worn: 15,
  /** Area on models whose names are a building's parts, and on models with no name at all. */
  part: 16,
  loose: 17,
  /** Area where it is laid over another picture (grime, graffiti, a painted line), and where it is a ground's second picture. */
  over: 18,
  second: 19,
  underHigh: 20,
} as const
export const SUM_LEN = 21

/** One picture in one chunk. `shaders`, `names` and `kinds` are square metres; `mates` counts models. */
export interface TextureSum {
  v: number[]
  shaders: Record<string, number>
  /** Names of the records wearing it (a building's parts without the building's code: "medfront", "hull"). */
  names?: Record<string, number>
  /** The kinds of building (their codes, "abcd1a") whose parts wear it. */
  kinds?: Record<string, number>
  /** Other pictures (index into the chunk's `tex`) worn by the same model, with how many models. */
  mates?: Record<number, number>
}
/** One chunk's sums: its pictures (lower case), a sum for each, and the districts the chunk belongs to. */
export interface TextureChunk { tex: string[]; sums: TextureSum[]; districts: string[] }

/** Cells the ground's and the cover's heights are kept in (metres). */
const CELL = 6
/** Higher than this above the lowest thing near is a roof or an upper floor; covered means something this far above. */
const HIGH = 2.6, COVER = 1.8
/** Models smaller than this all ways are things, not structure (metres). */
const SMALL = 3
/** How many names and mates a picture keeps per chunk. */
const KEEP_NAMES = 6, KEEP_KINDS = 8, KEEP_MATES = 12
const MAX_REACH = 1e5
/** A building's part name: the building's code, then what part ("abcd1a_medfront", "ab_abcd1a_hull"); as in indexer.ts. */
const PART = /^(?:[a-z0-9]{1,6}_|[a-z]{1,3}\d+)?([a-z]{2,10}\d+[a-z]{1,2})_([a-z].*)$/

const LAYER_SLOTS: [string, number][] = [['Decal_Map_1', SUM.over], ['Decal_Map_2', SUM.over], ['Diffuse_Map_2', SUM.second], ['Diffuse_Map_B', SUM.second]]

const top = (m: Map<string, number>, n: number, r = 1) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n).map(([k, v]) => [k, Math.round(v * r) / r]))

/**
 * One chunk's sums. Each model's triangles are read once, as its first copy stands, and count for all its copies.
 * The chunk's own triangles give the lowest and highest surface round every spot, which tells a road from a roof
 * from a floor indoors.
 */
export function textureChunk(ch: Chunk): TextureChunk {
  const dv = new DataView(ch.bytes.buffer, ch.bytes.byteOffset, ch.bytes.byteLength)
  // Pictures: a material's first that isn't a normal map, as the library reads it (meshTextures).
  const tex: string[] = [], indexOf = new Map<string, number>()
  const matTex = ch.materials.map((m) => {
    const t = m.textures.find((x) => !/\.tgn$/i.test(x))?.toLowerCase()
    if (!t) return -1
    let i = indexOf.get(t)
    if (i === undefined) { i = tex.push(t) - 1; indexOf.set(t, i) }
    return i
  })
  const matShader = ch.materials.map(shaderName)
  // The pictures laid over it (decal layers) and blended into it (a ground's second picture).
  const layerOf = (t: string) => { const l = t.toLowerCase(); let i = indexOf.get(l); if (i === undefined) { i = tex.push(l) - 1; indexOf.set(l, i) } return i }
  const matLayers = ch.materials.map((m, k) => {
    const { slots } = namedMaterial(m), out: [number, number][] = []
    for (const [slot, field] of LAYER_SLOTS) {
      const t = slots.get(slot)
      if (t && !/\.tgn$/i.test(t) && !EMPTY_TEXTURE.test(t) && layerOf(t) !== matTex[k]) out.push([layerOf(t), field])
    }
    return out
  })
  const sums = tex.map(() => ({ v: new Float64Array(SUM_LEN), shaders: new Map<string, number>(), names: new Map<string, number>(), kinds: new Map<string, number>(), mates: new Map<number, number>() }))

  // Every mesh once: how many copies, the first copy, and the name it is placed by.
  const names = new Map<number, string>()
  for (const r of ch.records) if (r.name && !names.has(r.instance)) names.set(r.instance, r.name.toLowerCase())
  const copies = new Map<number, { n: number; first: number; name: string }>()
  ch.instances.forEach((inst, i) => {
    const name = names.get(i) ?? ''
    if (!ch.meshes[inst.mesh]?.subs.length || (name && skipName(name))) return
    const c = copies.get(inst.mesh)
    if (!c) copies.set(inst.mesh, { n: 1, first: i, name })
    else { c.n++; if (!c.name && name) c.name = name }
  })

  // Pass 1: the triangles, as placed. Kept: picture, copies, corner heights and middles, for the second pass.
  let cap = 1 << 14, count = 0
  let F = new Float32Array(cap * 11), T = new Int32Array(cap * 2)
  const px = new Float64Array(3), py = new Float64Array(3), pz = new Float64Array(3), pu = new Float64Array(3), pv = new Float64Array(3)
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  const patch = new Map<number, Float64Array>()
  for (const [mi, c] of copies) {
    const inst = ch.instances[c.first], R = inst.rotation, P = inst.position
    if (!P.every((v) => Math.abs(v) < MAX_REACH)) continue
    patch.clear()
    const start = count, code = c.name.match(PART), base = code ? code[2].replace(/(_?\d+)+$/, '') : c.name ? baseName(c.name) : ''
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const sub of ch.meshes[mi].subs) {
      const vb = ch.vbs[sub.vb]
      if (!vb || vb.stride < 12 || !vb.count || vb.vertexBytes < vb.stride * vb.count) continue
      for (const b of sub.batches) {
        const t = matTex[b.material] ?? -1
        if (t < 0 || b.first + b.count > vb.indexCount) continue
        const s = sums[t], glow = ch.materials[b.material].flags === 0xb
        let p = patch.get(t)
        if (!p) patch.set(t, (p = new Float64Array([Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity, 0])))
        let i0 = -1, i1 = -1, area = 0
        for (let j = 0; j < b.count; j++) {
          const i = dv.getUint16(vb.indexAt + 2 * (b.first + j)), k = j % 3
          if (i >= vb.count) { i0 = -1; i1 = -1; continue }
          const o = vb.vertexAt + vb.stride * i
          const x = dv.getFloat32(o), y = dv.getFloat32(o + 4), z = dv.getFloat32(o + 8)
          px[k] = P[0] + x * R[0] + y * R[3] + z * R[6]
          py[k] = P[1] + x * R[1] + y * R[4] + z * R[7]
          pz[k] = P[2] + x * R[2] + y * R[5] + z * R[8]
          if (vb.uvAt >= 0) { pu[k] = dv.getInt16(o + vb.uvAt); pv[k] = dv.getInt16(o + vb.uvAt + 2) }
          const skip = j < 2 || i0 < 0 || i0 === i1 || i1 === i || i0 === i
          i0 = i1; i1 = i
          if (skip) continue
          const ax = px[1] - px[0], ay = py[1] - py[0], az = pz[1] - pz[0], bx = px[2] - px[0], by = py[2] - py[0], bz = pz[2] - pz[0]
          const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, n2 = Math.sqrt(nx * nx + ny * ny + nz * nz)
          if (!(n2 > 1e-6) || n2 > 1e9) continue
          const A = n2 / 2
          area += A
          const longest = Math.sqrt(Math.max(ax * ax + ay * ay + az * az, bx * bx + by * by + bz * bz, (bx - ax) ** 2 + (by - ay) ** 2 + (bz - az) ** 2))
          if (n2 / longest < 0.5) s.v[SUM.thin] += A * c.n
          s.v[SUM.repeats] += (Math.abs((pu[1] - pu[0]) * (pv[2] - pv[0]) - (pu[2] - pu[0]) * (pv[1] - pv[0])) / 2097152) * c.n
          for (let q = 0; q < 3; q++) {
            if (px[q] < p[0]) p[0] = px[q]; if (py[q] < p[1]) p[1] = py[q]; if (pz[q] < p[2]) p[2] = pz[q]
            if (px[q] > p[3]) p[3] = px[q]; if (py[q] > p[4]) p[4] = py[q]; if (pz[q] > p[5]) p[5] = pz[q]
          }
          if (count === cap) {
            cap *= 2
            const f = new Float32Array(cap * 11), tt = new Int32Array(cap * 2)
            f.set(F); tt.set(T); F = f; T = tt
          }
          // Which way it faces: the stored normal says (a strip's winding is not to be trusted on two-sided sheets).
          let up = (j & 1 ? -ny : ny) / n2
          if (vb.lit && (up > 0.3 || up < -0.3)) {
            const w = dv.getUint32(o + 12), my = ((w << 22) >> 22) * R[1] + ((w << 12) >> 22) * R[4] + ((w << 2) >> 22) * R[7]
            if (my < 0 !== up < 0) up = -up
          }
          const f = count * 11
          F[f] = px[0]; F[f + 1] = px[1]; F[f + 2] = px[2]; F[f + 3] = pz[0]; F[f + 4] = pz[1]; F[f + 5] = pz[2]
          F[f + 6] = Math.min(py[0], py[1], py[2]); F[f + 7] = A; F[f + 8] = up
          F[f + 9] = (py[0] + py[1] + py[2]) / 3; F[f + 10] = Math.max(py[0], py[1], py[2])
          T[count * 2] = t; T[count * 2 + 1] = c.n
          count++
        }
        if (!area) continue
        p[6] += area
        s.v[SUM.area] += area * c.n
        if (glow) s.v[SUM.glow] += area * c.n
        const sh = matShader[b.material]
        s.shaders.set(sh, (s.shaders.get(sh) ?? 0) + area * c.n)
        for (const [l, field] of matLayers[b.material]) {
          const g = sums[l]
          g.v[field] += area * c.n
          if (code) g.kinds.set(code[1], (g.kinds.get(code[1]) ?? 0) + area * c.n)
          if (base) g.names.set(base, (g.names.get(base) ?? 0) + area * c.n)
          g.mates.set(t, (g.mates.get(t) ?? 0) + c.n)
        }
      }
    }
    for (const p of patch.values()) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[3 + k] > hi[k]) hi[k] = p[3 + k] }
    const small = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < SMALL
    const worn = [...patch].filter(([, p]) => p[6] > 0)
    for (const [t, p] of worn) {
      const s = sums[t], A = p[6] * c.n
      s.v[SUM.worn] += c.n
      if (small) s.v[SUM.small] += A
      if (code) { s.v[SUM.part] += A; s.kinds.set(code[1], (s.kinds.get(code[1]) ?? 0) + A) }
      if (!c.name) s.v[SUM.loose] += A
      else s.names.set(base, (s.names.get(base) ?? 0) + A)
      s.v[SUM.patchTall] += A * Math.log2(Math.max(0.03, p[4] - p[1]))
      s.v[SUM.patchLong] += A * Math.log2(Math.max(0.03, Math.hypot(p[3] - p[0], p[5] - p[2])))
      if (worn.length <= 40) for (const [u] of worn) if (u !== t) s.mates.set(u, (s.mates.get(u) ?? 0) + c.n)
    }
    // A small thing's triangles say nothing about the ground or the roofs round it: out of the height map.
    if (small) for (let i = start; i < count; i++) T[i * 2 + 1] = -T[i * 2 + 1]
    else { x0 = Math.min(x0, lo[0]); z0 = Math.min(z0, lo[2]); x1 = Math.max(x1, hi[0]); z1 = Math.max(z1, hi[2]) }
  }

  // The lowest and highest surface in each cell.
  const w = Math.min(2048, Math.max(1, Math.ceil((x1 - x0) / CELL) || 1)), d = Math.min(2048, Math.max(1, Math.ceil((z1 - z0) / CELL) || 1))
  const low = new Float32Array(w * d).fill(Infinity), high = new Float32Array(w * d).fill(-Infinity)
  const cx = (x: number) => Math.max(0, Math.min(w - 1, Math.floor((x - x0) / CELL))), cz = (z: number) => Math.max(0, Math.min(d - 1, Math.floor((z - z0) / CELL)))
  for (let i = 0; i < count; i++) {
    if (T[i * 2 + 1] < 0) continue
    const f = i * 11, level = Math.abs(F[f + 8]) > 0.5
    const mx = (F[f] + F[f + 1] + F[f + 2]) / 3, mz = (F[f + 3] + F[f + 4] + F[f + 5]) / 3
    const k = cz(mz) * w + cx(mx)
    // A small triangle speaks for its own cell; a big level one for every cell whose middle is inside it too.
    if (F[f + 6] < low[k]) low[k] = F[f + 6]
    if (!level) continue
    if (F[f + 9] > high[k]) high[k] = F[f + 9]
    if (F[f + 7] < CELL * CELL / 4) continue
    const a = cx(Math.min(F[f], F[f + 1], F[f + 2])), b = cx(Math.max(F[f], F[f + 1], F[f + 2])), e = cz(Math.min(F[f + 3], F[f + 4], F[f + 5])), g = cz(Math.max(F[f + 3], F[f + 4], F[f + 5]))
    for (let zz = e; zz <= g; zz++) for (let xx = a; xx <= b; xx++) {
      const X = x0 + (xx + 0.5) * CELL, Z = z0 + (zz + 0.5) * CELL
      let pos = 0, neg = 0
      for (let q = 0; q < 3; q++) {
        const r = q === 2 ? 0 : q + 1, side = (F[f + r] - F[f + q]) * (Z - F[f + 3 + q]) - (F[f + 3 + r] - F[f + 3 + q]) * (X - F[f + q])
        if (side > 0) pos++; else if (side < 0) neg++
      }
      if (pos && neg) continue
      const n = zz * w + xx
      if (F[f + 9] < low[n]) low[n] = F[f + 9]
      if (F[f + 9] > high[n]) high[n] = F[f + 9]
    }
  }
  // The ground near a spot: the lowest thing in its cell and the ones beside it.
  const near = new Float32Array(w * d)
  for (let zz = 0; zz < d; zz++) for (let xx = 0; xx < w; xx++) {
    let m = Infinity
    for (let j = Math.max(0, zz - 1); j <= Math.min(d - 1, zz + 1); j++) for (let i = Math.max(0, xx - 1); i <= Math.min(w - 1, xx + 1); i++) if (low[j * w + i] < m) m = low[j * w + i]
    near[zz * w + xx] = m
  }
  // Pass 2: each triangle against them, at its middle; a big one at three more points, halfway out to its corners (a
  // lot's two triangles have a building on their middles).
  for (let i = 0; i < count; i++) {
    const f = i * 11, v = sums[T[i * 2]].v, whole = F[f + 7] * Math.abs(T[i * 2 + 1]), up = F[f + 8], y = F[f + 9]
    if (up < -0.35) { v[SUM.down] += whole; continue }
    const mx = (F[f] + F[f + 1] + F[f + 2]) / 3, mz = (F[f + 3] + F[f + 4] + F[f + 5]) / 3
    const points = F[f + 7] > 4 * CELL * CELL ? 4 : 1, A = whole / points
    // (On a slope the cell's highest point is above its lowest: allowed for before calling it cover.)
    const over = up < 0.35 ? 0 : F[f + 10] + COVER + CELL * Math.sqrt(1 / (up * up) - 1)
    for (let q = 0; q < points; q++) {
      const k = q ? cz((mz + F[f + 2 + q]) / 2) * w + cx((mx + F[f + q - 1]) / 2) : cz(mz) * w + cx(mx)
      const lift = near[k] === Infinity ? 0 : y - near[k]
      if (up < 0.35) { v[SUM.side] += A; v[SUM.sideLift] += A * Math.max(0, lift) }
      else if (high[k] > over) v[lift > HIGH ? SUM.underHigh : SUM.upUnder] += A
      else if (up > 0.94) v[lift > HIGH ? SUM.upHigh : SUM.upLow] += A
      else v[lift > HIGH ? SUM.slopeHigh : SUM.slopeLow] += A
    }
  }

  // Only what is worn, in few digits.
  const used = sums.map((_, i) => i).filter((i) => sums[i].v[SUM.worn] > 0 || sums[i].v[SUM.over] > 0 || sums[i].v[SUM.second] > 0)
  const at = new Map(used.map((i, n) => [i, n]))
  return {
    tex: used.map((i) => tex[i]),
    sums: used.map((i) => {
      const s = sums[i]
      return {
        v: [...s.v].map((x) => Number(x.toPrecision(4))), shaders: top(s.shaders, 4, 10),
        ...(s.names.size ? { names: top(s.names, KEEP_NAMES, 10) } : {}),
        ...(s.kinds.size ? { kinds: top(s.kinds, KEEP_KINDS, 10) } : {}),
        ...(s.mates.size ? { mates: Object.fromEntries([...s.mates].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, KEEP_MATES).map(([u, n]) => [at.get(u)!, n])) } : {}),
      }
    }),
    districts: chunkDistricts(ch.records.map((r) => r.name)),
  }
}

// ---------------- every chunk together ----------------

/** How widely a set (or a picture) is used: on one kind of building, a few, many, or none that is known. */
export type Scope = 'one' | 'few' | 'many' | 'none'

/** One picture, once every chunk is in. */
export interface TextureInfo {
  /** Its file name, lower case. */
  tex: string
  use: Judged<TextureUse>
  /** The surface the game makes of it (surfaceName: its suffix). */
  surface: string
  /** Its numbered set ("b11"), when it has one. */
  set?: string
  /** Square metres of it in the game, as placed (as a layer over others, when that is all it does), and how many placed models wear it. */
  area: number
  worn: number
  /** The kinds of building whose parts wear it (their codes), most first, and what share of its use on buildings each is. */
  kinds?: [string, number][]
  /** How many kinds wear it in all. */
  kindCount?: number
  /** How much of its use is on buildings' named parts (0..1; loose pieces left out for a picture of a numbered set). */
  built?: number
  /** The pictures it is most often worn with (for a layer: laid over), most first. */
  mates?: string[]
  /** The Stilwater districts it is seen in, most first. */
  districts?: string[]
}

/** One numbered set: its pictures, and the buildings it belongs to. */
export interface TextureSet { id: string; textures: string[]; scope: Scope; kinds: [string, number][]; kindCount: number }

export interface TextureLibrary {
  textures: Record<string, TextureInfo>
  sets: Record<string, TextureSet>
  /** How many kinds of building there are in all (what sharedKinds measures a picture's rarity against). */
  kindTotal: number
}

/** The numbered set a picture belongs to ("b11" of "B11_window1_gs.tga"), or null; as in indexer.ts. */
export const setOf = (tex: string) => tex.toLowerCase().match(/^([a-z]{1,2}\d{2}[a-z]?)_/)?.[1] ?? null

/** A picture's words: its name without the set, the surface suffix and the file type. */
export const wordsOf = (tex: string) => tex.toLowerCase().replace(/\.\w+$/, '').replace(/^[a-z]{1,2}\d{1,3}[a-z]?_+/, '').replace(/_[a-z]{2}$/, '')

/**
 * What a picture's own name says it is for, first match first. `n` is how much that weighs against the way it is
 * used (a "window" is one nearly always; "metal" could be anything). The words tried most are the ones the game's
 * makers used, German ones too.
 */
const NAME_RULES: [RegExp, TextureUse, number][] = [
  [/decal|(^|_)de?c(l|al)?\d*(_|$)|graff?|(^|_)tag(_|\d|$)|stain|skid|puddle|splat|blood|crack|floater|shadow|(^|_)shd|grun(ge|_|l)|grime|smudge|smear|scuff|(^|_)lines?(_|$)|arrow|tire_?track/, 'decal', 2.5],
  [/sign(?!al)|closed|exit_?(only|sign)|h(igh)?wa?y_?(sign|exit|inter)/, 'sign', 2.8],
  [/sidewa?l?k|sidewlk|sdwlk|curb|(^|_)kerb|pavement|flagst|(^|_|cc|red)walk(way|brick|_|\d|$)/, 'sidewalk', 3],
  [/(win\w*|glas\w*|door|dor|roof|floor|sign|wall|stair|ceil\w*|garage|canopy|awn\w*|wood|metal|top|side|base)_?(frame|frm|fr|trim+|edge|border|bor|sill|ledge)/, 'trim', 2.6],
  [/door_?(knob|hand\w*)|handle|(^|_)knob|hinge/, 'prop', 2.6],
  [/garage_?d|(^|_|[a-z])door|(^|_)d?dor(_|\d|$)|(^|_)dr(_|\d|$)|entrance|shutter|roll_?up|(^|_)gate/, 'door', 2.8],
  [/sky_?light|win(?!e|g|ch|t|n)|fenster|(^|_)glas|curtain|drap(e|er)|blind|(^|_)pane(_|\d|$)|store_?front|display|(^|_)film/, 'window', 2.8],
  [/billb|poster|leaflet|flyer|banner|logo|neon|advert|(^|_)adv?(_|\d|$)|marquee|letters?|menu|(^|_)exit|(^|_)number|placard|plaque|plakat|schild/, 'sign', 2.8],
  [/lamp|light(?!ed)|lantern|(^|_)lite|bulb|neon|fan(_|\d|$)|vent(?!r)|air_?con|(^|_)ac(_|\d|$)|(^|_)air(_|\d|$)|pipe|duct|fuse|e?_?box|elec|elek|meter|camera|speaker|cable|wire|antenna|ladder|grate|dish|drain|grill|hydrant|machine|(^|_)mach|atm(_|$)|switch|rail(?!_?(road|way|track))|fence|tank(_|\d|$)|(^|_)gear|magnet|motor|engine|generator|chain|power|(^|_)ant(_|\d|enna)/, 'prop', 2.4],
  [/ceil|decke(_|\d|$)/, 'ceiling', 2.6],
  [/roof|shingle|(^|_)dach|gutter|(^|_)tar(_|\d|$)/, 'roof', 2.6],
  [/trim|border|canop|awn(_|\d|i|$)|ornam|(^|_)orn(_|\d|$)|ledge|cornice|mou?lding|(^|_)sill|frieze|deco|arch(_|\d|$)|pil+ar|column|(^|_)pil(_|\d|$)|frame|frm|(^|_)edge|strip|girder|beam|balken|(^|_)rim|(^|_)bor(_|\d|$)|crest|base(_|\d|$)|baluster|balcon|rivet/, 'trim', 2.3],
  [/carpet|floor|(^|_)flr|(^|_)tiles?(_|\d|$)|linol|parquet|stairs?(?!_?(rail|side|trim))|(^|_)steps?(_|\d|$)|treppe/, 'floor', 2.2],
  [/asphalt|(^|_)road(?!_?sign)|blacktop|(^|_)street|freeway|(^|_)hwy|highway|(^|_)lane|crosswalk|xwalk|parking|park_?lot|runway|tarmac/, 'road', 3],
  [/(^|_)(dirt|soil|gravel|grass)|dirt(_|\d|$)/, 'ground', 2],
  [/leaf(?!let)|leaves|(^|_)tree|(^|_)palm|bush|shrub|hedge|(^|_)ivy|fern|(^|_)plant|flower|(^|_)weeds?(_|\d|$)|foliage/, 'foliage', 3],
  [/grass|(^|_)sand(?!st)|(^|_)mud|(^|_)rock|cliff|(^|_)ground|(^|_)lawn|(^|_)ter(_|$)|water|shore/, 'ground', 2],
  [/wall|(^|_)wnd|brick|brck|ziegel|stucco|plaster|siding|wallp|facade|(^|_)hull|putz|(^|_)mauer|stone/, 'wall', 2],
  [/conc|beton|cement|marble|(^|_)block/, 'wall', 0.7],
  [/crate|barrel|bottle|bttl|chair|table|couch|sofa|(^|_)bed|desk|shelf|cabinet|book|cup|shirt|shoe|pants|(^|_)gun|box|(^|_)car(_|\d|$)|truck|tire|wheel|boat|(^|_)tv|phone|computer|vase|painting|picture|clock|bag|trash|dumpster|bench|toilet|sink|oven|stove|fridge|plate|record|cd/, 'prop', 2.4],
]

/** What wearing models say, by the name the identity rules give them (identity.ts) or their category. */
const WEARER_USE: Record<string, TextureUse> = {
  'Window': 'window', 'Door': 'door', 'Shutter': 'door', 'Window frame': 'trim', 'Roof': 'roof', 'Floor': 'floor', 'Stairs': 'floor', 'Trim': 'trim', 'Ornament': 'trim',
  'Post': 'trim', 'Support pillar': 'trim', 'Girder': 'trim', 'Balcony': 'trim', 'Sidewalk': 'sidewalk', 'Kerb': 'sidewalk', 'Road': 'road', 'Highway': 'road', 'Ground': 'ground', 'Lawn': 'ground', 'Cliff': 'ground', 'Rock': 'ground',
  'Tree': 'foliage', 'Bush': 'foliage', 'Grass': 'foliage', 'Lily pad': 'foliage', 'Road paint': 'decal', 'Decal': 'decal', 'Graffiti layer': 'decal', 'Light glow': 'decal', 'Water': 'ground',
}
const CATEGORY_USE: Record<string, TextureUse> = { 'Signs and billboards': 'sign', 'Ground and roads': 'ground', 'Hidden and decals': 'unknown', 'Building pieces': 'unknown', 'Buildings': 'unknown', 'Doors and windows': 'window', 'Water and sky': 'unknown', 'Other': 'unknown' }
/** The use a thing by that name (and category) puts its pictures to; null when it says nothing. */
function wearerUse(name: string, category: string | undefined): TextureUse | null {
  const u = WEARER_USE[name] ?? (category === undefined ? null : CATEGORY_USE[category] ?? 'prop')
  return u === 'unknown' ? null : u
}

/** Models that are pictures of the map, not things in it, and the pictures only they wear. */
const MAP_MODEL = /mini_?map|(^|_)map(s|_|\d|$)/
/** The sky's pictures, and a whole building's painted on its far-away copy ("abcd1a_al01"). */
const SKY_PICTURE = /cloud|(^|_)(sky|stars?|moon|sun|atmos\w*)(_|\d|$)/
const FAR_PICTURE = /al[a-c]?\d*(v\d|[a-c])?\.\w+$|(^|_)lod\d*[_.]/
/** Names of the city's own ground models. */
const GROUND_MODEL = /gr(ou)?nd|(^|_)gnd|(^|_)ter(_|\d|$)|terrain|street(?!_?(li|la|si|sg))|sidewa?l?k|(^|_)road/
/** Names of models that are only a picture laid on something. */
const DECAL_MODEL = /decal|grime|(^|_)dec(_|$)|(^|_)dcl(_|$)|(^|_)tag(_|\d|$)/
/** Uses that lie flat, and uses that stand: a name saying one where nearly all of the picture does the other is wrong. */
const LIES: ReadonlySet<TextureUse> = new Set(['roof', 'floor', 'ground', 'road', 'sidewalk'])

/** Everything known of one picture, added up over the chunks. */
interface Pool { v: Float64Array; shaders: Map<string, number>; names: Map<string, number>; kinds: Map<string, number>; mates: Map<string, number>; districts: Map<string, number>; wearers: Map<TextureUse, number>; wearing: number }

const add = <K>(m: Map<K, number>, k: K, n: number) => { m.set(k, (m.get(k) ?? 0) + n) }
const sorted = <K extends string>(m: Map<K, number>) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
const pct = (v: number) => `${Math.round(v * 100)}%`
const metres = (v: number) => (v >= 10 ? Math.round(v).toString() : v.toFixed(1)) + ' m'

/** What a picture is used for, scored from its use, its name and the models that wear it. */
function judge(tex: string, p: Pool): Judged<TextureUse> {
  const v = p.v, words = wordsOf(tex), suffix = tex.match(/_([a-z]{2})\.[^.]+$/)?.[1] ?? ''
  const rule = NAME_RULES.find(([re]) => re.test(words))
  if (INVISIBLE_TEXTURE.test(tex)) return { value: 'unknown', sure: 0.9, why: 'A stand-in picture the game never draws' }
  const A = v[SUM.area]
  if (!A) {
    if (v[SUM.second] > v[SUM.over]) {
      const g = rule && (rule[1] === 'road' || rule[1] === 'sidewalk') ? rule[1] : 'ground'
      return { value: g, sure: 0.7, why: 'Only ever blended into another ground picture' }
    }
    return { value: 'decal', sure: 0.9, why: 'Only ever laid over another picture (dirt, paint, a painted line)' }
  }
  let onGround = 0, onMap = 0, onDecal = 0
  for (const [n, a] of p.names) { if (GROUND_MODEL.test(n)) onGround += a / A; if (MAP_MODEL.test(n)) onMap += a / A; if (DECAL_MODEL.test(n)) onDecal += a / A }
  if (onMap > 0.5 || /^map_/.test(tex)) return { value: 'unknown', sure: 0.85, why: 'A picture of the map itself, not of something in the city' }
  if (SKY_PICTURE.test(words)) return { value: 'unknown', sure: 0.7, why: 'Part of the sky' }
  // (Its name alone could be "metal": one copy of the picture spans a building.)
  if (FAR_PICTURE.test(tex) && v[SUM.repeats] > 0 && Math.sqrt(A / v[SUM.repeats]) > 15) return { value: 'wall', sure: 0.75, why: 'A whole building’s walls, painted on its far-away copy' }
  const s = (k: keyof typeof SUM) => v[SUM[k]] / A
  const shader = (re: RegExp) => { let n = 0; for (const [k, a] of p.shaders) if (re.test(k)) n += a; return n / A }
  const score = new Map<TextureUse, number>(), why = new Map<TextureUse, [number, string][]>()
  const give = (u: TextureUse, n: number, reason: string) => { if (n > 0.05) { add(score, u, n); (why.get(u) ?? why.set(u, []).get(u)!).push([n, reason]) } }

  // How it is drawn.
  give('decal', 4 * shader(/floatingdecal|additivedecal/), 'drawn by the game as a decal')
  give('decal', 2 * onDecal, 'worn by models named as decals')
  if (rule?.[1] !== 'sign') give('decal', (v[SUM.over] > 3 * A ? 6 : 3) * (v[SUM.over] / (v[SUM.over] + A)), 'mostly laid over another picture')
  // (Lit shop signs and lamps are drawn like windows too.)
  const lit = rule && (rule[1] === 'prop' || rule[1] === 'sign' || rule[1] === 'door') ? 0.4 : 1
  give('window', 2.2 * lit * shader(/tod-window/), 'lit at night like a window')
  const terrain = shader(/terrain|kennygrass|blend/), street = shader(/street|pavement/)
  give('ground', 1.6 * terrain, 'drawn as terrain')
  give('road', 1.5 * street, 'drawn as a street')

  // How it lies: which way it faces, how high, how big its patches are. A small thing's sides say nothing.
  const small = s('small'), big = 1 - small, thin = s('thin')
  const tall = 2 ** (v[SUM.patchTall] / A), long = 2 ** (v[SUM.patchLong] / A), lift = v[SUM.sideLift] / (v[SUM.side] || 1)
  const level = s('upLow') + s('upUnder'), up = level + s('upHigh') + s('underHigh') + s('slopeLow') + s('slopeHigh')
  give('wall', big * s('side') * (1 - 0.7 * thin) * (tall > 1.5 ? 1.7 : 0.9), `${pct(s('side'))} of it faces sideways, ${metres(tall)} tall`)
  give('trim', big * (1.3 * thin + (tall < 0.8 && long > 3 && s('side') > 0.4 ? 0.8 : 0)), thin > 0.5 ? 'worn on narrow strips' : `in bands ${metres(tall)} tall`)
  give('roof', big * 2.4 * (s('upHigh') + s('slopeHigh')) * (1 - 0.6 * thin), `${pct(s('upHigh') + s('slopeHigh'))} of it faces up, high up under the open sky`)
  give('floor', big * 2 * (s('underHigh') + s('upUnder') * (1 - onGround)) * (1 - 0.6 * thin), `${pct(s('underHigh') + s('upUnder'))} of it faces up with something over it`)
  give('ceiling', big * (s('down') > 0.6 ? 2.6 : 0.5) * s('down') * (1 - 0.5 * thin), `${pct(s('down'))} of it faces down`)
  give('ground', 1.4 * onGround * up, 'worn by the city’s ground models')
  give('ground', big * 1.6 * (s('upLow') + s('slopeLow')) * (1 - 0.6 * thin), `${pct(s('upLow') + s('slopeLow'))} of it lies on the ground`)
  if (big > 0.5 && s('side') > 0.7 && tall > 1.7 && tall < 3.4 && long > 0.7 && long < 4.5 && lift < 3) give('door', 0.7, `the size of a door (${metres(long)} by ${metres(tall)})`)
  give('prop', 1.8 * small, `${pct(small)} of it is on things under ${SMALL} m`)

  // Its surface suffix.
  if (/^g[lmh]$/.test(suffix)) give('window', lit * (1.1 * big + 0.2), 'a glass surface')
  else if (suffix === 'lv') give('foliage', 3, 'a leafy surface')
  else if (/^(gs|dt|gv|sa|wa)$/.test(suffix)) give('ground', 1.5, `a ${surfaceName(tex).toLowerCase()} surface`)
  else if (suffix === 'fm') give('prop', 1.6, 'a see-through metal fence')
  else if (suffix === 'dw') give('wall', 0.6, 'a drywall surface')
  else if (suffix === 'ca' && up > 0.6) give('floor', 0.8, 'a carpet surface')

  // Its own name, then the models that wear it.
  if (rule) {
    const [, u, n] = rule
    // A name the way it lies contradicts counts for little; so does a "plant" with no leaves (its pot, its soil).
    const against = (LIES.has(u) && s('side') > 0.85) || (u === 'ceiling' && s('down') < 0.05 && up + s('side') > 0.9) || (u === 'foliage' && suffix !== 'lv' && suffix !== '')
    const frame = u === 'window' && thin > 0.7 && /^(me|tm|wo)$/.test(suffix) && !shader(/tod-window|glass/)
    give(frame ? 'trim' : u, against ? 0.35 * n : n, frame ? 'its name says window, on narrow strips that are not glass' : `its name says ${u}`)
  }
  if (p.wearing) for (const [u, n] of p.wearers) give(u, 1.4 * (n / p.wearing), `worn by ${u === 'prop' ? 'props' : `models named as a ${u}`}`)
  // Ground is told apart by name: a road or a sidewalk lies the same way.
  for (const u of ['road', 'sidewalk'] as const) if (score.has('ground') && (rule?.[1] === u || (u === 'road' && street > 0.5 && rule?.[1] !== 'ground'))) give(u, 0.8 * score.get('ground')!, 'lies on the ground')

  const order = sorted(score)
  if ((!order.length || order[0][1] < 0.6) && s('part') > 0.5) return { value: 'trim', sure: 0.4, why: 'A small part of a building, facing every way' }
  if (!order.length || order[0][1] < 0.6) return { value: 'unknown', sure: 0.3, why: 'Nothing says what it is for' }
  const [use, n] = order[0], next = order[1]?.[1] ?? 0
  const sure = Math.max(0.3, Math.min(0.97, 0.45 + 0.17 * (n - next) + 0.03 * n))
  const said = why.get(use)!.sort((a, b) => b[0] - a[0]).slice(0, 2).map(([, r]) => r).join(', ')
  return { value: use, sure: Math.round(sure * 100) / 100, why: said[0].toUpperCase() + said.slice(1) }
}

const scopeOf = (n: number): Scope => (n === 0 ? 'none' : n === 1 ? 'one' : n <= FEW ? 'few' : 'many')
/** Up to this many kinds of building is a few. */
const FEW = 4
/** A kind with less than this share of a set's use doesn't make it that kind's too (one odd piece). */
const STRAY = 0.03
const KEEP = { kinds: 8, mates: 6, districts: 6 }

/** See TextureInfo.built. A layer over other pictures is counted on nothing but buildings. */
function builtShare(v: Float64Array, numbered: boolean): number {
  const rest = v[SUM.area] - (numbered ? v[SUM.loose] : 0)
  return rest > 0 ? Math.round(Math.min(1, v[SUM.part] / rest) * 1000) / 1000 : v[SUM.area] ? 0 : 1
}

function kindShares(m: Map<string, number>): [string, number][] {
  const total = [...m.values()].reduce((a, b) => a + b, 0)
  return total ? sorted(m).map(([k, n]) => [k, Math.round((n / total) * 1000) / 1000]) : []
}

/**
 * Every picture's answer from all the chunks' sums (any order; the same chunk twice counts twice) and the library's
 * entries, whose identities say what kind of thing wears a picture. identify() remembers its answer for an entry, so
 * hand over entries only once the library is finished with them (after mergeCandidates); without any, the kinds of
 * building and the sets are the same (all sharedKinds needs) and only the uses are less sure.
 */
export function textureUses(chunks: Iterable<TextureChunk>, entries: GameObjectEntry[]): TextureLibrary {
  const pools = new Map<string, Pool>()
  const poolOf = (t: string) => {
    let p = pools.get(t)
    if (!p) pools.set(t, (p = { v: new Float64Array(SUM_LEN), shaders: new Map(), names: new Map(), kinds: new Map(), mates: new Map(), districts: new Map(), wearers: new Map(), wearing: 0 }))
    return p
  }
  for (const c of chunks) c.sums.forEach((s, i) => {
    const p = poolOf(c.tex[i])
    for (let k = 0; k < SUM_LEN; k++) p.v[k] += s.v[k] ?? 0
    for (const [k, n] of Object.entries(s.shaders)) add(p.shaders, k, n)
    for (const [k, n] of Object.entries(s.names ?? {})) add(p.names, k, n)
    for (const [k, n] of Object.entries(s.kinds ?? {})) add(p.kinds, k, n)
    for (const [k, n] of Object.entries(s.mates ?? {})) add(p.mates, c.tex[+k], n)
    const a = (s.v[SUM.area] || s.v[SUM.over] + s.v[SUM.second]) / (c.districts.length || 1)
    for (const d of c.districts) add(p.districts, d, a)
  })
  // The models that wear each picture, each by its identity; a picture first on the list says most.
  for (const e of entries) {
    if (!e.tex.length || buildingKind(e)) continue
    const id = identify(e), u = id.role === 'skip' && id.category !== 'Hidden and decals' ? null : wearerUse(id.name, id.role === 'piece' && !WEARER_USE[id.name] && e.kitOf ? undefined : id.category)
    e.tex.forEach((t, i) => {
      const p = pools.get(t.toLowerCase())
      if (!p) return
      const n = Math.log2(1 + e.seen) / (1 + i)
      p.wearing += n
      if (u) add(p.wearers, u, n)
    })
  }
  // Pictures no entry lists (an entry keeps only its main ones): by the names of the records wearing them.
  const said = new Map<string, TextureUse | null>()
  for (const p of pools.values()) if (!p.wearing) for (const [name, a] of p.names) {
    let u = said.get(name)
    if (u === undefined) { const n = pieceName(name); said.set(name, (u = wearerUse(n, RULE_CATEGORIES.get(n)))) }
    p.wearing += a
    if (u) add(p.wearers, u, a)
  }

  const textures: Record<string, TextureInfo> = {}, bySet = new Map<string, string[]>(), allKinds = new Set<string>()
  for (const [tex, p] of [...pools].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const set = setOf(tex), kinds = kindShares(p.kinds), mates = sorted(p.mates).slice(0, KEEP.mates).map(([t]) => t)
    const placed = [...p.districts.values()].reduce((a, b) => a + b, 0)
    const districts = sorted(p.districts).filter(([, a]) => a >= 0.05 * placed).slice(0, KEEP.districts).map(([d]) => d)
    for (const [k] of kinds) allKinds.add(k)
    if (set) (bySet.get(set) ?? bySet.set(set, []).get(set)!).push(tex)
    textures[tex] = {
      tex, use: judge(tex, p), surface: surfaceName(tex), ...(set ? { set } : {}),
      area: Number((p.v[SUM.area] || p.v[SUM.over] + p.v[SUM.second]).toPrecision(3)), worn: p.v[SUM.worn],
      ...(kinds.length ? { kinds: kinds.slice(0, KEEP.kinds), kindCount: kinds.length, built: builtShare(p.v, !!set) } : {}),
      ...(mates.length ? { mates } : {}), ...(districts.length ? { districts } : {}),
    }
  }
  const sets: Record<string, TextureSet> = {}
  for (const [id, list] of bySet) {
    // Each picture counts the same: one big wall does not outvote the set's doors and windows.
    const m = new Map<string, number>()
    for (const t of list) for (const [k, n] of kindShares(pools.get(t)!.kinds)) add(m, k, n)
    const all = kindShares(m), own = all.filter(([, n]) => n >= STRAY)
    sets[id] = { id, textures: list, scope: scopeOf(own.length), kinds: own.slice(0, KEEP.kinds), kindCount: own.length }
  }
  return { textures, sets, kindTotal: allKinds.size }
}

// ---------------- which buildings a loose piece's pictures point at ----------------

/** One kind of building a piece's pictures point at: how telling that is (0..1), and which pictures say so. */
export interface SharedKind { kind: string; telling: number; textures: string[] }

/** How much a kind is believed on one picture's word at best, on its set's word, and on a picture of no numbered set's. */
const OWN = 0.85, SET_ONLY = 0.45, NO_SET = 0.35

/**
 * Which kinds of building share a loose piece's pictures (their file names, any case), most telling first. A
 * picture worn by one kind of building says nearly everything; one worn by half the city next to nothing: each
 * counts by how rare it is among the kinds of building, how much of its use that kind has, and how much of it is on
 * buildings at all (a fence's chain-link touching one building says nothing). A picture's numbered set speaks too, at
 * about half weight, so a kind that wears the set but not this very picture is still named. Pictures of one set are
 * one witness: only different sets add up.
 */
export function sharedKinds(tex: string[], lib: TextureLibrary, max = 5): SharedKind[] {
  const span = Math.log(Math.max(2, lib.kindTotal))
  const rare = (kinds: number) => Math.max(0, 1 - Math.log(Math.max(1, kinds)) / span)
  /** For each kind, the best word of each witness (a set, or a picture of none), and the pictures behind it. */
  const said = new Map<string, { by: Map<string, number>; textures: Set<string> }>()
  const say = (kind: string, witness: string, w: number, t: string) => {
    if (w < 0.02) return
    let k = said.get(kind)
    if (!k) said.set(kind, (k = { by: new Map(), textures: new Set() }))
    k.by.set(witness, Math.max(w, k.by.get(witness) ?? 0))
    k.textures.add(t)
  }
  for (const t of new Set(tex.map((x) => x.toLowerCase()))) {
    if (INVISIBLE_TEXTURE.test(t)) continue
    const info = lib.textures[t], id = info?.set ?? setOf(t), set = id ? lib.sets[id] : undefined
    const own = rare(info?.kindCount ?? 1) * (info?.built ?? 0) * (id ? OWN : NO_SET)
    for (const [k, share] of info?.kinds ?? []) say(k, id ?? t, own * share, t)
    for (const [k, share] of set?.kinds ?? []) say(k, id!, SET_ONLY * rare(set!.kindCount) * share, t)
  }
  return [...said].map(([kind, { by, textures }]) => ({ kind, telling: Math.round((1 - [...by.values()].reduce((left, w) => left * (1 - w), 1)) * 100) / 100, textures: [...textures] }))
    .sort((a, b) => b.telling - a.telling || (a.kind < b.kind ? -1 : 1)).slice(0, max)
}
