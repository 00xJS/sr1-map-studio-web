// The things a mission places, as pins on the city map: where each is, what it is, and how to change it.
import { catalogs } from '../catalogs'
import type { OwnMarker } from './marker'
import type { Body, RoomAsk } from './room'
import { BYSTANDERS, FRIENDS, hasCrew, lookOf, OBJECTS, stepLabel, type Extra, type Friend, type Mission, type Spot } from './model'

/** What a pin (or the panel) points at. `part` is the enemy in a group; -1 the person to protect. */
export type Target = { at: 'start' } | { at: 'step'; step: number; part: number } | { at: 'extra'; extra: number }
export const sameTarget = (a: Target | null, b: Target | null) => JSON.stringify(a) === JSON.stringify(b)

export interface Pin { target: Target; spot: Spot; label: string; title: string; kind: 'start' | 'place' | 'enemy' | 'friend' | 'item' | 'vehicle' | 'extra'; radius?: number; turns: boolean
  /** Who or what it is, in a word or two, for the label over it. */
  name?: string
  /** What stands there in the game: a person, a car or an item, by the game's name. */
  model?: { kind: 'person' | 'vehicle' | 'item'; id: string; holds?: string }
  /** What the game shows over it: the marker in the world (an effect) and the icon on the map. */
  marker?: string
  icon?: string
  /** The same two in the mission's own colour, or with its logo. */
  own?: OwnMarker
}

/** The colour of each kind of thing, in both views. */
export const PIN_COLOR: Record<Pin['kind'], string> = { start: '#ffd84d', place: '#5ac8ff', enemy: '#ff5a5a', friend: '#5dd39e', item: '#6ee787', vehicle: '#c69bff', extra: '#c9c9c9' }

/** What needs room where a pin stands, and the question to ask of the city (null until its height is known). */
export const bodyOf = (p: Pick<Pin, 'kind' | 'model'>): Body => (p.model?.kind === 'vehicle' ? 'vehicle' : p.kind === 'start' || p.model?.kind === 'person' ? 'person' : 'spot')
export const roomAsk = (p: Pin): RoomAsk | null => (p.spot.y === null ? null : { x: p.spot.x, y: p.spot.y, z: p.spot.z, yaw: p.spot.yaw, body: bodyOf(p) })

/** The part a step's panel opens on: the person to protect, or the first of everything else. */
export const firstPart = (m: Mission, step: number) => (m.steps[step]?.kind === 'protect' ? -1 : 0)

const guarded = { marker: 'icon_green', icon: 'map_act_protectacquire' }
const personPin = (f: Friend) => ({ kind: 'friend' as const, turns: true, model: { kind: 'person' as const, id: f.char, ...(f.weapon ? { holds: f.weapon } : {}) }, name: personName(f.char), ...guarded })

