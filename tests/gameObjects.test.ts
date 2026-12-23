// The "From my game" library (src/lib/gameObjects): the chunk reader, the index, cutting one object out and the
// OBJ it is placed as, checked on small chunks built here. The last block indexes a local Saints Reborn install
// when there is one (SR1_PACKFILES, or the default install folder); no game file is copied into the repo.
import { checkedOf } from '../src/lib/gameObjects/checked'
import { describe, expect, it } from 'vitest'
import { GAME_TESTS } from './testMode'
import { existsSync, mkdirSync, openAsBlob, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readChunk, meshTriangles, meshTriangleCount, meshTextures } from '../src/lib/gameObjects/chunk'
import { indexChunk, mergeCandidates, meshBounds, keyId, textureName, type Candidate } from '../src/lib/gameObjects/indexer'
import { extractObject } from '../src/lib/gameObjects/extract'
import { baseName, buildingCode, categoryOf, BUILDINGS, OTHER, skipName } from '../src/lib/gameObjects/classify'
import { chunkPegNames, pegHeadNames, pegHeadSize, shrink, hasAlpha, textureDirectory } from '../src/lib/gameObjects/textures'
import { objText, surfaceOf } from '../src/lib/gameObjects/place'
import { gameObjectPaths } from '../src/lib/gameObjects/policy'
import { identify, RULE_CATEGORIES } from '../src/lib/gameObjects/identity'
import { structures } from '../src/lib/gameObjects/cityModules'
import { displayName } from '../src/lib/gameObjects/tags'
import { showcasePlan } from '../src/lib/hubRules'
import { newProject, type SceneItem } from '../src/lib/project'
import { openVpp, type Vpp } from '../src/lib/sr1char/vpp'
import type { ObjectResult } from '../src/lib/gameObjects/worker'
import { buildChunk, box, yawRot, type Spec } from './chunkBuilder'

const world = (): Spec => ({
  strings: ['bench_wo.tga', 'bench_nm.tgn', 'wall_co.tga'],
  vbs: [box(2, 1, 0.8), box(4, 3, 0.3), { verts: [[0, 0, 0], [9, 9, 9], [1, 0, 0], [0, 1, 0]], indices: [0, 2, 3] }],
  materials: [[1, 0], [2]],
  meshes: [
    { subs: [{ vb: 0, batches: [[0, 10, 0]] }] },
    { subs: [{ vb: 1, batches: [[0, 10, 1]] }] },
    { subs: [{ vb: 2, batches: [[0, 3, 1]] }] },
  ],
  instances: [
    { pos: [10, 0, 10], rot: yawRot(90), mesh: 0 },
    { pos: [20, 0, 10], mesh: 0 },
    { pos: [0, 0, 0], mesh: 1 },
    { pos: [4, 0, 0], mesh: 1 },
    { pos: [0, 3, 0], mesh: 1 },
    { pos: [50, 0, 50], mesh: 2 },
  ],
  records: [
    { name: 'parkbencha01', instance: 0, profile: 'Park Bench', shape: 3 },
    { name: 'ab_parkbencha02', instance: 1, profile: 'Park Bench', shape: 3 },
    { name: 'shop1a_wall01', instance: 2, profile: 'Default' },
    { name: 'shop1a_wall02', instance: 3, profile: 'Default' },
    { name: 'shop1a_roof', instance: 4 },
    { name: 'ter_ground01', instance: 5 },
    { name: 'tri_thing', instance: 5 },
  ],
})

