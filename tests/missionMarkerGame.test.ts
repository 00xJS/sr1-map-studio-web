// A mission's own marker on a local game install (npm run test:game): game-mod/marker.lua run on the real packfiles in
// memory, and what it made read back with the readers the 3D view uses. Nothing is written to the install.
import { existsSync, openAsBlob } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { effectParts } from '../src/lib/mission/look'
import { ICON, iconPixels, LOGO, packLogo, rgbOf, signPixels, type OwnMarker } from '../src/lib/mission/marker'
import { LOOKS, newMission, newStep, SLOTS, spot, type Mission } from '../src/lib/mission/model'
import { decodeEntry, parsePeg } from '../src/lib/sr1char/peg'
import { openVpp } from '../src/lib/sr1char/vpp'
import { applyMod, bytes, latin, type Packs } from './missionHarness'
import { GAME_TESTS } from './testMode'

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const WANT: Record<string, RegExp> = {
  'preload_lower.vpp_xbox2': /^(mission_|icon_).*\.(effect|peg)_xbox2$/i, 'pegfiles.vpp_xbox2': /^interface-backend\.peg_xbox2$/i,
  'misc.vpp_xbox2': /^(sr_city\.lua|mission_start\.cts|mission_help\.xtbl|us_strings\.txt|bitmap_sheets\.xtbl|effects\.xtbl|lc07_scene02[ab]\.(lua|cts)|vk09_scene03\.(lua|cts)|tss01\.cts)$/i,
  'misc2.vpp_xbox2': /^(sr_city\.lua|mission_start\.cts|mission_help\.xtbl|us_strings\.txt|effects\.xtbl)$/i,
}
const have = Object.keys(WANT).every((n) => existsSync(join(GAME, n)))

/** A logo with sharp edges, soft edges and see-through parts. */
const logo = () => { const p = new Uint8Array(LOGO * LOGO * 4); for (let y = 0; y < LOGO; y++) for (let x = 0; x < LOGO; x++) { const d = Math.hypot(x - 64, y - 64); if (d < 60) p.set(d < 30 ? [255, 255, 255, 255] : x > y ? [220, 40, 30, 255] : [20, 60 + y, 200, d > 50 ? 128 : 255], 4 * (y * LOGO + x)) } return p }
const mission = (slot: number, look: Mission['look'], marker?: OwnMarker): Mission => ({ ...newMission('M' + slot), slot: SLOTS[slot], look, ...(marker ? { marker } : {}), start: spot(-713, 84, -4), steps: [newStep('go', spot(-700, 84, -4))] })
const off = (a: Uint8Array, b: Uint8Array, seen = (_: number) => true) => { let s = 0, n = 0; for (let i = 0; i < a.length; i += 4) if (seen(i)) { for (let c = 0; c < 3; c++) s += Math.abs(a[i + c] - b[i + c]); n += 3 } return s / Math.max(1, n) }