export function pinsOf(m: Mission): Pin[] {
  const out: Pin[] = []
  if (m.start) out.push({ target: { at: 'start' }, spot: m.start, label: 'S', title: 'Start', kind: 'start', turns: true, marker: lookOf(m).effect, icon: lookOf(m).icon, ...(m.marker ? { own: m.marker } : {}) })
  m.steps.forEach((s, step) => {
    const label = String(step + 1), title = `${step + 1}. ${stepLabel(s.kind)}`
    if (s.kind === 'lose') return
    if (s.kind === 'protect') out.push({ target: { at: 'step', step, part: -1 }, spot: s.spot, label, title: `${title}, the person`, ...personPin(s.friend) })
    if (hasCrew(s)) s.enemies.forEach((e, part) => out.push({ target: { at: 'step', step, part }, spot: e.spot, label, title: `${title}, enemy ${part + 1}`, kind: 'enemy', turns: true, name: personName(e.char), model: { kind: 'person', id: e.char, holds: e.weapon }, ...(e.spare ? {} : { marker: 'icon_red', icon: 'map_act_kill' }) }))
    else {
      const pin = { target: { at: 'step', step, part: 0 } as Target, spot: s.spot, label, title }
      if (s.kind === 'go') out.push({ ...pin, kind: 'place', turns: false, radius: s.radius, marker: s.radius >= 4 ? 'mission_car_a' : 'mission_complete', icon: 'map_act_location' })
      else if (s.kind === 'pickup') out.push({ ...pin, kind: 'item', turns: false, model: { kind: 'item', id: s.item }, marker: 'icon_green', icon: 'map_act_protectacquire' })
      else if (s.kind === 'meet') out.push({ ...pin, ...personPin(s.friend) })
      else out.push({ ...pin, kind: 'vehicle', turns: true, model: { kind: 'vehicle', id: s.vehicle }, ...(s.kind === 'take' ? { marker: 'icon_lg_c', icon: 'map_act_protectacquire' } : { marker: 'icon_lg_d', icon: 'map_act_kill' }) })
    }
  })
  m.extras.forEach((e, extra) => {
    const person = e.kind === 'person', name = extraName(e)
    out.push({
      target: { at: 'extra', extra }, spot: e.spot, label: LETTER[e.kind], title: name, name, turns: e.kind !== 'item',
      kind: person && e.role === 'guard' ? 'enemy' : person && e.role === 'friend' ? 'friend' : 'extra',
      model: { kind: e.kind, id: e.type, ...(person && e.role !== 'bystander' && e.weapon ? { holds: e.weapon } : {}) }, ...(person && e.vital ? guarded : {}),
    })
  })
  return out
}

const LETTER: Record<Extra['kind'], string> = { item: 'O', vehicle: 'V', person: 'P' }
const named = new Map([...FRIENDS, ...BYSTANDERS].map(([id, l]) => [id.toLowerCase(), l]))
/** Short, for the label over them: "Vice Kings thug". */
export const personName = (id: string) => named.get(id.toLowerCase()) ?? charLabel(id).replace(/,? .?look.*$| \d.*$|,.*$/, '')
export const extraName = (e: Pick<Extra, 'kind' | 'type'>) => (e.kind === 'person' ? personName(e.type) : e.kind === 'vehicle' ? catalogs.vehicles.find(([, v]) => v === e.type)?.[0] : OBJECTS.find(([id]) => id === e.type)?.[1] ?? catalogs.weapons.find(([, w]) => w.toLowerCase() === e.type.toLowerCase())?.[0]) ?? e.type

export function spotOf(m: Mission, t: Target): Spot | null {
  return pinsOf(m).find((p) => sameTarget(p.target, t))?.spot ?? null
}

/** The mission with one spot changed. */
export function withSpot(m: Mission, t: Target, spot: Spot): Mission {
  if (t.at === 'start') return { ...m, start: spot }
  if (t.at === 'extra') return { ...m, extras: m.extras.map((e, i) => (i === t.extra ? { ...e, spot } : e)) }
  return {
    ...m,
    steps: m.steps.map((s, i) => (i !== t.step || s.kind === 'lose' ? s : hasCrew(s) && t.part >= 0 ? { ...s, enemies: s.enemies.map((e, j) => (j === t.part ? { ...e, spot } : e)) } : s.kind === 'fight' || s.kind === 'hold' ? s : { ...s, spot })),
  }
}

/** A readable name for one of the game's gang characters: "LC_X_M_Thug1-01" is "Los Carnales thug 1, man". */
export function charLabel(id: string): string {
  const p = /^(LC|VK|WR|TS)_X_([FM])_(Thug|Killa)-?(\d|[AB])?(?:-0?(\w+))?/i.exec(id)
  if (!p) return id
  const gang = { LC: 'Los Carnales', VK: 'Vice Kings', WR: 'Rollerz', TS: 'Saints' }[p[1].toUpperCase()]
  return `${gang} ${/thug/i.test(p[3]) ? 'thug' : 'killer'}${p[4] ? ' ' + p[4].toUpperCase() : ''}${p[5] ? ', look ' + p[5].replace(/^0/, '') : ''}, ${p[2].toUpperCase() === 'F' ? 'woman' : 'man'}`
}
