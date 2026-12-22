// The mission creator (src/lib/mission): the mod it writes, run without the game. patch.lua runs in a Lua VM on
// packfiles laid out like the game's, and the scripts it puts in play out on a stand-in engine
// (tests/missionHarness.ts). This shows the mission holds together, not that the game accepts it: that takes a test
// in the game (featureStatus.ts, "missions"). tests/missionGame.test.ts repeats the patching on a real install.
import { describe, expect, it } from 'vitest'
import { missionCts } from '../src/lib/mission/cts'
import { canExport, checkMission } from '../src/lib/mission/check'
import { floorsAt, pickFloor } from '../src/lib/mission/floors'
import { missionMod, modFolder } from '../src/lib/mission/mod'
import { SLOTS, freeSlot, newEnemy, newMission, newStep, readMission, spot, type FightStep, type GoStep, type HoldStep, type Mission, type TakeStep, type WreckStep } from '../src/lib/mission/model'
import { missionScript } from '../src/lib/mission/script'
import { cleanText } from '../src/lib/mission/text'
import { Game, applyMod, fakePacks, fromUtf16, helpText, textOf } from './missionHarness'

const at = (x: number, z: number) => spot(x, z, -4)

/** The smallest whole mission: go there, beat two people, get to the finish. */
function small(): Mission {
  const m = newMission('Block Party')
  m.start = at(0, 0)
  const go = newStep('go', at(50, 0)) as GoStep, fight = newStep('fight', at(70, 0)) as FightStep, end = newStep('go', at(0, 40)) as GoStep
  fight.enemies.push(newEnemy(at(72, 4)))
  m.steps = [go, fight, end]
  return m
}
const slot = SLOTS[0]
const begin = (g: Game) => g.do(`mission_start("${slot}")`).wait(1)

