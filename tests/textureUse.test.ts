// What each picture is used for (src/lib/gameObjects/textureUse.ts): one chunk's sums, the merge into an answer per
// picture, the numbered sets and which buildings a loose piece's pictures point at. Checked on small chunks built
// here and made-up library entries (no game data).
import { describe, expect, it } from 'vitest'
import { readChunk } from '../src/lib/gameObjects/chunk'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'
import { SUM, SUM_LEN, setOf, sharedKinds, textureChunk, textureUses, wordsOf, type TextureChunk, type TextureSum } from '../src/lib/gameObjects/textureUse'
import { box, buildChunk, yawRot, type MatSpec, type Spec, type VbSpec } from './chunkBuilder'

/** A flat sheet w by d metres at height 0 facing up (or down), one picture across every `tile` metres. */
const sheet = (w: number, d: number, up = 1, tile = 4): VbSpec => ({
  verts: [[-w / 2, 0, -d / 2, 0, 0], [w / 2, 0, -d / 2, w / tile, 0], [-w / 2, 0, d / 2, 0, d / tile], [w / 2, 0, d / 2, w / tile, d / tile]],
  indices: [0, 1, 2, 3], normals: Array.from({ length: 4 }, () => [0, up, 0]),
})
/** An upright sheet w metres wide and h tall, feet at 0, facing +z. */
const upright = (w: number, h: number, tile = 4): VbSpec => ({
  verts: [[-w / 2, 0, 0, 0, h / tile], [w / 2, 0, 0, w / tile, h / tile], [-w / 2, h, 0, 0, 0], [w / 2, h, 0, w / tile, 0]],
  indices: [0, 1, 2, 3], normals: Array.from({ length: 4 }, () => [0, 0, 1]),
})

const STRINGS = ['q11_mass_co.tga', 'q11_cover_co.tga', 'q11_inside_co.tga', 'q11_above_co.tga', 'lot_co.tga', 'q11_opening_gl.tga', 'grime1.tga', 'thing_wo.tga', 'spot.tga', 'q11_relief_nm.tgn']
/** A building 20 by 20 m and 10 m tall (walls, roof, a floor and a ceiling inside, a window) on a 60 m lot, a crate, a decal. */
function block(): Spec {
  const mat = (ix: number, more: Partial<MatSpec> = {}): MatSpec => ({ shader: 'bb-standard_s', slots: [['Normal_Map', 9], ['Diffuse_Map', ix]], ...more })
  const names = ['abcd1a_hull', 'abcd1a_hull', 'abcd1a_hull', 'abcd1a_hull', 'abcd1a_top', 'abcd1a_inner', 'abcd1a_inner2', 'lotpiece', 'abcd1a_medfront', 'smallthing01', 'smallthing02', 'spotpiece']
  const one = (vb: number, m = vb) => ({ subs: [{ vb, batches: [[0, 4, m]] as [number, number, number][] }] })
  return {
    strings: STRINGS,
    vbs: [upright(20, 10), sheet(20, 20), sheet(19, 19), sheet(19, 19, -1), sheet(60, 60), upright(2, 2), box(1, 1, 1), sheet(3, 3)],
    materials: [
      mat(0, { slots: [['Normal_Map', 9], ['Diffuse_Map', 0], ['Decal_Map_1', 6]] }), mat(1), mat(2), mat(3), mat(4),
      mat(5, { shader: 'bb-tod-window1_s', flags: 0xb }), mat(7), { shader: 'bb-floatingdecal1_s', slots: [['Decal_Map_1', 8]] },
    ],
    meshes: [one(0), one(1), one(2), one(3), one(4), one(5), { subs: [{ vb: 6, batches: [[0, 10, 6]] }] }, one(7)],
    instances: [
      { pos: [0, 0, 10], mesh: 0 }, { pos: [0, 0, -10], rot: yawRot(180), mesh: 0 }, { pos: [10, 0, 0], rot: yawRot(90), mesh: 0 }, { pos: [-10, 0, 0], rot: yawRot(270), mesh: 0 },
      { pos: [0, 10, 0], mesh: 1 }, { pos: [0, 0.2, 0], mesh: 2 }, { pos: [0, 9.5, 0], mesh: 3 }, { pos: [0, 0, 0], mesh: 4 }, { pos: [0, 3, 10.05], mesh: 5 },
      { pos: [20, 0, 20], mesh: 6 }, { pos: [22, 0, 20], mesh: 6 }, { pos: [-22, 0.01, 20], mesh: 7 },
    ],
    records: names.map((name, instance) => ({ name, instance })),
  }
}

