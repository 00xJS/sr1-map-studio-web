// The mission's placed things (<name>.cts): where everything stands, in the format the game's own missions use. The
// map exporter's CTS writer (studio-py/sr1_cts.py) adds spawns and pickups to a multiplayer map's file; a mission
// needs what it doesn't write (groups that appear when a script asks, teams, weapons, names scripts can use), and
// needs no Python, so this is its own writer.
//
// Fields are read in a fixed order and an out-of-place one is skipped, so the order here is the retail files'.
// Every name begins with the mission's: that is how the game finds what to unload when it ends.
import { HIT_POINTS, gangOf, type Enemy, type Mission, type Spot } from './model'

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
const human = (name: string, e: Enemy, group: string, quiet: boolean) => {
  const hp = HIT_POINTS[e.tough], gang = gangOf(e.char)
  return `$Human:\t\t\t\t\t${q(name)}\n$Char type:\t\t\t\t${q(e.char)}\n$Start nav:\t\t\t\t${q(name)}\n${hp ? `+Hit points:\t\t\t${hp}\n` : ''}+Item:\t\t\t\t\t${q(e.weapon)}\n${gang ? `+Team:\t\t\t\t\t${q(gang.team)}\n` : ''}+AttackPlayerOnSight\n${quiet ? '+DontEffectNotoriety\n' : ''}+Group:\t\t\t\t\t${q(group)}\n`
}

/** The names scripts use for what each step places. */
export const names = (slot: string) => ({
  start: 'mission_start_' + slot,
  again: `mission_start_${slot}_again`,
  extras: `${slot}_$g0`,
  group: (n: number) => `${slot}_$g${n}`,
  thing: (n: number) => `${slot}_$s${n}`,
  enemy: (n: number, i: number) => `${slot}_$c${n}_${i + 1}`,
})

export function missionCts(m: Mission): string {
  const n = names(m.slot)
  const out: Record<string, string[]> = Object.fromEntries(SECTIONS.map((s) => [s, []]))
  const nav = (name: string, s: Spot) => { out['#Navpoints'].push(navpoint(name, s)) }
  if (m.extras.length) out['#Groups'].push(`$Group:\t${q(n.extras)}\n`)
  m.extras.forEach((e, i) => {
    const name = `${m.slot}_$x${i + 1}`
    nav(name, e.spot)
    if (e.kind === 'item') out['#Items'].push(item(name, e.type, n.extras))
    else out['#Vehicles'].push(vehicle(name, e.type, n.extras))
  })
  m.steps.forEach((s, k) => {
    const i = k + 1, thing = n.thing(i), group = n.group(i)
    if (s.kind === 'go') { nav(thing, s.spot); out['#Triggers'].push(trigger(thing, thing, s.radius)); return }
    if (s.kind === 'fight' || s.kind === 'hold') {
      if (!s.enemies.length) return
      out['#Groups'].push(`$Group:\t${q(group)}\n`)
      s.enemies.forEach((e, j) => { nav(n.enemy(i, j), e.spot); out['#Humans'].push(human(n.enemy(i, j), e, group, m.noPolice)) })
      return
    }
    out['#Groups'].push(`$Group:\t${q(group)}\n`)
    nav(thing, s.spot)
    if (s.kind === 'pickup') out['#Items'].push(item(thing, s.item, group))
    else out['#Vehicles'].push(vehicle(thing, s.vehicle, group))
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