describe('chunk reader', () => {
  const ch = readChunk(buildChunk(world()))

  it('reads strings, instances, geometry and named records', () => {
    expect(ch.strings).toEqual(['bench_wo.tga', 'bench_nm.tgn', 'wall_co.tga'])
    expect(ch.instances).toHaveLength(6)
    expect(ch.instances[1].position).toEqual([20, 0, 10])
    expect(ch.vbs.map((v) => [v.count, v.stride, v.indexCount])).toEqual([[8, 24, 10], [8, 24, 10], [4, 24, 3]])
    expect(ch.materials[0].textures).toEqual(['bench_nm.tgn', 'bench_wo.tga'])
    expect(ch.meshes).toHaveLength(3)
    expect(ch.records.map((r) => [r.name, r.profile, r.shape, r.instance])).toEqual([
      ['parkbencha01', 'Park Bench', 3, 0], ['ab_parkbencha02', 'Park Bench', 3, 1], ['shop1a_wall01', 'Default', -1, 2],
      ['shop1a_wall02', 'Default', -1, 3], ['shop1a_roof', '', -1, 4], ['ter_ground01', '', -1, 5], ['tri_thing', '', -1, 5],
    ])
  })

  it('refuses other files and versions', () => {
    expect(() => readChunk(new Uint8Array(2000))).toThrow(/not a Saints Row map chunk/)
    const b = buildChunk(world()); b[7] = 57
    expect(() => readChunk(b)).toThrow(/version 57/)
  })

  it('decodes strips: degenerate joins dropped, every other triangle turned, only used vertices kept', () => {
    const p = meshTriangles(ch, 0)
    expect(p.triangles.length / 3).toBe(4)
    expect([...p.triangles.slice(0, 6)]).toEqual([0, 1, 2, 2, 1, 3])
    expect(meshTriangleCount(ch, ch.meshes[0])).toBe(4)
    const q = meshTriangles(ch, 2)
    expect(q.positions.length / 3).toBe(3) // the far vertex (9, 9, 9) is not used
    expect(meshBounds(ch, 2)).toEqual({ min: [0, 0, 0], max: [1, 1, 0] })
    expect(meshTextures(ch, ch.meshes[0])).toEqual(['bench_wo.tga'])
    // UVs as stored (v = 0 at the top of the picture)
    expect([...p.uvs.slice(0, 4)]).toEqual([0, 1, 1, 1])
  })
})

describe('library index', () => {
  const ch = readChunk(buildChunk(world()))

  it('finds props, groups building parts and skips terrain', () => {
    const c = indexChunk(ch, 'city', 'c01')
    const bench = c.filter((x) => x.name === 'parkbencha')
    expect(bench).toHaveLength(1)
    expect(bench[0]).toMatchObject({ seen: 2, profile: 'Park Bench', cat: 'Street furniture', physics: true, size: [2, 0.8, 1], tex: ['bench_wo.tga'] })
    const b = c.find((x) => x.cat === BUILDINGS)!
    expect(b).toMatchObject({ name: 'shop1a', parts: [2, 3, 4] })
    expect(b.size[2]).toBe(6) // two storeys of 3 m
    expect(c.some((x) => x.name.startsWith('ter'))).toBe(false)
  })

  it('merges copies across chunks into one entry', () => {
    const a = indexChunk(ch, 'city', 'c01'), b = indexChunk(ch, 'city', 'c02')
    const all = mergeCandidates([...a, ...b])
    const bench = all.filter((e) => e.name === 'parkbencha')
    expect(bench).toHaveLength(1)
    expect(bench[0].seen).toBe(4)
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length)
    expect(keyId('x')).toBe(keyId('x'))
    expect(keyId('x')).not.toBe(keyId('y'))
  })

  it('keeps every model, one-off pieces too, with the maps it is in and its real names', () => {
    const one = { key: 'k', up: 1, id: 'i', name: 'thing', cat: OTHER, profile: '', pack: 'sr_city_stream', chunk: 'sr_chunk01', record: 0, size: [1, 1, 1], tris: 2, tex: [], seen: 1, raw: ['14ThingA01'] } as Candidate
    expect(mergeCandidates([one])).toHaveLength(1)
    const [e] = mergeCandidates([one, { ...one, pack: 'mp_city_stream', chunk: 'mp_bac_01', raw: ['ThingB'] }, { ...one, pack: 'mp_city_stream', chunk: 'mp_bac_01_AL' }])
    expect(e.seen).toBe(3)
    expect(e.where).toEqual(['city', 'mp_bac_01'])
    expect(e.raw).toEqual(['14ThingA01', 'ThingB'])
  })
})

