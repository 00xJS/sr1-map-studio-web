// A mission's own marker: its colour and logo, how they're kept and packed, what patch.lua does when it can't make one,
// and the game being handed the right numbers (game-mod/looks.lua). tests/missionMarkerGame.test.ts makes one from a
// real install.
import { readFileSync } from 'node:fs'
import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { checkMission } from '../src/lib/mission/check'
import { encodeChain, encodeDxt, resize } from '../src/lib/mission/dxt'
import { fit, ICON, iconPixels, LOGO, packLogo, readMarker, signPixels, unpackLogo } from '../src/lib/mission/marker'
import { missionLua } from '../src/lib/mission/mod'
import { newMission, newStep, readMission, SLOTS, spot, type Mission } from '../src/lib/mission/model'
import { pinsOf } from '../src/lib/mission/pins'
import { applyMod, fakePacks, newState, run, value } from './missionHarness'

const plain = (rgba: number[], side = LOGO) => { const p = new Uint8Array(side * side * 4); for (let i = 0; i < p.length; i += 4) p.set(rgba, i); return p }
const at = (p: Uint8Array, side: number, x: number, y: number) => [...p.subarray(4 * (y * side + x), 4 * (y * side + x) + 4)]
const mission = (slot = 0, marker: Mission['marker'] = { color: '#20c060' }): Mission => ({ ...newMission('Own'), slot: SLOTS[slot], ...(marker ? { marker } : {}), start: spot(0, 0, -4), steps: [newStep('go', spot(90, 0, -4))] })

describe('the pictures', () => {
  it('keeps a logo as it was, and takes nothing else for one', () => {
    const px = plain([10, 20, 30, 40]), text = packLogo(px)
    expect(unpackLogo(text)).toEqual(px)
    const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u))
    for (const bad of ['', 'x"] os.exit()', 'AAAA', b64(zlibSync(new Uint8Array(100))), b64(zlibSync(new Uint8Array(5e6))), 'A'.repeat(200000)]) expect(unpackLogo(bad)).toBeNull()
  })
  it('puts the colour behind the logo, and only behind it', () => {
    const px = plain([0, 0, 0, 0]); px.set([255, 255, 255, 255], 4 * (64 * LOGO + 64)); px.set([255, 255, 255, 128], 0)
    const s = signPixels({ color: '#200040', logo: packLogo(px) })!
    expect([at(s, LOGO, 5, 5), at(s, LOGO, 64, 64)]).toEqual([[32, 0, 64, 255], [255, 255, 255, 255]])
    expect(at(s, LOGO, 0, 0)[0]).toBeCloseTo(144, -1)
    expect(signPixels({ color: '#200040' })).toBeNull()
    const icon = iconPixels({ color: '#20c060' })
    expect([at(icon, ICON, 0, 0)[3], at(icon, ICON, 24, 24), at(icon, ICON, 10, 24)]).toEqual([0, [255, 255, 255, 255], [32, 192, 96, 255]])
    // Dark on a light colour.
    expect(at(iconPixels({ color: '#ffe000' }), ICON, 24, 24)[0]).toBeLessThan(60)
  })
  it('fits a picture without stretching it, and see-through parts leave no fringe', () => {
    const wide = new Uint8Array(200 * 100 * 4).fill(255), f = fit(wide, 200, 100, 128)
    expect([at(f, 128, 64, 20)[3], at(f, 128, 64, 64)[3], at(f, 128, 0, 64)[3]]).toEqual([0, 255, 255])
    const edge = new Uint8Array([200, 0, 0, 255, 0, 255, 0, 0])
    expect([...resize(edge, 2, 1, 1, 1)]).toEqual([200, 0, 0, 128])
  })
  it('packs blocks as the game keeps them', () => {
    // One colour: both ends the same, high byte first. White is FFFF.
    expect([...encodeDxt(plain([255, 255, 255, 255], 4), 4, 4, 1)]).toEqual([255, 255, 255, 255, 0, 0, 0, 0])
    expect([...encodeDxt(plain([255, 0, 0, 255], 4), 4, 4, 1)].slice(0, 2)).toEqual([0xf8, 0])
    expect([...encodeDxt(plain([255, 0, 0, 136], 4), 4, 4, 3)].slice(0, 8)).toEqual(Array(8).fill(0x88))
    expect(encodeChain(plain([1, 2, 3, 255]), LOGO)).toHaveLength(10920)
  })
})