describe.skipIf(!GAME_TESTS || !have)("a mission's own marker in the real game files", () => {
  const packs: Packs = {}
  beforeAll(async () => {
    for (const [p, want] of Object.entries(WANT)) { const v = await openVpp(await openAsBlob(join(GAME, p)), p); packs[p] = {}; for (const n of v.list()) if (want.test(n)) packs[p][n] = latin(await v.read(n)) }
  }, 120000)
  const file = (r: Packs, name: string) => bytes(r['preload_lower.vpp_xbox2'][name])

  it('makes a sign with the logo, an emblem in the colour, and gives the first one the map icon', () => {
    const a: OwnMarker = { color: '#20c060', logo: packLogo(logo()) }, b: OwnMarker = { color: '#ff8000' }
    const r = applyMod([mission(0, 'tss', a), mission(1, 'vk', b), mission(2, 'wr', { color: '#ff00aa' })], packs)
    expect(r.failed).toBe('')
    expect(r.log.filter((l) => !l.startsWith('Mission added'))).toEqual([])
    expect(r.notes).toBe('lc07_scene02a mission_theft -\nlc07_scene02b mission_mechanic map_other_replaceme\nvk09_scene03 icon_paint -\n')

    // The sign: square, its picture ours under a name of its own, the light in the colour.
    const [sign, light] = effectParts(file(r.packs, 'mission_mechanic.effect_xbox2'))
    expect(sign.mesh.textures[0]).toBe('mapstudio_m01.tga')
    const xs = [...sign.mesh.geometry.pos].filter((_, i) => i % 3 < 2)
    expect([Math.min(...xs), Math.max(...xs)].map((v) => +v.toFixed(3))).toEqual([-0.46, 0.46])
    expect(sign.mesh.bsphere[3]).toBeGreaterThan(Math.hypot(0.46, 0.46))
    const colour = (hex: string) => rgbOf(hex).map((v) => +(v / 255).toFixed(2))
    const has = (c: number[]) => c.slice(0, 3).map((v) => +v.toFixed(2))
    expect(has(light.mesh.materials[0].consts.e3bed9d0)).toEqual(colour(a.color))
    const peg = parsePeg(file(r.packs, 'mission_mechanic.peg_xbox2'))
    expect(peg.entries.map((e) => [e.name, e.width, e.mips])).toEqual([['mapstudio_m01.tga', 128, 6]])
    expect(off(decodeEntry(peg, peg.entries[0])!.rgba, signPixels(a)!)).toBeLessThan(6)

    // Emblems: every part with a colour has ours, and the grey ones stay grey.
    for (const [name, hex, gang] of [['mission_theft', b.color, 'mission_vk'], ['icon_paint', '#ff00aa', 'mission_rollers']]) {
      const now = effectParts(file(r.packs, name + '.effect_xbox2')), was = effectParts(bytes(packs['preload_lower.vpp_xbox2'][gang + '.effect_xbox2']))
      expect(has(now[0].mesh.materials[0].consts.e3bed9d0)).toEqual(colour(hex))
      const parts = now[1].mesh.materials.flatMap((m, i) => { const o = was[1].mesh.materials[i].consts.diffuse_color; return o ? [[Math.max(...o.slice(0, 3)) - Math.min(...o.slice(0, 3)) > 0.1, has(m.consts.diffuse_color), has(o)]] : [] })
      expect(parts.some(([c]) => c)).toBe(true)
      for (const [coloured, c, o] of parts) expect(c).toEqual(coloured ? colour(hex) : o)
    }
    for (const p of ['misc.vpp_xbox2', 'misc2.vpp_xbox2']) {
      const text = r.packs[p]['effects.xtbl'], entry = (n: string) => text.slice(text.indexOf(`<Name>${n}</Name>`), text.indexOf('</Effect>', text.indexOf(`<Name>${n}</Name>`)))
      expect(entry('icon_paint')).toMatch(/<Fade_Distance>100<[\s\S]*<Radius>5</)
      expect(entry('icon_paint')).not.toContain('Level_Instance')
      expect(text.length - packs[p]['effects.xtbl'].length).toBeLessThan(0)
      expect(text.split('<Effect>').length).toBe(packs[p]['effects.xtbl'].split('<Effect>').length)
    }

    // The map's sheet: our icon in the free place, and nothing else changed.
    const name = Object.keys(packs['pegfiles.vpp_xbox2'])[0], sheet = (p: Packs) => { const g = parsePeg(bytes(p['pegfiles.vpp_xbox2'][name])); return decodeEntry(g, g.entries.find((e) => e.name === 'hud_sheet_03.tga')!)! }
    const now = sheet(r.packs), was = sheet(packs), cut = new Uint8Array(ICON * ICON * 4)
    let elsewhere = 0
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const o = 4 * (y * 512 + x)
      if (x >= 336 && x < 384 && y >= 288 && y < 336) cut.set(now.rgba.subarray(o, o + 4), 4 * ((y - 288) * ICON + x - 336))
      else for (let c = 0; c < 4; c++) if (now.rgba[o + c] !== was.rgba[o + c]) elsewhere++
    }
    const icon = iconPixels(a)
    expect(elsewhere).toBe(0)
    expect(off(cut, icon, (i) => icon[i + 3] > 128)).toBeLessThan(12)
    for (let i = 3; i < icon.length; i += 4) expect(Math.abs(cut[i] - icon[i])).toBeLessThan(10)

    // The marker that plays it again looks the same, and nothing of the game's own marker files changed.
    const city = r.packs['misc.vpp_xbox2']['sr_city.lua']
    expect(city).toContain('"map_other_replaceme", "mission_mechanic")')
    expect(city).toContain('"map_start_mission_vk", "mission_theft")')
    for (const n of Object.keys(packs['preload_lower.vpp_xbox2'])) if (!/^(mission_mechanic|mission_theft|icon_paint)\./i.test(n)) expect(r.packs['preload_lower.vpp_xbox2'][n] === packs['preload_lower.vpp_xbox2'][n], n).toBe(true)
  }, 120000)

  it('works with the emblem of every gang', () => {
    for (const l of LOOKS) { const r = applyMod(mission(0, l.id, { color: '#808000' }), packs); expect([l.id, r.failed, r.notes]).toEqual([l.id, '', 'lc07_scene02b mission_mechanic map_other_replaceme\n']) }
  }, 120000)
})
