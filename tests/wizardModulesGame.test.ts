// The new map wizard's "Game pieces" from Stilwater modules (wizardModules.ts) on a local Saints Reborn install
// (SR1_PACKFILES, or the default install folder), behind `npm run test:game`: indexes the library the way the
// browser does and builds Downtown, Industrial and Rundown maps from it. While cityModules() has nothing (before the
// Stilwater study lands) every map must come out exactly as today's single-model Game pieces build it; once it has
// modules, the maps built from them must keep the rules (edges that suit each other, openings onto ground players
// reach, the budget). Health scores, from the stand-in boxes, are printed for both. Nothing from the game is written
// into the repo.
import { describe, expect, it } from 'vitest'
import { existsSync, openAsBlob } from 'node:fs'
import { join } from 'node:path'
import { GAME_TESTS } from './testMode'
import { readChunk } from '../src/lib/gameObjects/chunk'
import { indexChunk, mergeCandidates, type Candidate, type GameObjectEntry } from '../src/lib/gameObjects/indexer'
import { cityModules, groups, structures } from '../src/lib/gameObjects/cityModules'
import { ALLEY, GameCity, joinOk, reachability, sideDir } from '../src/lib/gameObjects/wizardModules'
import { completeParts, openOf, structureGroups, structureModules, chunkSettings } from '../src/lib/gameObjects/wholes'
import { GamePieces, TEXTURE_BUDGET, TRI_BUDGET, gameParts } from '../src/lib/gameObjects/wizardPieces'
import { wizardSample, wizardSize, type WizardLayout, type WizardSetting } from '../src/lib/mapWizard'
import { analyzeMap, sampleInput } from '../src/lib/analysis'
import { openVpp, type Vpp } from '../src/lib/sr1char/vpp'
import { extractObject } from '../src/lib/gameObjects/extract'
import { groundThings, type Stood } from '../src/lib/gameObjects/grounding'
import { sunk } from '../src/lib/gameObjects/place'
import { Bvh } from '../src/lib/analysis/bvh'
import { SOLID } from '../src/lib/analysis/types'
import { ground, PB, type Part } from '../src/lib/sampleKit'
import type { ObjModel } from '../src/lib/geometry'

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const haveGame = existsSync(join(GAME, 'sr_city_stream.vpp_xbox2'))

const MAPS: [WizardSetting, WizardLayout, number][] = [['downtown', 'blocks', 12], ['industrial', 'blocks', 12], ['rundown', 'neighbourhood', 12], ['downtown', 'crossroads', 10]]

