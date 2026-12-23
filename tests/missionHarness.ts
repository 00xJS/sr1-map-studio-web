// Runs a generated mission mod without the game: patch.lua on made-up (or real) packfiles in fengari, then the
// patched scripts against the stand-in engine (tests/fixtures/mission-engine.lua).
import { readFileSync } from 'node:fs'
import { lauxlib, lua, lualib, to_jsstring, to_luastring } from 'fengari'
import { strFromU8 } from 'fflate'
import { MOD_FOLDER, missionMod } from '../src/lib/mission/mod'
import { newEnemy, newMission, newStep, spot, STEP_KINDS, type GoStep, type Mission } from '../src/lib/mission/model'

/** Bytes as a string of char codes 0-255, the way Lua sees them. */
export const latin = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return s }
export const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))
const utf16 = (s: string) => { const out = new Uint8Array(2 + s.length * 2); out[0] = 0xff; out[1] = 0xfe; for (let i = 0; i < s.length; i++) { out[2 + 2 * i] = s.charCodeAt(i) & 255; out[3 + 2 * i] = s.charCodeAt(i) >> 8 } return latin(out) }
export const fromUtf16 = (s: string) => new TextDecoder('utf-16le').decode(bytes(s)).replace(/^\ufeff/, '')

export type Packs = Record<string, Record<string, string>>

export function newState(): any {
  const L = lauxlib.luaL_newstate()
  lualib.luaL_openlibs(L)
  return L
}
export function run(L: any, code: string, name = 'chunk') {
  const src = bytes(code)
  if (lauxlib.luaL_loadbuffer(L, src, src.length, to_luastring('=' + name)) !== lua.LUA_OK || lua.lua_pcall(L, 0, 0, 0) !== lua.LUA_OK) throw new Error(to_jsstring(lua.lua_tostring(L, -1)))
}
/** A global expression's value as a string ('nil' for none). */
export function value(L: any, expr: string): string {
  run(L, `__v = tostring(${expr})`)
  lua.lua_getglobal(L, to_luastring('__v'))
  const v = latin(lua.lua_tostring(L, -1))
  lua.lua_pop(L, 1)
  return v
}

/** Places the made-up city names a piece for: two on the street and one indoors. */
export const CITY_PLACES: [string, number, number, string][] = [['here', 0, 0, 'sr_chunk01'], ['there', 500, 0, 'sr_chunk02b'], ['inside', 100, 0, 'sr_chunk01_shop']]

/** Packfiles with just the files a mission touches, laid out as the game's are (none of it is the game's). */
export function fakePacks(slot: string, lines = 40): Packs {
  const cts = ['#Groups', '#Navpoints', '#Items', '#Triggers', '#End'].map((h) => `// -------\r\n${h}\r\n// -------\r\n\r\n${h === '#Navpoints' ? CITY_PLACES.map(([n, x, z, piece]) => `$Navpoint:\t"${n}"\r\n$Type:\t\t"ground"\r\n$Pos:\t\t\t<${x} -4 ${z}>\r\n$Orient:\t\t[0.5]\r\n+Chunk:\t\t"${piece}"\r\n\r\n`).join('') : ''}`).join('')
  const strings = (n: number) => utf16(Array.from({ length: n }, (_, i) => `KEY_${i}=words ${i}\r\n`).join('') + String(n).padStart(14) + '\r\n')
  const shared = () => ({
    'sr_city.lua': 'function sr_city_init()\r\n\tCITY_READY = 1\r\nend\r\nfunction sr_city_main()\r\n\tCITY_MAIN = 1\r\nend',
    'mission_start.cts': cts, 'mission_help.xtbl': '<root>\r\n<Table>\r\n\t<String>\r\n\t\t<Name>OLD</Name>\r\n\t\t</String>\r\n</Table>\r\n</root>', 'US_Strings.txt': strings(lines),
  })
  return {
    'misc.vpp_xbox2': { ...shared(), [slot + '.lua']: '-- leftover', [slot + '.cts']: '// leftover', 'DE_Strings.txt': strings(lines + 3), 'XX_Strings.txt': 'x' },
    'misc2.vpp_xbox2': shared(),
  }
}

/** Runs the mod's patch.lua with this mission in it (or several, unpacked one over the other): the files it writes per packfile, and what it logs. */
export function applyMod(m: Mission | Mission[], packs: Packs, from = 0): ReturnType<typeof applyFiles> {
  return applyFiles(Object.assign({}, ...[m].flat().map((x) => missionMod(x, from))), packs)
}