describe('what the game places together', () => {
  // A street: lamp posts on their bases (two copies turned), each with a bench 2 m along its own +x, a second copy
  // of each bench at its spot (placed without a record), and one lone crate.
  const street = (): Spec => {
    const spots = [[0, 0, 0, 0], [40, 0, 0, 90], [0, 0, 40, 180], [40, 0, 40, 0]]
    const instances: Spec['instances'] = [], records: Spec['records'] = []
    spots.forEach(([x, y, z, yaw], i) => {
      const t = (yaw * Math.PI) / 180
      // The bench stands 2 m along the lamp's own x axis, wherever the lamp is turned.
      const bx = x + 2 * Math.cos(t), bz = z - 2 * Math.sin(t)
      records.push({ name: `lamppoststa0${i}`, instance: instances.length }); instances.push({ pos: [x, y + 0.5, z], rot: yawRot(yaw), mesh: 0 })
      records.push({ name: `lamppostbsea0${i}`, instance: instances.length }); instances.push({ pos: [x, y, z], rot: yawRot(yaw), mesh: 1 })
      records.push({ name: `benchparka0${i}`, instance: instances.length, profile: 'Park Bench' }); instances.push({ pos: [bx, y, bz], rot: yawRot(yaw), mesh: 2 })
      instances.push({ pos: [bx, y, bz], rot: yawRot(yaw), mesh: 3 })
    })
    records.push({ name: 'crate01', instance: instances.length }); instances.push({ pos: [100, 0, 100], mesh: 4 })
    return {
      strings: ['lamp_me.tga', 'conc_co.tga', 'bench_wo.tga', 'benchbroken_wo.tga', 'crate_wo.tga'],
      vbs: [box(0.4, 6, 0.4), box(0.8, 0.5, 0.8), box(2, 0.9, 0.7), box(1.8, 0.8, 0.7), box(1, 1, 1)],
      materials: [[0], [1], [2], [3], [4]],
      meshes: [0, 1, 2, 3, 4].map((v) => ({ subs: [{ vb: v, batches: [[0, 10, v]] }] })),
      instances, records,
    }
  }

  it('finds the parts that make one whole thing, copies at the same spot, and neighbours', () => {
    const lib = mergeCandidates(indexChunk(readChunk(buildChunk(street())), 'sr_city_stream', 'sr_chunk01'))
    const by = (n: string) => lib.find((e) => e.name === n)!
    const lamp = by('lamppoststa'), base = by('lamppostbsea'), bench = by('benchparka')
    const copy = lib.find((e) => e.record < 0)!
    // The base is part of the lamp, at its feet, however each copy is turned.
    expect(lamp.assembly).toHaveLength(1)
    expect(lamp.assembly![0]).toMatchObject({ id: base.id, yaw: 0, share: 1 })
    expect(lamp.assembly![0].at.map((v) => Math.round(v * 10) / 10)).toEqual([0, -0.5, 0])
    expect(base.partOf).toBe(lamp.id)
    // The bench is no part of the lamp (they don't touch), but it stands near it.
    expect(bench.partOf ?? lamp.partOf ?? bench.assembly).toBeUndefined()
    expect(lamp.near?.map((n) => n.id)).toContain(bench.id)
    // The record-less mesh at every bench's spot is a copy of the bench and takes its names.
    expect(copy.copyOf).toBe(bench.id)
    expect(identify(copy)).toMatchObject({ name: 'Bench', copyOf: bench.id })
    expect(lamp.near?.map((n) => n.id)).not.toContain(copy.id)
    // The lone crate has no companions.
    expect(by('crate').assembly ?? by('crate').near ?? by('crate').partOf).toBeUndefined()
    // identify() hands all of it on.
    expect(identify(lamp)).toMatchObject({ assembly: lamp.assembly, near: expect.arrayContaining([bench.id]) })
    expect(identify(base)).toMatchObject({ role: 'piece', partOf: lamp.id })
  })
})

