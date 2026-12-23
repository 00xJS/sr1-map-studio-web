// The mission creator on a local game install (npm run test:game): patch.lua run on the real packfiles in memory, and
// the test mission's places looked up in the real city. Nothing is written to the install, and nothing from it is
// kept here. MISSION_OUT=<folder> also writes the test mission there as a mod.
import { existsSync, mkdirSync, openAsBlob, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { checkMission } from '../src/lib/mission/check'
import { floorsAt, pickFloor } from '../src/lib/mission/floors'
import { roomAt, SIGHT, type Body } from '../src/lib/mission/room'
import { missionMod } from '../src/lib/mission/mod'
import { catalogs } from '../src/lib/catalogs'
import { BYSTANDERS, FRIENDS, OBJECTS, SLOTS, START_WEAPONS, WEAPONS, stepSpots } from '../src/lib/mission/model'
import { cityScript, missionScript } from '../src/lib/mission/script'
import { proofMission } from '../src/lib/mission/proof'
import { readChunk, type Chunk } from '../src/lib/gameObjects/chunk'
import { isCityChunk } from '../src/lib/city/city'
import { openVpp, type Vpp } from '../src/lib/sr1char/vpp'
import { GAME_TESTS } from './testMode'
import { applyMod, everything, fromUtf16, helpText, latin, type Packs } from './missionHarness'

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const have = ['misc', 'misc2', 'sr_city_stream'].every((n) => existsSync(join(GAME, n + '.vpp_xbox2')))

describe.skipIf(!GAME_TESTS || !have)('a mission in the real game files', () => {
  const packs: Packs = {}
  const vpps: Record<string, Vpp> = {}
  beforeAll(async () => {
    for (const p of ['misc.vpp_xbox2', 'misc2.vpp_xbox2']) {
      const v = vpps[p] = await openVpp(await openAsBlob(join(GAME, p)), p)
      packs[p] = Object.fromEntries(v.list().map((n) => [n, '']))
      const want = /^(sr_city\.lua|ug_lib\.lua|mission_start\.cts|mission_help\.xtbl|[a-z]{2}_strings\.txt|.*\.cts)$/i
      for (const n of v.list()) if (want.test(n) || SLOTS.some((s) => n.toLowerCase() === s + '.lua' || n.toLowerCase() === s + '.cts')) packs[p][n] = latin(await v.read(n))
    }
  }, 120000)

  it('has every leftover file a mission can use', () => {
    const names = new Set(vpps['misc.vpp_xbox2'].list().map((n) => n.toLowerCase()))
    for (const s of SLOTS) expect([names.has(s + '.lua'), names.has(s + '.cts')]).toEqual([true, true])
    // Cut cutscenes: their own packfiles were never shipped, so nothing can play them.
    for (const s of SLOTS) expect(existsSync(join(GAME, `cs_${s}.vpp_xbox2`))).toBe(false)
  })

  it('goes into every file, with the string counts right in every language but Japanese', () => {
    const m = proofMission(), r = applyMod(m, packs)
    expect(r.log.join()).toMatch(/^Mission added/)
    for (const p of Object.keys(packs)) for (const n of Object.keys(packs[p])) {
      if (!/^(?!xx|jp)[a-z]{2}_strings\.txt$/i.test(n)) continue
      const before = fromUtf16(packs[p][n]), after = fromUtf16(r.packs[p][n])
      const count = (t: string) => Number(t.trimEnd().split('\n').pop())
      const added = after.split('\r\n').filter((l) => l.startsWith('MSN_' + m.slot.toUpperCase() + '_')).length
      expect([p, n, count(after) - count(before)]).toEqual([p, n, added])
      // As the game reads it: the count is in the last characters of the file.
      expect(Number(after.slice(-9))).toBe(count(after))
      expect(after.slice(0, 2000)).toBe(before.slice(0, 2000))
    }
    const misc = r.packs['misc.vpp_xbox2']
    const text = helpText(misc['mission_help.xtbl'], misc['US_Strings.txt'])
    m.steps.forEach((s, i) => expect(text[`${m.slot}_step${i + 1}`]).toBe(s.text))
    for (const p of Object.keys(packs)) {
      const city = r.packs[p]['sr_city.lua']
      if (city) expect([(city.match(/^function sr_city_init\(\)/gm) ?? []).length, (city.match(/^function sr_city_main\(\)/gm) ?? []).length]).toEqual([2, 2])
    }
  }, 60000)

  it('names the piece of the city each place is in', () => {
    const m = proofMission(), misc = applyMod(m, packs).packs['misc.vpp_xbox2']
    const pieces = (cts: string) => [...cts.matchAll(/\$Navpoint:\s*"([^"]*)"[^$]*\$Type[^$]*\$Pos[^$]*\$Orient[^\n]*\n(?:\+Chunk:\s*"([^"]*)")?/g)].filter((x) => x[1].includes(m.slot)).map((x) => x[2])
    // Seen in the game: the church's street is sr_chunk02, and without it there was no marker and no way to start.
    expect(pieces(misc[m.slot + '.cts'])).toEqual(Array(5).fill('sr_chunk02'))
    expect(pieces(misc['mission_start.cts'])).toEqual(['sr_chunk02'])
  }, 60000)

  it("only calls functions the game's own scripts call or define", async () => {
    const m = { ...everything(), weapons: START_WEAPONS.map((w) => w.id) }, code = (missionScript(m) + missionScript(m, 8) + cityScript(m)).replace(/--.*/g, '').replace(/"[^"]*"/g, '""')
    const mine = new Set([...code.matchAll(/function\s+(\w+)/g)].map((x) => x[1]))
    const used = new Set([...code.matchAll(/(\w+)\s*\(/g)].map((x) => x[1]).filter((n) => !mine.has(n) && !['if', 'while', 'function', 'and', 'not', 'pairs', 'or'].includes(n) && !n.endsWith('_city_init') && !n.endsWith('_city_main')))
    const misc = vpps['misc.vpp_xbox2']
    const missions = misc.list().filter((n) => /^(lc|vk|wr|tss)\d+a?\.lua$/i.test(n) || /^(mission_global|ug_lib|barrio|docks|wrsuburb)\.lua$/i.test(n))
    let all = ''
    for (const n of missions) all += latin(await misc.read(n))
    const known = new Set([...all.matchAll(/(\w+)\s*\(/g)].map((x) => x[1]))
    expect([...used].filter((n) => !known.has(n))).toEqual([])
    expect(used.size).toBeGreaterThan(20)
    // And every picture they put on the map or in the world.
    const words = new Set([...all.matchAll(/\b(?:MINIMAP_ICON|INGAME_EFFECT)_\w+/g)].map((x) => x[0]))
    expect([...code.matchAll(/\b(?:MINIMAP_ICON|INGAME_EFFECT)_\w+/g)].map((x) => x[0]).filter((w) => !words.has(w))).toEqual([])
  }, 60000)

  it('offers only people, vehicles and things the game has', async () => {
    const misc = vpps['misc.vpp_xbox2'], table = async (n: string) => latin(await misc.read(n)).toLowerCase()
    const items = await table('items_3d.xtbl'), people = await table('character.xtbl'), cars = await table('vehicles.xtbl')
    const lacks = (t: string, ids: string[]) => ids.filter((id) => !t.includes(`<name>${id.toLowerCase()}</name>`))
    expect(lacks(items, [...OBJECTS.map(([id]) => id), ...WEAPONS.map(([, w]) => w), ...START_WEAPONS.map((w) => w.id)])).toEqual([])
    expect(lacks(people, [...FRIENDS, ...BYSTANDERS].map(([id]) => id))).toEqual([])
    expect(lacks(cars, catalogs.vehicles.map(([, v]) => v))).toEqual([])
  }, 60000)

  it("stands on the street at every place of the test mission", async () => {
    const m = proofMission()
    const v = await openVpp(await openAsBlob(join(GAME, 'sr_city_stream.vpp_xbox2')), 'city')
    const chunks: Chunk[] = []
    for (const n of ['sr_chunk01', 'sr_chunk02', 'sr_chunk03', 'sr_chunk04']) { const f = v.list().find((x) => x.toLowerCase() === n + '.bbchunk_xbox2'); if (f) chunks.push(readChunk(await v.read(f))) }
    const spots = [{ what: 'start', spot: m.start! }, ...m.steps.flatMap(stepSpots)]
    const rows = spots.map(({ what, spot: s }) => ({ what, x: s.x, z: s.z, y: s.y, floors: floorsAt(chunks, s.x, s.z).map((f) => [+f.y.toFixed(2), +f.room.toFixed(1)]) }))
    console.log(JSON.stringify(rows))
    for (const r of rows) {
      const floor = pickFloor(floorsAt(chunks, r.x, r.z))
      expect(floor, JSON.stringify(r)).not.toBeNull()
      expect(Math.abs(floor!.y - r.y!), JSON.stringify(r)).toBeLessThan(0.2)
    }
    expect(checkMission(m)).toEqual([])
    const out = process.env.MISSION_OUT
    if (out) for (const [f, data] of Object.entries(missionMod(m))) { mkdirSync(dirname(join(out, f)), { recursive: true }); writeFileSync(join(out, f), data) }
  }, 120000)

  // How often the room check is wrong about places the game's own missions use: every one of them has room. A quarter
  // of them, or all with MISSION_ALL=1.
  it("finds room at the places of the game's own missions, and closed buildings elsewhere", async () => {
    const misc = vpps['misc.vpp_xbox2'], v = await openVpp(await openAsBlob(join(GAME, 'sr_city_stream.vpp_xbox2')), 'city')
    const navs = new Map<string, { x: number; y: number; z: number; yaw: number }>(), used: [string, Body][] = []
    for (const f of misc.list().filter((n) => /^((lc|vk|wr|tss)\d+[a-z]?|mission_start)\.cts$/i.test(n))) {
      const text = latin(await misc.read(f))
      for (const b of text.split(/(?=\$Navpoint:)/).slice(1)) {
        const p = /\$Pos:\s*<\s*(\S+)\s+(\S+)\s+(\S+)\s*>/.exec(b), name = /"([^"]+)"/.exec(b)![1].toLowerCase()
        if (p) navs.set(name, { x: +p[1], y: +p[2], z: +p[3], yaw: +(/\$Orient:\s*\[(\S+?)\]/.exec(b)?.[1] ?? 0) })
        if (/^mission_start\./i.test(f)) used.push([name, 'person'])
      }
      for (const [body, re] of [['person', /\$Human:[\s\S]*?\$Start nav:\s*"([^"]+)"/g], ['vehicle', /\$Vehicle:[\s\S]*?\$Start nav:\s*"([^"]+)"/g]] as const) for (const m of text.matchAll(re)) used.push([m[1].toLowerCase(), body])
    }
    const all = used.filter(([n], i) => navs.has(n) && used.findIndex(([o]) => o === n) === i), some = process.env.MISSION_ALL ? all : all.filter((_, i) => i % 4 === 0)
    // Every piece of the city, with the ground its things cover.
    const city: { ch: Chunk; x0: number; x1: number; z0: number; z1: number }[] = []
    for (const f of v.list().filter((n) => /\.bbchunk_xbox2$/i.test(n) && isCityChunk(n.replace(/\..*$/, '')))) {
      const ch = readChunk(await v.read(f)), b = { ch, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }
      for (const i of ch.instances) {
        const m = ch.meshes[i.mesh], [x, , z] = i.position
        if (!m) continue
        const r = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(m.min[k]), Math.abs(m.max[k])))) * Math.sqrt(3)
        b.x0 = Math.min(b.x0, x - r); b.x1 = Math.max(b.x1, x + r); b.z0 = Math.min(b.z0, z - r); b.z1 = Math.max(b.z1, z + r)
      }
      city.push(b)
    }
    const near = (x: number, z: number) => city.filter((c) => c.x0 < x + SIGHT && c.x1 > x - SIGHT && c.z0 < z + SIGHT && c.z1 > z - SIGHT).map((c) => c.ch)
    const wrong: string[] = []
    for (const [name, body] of some) {
      const n = navs.get(name)!, chunks = near(n.x, n.z), floor = floorsAt(chunks, n.x, n.z).find((f) => Math.abs(f.y - n.y) < 1.5), room = roomAt(chunks, { ...n, y: floor?.y ?? n.y, body })
      if (room !== 'ok') wrong.push(`${name} (${body}): ${room}`)
    }
    // The other side: places under a roof all over the city. Many are bridges, awnings and shops; many are closed.
    let seed = 7, roofed = 0, shells = 0
    const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 1500 && roofed < 60; i++) {
      const x = -1200 + 2400 * next(), z = -1200 + 2400 * next(), chunks = near(x, z), f = pickFloor(floorsAt(chunks, x, z))
      if (!f || f.y < -5.6 || f.room === Infinity) continue
      roofed++
      if (roomAt(chunks, { x, y: f.y, z, yaw: 0, body: 'spot' }) === 'shell') shells++
    }
    console.log(`room: wrong at ${wrong.length} of ${some.length} mission places [${wrong.join('; ')}]; ${shells} of ${roofed} roofed places are closed buildings`)
    expect(some.length).toBeGreaterThan(200)
    expect(wrong.length / some.length).toBeLessThan(0.02)
    expect(shells / roofed).toBeGreaterThan(0.25)
  }, 240000)
})
