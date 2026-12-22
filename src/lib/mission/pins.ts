// The things a mission places, as pins on the city map: where each is, what it is, and how to change it.
import { stepLabel, type Mission, type Spot } from './model'

/** What a pin (or the panel) points at. `part` is the enemy in a group. */
export type Target = { at: 'start' } | { at: 'step'; step: number; part: number } | { at: 'extra'; extra: number }
export const sameTarget = (a: Target | null, b: Target | null) => JSON.stringify(a) === JSON.stringify(b)

export interface Pin { target: Target; spot: Spot; label: string; title: string; kind: 'start' | 'place' | 'enemy' | 'item' | 'vehicle' | 'extra'; radius?: number; turns: boolean }

export function pinsOf(m: Mission): Pin[] {
  const out: Pin[] = []
  if (m.start) out.push({ target: { at: 'start' }, spot: m.start, label: 'S', title: 'Start', kind: 'start', turns: true })
  m.steps.forEach((s, step) => {
    const label = String(step + 1), title = `${step + 1}. ${stepLabel(s.kind)}`
    if (s.kind === 'fight' || s.kind === 'hold') s.enemies.forEach((e, part) => out.push({ target: { at: 'step', step, part }, spot: e.spot, label, title: `${title}, enemy ${part + 1}`, kind: 'enemy', turns: true }))
    else out.push({ target: { at: 'step', step, part: 0 }, spot: s.spot, label, title, kind: s.kind === 'go' ? 'place' : s.kind === 'pickup' ? 'item' : 'vehicle', turns: s.kind === 'take' || s.kind === 'wreck', ...(s.kind === 'go' ? { radius: s.radius } : {}) })
  })
  m.extras.forEach((e, extra) => out.push({ target: { at: 'extra', extra }, spot: e.spot, label: e.kind === 'item' ? 'W' : 'V', title: e.kind === 'item' ? 'Weapon on the ground' : 'Parked vehicle', kind: 'extra', turns: e.kind === 'vehicle' }))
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