describe('in the mission', () => {
  it('is read back as written, and nothing odd gets through', () => {
    const m = mission(0, { color: '#20c060', logo: packLogo(plain([9, 9, 9, 255])) })
    expect(readMission(JSON.parse(JSON.stringify(m)))).toEqual(m)
    expect(readMission({ ...m, marker: { color: '#20C060', logo: '"] os.exit() --', more: 1 } }).marker).toEqual({ color: '#20c060' })
    for (const bad of [null, 5, {}, { color: 'red' }, { color: '#12345' }, { color: '#20c060"' }]) expect(readMarker(bad)).toBeUndefined()
    expect('marker' in readMission({ ...m, marker: undefined })).toBe(false)
  })
  it('shows on the start only, and is in the file only when there is one', () => {
    expect(pinsOf(mission()).map((p) => p.own?.color)).toEqual(['#20c060', undefined])
    expect(missionLua(mission())).toMatch(/\nmarker = \{ r = 0\.1255, g = 0\.7529, b = 0\.3765, icon = "[A-Za-z0-9+/=]+" \},\n/)
    expect(missionLua({ ...mission(), marker: undefined })).not.toContain('marker = {')
  })
  it('says who gets the one icon, and that a dark colour hardly shines', () => {
    const texts = (m: Mission, others: Mission[] = []) => checkMission(m, others).map((i) => i.text).join('\n')
    const first = { ...mission(0), name: 'First' }, second = mission(1)
    expect(texts(second, [first])).toMatch(/"First" has its own marker too/)
    expect(texts(first, [second])).toBe('')
    expect(texts(mission(0, { color: '#200010' }))).toMatch(/very dark/)
  })
})

describe('in the game', () => {
  it("keeps the gang's marker when the game files aren't as expected, and says so", () => {
    const m = mission(), packs = { ...fakePacks(m.slot), 'preload_lower.vpp_xbox2': {} }
    // No marker files at all.
    const none = applyMod(m, packs)
    expect([none.failed, none.notes]).toEqual(['', null])
    expect(none.log[0]).toMatch(/^Mission lc07_scene02b has its gang's marker, not its own: .*preload_lower/)
    expect(none.packs['misc.vpp_xbox2']['sr_city.lua']).toContain('"map_start_mission_3ss", "mission_saints")')
    // Files that say something else: nothing is written over them.
    const odd = { ...packs, 'preload_lower.vpp_xbox2': Object.fromEntries(['mission_saints', 'mission_mechanic'].flatMap((n) => [[n + '.effect_xbox2', 'what'], [n + '.peg_xbox2', 'is this']])) }
    const r = applyMod(m, odd)
    expect([r.failed, r.notes, r.packs['preload_lower.vpp_xbox2']]).toEqual(['', null, odd['preload_lower.vpp_xbox2']])
    expect(r.log.join('\n')).toMatch(/isn't where it was[\s\S]*Mission added/)
  })

  it('hands the game the right effect and icon for its own missions, and leaves every other marker alone', () => {
    const L = newState()
    run(L, `
      MEM, NUMBERS = {}, { mission_mechanic = 77, mission_theft = 78 }
      local function put(at, s) for i = 1, #s + 1 do MEM[at + i - 1] = s:byte(i) or 0 end end
      local function get(at) local t = {} while (MEM[at] or 0) ~= 0 do t[#t + 1] = string.char(MEM[at]) at = at + 1 end return table.concat(t) end
      HOOKS = {}
      wml = { mod_folder = "M:", read_u8 = function(a) return MEM[a] or 0 end, write_u8 = function(a, v) MEM[a] = v end, hook = function(a, f) HOOKS[a] = f end }
      function loadfile() return nil, "cannot open" end
      io = { open = function(p) local lines = { "lc07_scene02b mission_mechanic map_other_replaceme", "lc07_scene02a mission_theft -", "vk09_scene03 gone -" } local i = 0
        return p == "M:/missions/markers.log" and { lines = function() return function() i = i + 1 return lines[i] end end, close = function() end } or nil end }
      function marker(name)
        put(5004, name)
        local r, out = { [1] = 100000, [3] = 5000, [4] = 4, [5] = 1, [6] = 44, [7] = 9, [8] = 8, [9] = 1, [10] = 0 }, nil
        HOOKS[0x82213E28]({ r = function(_, n) return r[n] end, set_r = function(_, n, v) r[n] = v end,
          call = function(_, fn) assert(fn == 0x8217ABE8 and r[1] < 100000) r[3] = NUMBERS[get(r[3])] or 0xFFFFFFFF r[4], r[8] = 0, 0 end,
          call_original = function() out = table.concat({ r[1], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10] }, " ") end })
        return out
      end`)
    run(L, `(function() ${readFileSync('game-mod/looks.lua', 'utf8')} end)().install()`, 'looks.lua')
    const as = (icon: number, effect: number) => `100000 5000 4 1 ${icon} ${effect} 8 1 0`
    expect(value(L, 'marker("lc07_scene02b")')).toBe(as(0, 77))
    expect(value(L, 'marker("LC07_scene02a")')).toBe(as(44, 78))
    // The game doesn't know that effect: its gang's marker.
    expect(value(L, 'marker("vk09_scene03")')).toBe(as(44, 9))
    expect(value(L, 'marker("tss01")')).toBe(as(44, 9))
  })
})
