// The mission creator (src/lib/mission): the mod it writes, run without the game. patch.lua runs in a Lua VM on
// packfiles laid out like the game's, and the scripts it puts in play out on a stand-in engine
// (tests/missionHarness.ts). This shows the mission holds together, not that the game accepts it: that takes a test
// in the game (featureStatus.ts, "missions"). tests/missionGame.test.ts repeats the patching on a real install.
import { describe, expect, it } from 'vitest'
import { missionCts } from '../src/lib/mission/cts'
import { canExport, checkMission } from '../src/lib/mission/check'
import { canPut, floorsAt, groundOf, pickFloor } from '../src/lib/mission/floors'
import { MOD_FOLDER, missionMod, plainMod, zipName } from '../src/lib/mission/mod'
import { atOnce, batches, MAX_GROUP, SLOTS, freeSlot, newEnemy, newMission, newStep, readMission, spot, type FightStep, type GoStep, type HoldStep, type MeetStep, type Mission, type ProtectStep, type TakeStep, type WreckStep } from '../src/lib/mission/model'
import { missionScript } from '../src/lib/mission/script'
import { cleanText } from '../src/lib/mission/text'
import { pinsOf, roomAsk } from '../src/lib/mission/pins'
import { Game, applyFiles, applyMod, everything, fakePacks, fromUtf16, helpText, textOf } from './missionHarness'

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
    expect(log).toEqual([`Mission added as ${slot}: ${m.name} (${written.length} files changed)`])
    expect([...new Set(written)].sort()).toEqual(['misc.vpp_xbox2/DE_Strings.txt', 'misc.vpp_xbox2/US_Strings.txt', `misc.vpp_xbox2/${slot}.cts`, `misc.vpp_xbox2/${slot}.lua`, 'misc.vpp_xbox2/mission_help.xtbl', 'misc.vpp_xbox2/mission_start.cts', 'misc.vpp_xbox2/sr_city.lua', 'misc2.vpp_xbox2/US_Strings.txt', 'misc2.vpp_xbox2/mission_help.xtbl', 'misc2.vpp_xbox2/mission_start.cts', 'misc2.vpp_xbox2/sr_city.lua'])
    const a = before['misc2.vpp_xbox2'], b = packs['misc2.vpp_xbox2']
    // What was there stays, in order.
    expect(b['sr_city.lua'].startsWith(a['sr_city.lua'])).toBe(true)
    expect(b['mission_help.xtbl']).toContain('<Name>OLD</Name>')
    expect(b['mission_start.cts'].indexOf(`mission_start_${slot}"`)).toBeGreaterThan(b['mission_start.cts'].indexOf('#Navpoints'))
    expect(b['mission_start.cts'].indexOf('$Trigger:')).toBeGreaterThan(b['mission_start.cts'].indexOf('#Triggers'))
  })

  it('gives every place the piece of the city it is in, or its markers would never come on', () => {
    const m = everything(), { packs } = applyMod(m, fakePacks(m.slot))
    const places = (cts: string) => cts.replace(/\r/g, '').split('\n\n').map((b) => b.trim() + '\n').filter((b) => b.startsWith('$Navpoint:') && b.includes(m.slot))
    const all = [...places(packs['misc.vpp_xbox2'][m.slot + '.cts']), ...places(packs['misc2.vpp_xbox2']['mission_start.cts'])]
    expect(all.length).toBeGreaterThan(20)
    for (const b of all) {
      // The nearest one on the street, even with a place indoors closer by.
      const x = Number(b.match(/<(\S+)/)![1])
      expect(b).toContain(`]\n+Chunk:\t\t"${x < 250 ? 'sr_chunk01' : 'sr_chunk02b'}"\n`)
      expect(b.match(/\+Chunk/g)).toHaveLength(1)
    }
    const bare = fakePacks(m.slot)
    for (const p of Object.values(bare)) p['mission_start.cts'] = p['mission_start.cts'].replace(/\+Chunk[^\r]*\r\n/g, '')
    expect(applyMod(m, bare)).toMatchObject({ written: [], log: [expect.stringMatching(/not added .*pieces of the city/)] })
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
    expect(r.log.join()).toMatch(/Mission not added \(.*\): .*US_Strings/)
    const other = { ...small(), name: 'Another' }
    const twice = applyMod(other, applyMod(m, fakePacks(m.slot)).packs)
    expect(twice.written).toEqual([])
    expect(twice.log).toEqual([expect.stringMatching(/already uses/)])
  })

  it('two missions in different slots go in together', () => {
    const a = small(), b = { ...small(), slot: SLOTS[2], name: 'Second' }
    const first = fakePacks(a.slot)
    Object.assign(first['misc.vpp_xbox2'], { [b.slot + '.lua']: '-- x', [b.slot + '.cts']: '// x' })
    const both = applyMod([a, b], first)
    expect(both.failed).toBe('')
    expect(both.log.filter((l) => l.startsWith('Mission added'))).toHaveLength(2)
    const city = both.packs['misc2.vpp_xbox2']['sr_city.lua']
    expect(city.match(/mission_add\(/g)).toHaveLength(2)
  })

  it('changes nothing without a mission, and one bad mission leaves the others in', () => {
    const a = small(), b = { ...small(), slot: SLOTS[2], name: 'Second' }, packs = fakePacks(a.slot)
    Object.assign(packs['misc.vpp_xbox2'], { [b.slot + '.lua']: '-- x', [b.slot + '.cts']: '// x' })
    const mod = missionMod(b), bad = (text: string) => ({ ...mod, [`${MOD_FOLDER}/missions/${a.slot}.lua`]: new TextEncoder().encode(text) })
    const none = Object.fromEntries(Object.entries(mod).filter(([p]) => !p.includes('/missions/')))
    expect(applyFiles(none, packs)).toMatchObject({ written: [], log: [] })
    const off = { ...mod, [`${MOD_FOLDER}/mod.ini`]: new TextEncoder().encode(textOf(b, 'mod.ini').replace('missions = true', 'missions = false')) }
    expect(applyFiles(off, packs)).toMatchObject({ written: [], log: [] })
    for (const text of ['return {', 'return { name = "x" }', 'wml.packfile_write("misc.vpp_xbox2", "sr_city.lua", "gone")', 'return os.exit()']) {
      const { log, packs: after, failed } = applyFiles(bad(text), packs)
      // It ends in an error, or the loader would skip it next time and its log wouldn't say why.
      expect(failed).toBe("1 mission wasn't added, see above")
      expect(log).toEqual([expect.stringMatching(new RegExp(`^Mission not added \\(${a.slot}\\)`)), expect.stringMatching(/^Mission added as .*Second/)])
      expect(after['misc.vpp_xbox2'][a.slot + '.lua']).toBe('-- leftover')
    }
  })

  it('has the same slots as the mission creator', () => {
    for (const file of ['patch.lua', 'looks.lua']) expect([...textOf(small(), file).match(/local SLOTS = \{([^}]*)\}/)![1].matchAll(/"(\w+)"/g)].map((x) => x[1])).toEqual([...SLOTS])
  })

  it('comes by itself too, for maps: the same mod with no mission in it', () => {
    const whole = missionMod(small()), alone = plainMod()
    expect(Object.keys(alone).sort()).toEqual(Object.keys(whole).filter((f) => !f.includes('/missions/')).sort())
    for (const f of Object.keys(alone)) expect(alone[f]).toEqual(whole[f])
  })

  it('is only our own work: the mod and three files for the mission, and plain names', () => {
    const m = { ...small(), name: '../..\\Evil: "party"\n' }
    expect(Object.keys(missionMod(m)).sort()).toEqual(['README.md', 'loadout.lua', 'looks.lua', 'main.lua', 'marker.lua', `missions/${m.slot}.lua`, `missions/${m.slot}.sr1mission.json`, `missions/${m.slot}.txt`, 'mod.ini', 'patch.lua', 'playtest.lua', 'playtest/README.md', 'reload.lua', 'surfaces.lua'].map((f) => `${MOD_FOLDER}/${f}`).sort())
    expect(zipName(m)).toBe('SR1 Map Studio mod - Evil party')
    expect(readMission(JSON.parse(textOf(m, `missions/${m.slot}.sr1mission.json`))).steps).toHaveLength(3)
    expect(textOf(m, 'mod.ini').split('\r\n').filter((l) => l.startsWith('name'))).toEqual(['name = SR1 Map Studio'])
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
    m.steps = everything().steps
    m.extras = everything().extras
    const code = (missionScript(m) + missionScript(m, 6)).replace(/"[^"]*"/g, '""').replace(/--.*/g, '')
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

  it('brings enemies in with the step, after a time, near the player, and wave after wave; some need not be beaten', () => {
    const m = newMission('Waves')
    m.start = at(0, 0)
    const fight = newStep('fight', at(20, 0)) as FightStep
    fight.enemies = [newEnemy(at(20, 0)), { ...newEnemy(at(22, 0)), comes: 'time', at: 10 }, { ...newEnemy(at(120, 0)), comes: 'near', at: 25 }, { ...newEnemy(at(24, 0)), comes: 'wave', at: 2 }, { ...newEnemy(at(26, 0)), comes: 'wave', at: 3 }, { ...newEnemy(at(28, 0)), spare: true }]
    m.steps = [fight]
    expect(batches(fight).map((b) => [b.comes, b.at, b.who])).toEqual([['start', 0, [0, 5]], ['time', 10, [1]], ['near', 25, [2]], ['wave', 2, [3]], ['wave', 3, [4]]])
    expect(atOnce(fight)).toBe(4)
    const who = (n: number) => `${slot}_$c1_${n}`, there = (g: Game) => [1, 2, 3, 4, 5, 6].map((n) => (g.get(`W.up["${who(n)}"]`) === 'alive' ? n : 0)).filter(Boolean)
    const g = begin(new Game(m)).wait(2)
    expect(there(g)).toEqual([1, 6])
    expect(g.get('W.objective')).toBe('Enemies left: 5')
    expect(g.get(`W.markers["${who(6)}"]`)).toBe('nil')
    g.wait(11)
    expect(there(g)).toEqual([1, 2, 6])
    g.do(`W.kill("${who(1)}") W.kill("${who(2)}")`).wait(5)
    // The spare one still stands, so the next wave waits.
    expect(there(g)).toEqual([6])
    g.do(`W.kill("${who(6)}")`).wait(0.4)
    expect(g.get('W.objective')).toBe('Enemies left: 3')
    g.wait(3)
    expect(there(g)).toEqual([4])
    g.do(`W.kill("${who(4)}")`).wait(3).do(`W.kill("${who(5)}")`).wait(3)
    // Only the one who waits for the player is left: the route leads there.
    expect([g.get('W.objective'), g.get('W.route')]).toEqual(['Enemies left: 1', who(3)])
    g.goTo(100, 0).wait(3).do(`W.kill("${who(3)}")`).wait(2)
    expect(g.get('W.result')).toBe('won')
  })

  it('is over with a spare enemy still standing', () => {
    const m = small()
    ;(m.steps[1] as FightStep).enemies[1].spare = true
    const g = begin(new Game(m)).goTo(50, 0).wait(3)
    expect(g.get('W.objective')).toBe('Enemies left: 1')
    expect(g.do(`W.kill("${slot}_$c2_1")`).wait(1).get(`${slot}_done`)).toBe('2')
  })

  it('protects someone: the attackers wait for the player and go for them, and losing them fails it', () => {
    const m = newMission('Guard')
    m.start = at(0, 0)
    const p = newStep('protect', at(100, 0)) as ProtectStep
    p.enemies = [newEnemy(at(110, 0)), { ...newEnemy(at(112, 0)), comes: 'wave', at: 2 }]
    m.steps = [p]
    const who = `${slot}_$s1`, foe = (n: number) => `${slot}_$c1_${n}`
    const g = begin(new Game(m)).wait(5)
    expect([g.get(`W.up["${who}"]`), g.get(`W.up["${foe(1)}"]`), g.get(`W.markers["${who}"]`)]).toEqual(['alive', 'nil', 'get'])
    g.goTo(90, 0).wait(3)
    expect([g.get(`W.attacks["${foe(1)}"]`), g.get('W.bar')]).toEqual([who, who])
    g.do(`W.kill("${foe(1)}")`).wait(4).do(`W.kill("${foe(2)}")`).wait(1)
    expect([g.get('W.result'), g.get('W.bar')]).toEqual(['won', 'nil'])
    const lost = begin(new Game(m)).wait(5).goTo(90, 0).wait(3).do(`W.kill("${who}")`).wait(3)
    expect([lost.get('W.result'), lost.get('W.reason'), lost.get('W.bar')]).toEqual(['failed', slot + '_died', 'nil'])
    // For a time: the clock starts when the player gets there.
    p.seconds = 20
    const timed = begin(new Game(m)).wait(30)
    expect(timed.get('W.clock')).toBe('nil')
    expect(timed.goTo(90, 0).wait(15).get('W.result')).toBe('nil')
    expect(timed.wait(8).get('W.result')).toBe('won')
  })

  it('keeps the local gang out of a fight, and always lets it back in', () => {
    const street = (g: Game) => ['gangs', 'cops', 'scenes', 'people'].map((k) => g.get(`W.street.${k}`)).join(), all = 'true,true,true,true', off = 'false,false,false,true'
    const m = small(), g = begin(new Game(m))
    expect([street(g), g.get('W.emptied')]).toEqual([all, '0'])
    // The fight is 20 m off: whoever is there goes as well.
    g.goTo(50, 0).wait(3)
    expect([street(g), g.get('W.emptied')]).toEqual([off, '1'])
    g.do(`W.kill("${slot}_$c2_1") W.kill("${slot}_$c2_2")`).wait(1)
    expect([g.get(`${slot}_done`), street(g)]).toEqual(['2', all])
    // Failing or giving up in the middle of it ends in cleanup.
    const lost = begin(new Game(m)).goTo(50, 0).wait(3)
    expect(street(lost)).toBe(off)
    expect(street(lost.do(`mission_end_failure("${slot}", "${slot}_late")`).wait(1))).toBe(all)
    // Police that may come still may.
    expect(street(begin(new Game({ ...m, noPolice: false })).goTo(50, 0).wait(3))).toBe('false,true,false,true')
    // Far from the fight the street the player is on stays as it is.
    const away = small()
    for (const e of (away.steps[1] as FightStep).enemies) e.spot = at(400, 0)
    const far = begin(new Game(away)).goTo(50, 0).wait(3)
    expect([street(far), far.get('W.emptied')]).toEqual([off, '0'])
    for (const kind of ['hold', 'protect'] as const) {
      const s = newStep(kind, at(20, 0)) as HoldStep | ProtectStep
      s.enemies = [newEnemy(at(30, 0))]
      const one = { ...small(), steps: [s] }
      expect([kind, street(begin(new Game(one)).wait(3))]).toEqual([kind, off])
      expect([kind, street(begin(new Game({ ...one, steps: [{ ...s, locals: true }] })).wait(3))]).toEqual([kind, all])
    }
    const locals = { ...m, steps: m.steps.map((s) => (s.kind === 'fight' ? { ...s, locals: true } : s)) }
    expect(missionScript(locals)).not.toMatch(/spawn/)
    expect((readMission(JSON.parse(JSON.stringify(locals))).steps[1] as FightStep).locals).toBe(true)
  })

  it('brings someone along: they follow, must live and must come, and stay where they were brought', () => {
    const m = newMission('Ride')
    m.start = at(0, 0)
    const meet = newStep('meet', at(50, 0)) as MeetStep, go = { ...newStep('go', at(200, 0)), bring: meet.id } as GoStep, home = newStep('go', at(0, 0))
    m.steps = [meet, go, home]
    const who = `${slot}_$s1`
    const g = begin(new Game(m)).wait(3)
    expect(g.get(`W.idle["${who}"]`)).toBe('true')
    g.goTo(48, 0).wait(1)
    expect([g.get('W.party[1]'), g.get(`W.idle["${who}"]`), g.get('W.recruits')]).toEqual([who, 'false', 'false'])
    // The player runs ahead: it doesn't count until they're there too.
    g.do(`W.put("${who}")`).goTo(200, 0).wait(3)
    expect(g.get(`${slot}_done`)).toBe('1')
    g.do(`W.at["${who}"] = nil`).wait(2)
    expect([g.get(`${slot}_done`), g.get('#W.party')]).toEqual(['2', '0'])
    // Delivered: their death no longer matters.
    g.do(`W.kill("${who}")`).wait(3)
    expect(g.get('W.result')).toBe('nil')
    expect(g.goTo(0, 0).wait(2).get('W.result')).toBe('won')
    expect(g.get('W.recruits')).toBe('true')
    const left = begin(new Game(m)).wait(3).goTo(48, 0).wait(1).do(`party_dismiss("${who}")`).wait(2)
    expect([left.get('W.result'), left.get('W.reason')]).toEqual(['failed', slot + '_behind'])
    const dead = begin(new Game(m)).wait(3).goTo(48, 0).wait(1).do(`W.kill("${who}")`).wait(3)
    expect(dead.get('W.reason')).toBe(slot + '_died')
  })

  it('sends the police and waits until they are lost, in a mission that keeps them out otherwise', () => {
    const m = small()
    m.steps = [newStep('lose', at(0, 0)), newStep('go', at(50, 0))]
    const g = begin(new Game(m)).wait(3)
    // Near the top of its star: seen in the game, 2 becomes 1 after six seconds whatever the player does.
    expect([g.get('W.police'), g.get(`${slot}_done`)]).toEqual(['2.9', '0'])
    g.do('W.police = 0.4').wait(1)
    expect([g.get(`${slot}_done`), g.get('W.police_max')]).toEqual(['1', '0'])
  })

  it('puts people, cars and things into the city, some with a later step, and fails if one who has to live dies', () => {
    const m = everything(), g = begin(new Game(m)).wait(3), x = (n: number) => g.get(`W.up["${slot}_$x${n}"]`)
    expect([1, 2, 3, 4, 5].map(x)).toEqual(['alive', 'nil', 'alive', 'nil', 'alive'])
    g.goTo(100, 0).wait(3)
    expect([x(2), x(4)]).toEqual(['alive', 'alive'])
    g.do(`W.kill("${slot}_$x4") W.kill("${slot}_$x5")`).wait(3)
    expect(g.get('W.result')).toBe('nil')
    g.do(`W.kill("${slot}_$x3")`).wait(3)
    expect([g.get('W.result'), g.get('W.reason'), g.get('next(W.markers)')]).toEqual(['failed', slot + '_died', 'nil'])
    const cts = missionCts(m), human = (n: number) => cts.split('$Human:').slice(1).find((b) => b.includes(`"${slot}_$x${n}"`))!
    expect(human(3)).not.toMatch(/Item|Attack|Team/)
    expect(human(4)).toMatch(/\+Hit points:\s+2000[\s\S]*\+Team:\s+"Playas"/)
    expect(human(4)).not.toMatch(/Attack/)
    expect(human(5)).toMatch(/\+AttackPlayerOnSight/)
  })

  it('begins a test at any step, with what the steps before would have left the player', () => {
    const m = newMission('Long')
    m.start = at(0, 0)
    const take = newStep('take', at(10, 0)) as TakeStep, meet = newStep('meet', at(50, 0)) as MeetStep
    m.steps = [take, meet, newStep('go', at(80, 0)), { ...newStep('go', at(200, 0)), bring: take.id } as GoStep, { ...newStep('go', at(300, 0)), bring: meet.id } as GoStep]
    const g = begin(new Game(m, undefined, 3)).wait(3), car = `${slot}_$s1`, who = `${slot}_$s2`
    expect([g.get('W.player.x'), g.get(`${slot}_done`), g.get('W.party[1]'), g.get(`W.up["${car}"]`)]).toEqual(['80.0', '3', who, 'alive'])
    expect(g.get('W.log[1]')).toBe('text Go to the marked spot.')
    g.do(`W.driving = "${car}"`).goTo(200, 0).wait(2).goTo(300, 0).wait(2)
    expect(g.get('W.result')).toBe('won')
    // It says what it is, pays nothing, and carries the whole mission.
    expect(textOf(m, `missions/${m.slot}.lua`)).not.toMatch(/\$from/)
    const mod = missionMod(m, 3), text = (f: string) => new TextDecoder().decode(mod[`${MOD_FOLDER}/missions/${m.slot}${f}`])
    expect(text('.lua')).toMatch(/TEST from step 4: Long/)
    expect(text('.lua')).toMatch(/"radar_genstarta", 0, 0, 0/)
    expect(readMission(JSON.parse(text('.sr1mission.json')))).toEqual(m)
    // Every step of a mission with everything in it can be the first.
    const all = everything()
    for (let i = 0; i < all.steps.length; i++) expect(() => begin(new Game(all, undefined, i)).wait(3)).not.toThrow()
  })

  it('can be played again from its marker once won', () => {
    const m = small()
    m.steps = [newStep('go', at(50, 0))]
    const g = begin(new Game(m)).goTo(50, 0).wait(3)
    expect(g.get('W.result')).toBe('won')
    const again = `mission_start_${slot}_again`
    expect(g.get(`W.markers["${again}"]`)).toBe('map_start_mission_3ss')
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
  it('knows the rules of the new steps', () => {
    const m = everything()
    m.steps.forEach((s, i) => { if (s.kind === 'go' && !s.bring && i) s.spot = at(500, 90) })
    expect(checkMission(m).filter((i) => i.level === 'stop')).toEqual([])
    const p = newStep('protect', at(30, 0)) as ProtectStep, base = { ...small(), steps: [p] }
    expect(texts(base)).toMatch(/Nobody attacks/)
    p.enemies = [{ ...newEnemy(at(40, 0)), spare: true }]
    expect(texts(base)).toMatch(/Nobody here has to be beaten/)
    // Waves make room: twenty over two waves are fine, thirteen at once aren't.
    const f = newStep('fight', at(70, 0)) as FightStep
    f.enemies = Array.from({ length: 20 }, (_, i) => ({ ...newEnemy(at(70 + i, 0)), ...(i > 9 ? { comes: 'wave' as const, at: 2 } : {}) }))
    expect([atOnce(f) <= MAX_GROUP, texts({ ...small(), steps: [f] })]).toEqual([true, ''])
    const four = { ...small(), steps: [1, 2, 3, 4].map((i) => newStep('meet', at(40 * i, 0))) }
    expect(texts(four)).toMatch(/4 people following at once/)
    const guard: Mission = { ...small(), extras: [{ kind: 'person', type: 'PD_X_M_HighIncome', role: 'guard', spot: at(9, 9) }] }
    expect(checkMission(guard)).toMatchObject([{ level: 'stop', extra: 0 }])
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

describe('room at the places', () => {
  it('says which place has no room, of everything that stands somewhere', () => {
    const m = everything(), asks = pinsOf(m).map((p) => roomAsk(p)!)
    expect(asks.map((a) => a.body).filter((b, i, l) => l.indexOf(b) === i).sort()).toEqual(['person', 'spot', 'vehicle'])
    const told = (r: 'ok' | 'wall' | 'shell') => checkMission(m, [], () => r).filter((i) => /solid|closed building/.test(i.text))
    expect(told('ok')).toEqual([])
    expect(told('wall')).toHaveLength(asks.length)
    expect(told('shell').every((i) => i.level === 'look')).toBe(true)
    expect(told('shell')[0]).toEqual({ level: 'look', at: 'start', text: 'The start is inside a closed building: there seems to be no way in or out.' })
    expect(told('wall').filter((i) => i.extra !== undefined).map((i) => i.extra)).toEqual([0, 1, 2, 3, 4])
    // Counted from the person to protect: the first enemy is still enemy 1.
    const p = m.steps.findIndex((s) => s.kind === 'protect')
    expect(told('wall').filter((i) => i.at === p).map((i) => i.text.split(' is ')[0])).toEqual(['The person', ...[1, 2, 3, 4, 5].map((n) => `Enemy ${n}`)])
    expect(checkMission(m, [], (a) => (a.body === 'vehicle' ? 'wall' : undefined)).filter((i) => /solid/.test(i.text))).toHaveLength(asks.filter((a) => a.body === 'vehicle').length)
  })
})

describe('saved missions', () => {
  it('reads back what it wrote, and nothing it does not know', () => {
    const m = small()
    expect(readMission(JSON.parse(JSON.stringify(m)))).toEqual(m)
    const all = everything()
    expect(readMission(JSON.parse(JSON.stringify(all)))).toEqual(all)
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
  it('says where something can be put down', () => {
    expect([{ y: 3, steep: false }, { y: null, steep: false }, { y: null, steep: true }, { y: -9, steep: false }, null].map((h) => [groundOf(h), canPut(groundOf(h))])).toEqual([['ok', true], ['far', true], ['steep', false], ['water', false], ['none', false]])
    expect([canPut('wall'), canPut('shell')]).toEqual([true, true])
  })
  it('takes the street under a bridge, not the bridge', () => {
    expect(pickFloor([{ y: -9, room: 3 }, { y: -4, room: 6 }, { y: 4, room: Infinity }])!.y).toBe(-4)
    expect(pickFloor([])).toBeNull()
    expect(floorsAt([], 0, 0)).toEqual([])
  })
})
