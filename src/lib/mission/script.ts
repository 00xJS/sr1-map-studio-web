// The mission's game script (<name>.lua), and the lines added to the city's own script that put it on the map. The
// game runs Lua 5.0, so nothing newer may be used here: no #, no %, no goto. What each step does is how the game's
// own missions do it (which calls, in which order), but all of the text is ours.
//
// Two rules from the engine (report BF):
//  - `is_dead` and `is_vehicle_destroyed` also say yes for someone who isn't there yet or has been streamed out. So
//    the script waits for a group to appear, counts deaths from the game's own calls, and only trusts the question
//    itself when it has said yes for five seconds with the player close by (someone who fell out of the world).
//  - Reading or setting a global nobody declared stops the script, so every one is given a value at the top.
import { carriedOver, names, sinceStep } from './cts'
import { batches, hasCrew, lastBring, lookOf, START_WEAPONS, type CrewStep, type Mission } from './model'

const s = (v: string) => JSON.stringify(v)
const PLAYER = '"#PLAYER#"'
/** Metres: how close the player must be before a missing person counts as dead, and before the route is taken off. */
const NEAR = 60, ARRIVED = 40
/** Metres: how close the player comes to someone before they join, and before the attack on someone they protect begins. */
const MEET = 5, GUARD = 30
/** Metres: people on the street within this of a fight are sent off when it begins. */
const STREET = 150
/** How often the script looks at a fight, seconds, and how many looks in a row make someone gone. */
const LOOK = 0.5, LOOKS = 10

const comment = (t: string) => '-- ' + t.replace(/[^\x20-\x7e]/g, '?')

