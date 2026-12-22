// What joins what (src/lib/gameObjects/links.ts): which pieces' surfaces touch in a chunk, and the structures they
// make, on made-up chunks (no game data). The real library is checked in tests/gameObjects.test.ts (npm run test:game).
import { describe, expect, it } from 'vitest'
import { buildChunk, yawRot, type Spec, type VbSpec } from './chunkBuilder'
import { readChunk } from '../src/lib/gameObjects/chunk'
import { indexChunk, mergeCandidates } from '../src/lib/gameObjects/indexer'
import { structures } from '../src/lib/gameObjects/cityModules'
import { pointTriangle2, structureName, WIDEST } from '../src/lib/gameObjects/links'

/** Boxes as two-triangle-a-side strips, joined with degenerates: [x0, y0, z0, x1, y1, z1] each. */
function boxes(...bs: number[][]): VbSpec {
  const verts: number[][] = [], indices: number[] = []
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const at = verts.length
    for (let c = 0; c < 8; c++) verts.push([c & 1 ? x1 : x0, c & 2 ? y1 : y0, c & 4 ? z1 : z0, 0, 0])
    for (const [a, b, c, d] of [[0, 1, 2, 3], [4, 6, 5, 7], [0, 4, 1, 5], [2, 3, 6, 7], [0, 2, 4, 6], [1, 5, 3, 7]]) {
      if (indices.length) indices.push(indices[indices.length - 1], at + a)
      indices.push(at + a, at + b, at + c, at + d)
    }
  }
  return { verts, indices }
}

/** A chunk of single-box or many-box models: each model a mesh with a texture, placed by name. */
function chunk(models: { tex: string; vb: VbSpec }[], placed: { name: string; model: number; pos: number[]; deg?: number }[]) {
  const spec: Spec = {
    strings: models.map((m) => m.tex),
    vbs: models.map((m) => m.vb),
    materials: models.map((_, i) => [i]),
    meshes: models.map((m, i) => ({ subs: [{ vb: i, batches: [[0, m.vb.indices.length, i]] }] })),
    instances: placed.map((p) => ({ pos: p.pos, mesh: p.model, ...(p.deg ? { rot: yawRot(p.deg) } : {}) })),
    records: placed.map((p, i) => ({ name: p.name, instance: i, profile: 'Default' })),
  }
  return readChunk(buildChunk(spec))
}
const library = (ch: ReturnType<typeof chunk>, name = 'sr_chunk01') => mergeCandidates(indexChunk(ch, 'sr_city_stream', name))

const RAIL = { tex: 'rail_me.tga', vb: boxes([0, 0, 0, 4, 1, 0.1]) }
/** Thick enough not to be a fence. */
const LOW = { tex: 'brick_br.tga', vb: boxes([0, 0, 0, 4, 3, 2]) }
const STAIRS = { tex: 'step_co.tga', vb: boxes([0, 0, 0, 4, 2, 2]) }
/** An L: two arms, 10 m each, with nothing in the crook. */
const ELL = { tex: 'ell_co.tga', vb: boxes([0, 0, 0, 10, 3, 0.3], [0, 0, 0, 0.3, 3, 10]) }

describe('distance to a triangle', () => {
  const T = [0, 0, 0, 2, 0, 0, 0, 2, 0]
  it('is right over the face, off each edge and off each corner', () => {
    expect(pointTriangle2(0.5, 0.5, 3, T, 0)).toBeCloseTo(9)
    expect(pointTriangle2(1, -1, 0, T, 0)).toBeCloseTo(1)
    expect(pointTriangle2(-2, 1, 0, T, 0)).toBeCloseTo(4)
    expect(pointTriangle2(2, 2, 0, T, 0)).toBeCloseTo(2)
    expect(pointTriangle2(-3, -4, 0, T, 0)).toBeCloseTo(25)
    expect(pointTriangle2(5, 0, 0, T, 0)).toBeCloseTo(9)
    expect(pointTriangle2(0, 5, 0, T, 0)).toBeCloseTo(9)
  })
})

