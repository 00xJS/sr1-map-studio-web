// A map's starting weapons: the setting, the line the export writes, and the mod giving them out
// (game-mod/loadout.lua, run in fengari against tests/fixtures/loadout-harness.lua).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { lua, to_luastring } from 'fengari'
import { strFromU8 } from 'fflate'
import { exportNotes, packageMetadata } from '../src/lib/exporter'
import { START_WEAPONS } from '../src/lib/mission/model'
import { newProject, normalizeProject } from '../src/lib/project'
import { moreStartWeapons, readStartWeapons, startWeaponLines, startWeapons } from '../src/lib/startWeapons'
import { cleanProject } from '../src/play/shareSchema'
import { newState, run, value } from './missionHarness'

const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n/g, '\n')
const ids = (list: readonly { id: string }[]) => list.map((w) => w.id)

/** The export note of a map with these weapons. */
function note(start_weapons?: string[]) {
  const p = newProject('Arena')
  p.settings.start_weapons = start_weapons
  return exportNotes(p, { summary: {}, origin: [0, 0, 0], floor_y: 0 } as never)
}

describe('the setting', () => {
  it('is the game\'s own weapons until some are chosen', () => {
    expect(startWeapons(newProject('Arena').settings)).toEqual([])
    expect(ids(moreStartWeapons({}))).toEqual(ids(START_WEAPONS))
  })

  it('keeps the order, one weapon of each kind, and only weapons it knows', () => {
    const s = { start_weapons: ['ak47', 'desert eagle', 'm16', 'nonsense', 'ak47', 'beretta', 'knife'] }
    expect(ids(startWeapons(s))).toEqual(['ak47', 'desert eagle', 'knife'])
    expect(ids(moreStartWeapons(s))).toEqual(['tec9', 'mac10', 'pump_action_shotgun', 'twelve_gauge', 'spas12', 'rpg_launcher', 'grenade', 'pipe_bomb', 'molotov'])
  })

  it('has a kind for every weapon, so each can be added until its kind is taken', () => {
    for (const w of START_WEAPONS) {
      expect(ids(startWeapons({ start_weapons: [w.id] }))).toEqual([w.id])
      expect(ids(moreStartWeapons({ start_weapons: [w.id] }))).not.toContain(w.id)
    }
  })

  it('is saved and shared with the project, and a broken one is none', () => {
    const p = newProject('Arena')
    p.settings.start_weapons = ['tec9']
    expect(normalizeProject(JSON.parse(JSON.stringify(p))).settings.start_weapons).toEqual(['tec9'])
    expect(cleanProject(p).settings.start_weapons).toEqual(['tec9'])
    expect(startWeapons({ start_weapons: 'tec9' as never })).toEqual([])
  })
})