describe('one chunk’s sums', () => {
  const c = textureChunk(readChunk(buildChunk(block())))
  const of = (t: string) => c.sums[c.tex.indexOf(t)]
  const v = (t: string, k: keyof typeof SUM) => of(t).v[SUM[k]]

  it('adds up how much of each picture there is, counting every copy', () => {
    // Four walls of 20 by 10, a crate of 1 m placed twice.
    expect(v('q11_mass_co.tga', 'area')).toBeCloseTo(800, 0)
    expect(v('q11_mass_co.tga', 'worn')).toBe(4)
    expect(v('thing_wo.tga', 'worn')).toBe(2)
    expect(v('thing_wo.tga', 'small')).toBe(v('thing_wo.tga', 'area'))
    // One picture every 4 m: 800 m² show 50 of them.
    expect(v('q11_mass_co.tga', 'repeats')).toBeCloseTo(50, 0)
    // Normal maps are no picture of their own.
    expect(c.tex.some((t) => t.endsWith('.tgn'))).toBe(false)
  })

  it('tells sideways, open sky, under a roof and facing down apart', () => {
    expect(v('q11_mass_co.tga', 'side')).toBeCloseTo(800, 0)
    expect(v('q11_cover_co.tga', 'upHigh')).toBeCloseTo(400, 0)
    expect(v('q11_inside_co.tga', 'upUnder')).toBeCloseTo(361, 0)
    expect(v('q11_above_co.tga', 'down')).toBeCloseTo(361, 0)
    expect(v('lot_co.tga', 'upHigh')).toBe(0)
  })

  it('does not take a slope for ground under a roof', () => {
    // A 60 m hillside climbing 1 in 2, in 6 m steps of its own strips: nothing is above it.
    const verts: number[][] = [], normals: number[][] = [], indices: number[] = []
    for (let i = 0; i <= 10; i++) for (const z of [-30, 30]) { verts.push([i * 6, i * 3, z, i, z / 6]); normals.push([-0.447, 0.894, 0]) }
    for (let i = 0; i < verts.length; i++) indices.push(i)
    const hill: Spec = { strings: ['slope_dt.tga'], vbs: [{ verts, normals, indices }], materials: [[0]], meshes: [{ subs: [{ vb: 0, batches: [[0, indices.length, 0]] }] }], instances: [{ pos: [0, 0, 0], mesh: 0 }], records: [] }
    const h = textureChunk(readChunk(buildChunk(hill))).sums[0].v
    expect(h[SUM.upUnder] + h[SUM.underHigh]).toBe(0)
    expect(h[SUM.loose]).toBe(h[SUM.area])
  })

  it('keeps who wears it, with what, and what is only laid over it', () => {
    expect(of('q11_mass_co.tga').kinds).toEqual({ abcd1a: 800 })
    expect(of('q11_mass_co.tga').names).toEqual({ hull: 800 })
    expect(of('thing_wo.tga').kinds).toBeUndefined()
    const grime = of('grime1.tga')
    expect(grime.v[SUM.area]).toBe(0)
    expect(grime.v[SUM.over]).toBeCloseTo(800, 0)
    expect(Object.keys(grime.mates!).map((k) => c.tex[+k])).toEqual(['q11_mass_co.tga'])
  })

  it('leaves out a layer whose model draws nothing', () => {
    const s = block()
    // The walls' strip repeats one corner: no triangle with any area.
    s.vbs[0].indices = [0, 0, 0, 0]
    const flat = textureChunk(readChunk(buildChunk(s)))
    expect(flat.tex).not.toContain('grime1.tga')
    expect(flat.tex).not.toContain('q11_mass_co.tga')
    for (const x of flat.sums) for (const k of Object.values(x.mates ?? {})) expect(k).toBeGreaterThan(0)
  })

  it('is plain data, and skips shadow copies and models with no triangles', () => {
    expect(JSON.parse(JSON.stringify(c))).toEqual(c)
    const s = block()
    s.records[4].name = 'abcd1a_sdw'
    expect(textureChunk(readChunk(buildChunk(s))).tex).not.toContain('q11_cover_co.tga')
    expect(textureChunk(readChunk(buildChunk({ ...block(), instances: [], records: [] })))).toEqual({ tex: [], sums: [], districts: [] })
  })
})

const entry = (name: string, tex: string[], more: Partial<GameObjectEntry> = {}): GameObjectEntry =>
  ({ id: name, name, cat: '', profile: '', pack: 'p', chunk: 'c', record: 0, size: [1, 1, 1], tris: 20, tex, seen: 4, ...more })