describe('joined pieces', () => {
  it('joins pieces the game places only once, and says where each stands from the other', () => {
    const lib = library(chunk([STAIRS, RAIL], [{ name: 'stairsbig', model: 0, pos: [10, 0, 10] }, { name: 'handrailing', model: 1, pos: [10, 2, 10] }]))
    const stairs = lib.find((e) => e.name.startsWith('stairs'))!, rail = lib.find((e) => e.name.startsWith('handrail'))!
    expect(stairs.seen).toBe(1)
    expect(rail.joins).toEqual([{ id: stairs.id, at: [0, -2, 0.95], yaw: 0, n: 1 }])
    expect(stairs.joins).toEqual([{ id: rail.id, at: [0, 2, -0.95], yaw: 0, n: 1 }])
    const s = structures(lib)
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ kind: 'stairs', seen: 1, size: [4, 2], height: 3, source: { pack: 'sr_city_stream', chunk: 'sr_chunk01', at: [12, 0, 11] } })
    expect(s[0].parts.map((p) => p.at).sort()).toEqual([[0, 0, 0], [0, 2, -0.95]])
  })

  it('leaves a wall with only a fence against it alone', () => {
    expect(structures(library(chunk([ELL, RAIL], [{ name: 'wallell', model: 0, pos: [0, 0, 0] }, { name: 'handrailing', model: 1, pos: [4, 0, 0.35] }])))).toHaveLength(0)
  })

  it('goes by surfaces, not boxes: a wall in the crook of an L-shaped one is not joined to it', () => {
    const inside = chunk([ELL, LOW], [{ name: 'wallell', model: 0, pos: [0, 0, 0] }, { name: 'walllow', model: 1, pos: [4, 0, 5] }])
    expect(library(inside).every((e) => !e.joins && !e.structures)).toBe(true)
    const against = chunk([ELL, LOW], [{ name: 'wallell', model: 0, pos: [0, 0, 0] }, { name: 'walllow', model: 1, pos: [4, 0, 0.35] }])
    expect(structures(library(against))).toHaveLength(1)
  })

  it('keeps joints in the piece’s own frame when it is turned', () => {
    const one = library(chunk([STAIRS, RAIL], [{ name: 'stairsbig', model: 0, pos: [0, 0, 0] }, { name: 'handrailing', model: 1, pos: [0, 2, 0] }]))
    const turned = library(chunk([STAIRS, RAIL], [{ name: 'stairsbig', model: 0, pos: [50, 0, 50], deg: 90 }, { name: 'handrailing', model: 1, pos: [50, 2, 50], deg: 90 }]))
    const joins = (l: typeof one) => l.find((e) => e.name.startsWith('handrail'))!.joins![0]
    expect(joins(turned).at.map((v) => v + 0)).toEqual(joins(one).at.map((v) => expect.closeTo(v, 1)))
    expect(joins(turned).yaw).toBeCloseTo(0)
  })

  it('counts the same structure built twice as one, and keeps apart what does not touch', () => {
    const pair = (x: number) => [{ name: 'stairsbig', model: 0, pos: [x, 0, 0] }, { name: 'handrailing', model: 1, pos: [x, 2, 0] }]
    const s = structures(library(chunk([STAIRS, RAIL], [...pair(0), ...pair(40)])))
    expect(s).toHaveLength(1)
    expect(s[0]).toMatchObject({ seen: 2 })
    expect(s[0].parts).toHaveLength(2)
  })

  it('cuts a run that goes on and on into lengths a map can hold', () => {
    // 60 walls end to end, 4 m each, every one a little different so each is a model of its own.
    const models = Array.from({ length: 60 }, (_, i) => ({ tex: 'brick_br.tga', vb: boxes([0, 0, 0, 4, 3 + i * 0.02, 2]) }))
    const s = structures(library(chunk(models, models.map((_, i) => ({ name: 'walllow', model: i, pos: [i * 4, 0, 0] })))))
    expect(s.length).toBeGreaterThanOrEqual(4)
    expect(s.every((x) => x.size[0] <= WIDEST * 1.3 && x.kind === 'walls')).toBe(true)
    expect(new Set(s.flatMap((x) => x.parts.map((p) => p.id))).size).toBe(60)
    expect(new Set(s.map((x) => x.id)).size).toBe(s.length)
  })

  it('gives the same answer whichever chunk is read first', () => {
    const a = indexChunk(chunk([STAIRS, RAIL], [{ name: 'stairsbig', model: 0, pos: [0, 0, 0] }, { name: 'handrailing', model: 1, pos: [0, 2, 0] }]), 'sr_city_stream', 'sr_chunk01')
    const b = indexChunk(chunk([STAIRS, RAIL], [{ name: 'stairsbig', model: 0, pos: [9, 0, 9] }, { name: 'handrailing', model: 1, pos: [9, 2, 9] }]), 'sr_city_stream', 'sr_chunk02')
    const s = structures(mergeCandidates([...b, ...a]))
    expect(s).toEqual(structures(mergeCandidates([...a, ...b])))
    expect(s[0]).toMatchObject({ seen: 2, source: { chunk: 'sr_chunk01' } })
  })
})

describe('structure names', () => {
  it('names the kind by its telling parts, and what else is in it', () => {
    expect(structureName(['El track', 'El track support', 'Railing'])).toEqual({ kind: 'track', name: 'El track: railing' })
    expect(structureName(['Stairs', 'Railing', 'Railing', 'Post'])).toEqual({ kind: 'stairs', name: 'Stairs: railing, post' })
    expect(structureName(['Wall', 'Wall', 'Floor', 'Light switch'])).toEqual({ kind: 'room', name: 'Room: wall' })
    expect(structureName(['Thing', 'Other thing'])).toMatchObject({ kind: 'other' })
    expect(structureName(['Wall', 'Door', 'Awning'], true)).toMatchObject({ kind: 'building', name: 'Building: awning, door, wall' })
    expect(structureName(['El track', 'El track support'], true)).toMatchObject({ kind: 'track' })
  })
})
