// What would stop a mission working, found before it's exported. 'stop' blocks the export; 'look' is worth a look.
// The distances come from how the game's own missions are laid out, not from a tested limit.
import { atOnce, ENEMY_WEAPONS, gangOf, hasCrew, lastBring, MAX_CROWD, MAX_GROUP, MAX_PARTY, MAX_STEPS, SLOTS, stepCentre, stepLabel, stepSpots, type Mission, type Spot } from './model'
import { rgbOf } from './marker'
import { SEA } from './floors'
import { pinsOf, roomAsk } from './pins'
import type { Room, RoomAsk } from './room'
import { cleanText } from './text'

export interface MissionIssue {
  level: 'stop' | 'look'
  text: string
  /** The step it's about (index), or 'start' or 'mission'. */
  at: number | 'start' | 'mission'
  /** The thing standing around it's about (index). */
  extra?: number
}

const EXTRA = { item: 'object', vehicle: 'parked vehicle', person: 'person' }
const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)

/** `room`: what is known about the room at a place (nothing for one not looked at yet). */
export function checkMission(m: Mission, others: Pick<Mission, 'id' | 'name' | 'slot' | 'marker'>[] = [], room: (a: RoomAsk) => Room | undefined = () => undefined): MissionIssue[] {
  const out: MissionIssue[] = []
  const stop = (at: MissionIssue['at'], text: string) => out.push({ level: 'stop', at, text })
  const look = (at: MissionIssue['at'], text: string) => out.push({ level: 'look', at, text })
  const words = (at: MissionIssue['at'], what: string, t: string) => {
    if (!cleanText(t)) stop(at, `${what} is empty.`)
    else if (cleanText(t) !== t.normalize('NFC').replace(/\s+/g, ' ').trim()) look(at, `${what} has characters the game can't show; they're changed or left out.`)
    if (cleanText(t).length > 120) look(at, `${what} is long: over 120 letters may not fit the screen.`)
  }
  const place = (at: MissionIssue['at'], what: string, s: Spot) => {
    if (s.y === null) stop(at, `The height of the ${what} isn't known yet: it is read from your game files.`)
    else if (s.y < SEA) stop(at, `The ${what} is under water.`)
  }

  words('mission', 'The name', m.name)
  if (!m.start) stop('start', 'Place the start: where the mission marker stands in the city.')
  else place('start', 'start', m.start)
  if (!m.steps.length) stop('mission', 'Add at least one step.')
  if (m.steps.length > MAX_STEPS) stop('mission', `At most ${MAX_STEPS} steps.`)
  const same = others.find((o) => o.id !== m.id && o.slot === m.slot)
  if (same) look('mission', `"${same.name}" uses the same slot, so only one of the two can be in the game. Pick another slot under Mission settings.`)

  if (m.marker) {
    const first = others.find((o) => o.id !== m.id && o.marker && SLOTS.indexOf(o.slot) < SLOTS.indexOf(m.slot))
    if (first) look('mission', `"${first.name}" has its own marker too. The game's map has room for one icon like that, and that mission's slot comes first. With both in the game, this one shows its gang's icon on the map.`)
    if (Math.max(...rgbOf(m.marker.color)) < 90) look('mission', "The marker's color is very dark: its light will hardly show.")
  }

  let last: { x: number; z: number } | null = m.start
  const taken = new Set<string>()
  let party = 0
  m.steps.forEach((s, i) => {
    words(i, 'The text', s.text)
    for (const p of stepSpots(s)) place(i, p.what, p.spot)
    if (hasCrew(s)) {
      const n = atOnce(s), untilBeaten = s.kind === 'fight' || (s.kind === 'protect' && !s.seconds)
      if (s.kind === 'fight' && !s.enemies.length) stop(i, 'The group is empty: place at least one enemy.')
      else if (s.kind === 'protect' && untilBeaten && !s.enemies.length) stop(i, 'Nobody attacks, so it is over at once: place attackers, or give it a time.')
      else if (untilBeaten && s.enemies.every((e) => e.spare)) stop(i, 'Nobody here has to be beaten, so the step is done at once. Let at least one count.')
      if (n > MAX_GROUP) stop(i, `${n} people at once: at most ${MAX_GROUP}. Let some come as a later wave, or split them over two steps.`)
      if (s.enemies.length > MAX_CROWD) stop(i, `${s.enemies.length} enemies in one step: at most ${MAX_CROWD}.`)
      const kinds = new Set(s.enemies.map((e) => e.char.toLowerCase())).size
      if (kinds > 4) look(i, `${kinds} different characters in one group. The game keeps about 12 models for everyone on the street, so some may appear late.`)
      if (!untilBeaten) { const secs = 'seconds' in s ? s.seconds : 0; if (s.enemies.some((e) => e.comes === 'time' && (e.at ?? 0) >= secs)) look(i, 'Someone comes after the clock has run out, so they never appear.') }
      const c = stepCentre(s)
      if (c && s.enemies.some((e) => far(e.spot, c) > 60)) look(i, 'The group is spread out over more than 60 m. Someone far from the rest may not have appeared when the fight starts.')
      if (c && last && s.enemies.some((e) => (e.comes ?? 'start') === 'start') && s.kind !== 'protect' && far(c, last) < 8) look(i, 'The enemies appear right on top of the player.')
      for (const e of s.enemies) {
        if (!gangOf(e.char)) { stop(i, `"${e.char}" isn't in one of the three gangs, so it won't fight the player.`); break }
        if (!ENEMY_WEAPONS.includes(e.weapon)) { look(i, `No mission of the game gives an enemy a "${e.weapon}".`); break }
      }
    }
    if (s.kind === 'go') {
      if (s.radius < 1) look(i, 'The place is under a metre across: easy to miss.')
      const what = m.steps.find((x) => x.id === s.bring)?.kind
      if (s.bring && !taken.has(s.bring)) stop(i, 'The vehicle or person to bring has to come from a "Take a vehicle" or "Bring someone along" step before this one.')
      if (what === 'meet' && lastBring(m, s.bring) === i) party--
      if (what === 'take' && s.radius < 3) look(i, 'A car needs a bigger place: 4 m or more.')
      const from = last
      if (from && far(s.spot, from) < s.radius) look(i, 'The player is already there when this step starts, so it is done at once.')
    }
    if (s.kind === 'take') {
      taken.add(s.id)
      if (!s.protect && m.steps.slice(i + 1).some((x) => x.kind === 'go' && x.bring === s.id)) stop(i, 'A later step needs this vehicle: turn on "fail if it\'s destroyed", or the mission could get stuck.')
    }
    if (s.kind === 'meet') {
      taken.add(s.id)
      if (++party > MAX_PARTY) stop(i, `${party} people following at once: the game allows ${MAX_PARTY}. Bring someone to a place first.`)
      if (lastBring(m, s.id) < 0) look(i, 'They are never brought anywhere: they follow until the mission ends. Add a "Go to a place" step and choose who has to come.')
      if (last && far(s.spot, last) < 5) look(i, 'The player is already next to them when this step starts, so it is done at once.')
    }
    if (s.kind === 'protect' && s.friend.tough === 'normal') look(i, 'Someone with normal strength may die in seconds. Tough or boss gives the player a chance.')
    if ((s.kind === 'hold' || (s.kind === 'protect' && s.seconds > 0)) && s.timeLimit > 0) look(i, 'Its own clock is used: the time limit is ignored.')
    const c = stepCentre(s)
    if (s.kind !== 'hold' && s.timeLimit > 0 && c && last) {
      const need = far(c, last) / 20
      if (need > s.timeLimit) look(i, `${Math.round(far(c, last))} m in ${s.timeLimit} seconds: hard even in a car.`)
    }
    if (c) last = c
  })
  m.extras.forEach((e, extra) => {
    const before = out.length
    place('mission', EXTRA[e.kind], e.spot)
    if (e.kind === 'person' && e.role === 'guard' && !gangOf(e.type)) stop('mission', `A person who attacks has to be from one of the three gangs.`)
    if (e.kind === 'person' && e.vital && e.role === 'guard') look('mission', "Someone attacks the player and mustn't die: that is hard to do.")
    for (const x of out.slice(before)) x.extra = extra
  })
  const crowd = m.extras.filter((e) => e.kind === 'person').length
  if (crowd > MAX_GROUP) look('mission', `${crowd} people standing around. The game keeps about 12 models for everyone on the street, so some may not appear.`)
  for (const p of pinsOf(m)) {
    const a = roomAsk(p), r = a && room(a), t = p.target
    if (!r || r === 'ok') continue
    const what = t.at === 'start' ? 'start' : t.at === 'extra' ? EXTRA[m.extras[t.extra].kind] : stepSpots(m.steps[t.step])[m.steps[t.step].kind === 'protect' ? t.part + 1 : t.part].what
    const who = /^enemy/.test(what) ? what.replace('e', 'E') : `The ${what}`
    out.push({
      level: 'look', at: t.at === 'start' ? 'start' : t.at === 'extra' ? 'mission' : t.step, ...(t.at === 'extra' ? { extra: t.extra } : {}),
      text: r === 'shell' ? `${who} is inside a closed building: there seems to be no way in or out.` : `${who} is too close to something solid, or partly inside it. Move it a little.`,
    })
  }
  return out
}

export const canExport = (issues: MissionIssue[]) => !issues.some((i) => i.level === 'stop')

/** One line per step, for lists: "2. Beat a group: Take them all out." */
export const stepLine = (m: Mission, i: number) => `${i + 1}. ${stepLabel(m.steps[i].kind)}: ${m.steps[i].text}`