describe('building kits', () => {
  it('ties the pieces made for one kind of building to it', () => {
    // A building of three parts, a window placed without a record inside it, and one of its parts on its own far away.
    const spec: Spec = {
      strings: ['b11_wall_co.tga', 'b11_window_gl.tga', 'bench_wo.tga'],
      vbs: [box(6, 6, 0.3), box(1, 1.2, 0.1), box(2, 0.9, 0.7)],
      materials: [[0], [1], [2]],
      meshes: [0, 1, 2].map((v) => ({ subs: [{ vb: v, batches: [[0, 10, v]] }] })),
      instances: [
        { pos: [0, 0, 0], mesh: 0 }, { pos: [0, 0, 5.8], mesh: 0 }, { pos: [3, 0, 3], rot: yawRot(90), mesh: 0 },
        { pos: [0.5, 2, 5.9], mesh: 1 },
        { pos: [80, 0, 80], mesh: 0 },
        { pos: [40, 0, 0], mesh: 2 },
      ],
      records: [
        { name: 'abcd1a_walla', instance: 0 }, { name: 'abcd1a_wallb', instance: 1 }, { name: 'abcd1a_wallc', instance: 2 },
        { name: 'abcd1a_signa', instance: 4 }, { name: 'benchparka', instance: 5, profile: 'Park Bench' },
      ],
    }
    const lib = mergeCandidates(indexChunk(readChunk(buildChunk(spec)), 'sr_city_stream', 'sr_chunk01'))
    const building = lib.find((e) => e.cat === BUILDINGS)!
    const window = lib.find((e) => e.record < 0)!, sign = lib.find((e) => e.name === 'abcd1a_signa')!, bench = lib.find((e) => e.name === 'benchparka')!
    // Inside it every time: made for it. Named after it: made for it too, wherever it stands.
    expect(window).toMatchObject({ kitOf: 'abcd1a', belongsTo: [building.id] })
    expect(sign.kitOf).toBe('abcd1a')
    expect(bench.kitOf).toBeUndefined()
    expect(building.kit?.sort()).toEqual([window.id, sign.id].sort())
    expect(identify(window)).toMatchObject({ kitOf: 'abcd1a', belongsTo: [building.id] })
    expect(identify(building).kit).toHaveLength(2)
    // Its layout puts the window where the game does: in its frame, within its footprint, off the ground.
    expect(building.layout?.map((p) => p.id)).toEqual([window.id])
    const at = building.layout![0].at
    expect(Math.abs(at[0]) <= building.size[0] / 2 + 0.5 && Math.abs(at[2]) <= building.size[0] / 2 + 0.5 && at[1] > 1).toBe(true)
    expect(identify(building).layout).toEqual(building.layout)
  })
})

describe('cutting an object out', () => {
  const ch = readChunk(buildChunk(world()))

  it('reads a piece the game placed without a record by its instance', () => {
    const byRecord = extractObject(ch, { record: 0 }), byInstance = extractObject(ch, { record: -(ch.records[0].instance + 1) })
    expect(Array.from(byInstance.positions)).toEqual(Array.from(byRecord.positions))
  })

  it('takes the turn out and stands it on the origin', () => {
    const turned = extractObject(ch, { record: 0 }), straight = extractObject(ch, { record: 1 })
    const ext = (m: Float32Array, k: number) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < m.length; i += 3) { lo = Math.min(lo, m[i]); hi = Math.max(hi, m[i]) } return [lo, hi].map((v) => +v.toFixed(4)) }
    for (const o of [turned, straight]) {
      expect(ext(o.positions, 0)).toEqual([-1, 1])
      expect(ext(o.positions, 1)).toEqual([0, 1])
      expect(ext(o.positions, 2)).toEqual([-0.4, 0.4])
      expect(o.materials).toEqual(['bench_wo.tga'])
    }
  })

  it('keeps building parts where they stand', () => {
    const b = extractObject(ch, { record: 2, parts: [2, 3, 4] })
    expect(b.triangles.length / 3).toBe(12)
    let top = 0
    for (let i = 1; i < b.positions.length; i += 3) top = Math.max(top, b.positions[i])
    expect(top).toBe(6)
  })

  it('writes an OBJ in editor space: X mirrored, scaled, triangles turned back, V from the bottom', () => {
    const mesh = { positions: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 0, 0.25]), triangles: new Uint32Array([0, 1, 2]), triMaterial: new Uint16Array([0]), materials: ['a_me.tga'] }
    const text = objText({ mesh, textures: [null] } as ObjectResult, 0.5, ['a_me'], 'test')
    expect(text).toContain('v -2 0 0\nv 0 2 0\nv 0 0 2\n')
    expect(text).toContain('vt 0 1\nvt 1 1\nvt 0 0.75\n')
    expect(text).toContain('usemtl a_me\nf 1/1 3/3 2/2\n')
    expect(surfaceOf('a_me.tga')).toBe(15)
    expect(surfaceOf('plain.tga')).toBe(0)
  })
})

