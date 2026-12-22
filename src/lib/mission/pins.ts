// The things a mission places, as pins on the city map: where each is, what it is, and how to change it.
import { startEffect, startIcon, stepLabel, type Mission, type Spot } from './model'

/** What a pin (or the panel) points at. `part` is the enemy in a group. */
export type Target = { at: 'start' } | { at: 'step'; step: number; part: number } | { at: 'extra'; extra: number }
export const sameTarget = (a: Target | null, b: Target | null) => JSON.stringify(a) === JSON.stringify(b)

export interface Pin { target: Target; spot: Spot; label: string; title: string; kind: 'start' | 'place' | 'enemy' | 'item' | 'vehicle' | 'extra'; radius?: number; turns: boolean
  /** What stands there in the game: a person, a car or an item, by the game's name. */
  model?: { kind: 'person' | 'vehicle' | 'item'; id: string; holds?: string }
  /** What the game shows over it: the marker in the world (an effect) and the icon on the map. */
  marker?: string
  icon?: string
}

export function pinsOf(m: Mission): Pin[] {
  const out: Pin[] = []
  if (m.start) out.push({ target: { at: 'start' }, spot: m.start, label: 'S', title: 'Start', kind: 'start', turns: true, marker: startEffect(m.slot), icon: startIcon(m.slot) })
  m.steps.forEach((s, step) => {
    const label = String(step + 1), title = `${step + 1}. ${stepLabel(s.kind)}`
    if (s.kind === 'fight' || s.kind === 'hold') s.enemies.forEach((e, part) => out.push({ target: { at: 'step', step, part }, spot: e.spot, label, title: `${title}, enemy ${part + 1}`, kind: 'enemy', turns: true, model: { kind: 'person', id: e.char, holds: e.weapon }, marker: 'icon_red', icon: 'map_act_kill' }))
    else {
      const pin = { target: { at: 'step', step, part: 0 } as Target, spot: s.spot, label, title }
      if (s.kind === 'go') out.push({ ...pin, kind: 'place', turns: false, radius: s.radius, marker: s.radius >= 4 ? 'mission_car_a' : 'mission_complete', icon: 'map_act_location' })
      else if (s.kind === 'pickup') out.push({ ...pin, kind: 'item', turns: false, model: { kind: 'item', id: s.item }, marker: 'icon_green', icon: 'map_act_protectacquire' })
      else out.push({ ...pin, kind: 'vehicle', turns: true, model: { kind: 'vehicle', id: s.vehicle }, ...(s.kind === 'take' ? { marker: 'icon_lg_c', icon: 'map_act_protectacquire' } : { marker: 'icon_lg_d', icon: 'map_act_kill' }) })
    }
  })
  m.extras.forEach((e, extra) => out.push({ target: { at: 'extra', extra }, spot: e.spot, label: e.kind === 'item' ? 'W' : 'V', title: e.kind === 'item' ? 'Weapon on the ground' : 'Parked vehicle', kind: 'extra', turns: e.kind === 'vehicle', model: { kind: e.kind, id: e.type } }))
  return out
}

export function spotOf(m: Mission, t: Target): Spot | null {
  return pinsOf(m).find((p) => sameTarget(p.target, t))?.spot ?? null
}

/** The mission with one spot changed. */
export function withSpot(m: Mission, t: Target, spot: Spot): Mission {
  if (t.at === 'start') return { ...m, start: spot }
  if (t.at === 'extra') return { ...m, extras: m.extras.map((e, i) => (i === t.extra ? { ...e, spot } : e)) }
  return {
    ...m,
    steps: m.steps.map((s, i) => (i !== t.step ? s : s.kind === 'fight' || s.kind === 'hold' ? { ...s, enemies: s.enemies.map((e, j) => (j === t.part ? { ...e, spot } : e)) } : { ...s, spot })),
  }
}

/** A readable name for one of the game's gang characters: "LC_X_M_Thug1-01" is "Los Carnales thug 1, man". */
export function charLabel(id: string): string {
  const p = /^(LC|VK|WR|TS)_X_([FM])_(Thug|Killa)-?(\d|[AB])?(?:-0?(\w+))?/i.exec(id)
  if (!p) return id
  const gang = { LC: 'Los Carnales', VK: 'Vice Kings', WR: 'Rollerz', TS: 'Saints' }[p[1].toUpperCase()]
  return `${gang} ${/thug/i.test(p[3]) ? 'thug' : 'killer'}${p[4] ? ' ' + p[4].toUpperCase() : ''}${p[5] ? ', look ' + p[5].replace(/^0/, '') : ''}, ${p[2].toUpperCase() === 'F' ? 'woman' : 'man'}`
}
