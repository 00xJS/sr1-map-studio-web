// The mission's placed things (<name>.cts): where everything stands, in the format the game's own missions use. The
// map exporter's CTS writer (studio-py/sr1_cts.py) adds spawns and pickups to a multiplayer map's file; a mission
// needs what it doesn't write (groups that appear when a script asks, teams, weapons, names scripts can use), and
// needs no Python, so this is its own writer.
//
// Fields are read in a fixed order and an out-of-place one is skipped, so the order here is the retail files'.
// Every name begins with the mission's: that is how the game finds what to unload when it ends.
import { batches, HIT_POINTS, gangOf, hasCrew, lastBring, placeBefore, type Enemy, type Extra, type Friend, type Mission, type Spot } from './model'

/** The sections of a retail CTS, in order. */
const SECTIONS = ['#Groups', '#Navpoints', '#Cameras', '#Items', '#Triggers', '#Vehicles', '#Respawns', '#Humans', '#Spawn NPC Regions', '#Racing', '#Strongholds', '#Special Spawns', '#Parking', '#Ambients', '#Negative Regions', '#DSP Regions', '#Audio Cluders', '#Nodes', '#Movers', '#Interiors', '#End']

const q = (s: string) => {
  if (!s || /["\r\n\0]/.test(s)) throw new Error('A name in the mission has characters the game cannot read: ' + JSON.stringify(s))
  return `"${s}"`
}
const f = (n: number) => { if (!Number.isFinite(n)) throw new Error('A place in the mission has no position'); return n.toFixed(6) }

export function navpoint(name: string, s: Spot): string {
  if (s.y === null) throw new Error('A place in the mission has no height yet')
  return `$Navpoint:\t${q(name)}\n$Type:\t\t"ground"\n$Pos:\t\t\t<${f(s.x)} ${f(s.y)} ${f(s.z)}>\n$Orient:\t\t[${f(s.yaw)}]\n`
}
export const trigger = (name: string, nav: string, radius: number, extra = '') =>
  `$Trigger:\t\t\t\t${q(name)}\n$Trigger type:\t\t\t"sphere"\n$Trigger action:\t\t"execute lua script"\n$Trigger max fires:\t0\n$Trigger delay:\t\t1000\n$Start nav:\t\t\t\t${q(nav)}\n+Disabled\n${extra}$Sphere radius:\t\t${f(radius)}\n`
const item = (name: string, type: string, group: string) =>
  `$Item:\t\t${q(name)}\n$Item type:\t${q(type)}\n$Start nav:\t${q(name)}\n$Respawn:\tfalse\n$Group:\t\t\t${q(group)}\n`
const vehicle = (name: string, type: string, group: string) =>
  `$Vehicle:\t\t${q(name)}\n$Vehicle type:\t${q(type)}\n$Start nav:\t\t${q(name)}\n$Group:\t\t\t${q(group)}\n$Stream Distance:\t\t\t50.000\n`
interface Traits { hp?: number | null; weapon?: string; leash?: number; team?: string; brave?: boolean; attacks?: boolean; quiet?: boolean; stays?: boolean }
const human = (name: string, char: string, group: string, t: Traits) =>
  `$Human:\t\t\t\t\t${q(name)}\n$Char type:\t\t\t\t${q(char)}\n$Start nav:\t\t\t\t${q(name)}\n${t.hp ? `+Hit points:\t\t\t${t.hp}\n` : ''}${t.weapon ? `+Item:\t\t\t\t\t${q(t.weapon)}\n` : ''}${t.leash ? `+Leash distance:\t\t${t.leash.toFixed(2)}\n` : ''}${t.team ? `+Team:\t\t\t\t\t${q(t.team)}\n` : ''}${t.brave ? '+Cower/Flee:\t\t\t"never cower or flee"\n' : ''}${t.attacks ? '+AttackPlayerOnSight\n' : ''}${t.quiet ? '+DontEffectNotoriety\n' : ''}${t.stays ? '+Undismissable\n' : ''}+Group:\t\t\t\t\t${q(group)}\n`
/** The Saints' team, as the game's missions give it to whoever is on the player's side. */
const OURS = 'Playas'
const enemy = (name: string, e: Pick<Enemy, 'char' | 'weapon' | 'tough'>, group: string, quiet: boolean) => human(name, e.char, group, { hp: HIT_POINTS[e.tough], weapon: e.weapon, team: gangOf(e.char)?.team, attacks: true, quiet })
/** `follows`: joins the player. Otherwise they keep to their place, a few metres round it. */
const friend = (name: string, e: Friend, group: string, follows: boolean) => human(name, e.char, group, { hp: HIT_POINTS[e.tough], weapon: e.weapon, team: OURS, brave: !!e.weapon, ...(follows ? { stays: true } : { leash: 5 }) })
const person = (name: string, e: Extra, group: string, quiet: boolean) => {
  const p = { char: e.type, weapon: e.weapon ?? '', tough: e.tough ?? 'normal' }
  return e.role === 'guard' ? enemy(name, p, group, quiet) : e.role === 'friend' ? friend(name, p, group, false) : human(name, e.type, group, { hp: HIT_POINTS[p.tough], quiet })
}

/** The names scripts use for what each step places. */
export const names = (slot: string) => ({
  start: 'mission_start_' + slot,
  again: `mission_start_${slot}_again`,
  /** Where a test starts from. */
  from: `${slot}_$from`,
  /** What stands around from the start (0), or from step n on. */
  extras: (n: number) => (n ? `${slot}_$g${n}x` : `${slot}_$g0`),
  extra: (i: number) => `${slot}_$x${i + 1}`,
  /** A step's group; its enemies' later batches (b from 1) are groups of their own. */
  group: (n: number, b = 0) => `${slot}_$g${n}${b ? `_${b}` : ''}`,
  thing: (n: number) => `${slot}_$s${n}`,
  enemy: (n: number, i: number) => `${slot}_$c${n}_${i + 1}`,
})

/** Which step an extra comes with, counted from 1; 0 for the start of the mission. */
export const sinceStep = (m: Mission, e: Extra) => (e.since ? m.steps.findIndex((s) => s.id === e.since) + 1 : 0)

/**
 * The steps before `from` whose vehicle or person a test needs all the same, because a later step brings them. They
 * are put next to where the test starts.
 */
export const carriedOver = (m: Mission, from: number) => m.steps.flatMap((s, k) => (k < from && (s.kind === 'take' || s.kind === 'meet') && lastBring(m, s.id) >= from ? [k] : []))

/** `from`: the step a test begins at (0: the whole mission). */
export function missionCts(m: Mission, from = 0): string {
  const n = names(m.slot)
  const out: Record<string, string[]> = Object.fromEntries(SECTIONS.map((s) => [s, []]))
  const nav = (name: string, s: Spot) => { out['#Navpoints'].push(navpoint(name, s)) }
  const groups = new Set<string>()
  const group = (g: string) => { if (!groups.has(g)) { groups.add(g); out['#Groups'].push(`$Group:\t${q(g)}\n`) } return g }
  const here = from ? placeBefore(m, from) : null, carried = here ? carriedOver(m, from) : []
  if (here) nav(n.from, here)
  m.extras.forEach((e, i) => {
    const name = n.extra(i), g = group(n.extras(sinceStep(m, e)))
    nav(name, e.spot)
    if (e.kind === 'item') out['#Items'].push(item(name, e.type, g))
    else if (e.kind === 'vehicle') out['#Vehicles'].push(vehicle(name, e.type, g))
    else out['#Humans'].push(person(name, e, g, m.noPolice))
  })
  m.steps.forEach((s, k) => {
    if (s.kind === 'lose') return
    const i = k + 1, thing = n.thing(i)
    if (s.kind === 'go') { nav(thing, s.spot); out['#Triggers'].push(trigger(thing, thing, s.radius)); return }
    if (s.kind === 'protect') { nav(thing, s.spot); out['#Humans'].push(friend(thing, s.friend, group(n.group(i)), false)) }
    if (hasCrew(s)) {
      batches(s).forEach((b, x) => {
        // Someone to protect is a group of their own: they're there before the attackers.
        const g = group(n.group(i, s.kind === 'protect' ? x + 1 : x))
        for (const j of b.who) { nav(n.enemy(i, j), s.enemies[j].spot); out['#Humans'].push(enemy(n.enemy(i, j), s.enemies[j], g, m.noPolice)) }
      })
      return
    }
    const at = carried.indexOf(k)
    // Side by side, a car's length apart, so they don't stand in each other or in the player.
    nav(thing, at < 0 ? s.spot : { ...here!, x: here!.x + 4 * (at + 1) })
    if (s.kind === 'pickup') out['#Items'].push(item(thing, s.item, group(n.group(i))))
    else if (s.kind === 'meet') out['#Humans'].push(friend(thing, s.friend, group(n.group(i)), true))
    else out['#Vehicles'].push(vehicle(thing, s.vehicle, group(n.group(i))))
  })
  const text = SECTIONS.map((s) => (s === '#End' ? '#End\n' : `// -------\n${s}\n// -------\n\n${out[s].map((b) => b + '\n').join('')}`)).join('\n')
  return text.replace(/\n/g, '\r\n')
}

/** What goes into the city's own mission_start.cts: the start place, and the "play it again" trigger there. */
export function startCts(m: Mission): { nav: string; trigger: string } {
  if (!m.start) throw new Error('The mission has no start yet')
  const n = names(m.slot)
  const crlf = (s: string) => s.replace(/\n/g, '\r\n')
  return {
    nav: crlf(navpoint(n.start, m.start) + '\n'),
    trigger: m.replay ? crlf(trigger(n.again, n.start, 1.5, `+UseActivated\n+UseMessage:\t${q('MSN_' + m.slot.toUpperCase() + '_AGAIN')}\n`) + '\n') : '',
  }
}