/** The same for a mod's files as they are. */
export function applyFiles(mod: Record<string, Uint8Array>, packs: Packs): { packs: Packs; log: string[]; written: string[]; failed: string; notes: string | null } {
  const L = newState()
  const out: Packs = Object.fromEntries(Object.entries(packs).map(([k, v]) => [k, { ...v }]))
  const log: string[] = [], written: string[] = []
  const arg = (i: number) => latin(lauxlib.luaL_checklstring(L, i))
  const ini = latin(mod[MOD_FOLDER + '/mod.ini'])
  const fns: Record<string, () => number> = {
    // As the loader's: the words in mod.ini, turned into true or false when that is what the default is.
    setting: () => { lua.lua_pushboolean(L, new RegExp(`^${arg(1)}\\s*=\\s*true\\s*$`, 'm').test(ini)); return 1 },
    log: () => { log.push(arg(1)); return 0 },
    packfile_files: () => { lua.lua_newtable(L); Object.keys(out[arg(1)]).forEach((n, i) => { lua.lua_pushstring(L, bytes(n)); lua.lua_rawseti(L, -2, i + 1) }); return 1 },
    packfile_read: () => { const d = out[arg(1)][arg(2)]; if (d === undefined) lua.lua_pushnil(L); else { const b = bytes(d); lua.lua_pushlstring(L, b, b.length) } return 1 },
    packfile_write: () => { const [p, n] = [arg(1), arg(2)]; if (!(n in out[p])) throw new Error(n + ' is not in ' + p); out[p][n] = arg(3); written.push(p + '/' + n); return 0 },
  }
  lua.lua_newtable(L)
  for (const [k, fn] of Object.entries(fns)) { lua.lua_pushcfunction(L, fn); lua.lua_setfield(L, -2, to_luastring(k)) }
  lua.lua_setglobal(L, to_luastring('wml'))
  // patch.lua reads the missions from its own folder.
  lua.lua_pushcfunction(L, () => {
    const path = arg(1), f = mod[path.replace(/^M:\/mods\//, '')], name = to_luastring('@' + path)
    if (!f) { lua.lua_pushnil(L); lua.lua_pushstring(L, to_luastring(`cannot open ${path}`)); return 2 }
    if (lauxlib.luaL_loadbuffer(L, f, f.length, name) !== lua.LUA_OK) { lua.lua_pushnil(L); lua.lua_insert(L, -2); return 2 }
    if (lua.lua_gettop(L) > 3) { lua.lua_pushvalue(L, 3); lua.lua_setupvalue(L, -2, 1) }
    return 1
  })
  lua.lua_setglobal(L, to_luastring('loadfile'))
  // The one file patch.lua writes itself: which markers it made.
  const at = `M:/mods/${MOD_FOLDER}/missions/markers.log`
  run(L, `
    NOTES = nil
    io = { open = function(path, how)
      if path ~= "${at}" then error("opened " .. path) end
      if how == "r" and not NOTES then return nil, "not there" end
      if how == "w" then NOTES = "" end
      return { write = function(_, ...) NOTES = NOTES .. table.concat({ ... }) end, close = function() end }
    end }
    wml.mod_folder = "M:/mods/${MOD_FOLDER}"`)
  let failed = ''
  try { run(L, latin(mod[MOD_FOLDER + '/patch.lua']), 'patch.lua') } catch (e) { failed = (e as Error).message }
  const notes = value(L, 'NOTES')
  return { packs: out, log, written, failed, notes: notes === 'nil' ? null : notes }
}

/** What a CTS places, as a Lua table for the stand-in engine. */
export function placesLua(cts: string): string {
  const T: Record<string, string[]> = { navs: [], groups: [], triggers: [], people: [], vehicles: [], items: [] }
  const q = JSON.stringify
  for (const b of cts.replace(/\r/g, '').split(/\n\s*\n/)) {
    const get = (k: string) => b.match(new RegExp('^\\' + k + ':\\s*"([^"]*)"', 'm'))?.[1]
    const n = (k: string) => get(k)
    if (/^\$Navpoint/.test(b)) { const p = b.match(/<(\S+) (\S+) (\S+)>/)!; T.navs.push(`[${q(n('$Navpoint'))}] = { x = ${p[1]}, y = ${p[2]}, z = ${p[3]}, piece = ${q(n('+Chunk') ?? '')} ~= "" }`) }
    else if (/^\$Group/.test(b)) T.groups.push(`[${q(n('$Group'))}] = true`)
    else if (/^\$Trigger/.test(b)) T.triggers.push(`[${q(n('$Trigger'))}] = { nav = ${q(n('$Start nav'))}, radius = ${b.match(/\$Sphere radius:\s*(\S+)/)![1]}, press = ${/\+UseActivated/.test(b)} }`)
    else if (/^\$Human/.test(b)) T.people.push(`[${q(n('$Human'))}] = { group = ${q(n('+Group'))} }`)
    else if (/^\$Vehicle/.test(b)) T.vehicles.push(`[${q(n('$Vehicle'))}] = { group = ${q(n('$Group'))} }`)
    else if (/^\$Item/.test(b)) T.items.push(`[${q(n('$Item'))}] = { group = ${q(n('$Group'))} }`)
  }
  return '{ ' + Object.entries(T).map(([k, v]) => `${k} = { ${v.join(', ')} }`).join(', ') + ' }'
}

/** The mission's text by tag: mission_help.xtbl's keys looked up in a string file. */
export function helpText(xtbl: string, strings: string): Record<string, string> {
  const words = Object.fromEntries(fromUtf16(strings).split('\r\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
  return Object.fromEntries([...xtbl.matchAll(/<Text>\s*<Name>([^<]*)<\/Name>\s*<DisplayText>([^<]*)<\/DisplayText>/g)].filter((t) => words[t[2]] !== undefined).map((t) => [t[1], words[t[2]]]))
}

const at = (x: number, z: number) => spot(x, z, -4)
/** One step of every kind, enemies who come in every way, and one of everything that stands around. */
export function everything(): Mission {
  const m = newMission('Everything')
  m.start = at(0, 0)
  m.steps = STEP_KINDS.map((k, i) => newStep(k.kind, at(100 * (i + 1), 0)))
  for (const s of m.steps) if (s.kind === 'fight' || s.kind === 'hold' || s.kind === 'protect') s.enemies = [newEnemy(at(s.kind === 'fight' ? 200 : 600, 5)), { ...newEnemy(at(200, 9)), comes: 'time', at: 5 }, { ...newEnemy(at(260, 9)), comes: 'near', at: 20 }, { ...newEnemy(at(200, 12)), comes: 'wave', at: 2 }, { ...newEnemy(at(200, 15)), spare: true }]
  m.steps.push({ ...newStep('go', at(900, 50)), bring: m.steps.find((s) => s.kind === 'meet')!.id } as GoStep)
  m.extras = [
    { kind: 'item', type: 'first_aid_box', spot: at(1, 1) }, { kind: 'vehicle', type: 'car_2dr_standard02', spot: at(2, 2), since: m.steps[1].id },
    { kind: 'person', type: 'PD_X_M_HighIncome', role: 'bystander', weapon: '', tough: 'normal', vital: true, spot: at(3, 3) },
    { kind: 'person', type: 'TS_A_M_JohnnyGat', role: 'friend', weapon: 'ak47', tough: 'boss', vital: false, spot: at(4, 4), since: m.steps[1].id },
    { kind: 'person', type: 'VK_X_M_Thug1-02', role: 'guard', weapon: 'beretta', tough: 'normal', vital: false, spot: at(5, 5) },
  ]
  return m
}

/** The patched game, as far as a mission sees it: the city's script run, the mission not started yet. */
export class Game {
  L = newState()
  constructor(m: Mission, packs = fakePacks(m.slot), from = 0) {
    const { packs: p, log } = applyMod(m, packs, from)
    if (!log.some((l) => l.startsWith('Mission added'))) throw new Error(log.join('; '))
    const misc = p['misc.vpp_xbox2'], misc2 = p['misc2.vpp_xbox2']
    const { L } = this
    run(L, readFileSync('tests/fixtures/mission-engine.lua', 'utf8'), 'engine')
    const help = Object.entries(helpText(misc['mission_help.xtbl'], misc['US_Strings.txt'])).map(([k, v]) => `[${JSON.stringify(k)}] = ${JSON.stringify(v)}`).join(', ')
    run(L, `W.places = ${placesLua(misc[m.slot + '.cts'])}; W.city = ${placesLua(misc2['mission_start.cts'])}; W.help = { ${help} }; W.missions.tss01 = { complete = true, unlocked = true }`)
    run(L, misc2['sr_city.lua'], 'sr_city.lua')
    run(L, misc[m.slot + '.lua'], m.slot + '.lua')
    run(L, 'W.guard() W.thread("sr_city_init") W.thread("sr_city_main") W.run(1)')
  }
  do(code: string) { run(this.L, code); return this }
  get(expr: string) { return value(this.L, expr) }
  goTo(x: number, z: number) { return this.do(`W.player.x, W.player.z = ${x}, ${z}`) }
  wait(s: number) { return this.do(`W.run(${s})`) }
}

export const textOf = (m: Mission, file: string) => strFromU8(missionMod(m)[`${MOD_FOLDER}/${file}`])