describe('names and categories', () => {
  it('strips copy numbers and short area tags', () => {
    expect(baseName('ab_c09_lampposta12')).toBe('lampposta')
    expect(baseName('21crateb')).toBe('crateb')
    expect(baseName('Bench_02')).toBe('bench')
    expect(baseName('ab_x')).toBe('ab_x')
  })
  it('sorts objects by plain words', () => {
    expect(categoryOf('Streetlight', 'polea')).toBe('Lights and signals')
    expect(categoryOf('Default', 'chainfencea')).toBe('Fences and barriers')
    expect(categoryOf('Default', 'zzz')).toBe(OTHER)
    expect(buildingCode('shop1a_frontdoor01')).toBe('shop1a')
    expect(buildingCode('tower_hull')).toBe('tower')
    expect(buildingCode('crate01')).toBeNull()
    expect(skipName('ter_road01')).toBe(false)
    expect(skipName('bench_sdw')).toBe(true)
    expect(skipName('bench')).toBe(false)
    expect(categoryOf('Default', 'ter_road01')).toBe('Ground and roads')
    // A cryptic name: the texture it wears says what it is.
    expect(categoryOf('Default', 'b11a', ['USPSMailBox_tm.tga'])).toBe('Street furniture')
    expect(categoryOf('Default', 'zzz', [], [120, 80, 2])).toBe('Ground and roads')
    expect(textureName('USPSMailBox_tm.tga')).toBe('uspsmailbox')
  })
})

describe('textures', () => {
  it('reads which pictures a texture file holds from its head', () => {
    const head = new Uint8Array(pegHeadSize(2)), dv = new DataView(head.buffer)
    head.set([86, 75, 69, 71]); dv.setUint16(16, 2)
    const name = (i: number, s: string) => [...s].forEach((c, k) => { head[0x18 + 0x48 * i + 23 + k] = c.charCodeAt(0) })
    name(0, 'Real_co.tga'); dv.setUint32(0x18 + 0x34, 4096)
    name(1, 'alias_co.tga') // size 0: only points at another entry's pixels
    expect(pegHeadNames(head)).toEqual({ names: ['real_co.tga'] })
    expect(pegHeadNames(head.subarray(0, 40))).toEqual({ need: pegHeadSize(2) })
    expect(chunkPegNames('city07_al')).toEqual(['city07_al.peg_xbox2', 'city07.peg_xbox2'])
    expect(chunkPegNames('arena_01')).toEqual(['arena_01.peg_xbox2'])
  })
  it('shrinks pictures and tells see-through ones', () => {
    const rgba = new Uint8Array(4 * 4 * 4).fill(255)
    for (let i = 3; i < 16; i += 4) rgba[i] = 0
    const img = shrink({ width: 4, height: 4, rgba }, 2)
    expect([img.width, img.height]).toEqual([2, 2])
    expect(hasAlpha({ width: 4, height: 4, rgba })).toBe(true)
    expect(hasAlpha({ width: 4, height: 4, rgba: new Uint8Array(64).fill(255) })).toBe(false)
  })
})