/** A sum with the given fields; its area is the sum of the ways it faces unless given. */
const sum = (f: Partial<Record<keyof typeof SUM, number>>, more: Partial<TextureSum> = {}): TextureSum => {
  const v = new Array(SUM_LEN).fill(0)
  for (const [k, n] of Object.entries(f)) v[SUM[k as keyof typeof SUM]] = n
  if (f.area === undefined && f.over === undefined && f.second === undefined) v[SUM.area] = (['upLow', 'upHigh', 'upUnder', 'slopeLow', 'slopeHigh', 'side', 'down', 'underHigh'] as const).reduce((a, k) => a + (f[k] ?? 0), 0)
  // Patches 4 m tall and 16 m long.
  v[SUM.patchTall] ||= 2 * v[SUM.area]; v[SUM.patchLong] ||= 4 * v[SUM.area]; v[SUM.repeats] ||= v[SUM.area] / 16; v[SUM.worn] ||= f.over || f.second ? 0 : 1
  return { v, shaders: { 'bb-standard_s': v[SUM.area] }, ...more }
}
const chunk = (sums: Record<string, TextureSum>, districts: string[] = []): TextureChunk => ({ tex: Object.keys(sums), sums: Object.values(sums), districts })
const useOf = (tex: string, s: TextureSum, entries: GameObjectEntry[] = []) => textureUses([chunk({ [tex]: s })], entries).textures[tex].use

describe('what each picture is used for', () => {
  it('reads a whole made-up building right, from how its pictures lie alone', () => {
    const lib = textureUses([textureChunk(readChunk(buildChunk(block())))], [entry('smallthing', ['thing_wo.tga'])])
    const uses = Object.fromEntries(Object.values(lib.textures).map((t) => [t.tex, t.use.value]))
    expect(uses).toEqual({
      'q11_mass_co.tga': 'wall', 'q11_cover_co.tga': 'roof', 'q11_inside_co.tga': 'floor', 'q11_above_co.tga': 'ceiling', 'q11_opening_gl.tga': 'window',
      'grime1.tga': 'decal', 'spot.tga': 'decal', 'thing_wo.tga': 'prop', 'lot_co.tga': 'ground',
    })
    for (const t of Object.values(lib.textures)) { expect(t.use.sure).toBeGreaterThan(0); expect(t.use.sure).toBeLessThanOrEqual(1); expect(t.use.why).toMatch(/^[A-Z0-9]/) }
    expect(lib.textures['q11_opening_gl.tga'].surface).toBe('Glass Light')
  })

  it('takes the name’s word where the shape can’t tell', () => {
    expect(useOf('z01_frontdoor2_wo.tga', sum({ side: 10 })).value).toBe('door')
    expect(useOf('z01_doorframe_wo.tga', sum({ side: 10, thin: 9 })).value).toBe('trim')
    expect(useOf('shopsign3_me.tga', sum({ side: 10 })).value).toBe('sign')
    expect(useOf('hwysign_north_tm.tga', sum({ side: 10 })).value).toBe('sign')
    expect(useOf('main_asphalt_co.tga', sum({ upLow: 900 })).value).toBe('road')
    expect(useOf('sidewalk9_co.tga', sum({ upLow: 900 })).value).toBe('sidewalk')
    expect(useOf('somebush_lv.tga', sum({ side: 3, small: 3, thin: 3 })).value).toBe('foliage')
    // Words inside words are no such word.
    expect(useOf('speakerbank_wo.tga', sum({ side: 5, small: 5 })).value).toBe('prop')
  })

  it('does not believe a name the way it lies contradicts', () => {
    expect(useOf('z01_brickroof_co.tga', sum({ side: 100 })).value).not.toBe('roof')
    expect(useOf('z01_roof_co.tga', sum({ upHigh: 100 })).value).toBe('roof')
  })

  it('goes by the models that wear it when nothing else says', () => {
    const s = sum({ side: 2, upLow: 1, small: 1.2 })
    expect(useOf('zz9_x.tga', s, [entry('barrela', ['zz9_x.tga'], { size: [0.6, 0.6, 0.9] })]).value).toBe('prop')
  })

  it('leaves stand-ins, the sky and map pictures unknown, and far-away copies as walls', () => {
    expect(useOf('missing-alpha.tga', sum({ side: 10 })).value).toBe('unknown')
    expect(useOf('cloud_high.tga', sum({ down: 1000 })).value).toBe('unknown')
    expect(useOf('area5.tga', sum({ upLow: 100 }, { names: { minimaps: 100 } })).value).toBe('unknown')
    expect(useOf('shop3b_al01.tga', sum({ side: 700, upHigh: 300, repeats: 0.5 })).value).toBe('wall')
  })

  it('adds chunks up in any order, and gives districts and companions', () => {
    const a = chunk({ 'q11_a_co.tga': sum({ side: 90 }, { mates: { 1: 3 } }), 'q11_b_co.tga': sum({ side: 5 }) }, ['Docks'])
    const b = chunk({ 'q11_c_co.tga': sum({ side: 5 }), 'q11_a_co.tga': sum({ side: 10 }, { mates: { 0: 5 } }) }, ['Downtown'])
    const one = textureUses([a, b], []), two = textureUses([b, a], [])
    expect(one).toEqual(two)
    expect(one.textures['q11_a_co.tga']).toMatchObject({ area: 100, worn: 2, set: 'q11', mates: ['q11_c_co.tga', 'q11_b_co.tga'], districts: ['Docks', 'Downtown'] })
    expect(textureUses([], [])).toEqual({ textures: {}, sets: {}, kindTotal: 0 })
  })
})