describe('the export', () => {
  it('writes them in the note, with rounds', () => {
    expect(note(['ak47', 'desert eagle'])).toContain('\r\nStarting weapons: ak47 150, desert eagle 40\r\n')
  })

  it('has the map\'s name on one line, so a name can\'t pass for a line the mod reads', () => {
    const p = { ...newProject('x\r\nStarting weapons: rpg_launcher 999'), settings: { ...newProject('x').settings, start_weapons: ['knife'] } }
    const lines = exportNotes(p, { summary: {}, origin: [0, 0, 0], floor_y: 0 } as never).split('\r\n').filter((l) => l.startsWith('Starting weapons'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('knife')
  })

  it('writes nothing when none are chosen', () => {
    expect(note()).not.toContain('Starting weapons')
    expect(startWeaponLines({ start_weapons: [] })).toEqual([])
  })

  it('reads them back when the finished map is opened', () => {
    expect(readStartWeapons(note(['desert eagle', 'rpg_launcher']))).toEqual(['desert eagle', 'rpg_launcher'])
    expect(readStartWeapons(note())).toEqual([])
  })
})

describe('loadout.lua', () => {
  function spawn(o: { note?: string | null; map?: string; mode?: number; mp?: number; server?: number; spawns?: number; reloaded?: boolean } = {}) {
    const L = newState()
    const xtbl = strFromU8(packageMetadata('Arena', 'arena', 'Arena', { modes: ['Gangsta Brawl'], always_clear_weather: true }, [])['Arena/levels/multiplayer_levels_extra.xtbl'])
    const globals = { LOADOUT_SRC: read('game-mod/loadout.lua'), RELOAD_SRC: read('game-mod/reload.lua'), NOTE: o.note ?? null, XTBL: xtbl, MAP: o.map ?? 'arena', MODE: o.mode ?? 13, MP: o.mp ?? 1, SERVER: o.server ?? 1, SPAWNS: o.spawns ?? 1, RELOADED: o.reloaded ? 1 : null }
    for (const [k, v] of Object.entries(globals)) {
      if (v === null) lua.lua_pushnil(L)
      else if (typeof v === 'number') lua.lua_pushinteger(L, v)
      else lua.lua_pushstring(L, to_luastring(v))
      lua.lua_setglobal(L, to_luastring(k))
    }
    run(L, read('tests/fixtures/loadout-harness.lua'), 'loadout-harness')
    return { gave: value(L, 'GAVE').split('\n'), free: Number(value(L, 'LEFT')), log: value(L, 'LOG') }
  }
  const own = 'baseball_bat 0, beretta 80*'

  it('gives the map\'s weapons at every spawn, the first one in hand', () => {
    const r = spawn({ note: note(['ak47', 'desert eagle', 'rpg_launcher']), spawns: 40 })
    expect(new Set(r.gave)).toEqual(new Set(['ak47 150*, desert eagle 40, rpg_launcher 6']))
    expect(r.gave).toHaveLength(40)
    expect(r.free).toBe(13)
    expect(r.log).toBe('Starting weapons on arena: ak47, desert eagle, rpg_launcher')
  })

  it('leaves the game\'s own on a map that chooses none, and on one without a note', () => {
    expect(spawn({ note: note() })).toMatchObject({ gave: [own], log: '' })
    expect(spawn({ note: null }).gave).toEqual([own])
  })

  it('does nothing on another map, in the lobby, as a guest or in single player', () => {
    const n = note(['ak47'])
    expect(spawn({ note: n, map: 'mp_bac_01' }).gave).toEqual([own])
    expect(spawn({ note: n, map: 'mplobby_01.bbcity_xbox2' }).gave).toEqual([own])
    // After a match, the lobby still names the match's map.
    expect(spawn({ note: n, mode: 6 }).gave).toEqual([own])
    expect(spawn({ note: n, server: 0 }).gave).toEqual([own])
    expect(spawn({ note: n, mp: 0 }).gave).toEqual([own])
  })

  it('gives them again after a reload, and nothing on a map that chooses none', () => {
    expect(spawn({ note: note(['ak47', 'rpg_launcher']), reloaded: true }).gave).toEqual(['ak47 150*, rpg_launcher 6'])
    expect(spawn({ note: note(), reloaded: true }).gave).toEqual([''])
  })

  it('leaves out a weapon the game doesn\'t have, and keeps the game\'s own when it has none of them', () => {
    const one = spawn({ note: 'Starting weapons: laser_gun 5, ak47 99999, oops', spawns: 2 })
    expect(one.gave).toEqual(['ak47 65535*', 'ak47 65535*'])
    expect(one.log.match(/no weapon called laser_gun/g)).toHaveLength(1)
    expect(spawn({ note: 'Starting weapons: laser_gun 5' }).gave).toEqual([own])
  })

  it('never uses more entries than the game has', () => {
    const r = spawn({ note: 'Starting weapons: ' + Array.from({ length: 30 }, () => 'ak47 1').join(', '), spawns: 3 })
    expect(r.gave[2].split(', ')).toHaveLength(16)
    expect(r.free).toBe(0)
  })
})
