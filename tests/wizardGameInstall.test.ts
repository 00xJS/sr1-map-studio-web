// The new map wizard's "Game pieces" on a local Saints Reborn install (SR1_PACKFILES, or the default install folder),
// behind `npm run test:game`: indexes the library the way the browser does, builds one map per setting from it, and
// checks every model placed is a building, prop or fence, and that each building, cut out and turned the way the map
// builder turns it, fits its plot. Nothing from the game is written into the repo.
import { checkedOf } from '../src/lib/gameObjects/checked'
import { describe, expect, it } from 'vitest'
import { existsSync, openAsBlob } from 'node:fs'
import { join } from 'node:path'
import { GAME_TESTS } from './testMode'
import { readChunk, type Chunk } from '../src/lib/gameObjects/chunk'
import { indexChunk, mergeCandidates, type Candidate, type GameObjectEntry } from '../src/lib/gameObjects/indexer'
import { extractObject } from '../src/lib/gameObjects/extract'
import { identify } from '../src/lib/gameObjects/identity'
import { catalogEntry } from '../src/lib/gameObjects/catalog'
import { GamePieces, SOLID_COVER, TEXTURE_BUDGET, TRI_BUDGET, fitsStandIn, gameParts, modelTurn, prepare } from '../src/lib/gameObjects/wizardPieces'
import { wizardSample, type WizardLayout, type WizardSetting } from '../src/lib/mapWizard'
import { openVpp, type Vpp } from '../src/lib/sr1char/vpp'
import { turn } from '../src/lib/sampleKit'
import { eyeCover, mapTextures, standing } from '../src/lib/gameObjects/wizardBuild'
import { useGameObjects } from '../src/lib/gameObjects/client'
import type { GameLabels } from '../src/lib/gameObjects/labels'

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const haveGame = existsSync(join(GAME, 'sr_city_stream.vpp_xbox2'))

const MAPS: [WizardSetting, WizardLayout, number][] = [
  ['downtown', 'blocks', 10], ['industrial', 'blocks', 10], ['rundown', 'neighbourhood', 12], ['rundown', 'blocks', 10],
  ['suburbs', 'plaza', 10], ['docks', 'crossroads', 10], ['construction', 'blocks', 10], ['military', 'compounds', 12], ['paintball', 'lanes', 8],
]