describe('game objects never leave the device', () => {
  const project = () => {
    const p = newProject('t')
    const item = { uid: 'u', name: 'thing', path: '/work/f/h1/thing.obj', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: { a: '/work/f/h2/a.png', b: '/work/f/h3/mine.png' }, alpha: {}, game_object: { source: 'game', pack: 'p', chunk: 'c', record: 1, id: 'x', ws: 0.5 } } as SceneItem
    p.scene_items.push(item)
    p.files = {
      '/work/f/h1/thing.obj': { hash: 'h1', size: 1, name: 'thing.obj', type: 'model/obj', origin: 'game' },
      '/work/f/h2/a.png': { hash: 'h2', size: 1, name: 'a.png', type: 'image/png', origin: 'game' },
      '/work/f/h3/mine.png': { hash: 'h3', size: 1, name: 'mine.png', type: 'image/png', origin: 'user', recipe: { kind: 'library', id: 'x' } },
    }
    return p
  }
  it('backups leave out their files but keep the user\'s own paint', () => {
    expect([...gameObjectPaths(project())].sort()).toEqual(['/work/f/h1/thing.obj', '/work/f/h2/a.png'])
  })
  it('the Showcase refuses them with a clear reason', () => {
    const plan = showcasePlan(project(), new Set(['x']))
    expect(plan.blockers.join(' ')).toMatch(/comes from your Saints Row game files/)
    expect(Object.values(plan.snapshot.files).every((f) => f.origin === 'user')).toBe(true)
  })
})

// ---------------- a local game install ----------------

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const haveGame = existsSync(join(GAME, 'sr_city_stream.vpp_xbox2'))