/** `from`: the step a test begins at (0: the whole mission). */
export function missionScript(m: Mission, from = 0): string {
  const p = m.slot, n = names(p)
  const out: string[] = [comment(`${m.name}. Made with SR1 Map Studio.`), '']
  const fn = (name: string, args: string, body: (string | false)[]) => { out.push(`function ${p}_${name}(${args})`, ...body.filter((b): b is string => b !== false).map((b) => '\t' + b), 'end', '') }
  const list = (names: string[]) => `{ ${names.map(s).join(', ')} }`
  // done: the last step finished. left: how many still have to be beaten. here: how many enemies are standing.
  // alive: who they are, each with the looks they've seemed dead for. spare: who needn't be beaten. came: which
  // batches have appeared. led: the batch the route leads to. target: whom the enemies are after ("": the player).
  const reset = [`${p}_done = ${from}`, `${p}_left = 0`, `${p}_here = 0`, `${p}_alive = {}`, `${p}_spare = {}`, `${p}_came = {}`, `${p}_led = 0`, `${p}_target = ""`, `${p}_gone = 0`]
  out.push(...reset, '')

  // ---- enemies: bringing some in, and noticing when they're dead
  fn('fell', 'who', [
    `if (${p}_alive[who] == nil) then`, '\treturn', 'end',
    `${p}_alive[who] = nil`, `${p}_here = ${p}_here - 1`,
    `if (${p}_spare[who] == nil) then`, `\t${p}_left = ${p}_left - 1`, 'end',
    'on_death("", who)', 'remove_marker_npc(who)',
  ])
  fn('gather', 'group, people, count', [
    `if (${p}_here < 1) then`, '\tmission_waypoint_add(people[1])', `\t${p}_led = 0`, 'end',
    'group_create(group, true)',
    'for i = 1, count, 1 do',
    '\tlocal who = people[i]',
    `\t${p}_alive[who] = 0`, `\t${p}_here = ${p}_here + 1`,
    `\ton_death("${p}_fell", who)`,
    `\tif (${p}_spare[who] == nil) then`, '\t\tadd_marker_npc(who, MINIMAP_ICON_KILL, INGAME_EFFECT_KILL)', '\tend',
    `\tif (${p}_target ~= "") then`, `\t\tattack_safe(who, ${p}_target)`, '\tend',
    'end',
  ])
  fn('look', 'people, count', [
    'for i = 1, count, 1 do',
    '\tlocal who = people[i]',
    `\tif (${p}_alive[who] ~= nil) then`,
    `\t\tlocal away = get_dist_char_to_nav(${PLAYER}, who)`,
    `\t\tif (away < ${ARRIVED}) then`, '\t\t\tmission_waypoint_remove()', '\t\tend',
    `\t\tif (is_dead(who) and away < ${NEAR}) then`,
    `\t\t\t${p}_alive[who] = ${p}_alive[who] + 1`,
    `\t\t\tif (${p}_alive[who] > ${LOOKS}) then`, `\t\t\t\t${p}_fell(who)`, '\t\t\tend',
    '\t\telse', `\t\t\t${p}_alive[who] = 0`, '\t\tend',
    '\tend', 'end',
  ])
  fn('empty', 'people, count', ['for i = 1, count, 1 do', '\ton_death("", people[i])', '\tremove_marker_npc(people[i])', 'end', `${p}_target = ""`])
  // ---- the street: the gang that lives there would shoot at a rival, or at a friend of the player's, and decide the
  // fight. The game's own missions turn off the gang members it brings in by itself (tss01, vk05), and take everyone
  // off the street when the fight is right there (lc07). Its spawning_off() does nothing.
  const alone = m.steps.some((x) => hasCrew(x) && !x.locals)
  if (alone) {
    fn('street_off', 'place', [
      'ambient_gang_spawn_disable()', m.noPolice && 'ambient_cop_spawn_disable()', 'special_spawns_enable(false)',
      // Whoever is there already goes, and passers-by come back at once, without the gang.
      `if (get_dist_char_to_nav(${PLAYER}, place) < ${STREET}) then`, '\tspawning_peds(false)', '\tspawning_peds(true)', 'end',
    ])
    fn('street_on', '', ['ambient_gang_spawn_enable()', m.noPolice && 'ambient_cop_spawn_enable()', 'special_spawns_enable(true)'])
  }
  const streetOff = (st: CrewStep, place: string | undefined) => !st.locals && place !== undefined && `${p}_street_off(${s(place)})`
  const streetOn = (st: CrewStep) => !st.locals && `${p}_street_on()`

  /**
   * A step's enemies: crew<i>(t) brings in the next batch whose time has come, `t` seconds into the step. One batch a
   * call, so a wave never comes in the same moment as the one before it.
   */
  const crew = (st: CrewStep, i: number) => {
    const all = batches(st), who = (b: { who: number[] }) => b.who.map((j) => n.enemy(i, j)), later = st.kind === 'protect' ? 1 : 0
    const before = (x: number) => all.flatMap((o, y) => (y < x && (o.comes === 'start' || o.comes === 'wave') ? [`${p}_came[${y + 1}] ~= nil`] : []))
    const when = (x: number) => {
      const b = all[x]
      if (b.comes === 'start') return ''
      if (b.comes === 'time') return `t >= ${b.at}`
      if (b.comes === 'near') return `(${who(b).map((w) => `get_dist_char_to_nav(${PLAYER}, ${s(w)}) < ${b.at}`).join(' or ')})`
      return [`${p}_here < 1`, ...before(x)].join(' and ')
    }
    if (all.length) fn(`crew${i}`, 't', all.flatMap((b, x) => {
      const cond = [`${p}_came[${x + 1}] == nil`, when(x)].filter(Boolean).join(' and ')
      return [
        `if (${cond}) then`, `\t${p}_came[${x + 1}] = 1`, `\t${p}_gather(${s(n.group(i, x + later))}, ${list(who(b))}, ${b.who.length})`, '\treturn', 'end',
        // Nobody left standing and these only come when the player does: the route leads there.
        ...(b.comes === 'near' ? [`if (${p}_came[${x + 1}] == nil and ${p}_here < 1 and ${p}_led ~= ${x + 1}) then`, `\t${p}_led = ${x + 1}`, `\tmission_waypoint_add(${s(who(b)[0])})`, 'end'] : []),
      ]
    }))
    const everyone = list(st.enemies.map((_, j) => n.enemy(i, j))), count = st.enemies.length
    return {
      count,
      clear: count > 0 && `${p}_empty(${everyone}, ${count})`,
      begin: [
        `local people = ${everyone}`, 'local t = 0',
        `${p}_alive = {}`, `${p}_here = 0`, `${p}_came = {}`, `${p}_led = 0`, `${p}_left = ${st.enemies.filter((e) => !e.spare).length}`,
        `${p}_spare = { ${st.enemies.flatMap((e, j) => (e.spare ? [`[${s(n.enemy(i, j))}] = 1`] : [])).join(', ')} }`, `${p}_crew${i}(t)`,
      ],
      turn: [`delay(${LOOK})`, `t = t + ${LOOK}`, `${p}_look(people, ${count})`, `${p}_crew${i}(t)`],
    }
  }
  const untilBeaten = (turn: string[]) => [
    'local shown = -1', `while (${p}_left > 0) do`,
    `\tif (shown ~= ${p}_left) then`, `\t\tshown = ${p}_left`, `\t\tobjective_text("${p}_left", shown)`, '\tend',
    ...turn.map((x) => '\t' + x), 'end',
  ]

  // ---- failing
  fn('late', '', [`mission_end_failure(${s(p)}, "${p}_late")`])
  fn('lost', '', ['delay(2)', `mission_end_failure(${s(p)}, "${p}_lost")`])
  fn('died', '', ['delay(2)', `mission_end_failure(${s(p)}, "${p}_died")`])
  fn('behind', '', [`mission_end_failure(${s(p)}, "${p}_behind")`])

  // ---- what stands around, from the start (0) or from a step on
  const around = (k: number) => m.extras.flatMap((e, i) => (sinceStep(m, e) === k ? [{ e, name: n.extra(i) }] : []))
  const vital = (k: number) => around(k).filter(({ e }) => e.kind === 'person' && e.vital)
  const appear = (k: number) => (!around(k).length ? [] : vital(k).length ? [`thread_new("${p}_around${k}")`] : [`group_create(${s(n.extras(k))})`])
  for (let k = 0; k <= m.steps.length; k++) if (vital(k).length) fn(`around${k}`, '', [
    `group_create(${s(n.extras(k))}, true)`,
    ...vital(k).flatMap(({ name }) => [`on_death("${p}_died", ${s(name)})`, `add_marker_npc(${s(name)}, MINIMAP_ICON_PROTECT_ACQUIRE, INGAME_EFFECT_PROTECT_ACQUIRE)`]),
  ])

  // ---- the steps: step<i> plays it, clear<i> takes its markers and calls away again (also when the mission is given up)
  const firstMeet = m.steps.findIndex((x) => x.kind === 'meet')
  m.steps.forEach((st, k) => {
    const i = k + 1, thing = s(n.thing(i)), group = s(n.group(i)), done = `${p}_done = ${i}`
    const wait = (inner: string[] = ['thread_yield()']) => [`while (${p}_done < ${i}) do`, ...inner.map((x) => '\t' + x), 'end']
    const ownClock = st.kind === 'hold' || (st.kind === 'protect' && st.seconds > 0)
    const say = [...appear(i), `mission_help_table("${p}_step${i}")`, st.timeLimit > 0 && !ownClock && `hud_timer_set(${Math.round(st.timeLimit * 1000)}, "${p}_late")`]
    const stopClock = (st.timeLimit > 0 || ownClock) && 'hud_timer_stop()'
    if (st.kind === 'go') {
      const with_ = st.bring ? m.steps.findIndex((x) => x.id === st.bring && (x.kind === 'take' || x.kind === 'meet')) : -1, who = s(n.thing(with_ + 1)), person = with_ >= 0 && m.steps[with_].kind === 'meet'
      fn(`reached${i}`, '', [
        ...(with_ < 0 ? [] : person ? [`if (get_dist_char_to_nav(${who}, ${thing}) > ${st.radius + 10}) then`, '\treturn', 'end'] : [`if (get_char_in_vehicle(${who}, 0) ~= ${PLAYER}) then`, '\treturn', 'end']),
        done,
      ])
      fn(`clear${i}`, '', [`on_trigger("", ${thing})`, `trigger_disable(${thing})`, `remove_marker_trigger(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `on_trigger("${p}_reached${i}", ${thing})`, `trigger_enable(${thing})`,
        `add_marker_trigger(${thing}, MINIMAP_ICON_LOCATION, ${st.radius >= 4 ? 'INGAME_EFFECT_VEHICLE_LOCATION' : 'INGAME_EFFECT_LOCATION'})`,
        `mission_waypoint_add(${thing})`,
        // Someone brought may arrive after the player, and a trigger may only call once: keep looking.
        ...wait(with_ < 0 ? undefined : [`delay(${LOOK})`, `if (get_dist_char_to_nav(${PLAYER}, ${thing}) < ${st.radius}) then`, `\t${p}_reached${i}()`, 'end']), `${p}_clear${i}()`,
        // Brought where they were going: from here on they may stay, or die.
        ...(person && lastBring(m, st.bring) === k ? [`${p}_part${with_ + 1}()`] : []),
      ])
    } else if (st.kind === 'fight') {
      const c = crew(st, i)
      fn(`clear${i}`, '', [c.clear, streetOn(st), 'mission_waypoint_remove()', 'objective_text_clear()', stopClock])
      fn(`step${i}`, '', [...say, ...(c.count ? [streetOff(st, n.enemy(i, 0)), ...c.begin, ...untilBeaten(c.turn)] : []), done, `${p}_clear${i}()`])
    } else if (st.kind === 'hold') {
      const c = crew(st, i)
      fn(`held${i}`, '', [done])
      fn(`clear${i}`, '', [c.clear, streetOn(st), 'mission_waypoint_remove()', 'hud_timer_stop()'])
      fn(`step${i}`, '', [
        ...say, `hud_timer_set(${Math.round(st.seconds * 1000)}, "${p}_held${i}")`, streetOff(st, c.count ? n.enemy(i, 0) : undefined),
        ...(c.count ? c.begin : []), ...wait(c.count ? c.turn : undefined), `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'protect') {
      const c = crew(st, i), timed = st.seconds > 0
      if (timed) fn(`held${i}`, '', [done])
      fn(`clear${i}`, '', [c.clear, streetOn(st), `on_death("", ${thing})`, `remove_marker_npc(${thing})`, 'damage_indicator_off()', 'mission_waypoint_remove()', 'objective_text_clear()', stopClock])
      fn(`step${i}`, '', [
        ...say, streetOff(st, n.thing(i)), `mission_waypoint_add(${thing})`, `group_create(${group}, true)`, `on_death("${p}_died", ${thing})`,
        `add_marker_npc(${thing}, MINIMAP_ICON_PROTECT_ACQUIRE, INGAME_EFFECT_PROTECT_ACQUIRE)`,
        // Nothing happens to them before the player can do something about it.
        `while (get_dist_char_to_nav(${PLAYER}, ${thing}) > ${GUARD}) do`, '\tthread_yield()', 'end',
        'mission_waypoint_remove()', `damage_indicator_on(${thing}, 0, "${p}_health")`,
        timed && `hud_timer_set(${Math.round(st.seconds * 1000)}, "${p}_held${i}")`,
        ...(c.count ? [`${p}_target = ${thing}`, ...c.begin] : []),
        ...(timed ? wait(c.count ? c.turn : undefined) : c.count ? [...untilBeaten(c.turn), done] : [done]), `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'meet') {
      // join: they follow, and have to live. part: they're where they should be, or the mission is over.
      fn(`join${i}`, '', [
        `set_ignore_ai_flag(${thing}, false)`,
        // Room for them, once: later friends must not push out the first.
        ...(k === firstMeet ? ['party_dismiss_all()', 'party_set_recruitable(false)'] : []),
        `party_add(${thing})`, `on_death("${p}_died", ${thing})`, `on_dismiss("${p}_behind", ${thing})`,
      ])
      fn(`part${i}`, '', [`on_death("", ${thing})`, `on_dismiss("", ${thing})`, `party_dismiss(${thing})`])
      fn(`clear${i}`, '', [`remove_marker_npc(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `mission_waypoint_add(${thing})`, `group_create(${group}, true)`, `set_ignore_ai_flag(${thing}, true)`, `on_death("${p}_died", ${thing})`,
        `add_marker_npc(${thing}, MINIMAP_ICON_PROTECT_ACQUIRE, INGAME_EFFECT_PROTECT_ACQUIRE)`,
        `while (get_dist_char_to_nav(${PLAYER}, ${thing}) > ${MEET}) do`, '\tthread_yield()', 'end',
        `${p}_join${i}()`, done, `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'lose') {
      fn(`clear${i}`, '', [m.noPolice && 'notoriety_set_max("police", 0)', stopClock])
      fn(`step${i}`, '', [
        // Near the top of its star: at the bottom of it the game takes it off again after six seconds, wherever the player is.
        ...say, m.noPolice && 'notoriety_set_max("police", 5)', `notoriety_set("police", ${st.stars < 5 ? st.stars + 0.9 : 5})`, 'delay(1)',
        'while (notoriety_get("police") >= 1) do', `\tdelay(${LOOK})`, 'end', done, `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'pickup') {
      fn(`got${i}`, '', [done])
      fn(`clear${i}`, '', [`on_pickup("", ${thing})`, `remove_marker_navpoint(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `group_create(${group}, true)`, `on_pickup("${p}_got${i}", ${thing})`,
        `add_marker_navpoint(${thing}, MINIMAP_ICON_PROTECT_ACQUIRE, INGAME_EFFECT_PROTECT_ACQUIRE)`, `mission_waypoint_add(${thing})`,
        ...wait(), `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'take') {
      fn(`clear${i}`, '', [`remove_marker_vehicle(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `mission_waypoint_add(${thing})`, `group_create(${group}, true)`, `on_vehicle_destroyed("${p}_lost", ${thing})`,
        `add_marker_vehicle(${thing}, MINIMAP_ICON_PROTECT_ACQUIRE, INGAME_EFFECT_VEHICLE_PROTECT_ACQUIRE)`,
        `while (get_char_in_vehicle(${thing}, 0) ~= ${PLAYER}) do`, '\tthread_yield()', 'end', done,
        !st.protect && `on_vehicle_destroyed("", ${thing})`, `${p}_clear${i}()`,
      ])
    } else {
      fn(`wrecked${i}`, '', [done])
      fn(`clear${i}`, '', [`on_vehicle_destroyed("", ${thing})`, `remove_marker_vehicle(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `mission_waypoint_add(${thing})`, `group_create(${group}, true)`, `${p}_gone = 0`,
        `on_vehicle_destroyed("${p}_wrecked${i}", ${thing})`,
        `add_marker_vehicle(${thing}, MINIMAP_ICON_KILL, INGAME_EFFECT_VEHICLE_KILL)`,
        ...wait([
          `delay(${LOOK})`,
          `if (is_vehicle_destroyed(${thing}) and get_dist_char_to_nav(${PLAYER}, ${thing}) < ${NEAR}) then`,
          `\t${p}_gone = ${p}_gone + 1`, `\tif (${p}_gone > ${LOOKS}) then`, `\t\t${p}_done = ${i}`, '\tend',
          'else', `\t${p}_gone = 0`, 'end',
        ]), `${p}_clear${i}()`,
      ])
    }
  })

  // ---- start, success, and tidying up (the game calls cleanup after a win, a failure and a cancel)
  const release = (g: string) => `release_to_world(${s(g)})`
  const kinds = [...new Set([0, ...m.steps.map((_, k) => k + 1)])].filter((k) => around(k).length)
  fn('cleanup', '', [
    ...m.steps.map((_, k) => `${p}_clear${k + 1}()`),
    ...m.steps.flatMap((st, k) => (st.kind === 'take' ? [`on_vehicle_destroyed("", ${s(n.thing(k + 1))})`] : st.kind === 'meet' ? [`${p}_part${k + 1}()`] : [])),
    firstMeet >= 0 && 'party_set_recruitable(true)',
    ...kinds.flatMap((k) => vital(k).flatMap(({ name }) => [`on_death("", ${s(name)})`, `remove_marker_npc(${s(name)})`])),
    ...m.steps.flatMap((st, k) => {
      const i = k + 1
      if (st.kind === 'go' || st.kind === 'lose') return []
      if (st.kind === 'pickup') return [`group_destroy(${s(n.group(i))})`]
      if (hasCrew(st)) return [...(st.kind === 'protect' ? [release(n.group(i))] : []), ...batches(st).map((_, x) => release(n.group(i, st.kind === 'protect' ? x + 1 : x)))]
      return [release(n.group(i))]
    }),
    ...kinds.map((k) => release(n.extras(k))),
    m.noPolice && 'notoriety_reset("police")',
  ])
  fn('success', '', [])
  fn('start', '', [
    ...reset,
    ...(from
      ? [`teleport(${PLAYER}, ${s(n.from)})`]
      // After "try again" the screen is still black and the player is wherever they failed.
      : ['if (fade_get_percent() >= 1) then', `\tteleport(${PLAYER}, ${s(n.start)})`, 'end']),
    'fade_in(0.5)',
    ...m.weapons.flatMap((id) => { const w = START_WEAPONS.find((x) => x.id === id); return w ? [`inv_item_add(${s(w.id)}, ${w.rounds})`] : [] }),
    ...(m.weapons[0] ? ['if (not is_player_in_vehicle()) then', `\tinv_item_equip(${s(m.weapons[0])})`, 'end'] : []),
    m.noPolice && 'notoriety_set_max("police", 0)',
    ...Array.from({ length: from + 1 }, (_, k) => appear(k)).flat(),
    // A test: what the skipped steps would have left the player with.
    ...carriedOver(m, from).flatMap((k) => {
      const t = s(n.thing(k + 1))
      return [`group_create(${s(n.group(k + 1))}, true)`, m.steps[k].kind === 'take' ? `on_vehicle_destroyed("${p}_lost", ${t})` : `${p}_join${k + 1}()`]
    }),
    ...m.steps.slice(from).map((_, k) => `${p}_step${from + k + 1}()`),
    `mission_end_success(${s(p)})`,
  ])
  return out.join('\n').replace(/\n/g, '\r\n')
}

/**
 * Added to the end of the city's script (sr_city.lua), which runs once when the city loads. It wraps the city's two
 * entry functions rather than editing them, so several missions can each add their own.
 */
export function cityScript(m: Mission): string {
  const p = m.slot, n = names(p)
  // When a mission ends, the game stops every script thread whose name begins with the mission's. What has to go on
  // running in the city needs another name.
  const own = `city_${p}`
  // The game's own missions pass "radar_genstarta", which isn't one of its icons: it draws the gang's start icon
  // itself. A marker of ours has to name a real one, and looks the same as the first time.
  const look = lookOf(m)
  return [
    '', comment(`SR1 Map Studio mission: ${p}`),
    `function ${p}_unlock()`,
    ...(m.opens === 'intro' ? ['\tif (is_mission_complete("tss01")) then', `\t\tmission_unlock(${s(p)})`, '\tend'] : [`\tmission_unlock(${s(p)})`]),
    'end',
    ...(m.replay ? [
      `function ${own}_again()`, '\tif (not is_mission_active("")) then', `\t\tmission_start(${s(p)})`, '\tend', 'end',
      // The game takes a mission's marker off for good once it's won: this one takes its place.
      `function ${own}_watch()`, '\tlocal on = false', '\twhile (true) do',
      `\t\tlocal want = is_mission_complete(${s(p)}) and not is_mission_active("")`,
      '\t\tif (want and not on) then', '\t\t\ton = true', `\t\t\ttrigger_enable(${s(n.again)})`, `\t\t\tadd_marker_trigger(${s(n.again)}, ${s(look.icon)}, ${s(look.effect)})`,
      '\t\telseif (on and not want) then', '\t\t\ton = false', `\t\t\ttrigger_disable(${s(n.again)})`, `\t\t\tremove_marker_trigger(${s(n.again)})`,
      '\t\tend', '\t\tdelay(1)', '\tend', 'end',
    ] : []),
    `${p}_city_init = sr_city_init`,
    'function sr_city_init()', `\t${p}_city_init()`,
    `\tmission_add(${s(p)}, "${p}_unlock", "${p}_cleanup", ${s(n.start)}, "${p}_start", "radar_genstarta", ${m.cash}, ${m.respect}, 0, "${p}_success")`,
    ...(m.replay ? [`\ton_trigger("${own}_again", ${s(n.again)})`] : []),
    'end',
    ...(m.replay ? [`${p}_city_main = sr_city_main`, 'function sr_city_main()', `\t${p}_city_main()`, `\tthread_new("${own}_watch")`, 'end'] : []),
    '',
  ].join('\r\n')
}
