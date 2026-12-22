// What would stop a mission working, found before it's exported. 'stop' blocks the export; 'look' is worth a look.
// The distances come from how the game's own missions are laid out, not from a tested limit.
import { ENEMY_WEAPONS, gangOf, MAX_GROUP, MAX_STEPS, stepCentre, stepLabel, stepSpots, type Mission, type Spot } from './model'
import { cleanText } from './text'

export interface MissionIssue {
  level: 'stop' | 'look'
  text: string
  /** The step it's about (index), or 'start' or 'mission'. */
  at: number | 'start' | 'mission'
}

const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z)
/** The sea's surface (m): places lower than this are under water. */
const SEA = -5.6

export function checkMission(m: Mission, others: Pick<Mission, 'id' | 'name' | 'slot'>[] = []): MissionIssue[] {
  const out: MissionIssue[] = []
  const stop = (at: MissionIssue['at'], text: string) => out.push({ level: 'stop', at, text })
  const look = (at: MissionIssue['at'], text: string) => out.push({ level: 'look', at, text })
  const words = (at: MissionIssue['at'], what: string, t: string) => {
    if (!cleanText(t)) stop(at, `${what} is empty.`)
    else if (cleanText(t) !== t.normalize('NFC').replace(/\s+/g, ' ').trim()) look(at, `${what} has characters the game can't show; they're changed or left out.`)
    if (cleanText(t).length > 120) look(at, `${what} is long: over 120 letters may not fit the screen.`)
  }
  const place = (at: MissionIssue['at'], what: string, s: Spot) => {
    if (s.y === null) stop(at, `The height of the ${what} isn't known yet. Connect your game files, then place it again.`)
    else if (s.y < SEA) stop(at, `The ${what} is under water.`)
  }

  words('mission', 'The name', m.name)
  if (!m.start) stop('start', 'Place the start: where the mission marker stands in the city.')
  else place('start', 'start', m.start)
  if (!m.steps.length) stop('mission', 'Add at least one step.')
  if (m.steps.length > MAX_STEPS) stop('mission', `At most ${MAX_STEPS} steps.`)
  const same = others.find((o) => o.id !== m.id && o.slot === m.slot)
  if (same) look('mission', `"${same.name}" uses the same slot, so the two can't be turned on together. Pick another slot under Mission settings.`)

  let last: { x: number; z: number } | null = m.start
  const taken = new Set<string>()
  m.steps.forEach((s, i) => {
    words(i, 'The text', s.text)
    for (const p of stepSpots(s)) place(i, p.what, p.spot)
    if (s.kind === 'fight' || s.kind === 'hold') {
      const n = s.enemies.length
      if (s.kind === 'fight' && !n) stop(i, 'The group is empty: place at least one enemy.')
      if (n > MAX_GROUP) stop(i, `${n} enemies at once: at most ${MAX_GROUP}. Split them over two steps.`)
      const kinds = new Set(s.enemies.map((e) => e.char.toLowerCase())).size
      if (kinds > 4) look(i, `${kinds} different characters in one group. The game keeps about 12 models for everyone on the street, so some may appear late.`)
      const c = stepCentre(s)
      if (c && s.enemies.some((e) => far(e.spot, c) > 60)) look(i, 'The group is spread out over more than 60 m. Someone far from the rest may not have appeared when the fight starts.')
      if (c && last && far(c, last) < 8) look(i, 'The enemies appear right on top of the player.')
      for (const e of s.enemies) {
        if (!gangOf(e.char)) { stop(i, `"${e.char}" isn't in one of the three gangs, so it won't fight the player.`); break }
        if (!ENEMY_WEAPONS.includes(e.weapon)) { look(i, `No mission of the game gives an enemy a "${e.weapon}".`); break }
      }
    }
    if (s.kind === 'go') {
      if (s.radius < 1) look(i, 'The place is under a metre across: easy to miss.')
      if (s.bring && !taken.has(s.bring)) stop(i, 'The vehicle to bring has to come from a "Take a vehicle" step before this one.')
      if (s.bring && s.radius < 3) look(i, 'A car needs a bigger place: 4 m or more.')
      const from = last
      if (from && far(s.spot, from) < s.radius) look(i, 'The player is already there when this step starts, so it is done at once.')
    }
    if (s.kind === 'take') {
      taken.add(s.id)
      if (!s.protect && m.steps.slice(i + 1).some((x) => x.kind === 'go' && x.bring === s.id)) stop(i, 'A later step needs this vehicle: turn on "fail if it\'s destroyed", or the mission could get stuck.')
    }
    if (s.kind === 'hold' && s.timeLimit > 0) look(i, 'Its own clock is used: the time limit is ignored.')
    const c = stepCentre(s)
    if (s.kind !== 'hold' && s.timeLimit > 0 && c && last) {
      const need = far(c, last) / 20
      if (need > s.timeLimit) look(i, `${Math.round(far(c, last))} m in ${s.timeLimit} seconds: hard even in a car.`)
    }
    if (c) last = c
  })
  for (const e of m.extras) place('mission', e.kind === 'item' ? 'weapon on the ground' : 'parked vehicle', e.spot)
  return out
}

export const canExport = (issues: MissionIssue[]) => !issues.some((i) => i.level === 'stop')

/** One line per step, for lists: "2. Beat a group: Take them all out." */
export const stepLine = (m: Mission, i: number) => `${i + 1}. ${stepLabel(m.steps[i].kind)}: ${m.steps[i].text}`