describe.skipIf(!GAME_TESTS || !haveGame)('game pieces from a local game install', () => {
  it('builds a map per setting from real models that fit', async () => {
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
    const chunks = new Map<string, Chunk>()
    const chunk = async (e: GameObjectEntry) => {
      const k = e.pack + '/' + e.chunk
      if (!chunks.has(k)) chunks.set(k, readChunk(await packs.get(e.pack)!.read(e.chunk + '.bbchunk_xbox2')))
      return chunks.get(k)!
    }
    const byId = new Map(lib.map((e) => [e.id, e]))
    const report: string[] = []
    const covers = new Map<string, number>()
    const cover = async (e: GameObjectEntry) => {
      if (!covers.has(e.id)) { const m = extractObject(await chunk(e), e); covers.set(e.id, eyeCover({ positions: m.positions.map((v) => v * 2), faces: m.triangles })) }
      return covers.get(e.id)!
    }
    // Every building the wizard could pick, measured as "Check game pieces" measures them: the player's labels.
    const labels: GameLabels = {}
    for (const setting of new Set(MAPS.map(([s]) => s))) for (const c of prepare(lib, setting).buildings) labels[c.e.id] = { cover: await cover(c.e) }
    const open = Object.values(labels).filter((l) => l.cover! < SOLID_COVER).length
    report.push(`${Object.keys(labels).length} buildings the wizard could pick, ${open} see-through at eye height`)
    for (const [setting, layout, players] of MAPS) {
      const o = { setting, layout, players, density: 'packed' as const, seed: 4242 }
      const gp = new GamePieces(lib, { ...o, labels, labelsVersion: 1 })
      const s = wizardSample(o, gp)
      const game = gameParts(s)
      expect(game.length, setting).toBeGreaterThan(0)
      const st = gp.stats
      expect(st.triangles).toBeLessThanOrEqual(TRI_BUDGET)
      expect(st.textures).toBeLessThanOrEqual(TEXTURE_BUDGET)
      const spill: string[] = []
      for (const p of game) {
        const e = byId.get(p.game!.id)!
        const id = identify(e)
        // A building, prop or fence; or the foot one of them stands on (a lamp's base, placed only under it).
        if (catalogEntry(e).structure.value === 'base') continue
        // What was seen to be part of something (checked.ts) only comes with it: a bent meter on its foot, a wreck's wheel.
        if (checkedOf(e.id)?.fit === 'needs' && id.role === 'piece') {
          const near = game.filter((q) => q !== p && Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2]) < 2 * (Math.max(...e.size) + 6)).map((q) => byId.get(q.game!.id)!)
          const has = (a: GameObjectEntry, b: GameObjectEntry) => a.partOf === b.id || [...(a.assembly ?? []), ...(a.tops ?? []), ...(a.bases ?? [])].some((x) => x.id === b.id)
          expect(near.some((q) => has(e, q) || has(q, e)), `${setting}: ${e.name} without its whole`).toBe(true)
          continue
        }
        expect(['building', 'prop', 'fence'], `${e.name} (${id.role})`).toContain(id.role)
        if (id.role !== 'building') continue
        expect(p.label).toBe('Game building')
        // Cut out, turned as the map builder turns it: inside the stand-in (the plot it was chosen for), or the builder
        // puts the site's plain block in its place, so nothing reaches off its plot either way.
        const mesh = extractObject(await chunk(e), e)
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
        for (let i = 0; i < mesh.positions.length; i += 3) {
          x0 = Math.min(x0, mesh.positions[i]); x1 = Math.max(x1, mesh.positions[i]); z0 = Math.min(z0, mesh.positions[i + 2]); z1 = Math.max(z1, mesh.positions[i + 2])
        }
        const ex = (x1 - x0) * 2, ez = (z1 - z0) * 2
        const rot = modelTurn(ex, ez, p, id.building?.front)
        if (!fitsStandIn(ex, ez, p, rot)) {
          const [ax, az] = turn(ex, ez, rot - (p.rot ?? 0)).map(Math.abs)
          spill.push(`${e.name} ${ax.toFixed(2)}×${az.toFixed(2)} in ${p.size[0]}×${p.size[2]}`)
        }
        // How solid it is at eye height (editor units: twice the metres); the map builder puts a plain block in for the rest.
        if (!covers.has(e.id)) covers.set(e.id, eyeCover({ positions: mesh.positions.map((v) => v * 2), faces: mesh.triangles }))
      }
      const built = game.filter((p) => p.label === 'Game building')
      // The footprint margin covers almost every building; the few it doesn't become plain blocks.
      expect(spill.length, `${setting}: ${spill.join(', ')}`).toBeLessThanOrEqual(Math.ceil(built.length * 0.1))
      const solid = built.filter((p) => covers.get(p.game!.id)! >= SOLID_COVER).length
      // With the measurements as labels, no see-through building is picked.
      expect(solid, setting).toBe(built.length)
      const buildings = [...new Set(built.map((p) => `${p.game!.name} [${byId.get(p.game!.id)!.name}] ${covers.get(p.game!.id)!.toFixed(2)}`))].join(', ')
      const names = (role: string) => [...new Set(game.filter((p) => identify(byId.get(p.game!.id)!).role === role).map((p) => p.game!.name))].slice(0, 6).join(', ')
      report.push(`${setting} ${layout}: ${st.buildings} buildings (${solid} solid at eye height, ${spill.length} over their footprint), ${st.props} props, ${st.lights} lights, ${st.fences} fences from ${st.models} models; ` +
        `${st.kept} kept the site's; ${Math.round(st.triangles / 1000)}k triangles, ${st.textures} textures\n  buildings (eye cover): ${buildings || '-'}\n  props: ${names('prop') || '-'}`)
    }
    // A player who hasn't measured anything yet: the wizard picks from the name rules alone, and the map builder swaps
    // a building that turns out see-through or too big for one of its alternatives before falling back to a block.
    useGameObjects.setState({ entries: lib })
    const fit = async (id: string) => {
      const e = byId.get(id)!, mesh = extractObject(await chunk(e), e)
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
      for (let i = 0; i < mesh.positions.length; i += 3) {
        x0 = Math.min(x0, mesh.positions[i]); x1 = Math.max(x1, mesh.positions[i]); z0 = Math.min(z0, mesh.positions[i + 2]); z1 = Math.max(z1, mesh.positions[i + 2])
      }
      return { ex: (x1 - x0) * 2, ez: (z1 - z0) * 2, cover: await cover(e) }
    }
    let total = 0, blocksBefore = 0, blocksAfter = 0
    for (const [setting, layout, players] of MAPS) {
      const o = { setting, layout, players, density: 'packed' as const, seed: 4242 }
      const game = gameParts(wizardSample(o, new GamePieces(lib, o)))
      const tex = mapTextures(game)
      let before = 0, after = 0, n = 0
      for (const p of game.filter((q) => q.label === 'Game building')) {
        n++
        const own = await standing({ ...p, game: { ...p.game!, alts: [] } }, fit, new Set(tex))
        const s = await standing(p, fit, tex)
        if (!own) before++
        if (!s) after++
        if (s) expect(tex.size, setting).toBeLessThanOrEqual(TEXTURE_BUDGET)
      }
      total += n; blocksBefore += before; blocksAfter += after
      report.push(`${setting} ${layout}, nothing measured yet: ${n} buildings, ${before} would be plain blocks on their own, ${after} with alternatives`)
    }
    console.log(report.join('\n'))
    // Most of the buildings that would have been plain blocks get a real one.
    expect(blocksAfter).toBeLessThanOrEqual(Math.ceil(total * 0.1))
    expect(blocksAfter).toBeLessThanOrEqual(blocksBefore)
  }, 900_000)
})