describe('the mod', () => {
  it('adds the mission to every file it needs and nothing else', () => {
    const m = small(), before = fakePacks(m.slot)
    const { packs, log, written } = applyMod(m, before)
    expect(log).toEqual([`Mission added as ${slot} (12 files changed)`.replace('12', String(written.length))])
    expect([...new Set(written)].sort()).toEqual(['misc.vpp_xbox2/DE_Strings.txt', 'misc.vpp_xbox2/US_Strings.txt', `misc.vpp_xbox2/${slot}.cts`, `misc.vpp_xbox2/${slot}.lua`, 'misc.vpp_xbox2/mission_help.xtbl', 'misc.vpp_xbox2/mission_start.cts', 'misc.vpp_xbox2/sr_city.lua', 'misc2.vpp_xbox2/US_Strings.txt', 'misc2.vpp_xbox2/mission_help.xtbl', 'misc2.vpp_xbox2/mission_start.cts', 'misc2.vpp_xbox2/sr_city.lua'])
    const a = before['misc2.vpp_xbox2'], b = packs['misc2.vpp_xbox2']
    // What was there stays, in order.
    expect(b['sr_city.lua'].startsWith(a['sr_city.lua'])).toBe(true)
    expect(b['mission_help.xtbl']).toContain('<Name>OLD</Name>')
    expect(b['mission_start.cts'].indexOf(`mission_start_${slot}"`)).toBeGreaterThan(b['mission_start.cts'].indexOf('#Navpoints'))
    expect(b['mission_start.cts'].indexOf('$Trigger:')).toBeGreaterThan(b['mission_start.cts'].indexOf('#Triggers'))
  })

  it("keeps each string file's line count right (the game reads that many lines and stops)", () => {
    const m = small()
    m.steps[1].text = 'Señor Ángel says “hi” – 100% <sure>'
    const { packs } = applyMod(m, fakePacks(m.slot))
    for (const [pack, file] of [['misc.vpp_xbox2', 'US_Strings.txt'], ['misc.vpp_xbox2', 'DE_Strings.txt'], ['misc2.vpp_xbox2', 'US_Strings.txt']]) {
      const lines = fromUtf16(packs[pack][file]).split('\r\n')
      expect(lines.pop()).toBe('')
      const count = lines.pop()!
      expect(count).toHaveLength(14)
      expect(Number(count)).toBe(lines.length)
      expect(lines.every((l) => /^\w+=/.test(l))).toBe(true)
      expect(lines).toContain(`MSN_${slot.toUpperCase()}_STEP2=Señor Ángel says "hi" - 100 sure`)
    }
    expect(helpText(packs['misc.vpp_xbox2']['mission_help.xtbl'], packs['misc.vpp_xbox2']['US_Strings.txt'])[`${slot}_step1`]).toBe('Go to the marked spot.')
  })

  it('leaves the game alone when a file is not as expected, or the slot is taken', () => {
    const m = small(), odd = fakePacks(m.slot)
    odd['misc2.vpp_xbox2']['US_Strings.txt'] = 'no count here'
    const r = applyMod(m, odd)
    expect(r.written).toEqual([])
    expect(r.log.join()).toMatch(/Mission not added: .*US_Strings/)
    const other = { ...small(), name: 'Another' }
    const twice = applyMod(other, applyMod(m, fakePacks(m.slot)).packs)
    expect(twice.written).toEqual([])
    expect(twice.log.join()).toMatch(/already uses/)
  })

  it('two missions in different slots go in together', () => {
    const a = small(), b = { ...small(), slot: SLOTS[2], name: 'Second' }
    const first = fakePacks(a.slot)
    Object.assign(first['misc.vpp_xbox2'], { [b.slot + '.lua']: '-- x', [b.slot + '.cts']: '// x' })
    const both = applyMod(b, applyMod(a, first).packs)
    expect(both.log.join()).toMatch(/Mission added/)
    const city = both.packs['misc2.vpp_xbox2']['sr_city.lua']
    expect(city.match(/mission_add\(/g)).toHaveLength(2)
  })

  it('is only our own work: no file but the four, and plain names', () => {
    const m = { ...small(), name: '../..\\Evil: "party"\n' }
    expect(Object.keys(missionMod(m)).map((k) => k.split('/').pop()).sort()).toEqual(['README.txt', 'mission.sr1mission.json', 'mod.ini', 'patch.lua'])
    expect(modFolder(m)).toBe('Mission - Evil party')
    expect(readMission(JSON.parse(textOf(m, 'mission.sr1mission.json'))).steps).toHaveLength(3)
    expect(textOf(m, 'mod.ini').split('\r\n').filter((l) => l.startsWith('name'))).toEqual(['name = Mission: ../..Evil: "party"'])
  })
})

describe('the places file', () => {
  it('names everything after the mission, which is how the game unloads it', () => {
    const cts = missionCts(small())
    const all = [...cts.matchAll(/^\$(?:Group|Navpoint|Trigger|Human|Vehicle|Item):\s*"([^"]+)"/gm)].map((x) => x[1])
    expect(all.length).toBeGreaterThan(6)
    expect(all.every((n) => n.startsWith(slot))).toBe(true)
    // Every start place exists.
    const navs = new Set([...cts.matchAll(/^\$Navpoint:\s*"([^"]+)"/gm)].map((x) => x[1]))
    for (const x of cts.matchAll(/^\$Start nav:\s*"([^"]+)"/gm)) expect(navs.has(x[1])).toBe(true)
  })
  it("keeps a character's fields in the order the game reads them", () => {
    const m = small();
    (m.steps[1] as FightStep).enemies[0].tough = 'boss'
    const human = missionCts(m).split('$Human:')[1]
    const order = ['$Char type', '$Start nav', '+Hit points', '+Item', '+Team', '+AttackPlayerOnSight', '+DontEffectNotoriety', '+Group'].map((k) => human.indexOf(k))
    expect(order.every((v, i) => v > 0 && (!i || v > order[i - 1]))).toBe(true)
  })
  it('refuses a place without a height', () => {
    const m = small()
    m.steps[0] = newStep('go', spot(5, 5))
    expect(() => missionCts(m)).toThrow(/height/)
  })
})

describe('the script', () => {
  it('uses nothing newer than Lua 5.0', () => {
    const m = small()
    m.steps.push(newStep('hold', at(0, 40)), newStep('take', at(5, 5)), newStep('wreck', at(9, 9)), newStep('pickup', at(1, 1)))
    const code = missionScript(m).replace(/"[^"]*"/g, '""').replace(/--.*/g, '')
    expect(code).not.toMatch(/[#%&|]|\/\/|\bgoto\b|\.\.\.|\bselect\b|\bcontinue\b/)
  })

  it('plays from start to finish', () => {
    const m = small(), g = new Game(m)
    expect(g.get('CITY_READY')).toBe('1')
    expect(g.get(`W.missions.${slot}.unlocked`)).toBe('true')
    begin(g)
    expect(g.get('W.log[1]')).toBe('text Go to the marked spot.')
    expect(g.get(`W.markers["${slot}_$s1"]`)).toBe('place')
    g.goTo(50, 0).wait(2)
    expect(g.get('W.log[2]')).toBe('text Take them all out.')
    expect(g.get(`W.markers["${slot}_$s1"]`)).toBe('nil')
    expect(g.get('W.objective')).toBe('Enemies left: 2')
    g.do(`W.kill("${slot}_$c2_1")`).wait(1)
    expect(g.get('W.objective')).toBe('Enemies left: 1')
    g.do(`W.kill("${slot}_$c2_2")`).wait(1)
    expect(g.get('W.objective')).toBe('')
    expect(g.get('W.result')).toBe('nil')
    g.goTo(0, 40).wait(1)
    expect(g.get('W.result')).toBe('won')
    expect(g.get('W.route')).toBe('nil')
    expect(g.get('next(W.markers) and next(W.markers) ~= "mission_start_' + slot + '_again"')).not.toBe('true')
    expect(g.get('W.police_max')).toBe('nil')
  })

  it("doesn't count people who haven't appeared yet as beaten", () => {
    const g = begin(new Game(small()))
    // The group takes a second to appear; the engine says "dead" for all of them until then.
    g.goTo(50, 0).wait(0.5)
    expect(g.get(`${slot}_done`)).toBe('1')
    g.wait(20)
    expect(g.get(`${slot}_done`)).toBe('1')
    expect(g.get('W.objective')).toBe('Enemies left: 2')
  })

  it('someone who falls out of the world counts, once the player is close; far away they may only be streamed out', () => {
    const g = begin(new Game(small())).goTo(50, 0).wait(3)
    g.goTo(900, 900).do(`W.vanish("${slot}_$c2_1")`).wait(20)
    expect(g.get('W.objective')).toBe('Enemies left: 2')
    g.goTo(70, 0).wait(7)
    expect(g.get('W.objective')).toBe('Enemies left: 1')
  })

  it('fails when the clock runs out, tidies up, and can be tried again', () => {
    const m = small()
    m.steps[0].timeLimit = 30
    const g = begin(new Game(m)).wait(31)
    expect([g.get('W.result'), g.get('W.reason'), g.get('next(W.markers)'), g.get('W.route')]).toEqual(['failed', slot + '_late', 'nil', 'nil'])
    // Trying again: the screen is black and the player far off.
    g.goTo(500, 500).do('W.fade = 1')
    begin(g)
    expect([g.get('W.fade'), g.get('W.player.x'), g.get('W.active')]).toEqual(['0', '0.0', slot])
    g.goTo(50, 0).wait(3)
    expect(g.get('W.objective')).toBe('Enemies left: 2')
    expect(g.get('W.clock')).toBe('nil')
  })

  it('takes a car, loses it, and brings it', () => {
    const m = newMission('Repo')
    m.start = at(0, 0)
    const take = newStep('take', at(10, 0)) as TakeStep, bring = { ...newStep('go', at(200, 0)), radius: 5, bring: take.id } as GoStep
    m.steps = [take, bring]
    const car = `${slot}_$s1`
    const lost = begin(new Game(m)).wait(2).do(`W.wreck("${car}")`).wait(3)
    expect([lost.get('W.result'), lost.get('W.reason')]).toEqual(['failed', slot + '_lost'])
    const g = begin(new Game(m)).wait(2).do(`W.driving = "${car}"`).wait(1)
    expect(g.get(`${slot}_done`)).toBe('1')
    // On foot it doesn't count.
    g.do('W.driving = nil').goTo(200, 0).wait(2)
    expect(g.get('W.result')).toBe('nil')
    g.do(`W.driving = "${car}"`).wait(2)
    expect(g.get('W.result')).toBe('won')
  })

  it('picks up, wrecks, and holds out', () => {
    const m = newMission('Three things')
    m.start = at(0, 0)
    const hold = newStep('hold', at(30, 0)) as HoldStep
    hold.seconds = 20
    m.steps = [newStep('pickup', at(5, 0)), newStep('wreck', at(20, 0)) as WreckStep, hold]
    m.extras = [{ kind: 'item', type: 'ak47', spot: at(1, 1) }, { kind: 'vehicle', type: 'car_2dr_standard02', spot: at(2, 2) }]
    const g = begin(new Game(m)).wait(2)
    g.do(`W.grab("${slot}_$s1")`).wait(3)
    expect(g.get(`${slot}_done`)).toBe('1')
    g.do(`W.wreck("${slot}_$s2")`).wait(1)
    expect(g.get(`${slot}_done`)).toBe('2')
    g.wait(15)
    expect(g.get('W.result')).toBe('nil')
    g.wait(8)
    expect(g.get('W.result')).toBe('won')
    expect(g.get('next(W.deaths)')).toBe('nil')
  })

  it('can be played again from its marker once won', () => {
    const m = small()
    m.steps = [newStep('go', at(50, 0))]
    const g = begin(new Game(m)).goTo(50, 0).wait(3)
    expect(g.get('W.result')).toBe('won')
    const again = `mission_start_${slot}_again`
    expect(g.get(`W.markers["${again}"]`)).toBe('map_start_mission_lc')
    // Standing there isn't enough: it asks for the button.
    g.goTo(0, 0).wait(2)
    expect(g.get('W.active')).toBe('nil')
    g.do('W.pressing = true').wait(0.1).do('W.pressing = false').wait(2)
    expect(g.get('W.active')).toBe(slot)
    expect(g.get(`W.markers["${again}"]`)).toBe('nil')
  })

  it('waits for the first story mission when asked to', () => {
    const g = new Game({ ...small(), opens: 'intro' })
    g.do(`W.missions.tss01.complete = false W.missions.${slot}.unlocked = false`).wait(1)
    expect(g.get(`W.missions.${slot}.unlocked`)).toBe('false')
  })
})

describe('health checks', () => {
  const texts = (m: Mission) => checkMission(m).map((i) => i.text).join('\n')
  it('passes a sound mission', () => { expect(checkMission(small())).toEqual([]) })
  it('stops what cannot work', () => {
    expect(texts(newMission())).toMatch(/Place the start[\s\S]*at least one step/)
    const m = small();
    (m.steps[1] as FightStep).enemies = []
    expect(texts(m)).toMatch(/group is empty/)
    expect(canExport(checkMission(m))).toBe(false)
    const far = small();
    (far.steps[2] as GoStep).bring = 'nobody'
    expect(texts(far)).toMatch(/has to come from/)
    const none = small()
    none.steps[0] = newStep('go', spot(5, 50))
    expect(texts(none)).toMatch(/height/)
    const crowd = small();
    (crowd.steps[1] as FightStep).enemies = Array.from({ length: 13 }, (_, i) => newEnemy(at(70 + i, 0)))
    expect(texts(crowd)).toMatch(/at most 12/)
  })
  it('points out what may go wrong', () => {
    const m = small()
    m.steps[0].timeLimit = 1
    m.steps[2] = newStep('go', at(71, 1))
    expect(canExport(checkMission(m))).toBe(true)
    expect(texts(m)).toMatch(/hard even in a car[\s\S]*already there/)
    expect(checkMission(m, [{ id: 'other', name: 'Mine', slot: m.slot }]).some((i) => /same slot/.test(i.text))).toBe(true)
  })
})

describe('saved missions', () => {
  it('reads back what it wrote, and nothing it does not know', () => {
    const m = small()
    expect(readMission(JSON.parse(JSON.stringify(m)))).toEqual(m)
    const bad = readMission({ ...m, slot: 'lc01', extra: 1, steps: [{ kind: 'boom' }, { ...m.steps[1], enemies: [{ char: 'x"\n+Evil', weapon: 'beretta', tough: 'normal', spot: { x: 1, y: 2, z: 3, yaw: 0 } }] }] } as any)
    expect(bad.slot).toBe(SLOTS[0])
    expect(bad.steps).toHaveLength(1)
    expect((bad.steps[0] as FightStep).enemies[0].char).not.toContain('"')
    expect(() => readMission({})).toThrow(/isn't a Map Studio mission/)
  })
  it('uses names the game can end a mission with, none the start of another', () => {
    for (const s of SLOTS) {
      expect(s).toMatch(/^(tss|lc|vk|wr)/)
      expect(SLOTS.some((o) => o !== s && o.startsWith(s))).toBe(false)
    }
    expect(freeSlot([SLOTS[0]])).toBe(SLOTS[1])
  })
  it('cleans text the game cannot show', () => { expect(cleanText('  “Go” → 50%\n<b>there</b>… ')).toBe('"Go" 50 bthere/b...') })
})

describe('floors', () => {
  it('takes the street under a bridge, not the bridge', () => {
    expect(pickFloor([{ y: -9, room: 3 }, { y: -4, room: 6 }, { y: 4, room: Infinity }])!.y).toBe(-4)
    expect(pickFloor([])).toBeNull()
    expect(floorsAt([], 0, 0)).toEqual([])
  })
})
