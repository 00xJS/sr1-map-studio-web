// The mission's game script (<name>.lua), and the lines added to the city's own script that put it on the map. The
// game runs Lua 5.0, so nothing newer may be used here: no #, no %, no goto. What each step does is how the game's
// own missions do it (which calls, in which order), but all of the text is ours.
//
// Two rules from the engine (report BF):
//  - `is_dead` and `is_vehicle_destroyed` also say yes for someone who isn't there yet or has been streamed out. So
//    the script waits for a group to appear, counts deaths from the game's own calls, and only trusts the question
//    itself when it has said yes for five seconds with the player close by (someone who fell out of the world).
//  - Reading or setting a global nobody declared stops the script, so every one is given a value at the top.
import { names } from './cts'
import { startIcon, type Mission, type Step } from './model'

const s = (v: string) => JSON.stringify(v)
const PLAYER = '"#PLAYER#"'
/** Metres: how close the player must be before a missing person counts as dead, and before the route is taken off. */
const NEAR = 60, ARRIVED = 40
/** How often the script looks at a fight, seconds, and how many looks in a row make someone gone. */
const LOOK = 0.5, LOOKS = 10

const comment = (t: string) => '-- ' + t.replace(/[^\x20-\x7e]/g, '?')

export function missionScript(m: Mission): string {
  const p = m.slot, n = names(p)
  const out: string[] = [comment(`${m.name}. Made with SR1 Map Studio.`), '',
    `${p}_done = 0`, `${p}_left = 0`, `${p}_alive = {}`, `${p}_gone = 0`, '']
  const fn = (name: string, args: string, body: (string | false)[]) => { out.push(`function ${p}_${name}(${args})`, ...body.filter((b): b is string => b !== false).map((b) => '\t' + b), 'end', '') }
  const people = (i: number, st: Extract<Step, { kind: 'fight' | 'hold' }>) => `{ ${st.enemies.map((_, j) => s(n.enemy(i, j))).join(', ')} }`

  // ---- people: bringing a group in, and noticing when they're dead
  fn('fell', 'who', [
    `if (${p}_alive[who] == nil) then`, '\treturn', 'end',
    `${p}_alive[who] = nil`, `${p}_left = ${p}_left - 1`,
    'on_death("", who)', 'remove_marker_npc(who)',
  ])
  fn('gather', 'group, people, count', [
    'mission_waypoint_add(people[1])',
    'group_create(group, true)',
    `${p}_alive = {}`, `${p}_left = count`,
    'for i = 1, count, 1 do',
    `\t${p}_alive[people[i]] = 0`,
    `\ton_death("${p}_fell", people[i])`,
    '\tadd_marker_npc(people[i], MINIMAP_ICON_KILL, INGAME_EFFECT_KILL)',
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

  // ---- failing
  fn('late', '', [`mission_end_failure(${s(p)}, "${p}_late")`])
  fn('lost', '', ['delay(2)', `mission_end_failure(${s(p)}, "${p}_lost")`])

  // ---- the steps: step<i> plays it, clear<i> takes its markers and calls away again (also when the mission is given up)
  m.steps.forEach((st, k) => {
    const i = k + 1, thing = s(n.thing(i)), group = s(n.group(i)), done = `${p}_done = ${i}`
    const wait = (inner: string[] = ['thread_yield()']) => [`while (${p}_done < ${i}) do`, ...inner.map((x) => '\t' + x), 'end']
    const say = [`mission_help_table("${p}_step${i}")`, st.timeLimit > 0 && st.kind !== 'hold' && `hud_timer_set(${Math.round(st.timeLimit * 1000)}, "${p}_late")`]
    const stopClock = (st.timeLimit > 0 || st.kind === 'hold') && 'hud_timer_stop()'
    if (st.kind === 'go') {
      const car = st.bring && m.steps.findIndex((x) => x.id === st.bring && x.kind === 'take')
      fn(`reached${i}`, '', [
        ...(typeof car === 'number' && car >= 0 ? [`if (get_char_in_vehicle(${s(n.thing(car + 1))}, 0) ~= ${PLAYER}) then`, '\treturn', 'end'] : []),
        done,
      ])
      fn(`clear${i}`, '', [`on_trigger("", ${thing})`, `trigger_disable(${thing})`, `remove_marker_trigger(${thing})`, 'mission_waypoint_remove()', stopClock])
      fn(`step${i}`, '', [
        ...say, `on_trigger("${p}_reached${i}", ${thing})`, `trigger_enable(${thing})`,
        `add_marker_trigger(${thing}, MINIMAP_ICON_LOCATION, ${st.radius >= 4 ? 'INGAME_EFFECT_VEHICLE_LOCATION' : 'INGAME_EFFECT_LOCATION'})`,
        `mission_waypoint_add(${thing})`, ...wait(), `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'fight') {
      const c = st.enemies.length
      fn(`clear${i}`, '', [`for i, who in pairs(${people(i, st)}) do`, '\ton_death("", who)', '\tremove_marker_npc(who)', 'end', 'mission_waypoint_remove()', 'objective_text_clear()', stopClock])
      fn(`step${i}`, '', [
        `local people = ${people(i, st)}`, 'local shown = -1', ...say, `${p}_gather(${group}, people, ${c})`,
        `while (${p}_left > 0) do`,
        `\tif (shown ~= ${p}_left) then`, `\t\tshown = ${p}_left`, `\t\tobjective_text("${p}_left", shown)`, '\tend',
        `\tdelay(${LOOK})`, `\t${p}_look(people, ${c})`, 'end', done, `${p}_clear${i}()`,
      ])
    } else if (st.kind === 'hold') {
      const c = st.enemies.length
      fn(`held${i}`, '', [done])
      fn(`clear${i}`, '', [...(c ? [`for i, who in pairs(${people(i, st)}) do`, '\ton_death("", who)', '\tremove_marker_npc(who)', 'end'] : []), 'mission_waypoint_remove()', 'hud_timer_stop()'])
      fn(`step${i}`, '', [
        ...(c ? [`local people = ${people(i, st)}`] : []), ...say,
        `hud_timer_set(${Math.round(st.seconds * 1000)}, "${p}_held${i}")`,
        ...(c ? [`${p}_gather(${group}, people, ${c})`] : []),
        ...wait(c ? [`delay(${LOOK})`, `${p}_look(people, ${c})`] : undefined), `${p}_clear${i}()`,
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
  const groups = m.steps.flatMap((st, k) => (st.kind === 'go' || ((st.kind === 'fight' || st.kind === 'hold') && !st.enemies.length) ? [] : [[st.kind, n.group(k + 1)] as const]))
  fn('cleanup', '', [
    ...m.steps.map((_, k) => `${p}_clear${k + 1}()`),
    ...m.steps.flatMap((st, k) => (st.kind === 'take' ? [`on_vehicle_destroyed("", ${s(n.thing(k + 1))})`] : [])),
    ...groups.map(([kind, g]) => (kind === 'pickup' ? `group_destroy(${s(g)})` : `release_to_world(${s(g)})`)),
    m.extras.length > 0 && `release_to_world(${s(n.extras)})`,
    m.noPolice && 'notoriety_reset("police")',
  ])
  fn('success', '', [])
  fn('start', '', [
    `${p}_done = 0`, `${p}_left = 0`, `${p}_alive = {}`, `${p}_gone = 0`,
    // After "try again" the screen is still black and the player is wherever they failed.
    'if (fade_get_percent() >= 1) then', `\tteleport(${PLAYER}, ${s(n.start)})`, 'end',
    'fade_in(0.5)',
    m.noPolice && 'notoriety_set_max("police", 0)',
    m.extras.length > 0 && `group_create(${s(n.extras)})`,
    ...m.steps.map((_, k) => `${p}_step${k + 1}()`),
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
  // The game's own missions pass "radar_genstarta", which isn't one of its icons: it draws the gang's start icon
  // itself. A marker of ours has to name a real one.
  const icon = s(startIcon(p))
  return [
    '', comment(`SR1 Map Studio mission: ${p}`),
    `function ${p}_unlock()`,
    ...(m.opens === 'intro' ? ['\tif (is_mission_complete("tss01")) then', `\t\tmission_unlock(${s(p)})`, '\tend'] : [`\tmission_unlock(${s(p)})`]),
    'end',
    ...(m.replay ? [
      `function ${p}_again()`, '\tif (not is_mission_active("")) then', `\t\tmission_start(${s(p)})`, '\tend', 'end',
      // The game takes a mission's marker off for good once it's won: this one takes its place.
      `function ${p}_watch()`, '\tlocal on = false', '\twhile (true) do',
      `\t\tlocal want = is_mission_complete(${s(p)}) and not is_mission_active("")`,
      '\t\tif (want and not on) then', '\t\t\ton = true', `\t\t\ttrigger_enable(${s(n.again)})`, `\t\t\tadd_marker_trigger(${s(n.again)}, ${icon}, INGAME_EFFECT_LOCATION)`,
      '\t\telseif (on and not want) then', '\t\t\ton = false', `\t\t\ttrigger_disable(${s(n.again)})`, `\t\t\tremove_marker_trigger(${s(n.again)})`,
      '\t\tend', '\t\tdelay(1)', '\tend', 'end',
    ] : []),
    `${p}_city_init = sr_city_init`,
    'function sr_city_init()', `\t${p}_city_init()`,
    `\tmission_add(${s(p)}, "${p}_unlock", "${p}_cleanup", ${s(n.start)}, "${p}_start", "radar_genstarta", ${m.cash}, ${m.respect}, 0, "${p}_success")`,
    ...(m.replay ? [`\ton_trigger("${p}_again", ${s(n.again)})`] : []),
    'end',
    ...(m.replay ? [`${p}_city_main = sr_city_main`, 'function sr_city_main()', `\t${p}_city_main()`, `\tthread_new("${p}_watch")`, 'end'] : []),
    '',
  ].join('\r\n')
}