describe.skipIf(!GAME_TESTS || !haveGame)('the library from a local game install', () => {
  it('indexes every map chunk and cuts objects out with their textures', async () => {
    const packs: [string, Vpp][] = []
    for (const p of ['sr_city_stream', 'mp_city_stream', 'misc2']) if (existsSync(join(GAME, p + '.vpp_xbox2'))) packs.push([p, await openVpp(await openAsBlob(join(GAME, p + '.vpp_xbox2')), p)])
    const t0 = performance.now()
    const all: Candidate[] = [], failed: string[] = [], seen = new Set<string>()
    let chunks = 0
    for (const [p, vpp] of packs) for (const n of vpp.list()) {
      const c = n.replace(/\.bbchunk_xbox2$/i, '')
      if (c === n || seen.has(c.toLowerCase())) continue
      seen.add(c.toLowerCase())
      chunks++
      try { all.push(...indexChunk(readChunk(await vpp.read(n)), p, c)) } catch (e) { failed.push(c + ': ' + (e as Error).message) }
    }
    const lib = mergeCandidates(all)
    const dir = await textureDirectory(packs)
    const ms = performance.now() - t0
    console.log(`indexed ${chunks} chunks in ${(ms / 1000).toFixed(1)} s: ${lib.length} objects, ${Object.keys(dir.names).length} pictures; ${failed.length} unreadable`)
    expect(failed.length).toBeLessThanOrEqual(2)
    expect(lib.length).toBeGreaterThan(5000)
    expect(lib.filter((e) => e.cat === BUILDINGS).length).toBeGreaterThan(200)
    expect(lib.filter((e) => e.profile).length).toBeGreaterThan(1000)

    // The most used object with a physics profile: cut out, every picture found.
    const top = [...lib].filter((e) => e.profile && e.cat !== OTHER).sort((a, b) => b.seen - a.seen)[0]
    const vpp = packs.find(([p]) => p === top.pack)![1]
    const ch = readChunk(await vpp.read(top.chunk + '.bbchunk_xbox2'))
    const mesh = extractObject(ch, top)
    expect(mesh.triangles.length / 3).toBe(top.tris)
    for (const t of mesh.materials.filter(Boolean)) expect(dir.names[t.toLowerCase()], t).toBeTypeOf('number')

    // What each model is (identity.ts): the library's category and name are identify()'s, every name the table
    // gives belongs to one category, and the copies never drawn are never placed.
    const ids = lib.map((e) => [e, identify(e)] as const)
    expect(ids.every(([e, id]) => e.cat === id.category && displayName(e) === id.name)).toBe(true)
    const named = ids.filter(([, id]) => RULE_CATEGORIES.has(id.name))
    // (What was seen to be hidden, ground or a building goes with those, whatever it is called.)
    const disagree = named.filter(([e, id]) => RULE_CATEGORIES.get(id.name) !== id.category && !(checkedOf(e.id) && ['skip', 'ground', 'building'].includes(id.role)))
    console.log(`identity: ${named.length} models with a telling name, ${disagree.length} whose category disagrees; roles ${JSON.stringify(ids.reduce((m, [, id]) => ({ ...m, [id.role]: (m[id.role] ?? 0) + 1 }), {} as Record<string, number>))}`)
    expect(named.length).toBeGreaterThan(lib.length * 0.6)
    expect(disagree.length).toBe(0)
    const byName = new Map<string, Set<string>>()
    for (const [e, id] of ids) if (id.role !== 'building' && !checkedOf(e.id)) (byName.get(id.name) ?? byName.set(id.name, new Set()).get(id.name)!).add(id.category)
    expect([...byName].filter(([, cats]) => cats.size > 1).map(([n]) => n)).toEqual([])
    const lower = (e: (typeof lib)[number]) => [e.name, ...(e.names ?? []), ...(e.raw ?? [])].map((n) => n.toLowerCase())
    const neverDrawn = ids.filter(([e]) => (e.tex.length > 0 && e.tex.every((t) => /missing-alpha|norender|^proxy\d*_/i.test(t))) || lower(e).some((n) => /shadow|shdw|hullshd|blocker|occluder/.test(n)))
    expect(neverDrawn.length).toBeGreaterThan(100)
    expect(neverDrawn.filter(([, id]) => id.role !== 'skip').map(([e]) => e.name)).toEqual([])
    expect(ids.filter(([, id]) => id.role === 'skip' && id.category !== 'Hidden and decals' && id.category !== 'Water and sky')).toEqual([])
    const buildings = ids.filter(([, id]) => id.role === 'building')
    expect(buildings.length).toBeGreaterThan(800)
    expect(buildings.every(([e, id]) => (checkedOf(e.id) || /^(\d+-storey|Single-storey|Large|Small|[A-Z][a-z]+) /.test(id.name)) && id.building!.storeys >= 1 && id.settings.length > 0)).toBe(true)
    expect(buildings.filter(([, id]) => id.building!.front).length).toBeGreaterThan(150)
    expect(buildings.filter(([, id]) => id.building!.districts?.length).length).toBeGreaterThan(buildings.length * 0.8)

    // What the game places together: assemblies point at real models (never at copies), parts know their whole,
    // and most of the street furniture placed more than a couple of times has neighbours.
    const byId = new Map(lib.map((e) => [e.id, e]))
    const assembled = lib.filter((e) => e.assembly)
    console.log(`together: ${assembled.length} assemblies, ${lib.filter((e) => e.partOf).length} parts, ${lib.filter((e) => e.copyOf).length} copies, ${lib.filter((e) => e.near).length} with neighbours`)
    expect(assembled.length).toBeGreaterThan(1000)
    for (const e of assembled) for (const p of e.assembly!) {
      expect(byId.get(p.id)?.copyOf, e.name).toBeUndefined()
      expect(byId.get(p.id)!.partOf).toBeDefined()
      expect(Math.hypot(...p.at)).toBeLessThan(Math.max(...e.size) + Math.max(...byId.get(p.id)!.size) + 1)
    }
    expect(lib.filter((e) => e.copyOf).every((e) => byId.get(e.copyOf!) && !byId.get(e.copyOf!)!.copyOf)).toBe(true)
    // Building kits: every kit names a library building of its kind, and its buildings list it back.
    const kitted = lib.filter((e) => e.kitOf)
    console.log(`kits: ${kitted.length} pieces made for ${new Set(kitted.map((e) => e.kitOf)).size} kinds of building`)
    expect(kitted.length).toBeGreaterThan(3000)
    for (const e of kitted) {
      expect(e.cat, e.name).not.toBe(BUILDINGS)
      for (const b of e.belongsTo ?? []) if (!checkedOf(b)) expect(byId.get(b)?.cat).toBe(BUILDINGS)
    }
    expect(lib.filter((e) => e.kit).every((b) => b.kit!.every((id) => byId.get(id)?.kitOf))).toBe(true)
    // What joins what (links.ts): nearly every piece on no building touches something, and the structures are usable.
    const joined = lib.filter((e) => e.joins?.length), built = structures(lib)
    const inOne = new Set(built.flatMap((s) => s.parts.map((p) => p.id)))
    const alone = lib.filter((e) => identify(e).role === 'piece' && !e.kitOf && !e.copyOf)
    const linked = alone.filter((e) => e.joins?.length || inOne.has(e.id)).length
    console.log(`links: ${joined.length} joined models, ${linked} of ${alone.length} pieces on no building; ${built.length} structures`)
    expect(linked / alone.length).toBeGreaterThan(0.85)
    // (About 2,150 are found; those seen to be broken are never given out.)
    expect(lib.flatMap((e) => e.structures ?? []).length).toBeGreaterThan(1500)
    expect(built.length).toBeGreaterThan(1000)
    expect(joined.every((e) => e.joins!.every((j) => byId.has(j.id)))).toBe(true)
    expect(new Set(built.map((s) => s.id)).size).toBe(built.length)
    for (const kind of ['track', 'bridge', 'stairs', 'room'] as const) expect(built.some((s) => s.kind === kind)).toBe(true)
    // Layouts: most buildings have one, and every piece in it stands on the building.
    const laid = lib.filter((e) => e.layout)
    expect(laid.length).toBeGreaterThan(lib.filter((e) => e.cat === BUILDINGS).length * 0.7)
    for (const b of laid) for (const p of b.layout!) {
      expect(byId.get(p.id)?.cat).not.toBe(BUILDINGS)
      expect(Math.hypot(p.at[0], p.at[2])).toBeLessThan(Math.hypot(b.size[0], b.size[1]) / 2 + 1.5)
    }
    const street = ids.filter(([e, id]) => id.category === 'Street furniture' && id.role === 'prop' && e.seen >= 3)
    expect(street.filter(([e]) => e.near?.length).length).toBeGreaterThan(street.length * 0.8)

    // For tests/game_objects_check.py (a full export of a game object through the Python exporter).
    const out = process.env.SR1_GAME_OBJECT_OUT
    if (out) {
      mkdirSync(out, { recursive: true })
      const names = mesh.materials.map((_, i) => 'm' + i)
      writeFileSync(join(out, 'object.obj'), objText({ mesh, textures: [] } as unknown as ObjectResult, 0.5, names, 'check'))
      writeFileSync(join(out, 'object.json'), JSON.stringify({ positions: [...mesh.positions], triangles: [...mesh.triangles], materials: names, ws: 0.5 }))
    }
  }, 600_000)
})

describe('item props', () => {
  it('reads item names, categories and flags from an item table', async () => {
    const { parseItems } = await import('../src/lib/gameObjects/items')
    const xml = `<root><Table>
      <Item><Name>flag_a</Name><Mesh><Filename>f.smeshx</Filename><Preload>true</Preload></Mesh><_Editor><Category>Props</Category></_Editor></Item>
      <Item><Name>coin_b</Name><Touch_Script>touch_script_a</Touch_Script><_Editor><Category>Money</Category></_Editor></Item>
      <Item><Name>bad"name</Name></Item>
    </Table></root>`
    expect(parseItems(xml)).toEqual([
      { name: 'flag_a', category: 'Props', preload: true, touch: '' },
      { name: 'coin_b', category: 'Money', preload: false, touch: 'touch_script_a' },
    ])
  })
})
