// A mission's gang look: what the mod answers when the game asks which gang a mission is from (game-mod/looks.lua), and
// what a mission saved before there was a choice gets. And the list of saved missions keeping what it can't read.
import { readFileSync } from 'node:fs'
import { beforeEach, expect, it, vi } from 'vitest'
import { Game, newState, run, value } from './missionHarness'
import { LOOKS, newMission, newStep, readMission, SLOTS } from '../src/lib/mission/model'
import { missionLua } from '../src/lib/mission/mod'

const meta = new Map<string, unknown>()
vi.mock('../src/lib/db', () => ({ db: { getMeta: async (k: string) => meta.get(k), updateMeta: async (k: string, f: (now: unknown, binned: boolean) => unknown) => { meta.set(k, structuredClone(f(meta.get(k), false))) } } }))
const { listMissions, saveMission } = await import('../src/lib/mission/store')
beforeEach(() => meta.clear())

/** The mod's answers with these missions in it: the gang by name, or 'game' where the game answers itself. */
function answers(missions: Record<string, string>, names: string[]): string[] {
  const L = newState()
  run(L, `
    FILES = { ${Object.entries(missions).map(([slot, look]) => `["M:/missions/${slot}.lua"] = function() return { look = "${look}" } end`).join(', ')} }
    function loadfile(p) return FILES[p], FILES[p] and nil or "cannot open" end
    MEM = {}
    io = { open = function() end }
    wml = { mod_folder = "M:", read_u8 = function(a) return MEM[a] or 0 end, hook = function(a, f) HOOK_AT, HOOK = a, f end }
    function gang(name)
      if not HOOK then return "game" end
      for i = 1, #name + 1 do MEM[100 + i - 1] = name:byte(i) or 0 end
      local out
      HOOK({ r = function(_, n) return n == 3 and 100 or 0 end, set_r = function(_, n, v) out = n == 3 and tostring(v) end, call_original = function() out = "game" end })
      return out
    end`)
  run(L, `LOOKS = (function() ${readFileSync('game-mod/looks.lua', 'utf8')} end)() LOOKS.install()`, 'looks.lua')
  return names.map((n) => value(L, `gang("${n}")`))
}

it('gives each mission the gang chosen for it, and leaves the rest to the game', () => {
  expect(answers({ [SLOTS[0]]: 'tss', [SLOTS[2]]: 'wr' }, [SLOTS[0], SLOTS[0].toUpperCase(), SLOTS[2], SLOTS[1], 'lc07', 'vk01'])).toEqual(['0', '0', '3', 'game', 'game', 'game'])
  // Nothing to answer: the slot's own look, no mission, or one from before there was a choice.
  expect(answers({ [SLOTS[0]]: 'lc', [SLOTS[2]]: 'vk' }, [SLOTS[0]])).toEqual(['game'])
  expect(answers({}, [SLOTS[0]])).toEqual(['game'])
  expect(answers({ [SLOTS[0]]: 'nonsense' }, [SLOTS[0]])).toEqual(['game'])
})

it('writes the look, and gives an older mission the one it had', () => {
  const m = newMission('A')
  m.start = { x: 0, y: 0, z: 0, yaw: 0 }
  expect(m.look).toBe('tss')
  for (const l of LOOKS) expect(missionLua({ ...m, look: l.id })).toContain(`\nlook = "${l.id}",\n`)
  const { look: _, ...old } = m
  expect(readMission({ ...old, slot: SLOTS[0] }).look).toBe('lc')
  expect(readMission({ ...old, slot: SLOTS[2] }).look).toBe('vk')
  expect(readMission({ ...m, look: '"]] os.exit()' }).look).toBe('lc')
})

it('hands the player its starting weapons, the first one in hand', () => {
  const m = { ...newMission('Armed'), start: { x: 0, y: 0, z: 0, yaw: 0 }, steps: [newStep('go', { x: 90, y: 0, z: 0, yaw: 0 })], opens: 'now' as const, weapons: ['ak47', 'grenade'] }
  const g = new Game(m).do(`mission_start("${m.slot}")`).wait(1)
  expect([g.get('W.guns.ak47'), g.get('W.guns.grenade'), g.get('W.hand')]).toEqual(['150', '6', 'ak47'])
  expect(new Game({ ...m, weapons: [] }).do(`mission_start("${m.slot}")`).wait(1).get('W.hand')).toBe('nil')
  // From a file someone sent: only what's on the list, one of each kind.
  expect(readMission({ ...m, weapons: ['ak47', 'ak47', '") os.exit()', 5, 'm16', 'knife', 'tec9', 'glock'] }).weapons).toEqual(['ak47', 'knife', 'tec9', 'glock'])
})

it("keeps a saved mission it can't read", async () => {
  const newer = { format: 'sr1-mission-v9', id: 'x', name: 'From a newer version' }, a = newMission('A')
  meta.set('missions', [newer])
  await saveMission(a)
  expect((await listMissions()).map((m) => m.name)).toEqual(['A'])
  await saveMission({ ...a, name: 'B' })
  expect((await listMissions()).map((m) => m.name)).toEqual(['B'])
  expect(meta.get('missions')).toContainEqual(newer)
})