describe.skipIf(!GAME_TESTS || !haveGame)('game pieces from Stilwater modules on a local game install', () => {
  it('builds from modules when there are any, and falls back exactly when there are none', async () => {
    const packs = new Map<string, Vpp>()
    for (const p of ['sr_city_stream', 'mp_city_stream', 'misc2']) if (existsSync(join(GAME, p + '.vpp_xbox2'))) packs.set(p, await openVpp(await openAsBlob(join(GAME, p + '.vpp_xbox2')), p))
    const all: Candidate[] = [], seen = new Set<string>()
    for (const [p, vpp] of packs) for (const n of vpp.list()) {
      const c = n.replace(/\.bbchunk_xbox2$/i, '')
      if (c === n || seen.has(c.toLowerCase())) continue
      seen.add(c.toLowerCase())
      try { all.push(...indexChunk(readChunk(await vpp.read(n)), p, c)) } catch { /* counted by the library's own test */ }
    }
    const lib: GameObjectEntry[] = mergeCandidates(all)
    const byId = new Map(lib.map((e) => [e.id, e]))
    const mods = cityModules(lib), grps = groups(lib)
    const report = [`${lib.length} models; ${mods.length} Stilwater modules, ${grps.length} groups in the library`]
    // Joined structures that stand on their own: some buildings for the plots, some things for open ground.
    const joined = structures(lib), where = chunkSettings(mods)
    const own = structureModules(joined, byId, where).length, loose = structureGroups(joined, byId, where).length
    report.push(`${own} structures to use as buildings, ${loose} for open ground; ${mods.filter((m) => openOf(m.parts, byId).length).length} modules with a side missing`)
    if (joined.length) { expect(own).toBeGreaterThan(5); expect(loose).toBeGreaterThan(5) }
    // The models themselves, as the map builder has them (2 units a metre, the game's +X the editor's -X).
    const chunks = new Map<string, ReturnType<typeof readChunk>>(), models = new Map<string, ObjModel | null>()
    const bring = async (ids: string[]) => {
      for (const e of [...new Set(ids)].filter((id) => !models.has(id)).map((id) => byId.get(id)!).sort((a, b) => a.chunk.localeCompare(b.chunk))) {
        const vpp = packs.get(e.pack), file = vpp?.list().find((n) => n.toLowerCase() === (e.chunk + '.bbchunk_xbox2').toLowerCase())
        if (!vpp || !file) { models.set(e.id, null); continue }
        if (!chunks.has(file)) { chunks.clear(); chunks.set(file, readChunk(await vpp.read(file))) }
        try {
          const m = extractObject(chunks.get(file)!, e), P = Float32Array.from(m.positions, (v, i) => (i % 3 ? 2 * v : -2 * v))
          models.set(e.id, { positions: P, faces: Uint32Array.from(m.triangles) } as unknown as ObjModel)
        } catch { models.set(e.id, null) }
      }
    }
    const stood = (parts: Part[]) => parts.filter((p) => p.game && p.label !== 'Game building').map((p): Stood => ({ id: p.game!.id, at: [p.at[0], p.at[1] - sunk(p, byId.get(p.game!.id)!, 0.5), p.at[2]], rot: p.rot ?? 0, p }))
    const floor = [ground(600, 600, PB.concrete)]
    /** Where everything stands once settled, with its triangles in the map. */
    const settle = async (parts: Part[], plain: Part[]) => {
      const items = stood(parts)
      await bring(items.map((x) => x.id))
      const moved = groundThings(items, plain, (id) => models.get(id), (id) => byId.get(id), 0.5)
      return items.flatMap((x) => {
        const at = moved.has(x) ? moved.get(x)! : x.at, m = models.get(x.id)
        if (!at || !m) return []
        const t = (x.rot * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), P = m.positions
        const tris = Float32Array.from({ length: m.faces.length * 3 }, (_, i) => { const v = 3 * m.faces[Math.floor(i / 3)], k = i % 3; return k === 0 ? at[0] + P[v] * c + P[v + 2] * s : k === 1 ? at[1] + P[v + 1] : at[2] - P[v] * s + P[v + 2] * c })
        const b = [0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (let i = k; i < tris.length; i += 3) { lo = Math.min(lo, tris[i]); hi = Math.max(hi, tris[i]) } return [lo, hi] })
        return [{ x, tris, b, name: byId.get(x.id)!.name }]
      })
    }
    /** Loose things nobody would leave like that: wholly under the floor (y = 1), or over 6 cm up with nothing near under them. */
    const wrong = (all: Awaited<ReturnType<typeof settle>>) => all.filter(({ x, b }) => x.p!.game!.stands === 'floor'
      // (Of things that go together the lowest: a fence hangs between its posts.)
      && !all.some((o) => o.x !== x && o.x.p!.game!.unit?.n === x.p!.game!.unit?.n && Math.hypot(o.x.at[0] - x.at[0], o.x.at[2] - x.at[2]) < 40 && o.b[1][0] < b[1][0])).flatMap((q) => {
      const [[x0, x1], [y0, y1], [z0, z1]] = q.b
      if (y1 <= 1.01) return [`${q.name} under the floor`]
      if (y0 <= 1.12 || y0 > 7) return []
      const near = all.filter((o) => o !== q && o.b[0][0] < x1 && o.b[0][1] > x0 && o.b[2][0] < z1 && o.b[2][1] > z0 && o.b[1][0] < y0 + 0.3)
      const ys: number[] = [], ts: number[] = []
      const held = near.some((o) => { const bvh = new Bvh(o.tris, new Uint8Array(o.tris.length / 9).fill(SOLID)); return [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].some((u) => [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].some((v) => { bvh.column(x0 + (x1 - x0) * u, z0 + (z1 - z0) * v, y0 + 0.8, y0 - 0.25, SOLID, ys, ts); return ys.length > 0 })) })
      return held ? [] : [`${q.name} ${((y0 - 1) / 2).toFixed(2)} m in the air`]
    })
    const health = (s: Parameters<typeof sampleInput>[0]) => analyzeMap(sampleInput(s), { rayBudget: 300_000, trips: 60 }).score
    for (const [setting, layout, players] of MAPS) {
      const o = { setting, layout, players, density: 'packed' as const, seed: 4242 }
      const city = new GameCity(lib, o)
      const s = wizardSample(o, city.pieces)
      const today = wizardSample(o, new GamePieces(lib, o))
      if (!city.used) {
        // Nothing to build from (or nothing fits): single game models, with the same placement rules, exactly.
        expect(s, `${setting} ${layout}`).toEqual(wizardSample(o, new GamePieces(lib, { ...o, rule: city.rule })))
        report.push(`${setting} ${layout}: no modules used (${city.ready ? 'none fit' : 'none in the library'}); fell back to single game models, health ${health(today)}`)
        continue
      }
      // Built from modules: every part a model of this library, put in exactly.
      for (const p of gameParts(s)) expect(byId.has(p.game!.id), p.game!.id).toBe(true)
      for (const a of city.placed) for (const b of city.placed) {
        if (a === b) continue
        const g = Math.max(b.x0 - a.x1, a.x0 - b.x1, b.z0 - a.z1, a.z0 - b.z1)
        const faces = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0.05 || Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 0.05
        expect(g).toBeGreaterThan(-0.05)
        if (g <= 0.05) expect(joinOk(a, b), `${a.m.name} / ${b.m.name}`).toBe(true)
        else if (faces) expect(g).toBeGreaterThanOrEqual(ALLEY - 0.05)
      }
      // Nothing by halves: every part has the partners it is never without, and no building stands open to view.
      for (const p of [...city.placed.map((q) => q.m), ...city.placedGroups.map((q) => q.g)]) expect(completeParts(p.parts, byId, city.rule), p.name).toMatchObject({ added: 0, dropped: 0 })
      for (const p of city.placed) {
        const open = openOf(p.m.parts, byId).map((side) => sideDir(side, p.rot))
        for (const d of open) expect(city.placed.some((q) => q !== p && (d === 'E' ? Math.abs(q.x0 - p.x1) : d === 'W' ? Math.abs(q.x1 - p.x0) : d === 'S' ? Math.abs(q.z0 - p.z1) : Math.abs(q.z1 - p.z0)) < 0.06), `${p.m.name}: open to the ${d}`).toBe(true)
      }
      // Every loose thing on something, none of it under the floor.
      const faults = wrong(await settle(s.parts, s.parts.filter((p) => !p.game)))
      expect(faults, `${setting} ${layout}`).toEqual([])
      const [W, D] = wizardSize(players, layout)
      const reach = reachability({ W, D, strip: 14 }, city.placed, city.placedGroups)
      expect(reach.middle, `${setting} ${layout}: spawns reach the middle`).toBe(true)
      expect(city.pieces.stats.triangles).toBeLessThanOrEqual(TRI_BUDGET)
      expect(city.pieces.stats.textures).toBeLessThanOrEqual(TEXTURE_BUDGET)
      const cs = city.stats
      report.push(`${setting} ${layout}: ${cs.modules} modules (${cs.names.slice(0, 5).join(', ')}), ${cs.groups} groups, ${cs.wallProps} wall things, ${cs.open} open lots; ` +
        `${Math.round(city.pieces.stats.triangles / 1000)}k triangles, ${city.pieces.stats.textures} textures; health ${health(s)} (single models: ${health(today)})` +
        (city.problems.length ? `\n  found: ${city.problems.join(' ')}` : ''))
    }
    // A house whose outside stairs have their posts in the ground: their lowest step is one players walk up.
    const house = mods.find((m) => m.parts.some((p) => byId.get(p.id)!.name === 'bhrsr6a_medsb'))
    if (house) {
      const city = new GameCity(lib, { setting: 'rundown', seed: 1, modules: [{ ...house, settings: ['rundown'] }], groups: [] })
      const kept = (city as unknown as { modules: { m: typeof house }[] }).modules[0].m
      const stairs = (await settle(city.standIns(kept.parts, 0, 0, 0, 'house'), floor)).find((q) => q.name === 'bhrsr6a_medsb')!
      const treads: number[] = []
      for (let i = 0; i < stairs.tris.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = stairs.tris.slice(i, i + 9), flat = Math.max(ay, by, cy) - Math.min(ay, by, cy) < 0.04, area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2
        if (flat && area > 0.3 && ay > 1.02) treads.push(ay)
      }
      expect((Math.min(...treads) - 1) / 2).toBeLessThanOrEqual(0.28)
    }
    console.log(report.join('\n'))
  }, 900_000)
})