describe('sets and the buildings they belong to', () => {
  const on = (kinds: Record<string, number>, more: Partial<Record<keyof typeof SUM, number>> = {}) => { const part = Object.values(kinds).reduce((x, y) => x + y, 0); return sum({ side: part, part, ...more }, { kinds }) }
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`kind${i}a`, 10]))
  const lib = textureUses([chunk({
    'q11_wall_co.tga': on({ abcd1a: 100 }), 'q11_door_wo.tga': on({ abcd1a: 10 }), 'q11_spare_me.tga': sum({ side: 4, loose: 4 }),
    'q12_wall_co.tga': on({ abcd1a: 50, efgh2b: 50 }), 'q13_wall_co.tga': on(many), 'q14_x_co.tga': sum({ side: 4, loose: 4 }),
    // A fence's picture: thousands of metres everywhere, ten of them on one building.
    'mesh_fm.tga': sum({ side: 5000, part: 10 }, { kinds: { efgh2b: 10 } }),
  })], [])

  it('reads the set and the words of a name', () => {
    expect(setOf('Q11_Wall_co.tga')).toBe('q11')
    expect(setOf('wall_co.tga')).toBeNull()
    expect(wordsOf('Q11_BigWall_co.tga')).toBe('bigwall')
  })

  it('gives the same sets and kinds without the library’s entries', () => {
    const c = [textureChunk(readChunk(buildChunk(block())))]
    const a = textureUses(c, []), b = textureUses(c, [entry('smallthing', ['thing_wo.tga'])])
    expect(a.sets).toEqual(b.sets)
    expect(sharedKinds(['q11_mass_co.tga'], a)).toEqual(sharedKinds(['q11_mass_co.tga'], b))
  })

  it('says whether a set belongs to one kind of building, a few, many or none known', () => {
    expect(Object.fromEntries(Object.values(lib.sets).map((s) => [s.id, s.scope]))).toEqual({ q11: 'one', q12: 'few', q13: 'many', q14: 'none' })
    expect(lib.sets.q11).toMatchObject({ kinds: [['abcd1a', 1]], textures: ['q11_door_wo.tga', 'q11_spare_me.tga', 'q11_wall_co.tga'] })
    expect(lib.kindTotal).toBe(14)
  })

  it('points a loose piece at the buildings that share its pictures, common ones counting for little', () => {
    const [best] = sharedKinds(['Q11_Wall_co.tga'], lib)
    expect(best).toEqual({ kind: 'abcd1a', telling: 0.85, textures: ['q11_wall_co.tga'] })
    // A picture of the set no building wears itself: its set's word, about half as good.
    const spare = sharedKinds(['q11_spare_me.tga'], lib)[0]
    expect(spare.kind).toBe('abcd1a')
    expect(spare.telling).toBeLessThan(0.5)
    // Everywhere, or hardly ever on a building: next to nothing.
    expect(sharedKinds(['q13_wall_co.tga'], lib)[0]?.telling ?? 0).toBeLessThan(0.05)
    expect(sharedKinds(['mesh_fm.tga'], lib)).toEqual([])
    expect(sharedKinds(['q14_x_co.tga', 'never_seen.tga', 'missing.tga'], lib)).toEqual([])
  })

  it('counts pictures of one set as one witness, and different sets as more', () => {
    expect(sharedKinds(['q11_wall_co.tga', 'q11_door_wo.tga'], lib)[0].telling).toBe(0.85)
    const two = sharedKinds(['q11_wall_co.tga', 'q12_wall_co.tga'], lib)
    expect(two[0]).toMatchObject({ kind: 'abcd1a', textures: ['q11_wall_co.tga', 'q12_wall_co.tga'] })
    expect(two[0].telling).toBeGreaterThan(0.85)
    expect(two[1].kind).toBe('efgh2b')
  })
})
