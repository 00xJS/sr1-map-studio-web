// Whether a model from the game stands on its own or only makes sense with others, and which others, in one answer.
// It puts together what the library already knows: what the model is (identity.ts), how the city stands it and what
// it is never placed without (placement.ts), which surfaces touch it (links.ts joins) and what stands on it (tops).
// The AI app tools (src/mcp) read it, so an AI doesn't leave a railing or half a staircase in the open.
import type { GameObjectEntry, Joint, Vec3 } from './indexer'
import { identify, type GameIdentity } from './identity'
import type { ModulePart, PlacementRule } from './cityModules'
import type { Library } from './placement'
import { displayName } from './tags'

export type FitKind =
  /** Complete by itself: put it anywhere its rule allows. */
  | 'stands alone'
  /** Needs the models in `with` placed with it (a lamp's pole and base). */
  | 'part of a set'
  /** Joins end to end or edge to edge with the models in `joins` (track, stairs and rails, room walls). */
  | 'connecting piece'
  /** Only for the buildings in `on` (its windows, doors, trims). */
  | 'part of a building'
  /** Runs along an edge, copies of it end to end. */
  | 'fence run'
  /** A ground or road tile. */
  | 'ground tile'
  /** Known to be part of something, but the city doesn't show what. */
  | 'loose part'
  /** Never placed (invisible blockers, decals, far copies). */
  | 'never placed'

/** A model that goes with this one: exactly where, in this one's own frame (game axes, metres; turn in degrees). */
export interface Partner { id: string; name: string; at: [number, number, number]; turn: number; seen: number }

export interface Fit {
  kind: FitKind
  /** One plain sentence saying what to do with it. */
  advice: string
  with: { id: string; name: string }[]
  on: { id: string; name: string }[]
  joins: Partner[]
}

const deg = (rad: number) => Math.round((rad * 180) / Math.PI)

/** Everything recorded as touching or standing on `e`, most seen first; the list join_game_object's `spot` counts in. */
export function partnersOf(e: GameObjectEntry, lib: Library): Partner[] {
  const all: Joint[] = [...(e.joins ?? []), ...(e.tops ?? [])]
  const seen = new Set<string>()
  return all.filter((j) => {
    const k = `${j.id}|${j.at.map((v) => v.toFixed(2)).join()}|${deg(j.yaw)}`
    return lib.has(j.id) && !seen.has(k) && !!seen.add(k)
  }).sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1))
    .map((j) => ({ id: j.id, name: displayName(lib.get(j.id)!), at: j.at.map((v) => +v.toFixed(2)) as Partner['at'], turn: deg(j.yaw), seen: j.n }))
}

/** How `e` fits with other models. `id` and `rule`: what it is and its rule, with the player's corrections on top. */
export function fitOf(e: GameObjectEntry, id: GameIdentity, rule: PlacementRule, lib: Library): Fit {
  const named = (ids: string[] | undefined) => [...new Set(ids ?? [])].filter((x) => x !== e.id && lib.has(x)).map((x) => ({ id: x, name: displayName(lib.get(x)!) }))
  const needs = named(rule.needs), on = named(rule.onlyOn), joins = partnersOf(e, lib)
  const out = (kind: FitKind, advice: string): Fit => ({ kind, advice, with: needs, on, joins })
  if (id.role === 'skip') return out('never placed', 'Do not place it: the game never shows it as an object.')
  if (id.role === 'building') return out('stands alone', 'A whole building: stands on its own plot.')
  if (on.length || rule.attach === 'building') return out('part of a building', on.length ? 'Only goes on the buildings listed. Place the building, or an assembly that has it, instead of this alone.' : 'Part of a building. Use an assembly that has it instead of placing it alone.')
  if (id.role === 'ground') return out('ground tile', 'A ground tile: lay copies edge to edge.')
  if (needs.length) return out('part of a set', 'Never seen without the models listed: place them together (join_game_object or an assembly).')
  if (id.role === 'fence') return out('fence run', 'Place copies end to end along an edge; the joins say which models meet it and where.')
  if (id.role === 'piece') return joins.length
    ? out('connecting piece', 'Not complete alone. Place the assembly that has it, or join its partners to it with join_game_object.')
    : out('loose part', 'Part of something bigger, but the city does not show what it joins. Avoid placing it alone.')
  if (rule.onTop) return out('stands alone', 'Complete, but it sits on something: put it on a table, counter, shelf or crate, not on the floor.')
  return out('stands alone', rule.attach === 'wall' ? 'Complete, but it hangs on a wall: put its back against one.'
    : rule.attach === 'hang' ? 'Complete, but it hangs from something above.'
      : rule.attach === 'roof' ? 'Complete; the city stands it on roofs.' : 'Complete by itself: stand it on open floor.')
}

/** Kinds that look wrong placed with nothing else. */
export const NOT_ALONE: ReadonlySet<FitKind> = new Set<FitKind>(['part of a set', 'connecting piece', 'part of a building', 'loose part', 'never placed'])

// ---------------- sets of parts ----------------

/** Metres: a needed model this near where it belongs is there already. */
const THERE = 0.5

/** A point of a frame standing at `at` turned `yaw` radians, out in the frame that one stands in (game axes). */
const outOf = (at: ArrayLike<number>, yaw: number, p: ArrayLike<number>): Vec3 => {
  const c = Math.cos(yaw), s = Math.sin(yaw)
  return [at[0] + p[0] * c - p[2] * s, at[1] + p[1], at[2] + p[0] * s + p[2] * c]
}
const apart = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const rad = (deg: number) => (deg * Math.PI) / 180
const long = (e: GameObjectEntry) => Math.max(e.size[0], e.size[1])

/**
 * An assembly's parts with the models they are never placed without: the library's groups list a garden umbrella
 * without the table it stands in. Each goes where the game has it; one already standing there isn't added twice. A
 * fence's needed neighbours are left out (each needs the next, so a run would never end), only its feet and posts
 * come; and building pieces stay as they are, as what they need is the building they were cut from.
 */
export function withNeeds(parts: ModulePart[], lib: ReadonlyMap<string, GameObjectEntry>, rule: (e: GameObjectEntry) => PlacementRule): ModulePart[] {
  const out = [...parts]
  const there = (id: string, at: Vec3, near = THERE) => out.some((q) => (q.id === id || lib.get(q.id)?.copyOf === id) && apart(q.at, at) < near)
  /** Where whole `w` stands when `p` is one of its parts: one spot for each place it has that part. */
  const wholes = (p: ModulePart, w: GameObjectEntry) => (identify(w).assembly ?? []).filter((q) => q.id === p.id).map((q) => {
    const yaw = rad(p.yaw) - q.yaw, off = outOf([0, 0, 0], yaw, q.at)
    return { at: [p.at[0] - off[0], p.at[1] - off[1], p.at[2] - off[2]] as Vec3, yaw }
  })
  const add = (id: string, at: Vec3, yaw: number) => out.push({ id, at, yaw: Math.round((yaw * 180) / Math.PI), layer: 'prop' })
  const needs = (p: ModulePart) => {
    const e = lib.get(p.id), id = e && identify(e)
    if (!e || !id || (id.role !== 'prop' && id.role !== 'fence')) return
    for (const need of rule(e).needs ?? []) {
      const n = lib.get(need)
      if (!n || (id.role === 'fence' && long(n) > long(e) / 2)) continue
      const own = (id.assembly ?? []).filter((q) => q.id === need)
      for (const q of own) { const at = outOf(p.at, rad(p.yaw), q.at); if (!there(need, at)) add(need, at, rad(p.yaw) + q.yaw) }
      if (own.length) continue
      // It is a part and the needed model its whole. When the whole has several of it, the spot the others agree on.
      const spots = wholes(p, n)
      if (!spots.length || spots.some((s) => there(need, s.at))) continue
      const votes = (at: Vec3) => parts.filter((q) => (identify(n).assembly ?? []).some((x) => x.id === q.id) && wholes(q, n).some((s) => apart(s.at, at) < THERE)).length
      const best = spots.map((s) => ({ ...s, n: votes(s.at) })).reduce((a, b) => (b.n > a.n ? b : a))
      // Two of them can't stand in each other: one that doesn't fit in with the first is left out.
      if (!there(need, best.at, long(n))) add(need, best.at, best.yaw)
    }
  }
  parts.forEach(needs)
  // What was brought in may need something itself (a lamp's pole its base), once.
  out.slice(parts.length).forEach(needs)
  return out
}

/** Higher than this (metres) above the lowest feet of its set, a part needs something to hold it; and how near that has to be. */
const HELD_ABOVE = 1.5, HELD_BY = 0.35

type Box = [number, number, number, number, number, number]
/** Each part's box where it stands (low corner, high corner); null for a model the library hasn't got. */
const boxesOf = (parts: ModulePart[], lib: Library) => parts.map((p): Box | null => {
  const e = lib.get(p.id)
  if (!e) return null
  const [w, d] = p.ext ?? [e.size[0], e.size[1]], c = Math.abs(Math.cos((p.yaw * Math.PI) / 180)), s = Math.abs(Math.sin((p.yaw * Math.PI) / 180))
  // (Without its own extents, which way its long side runs isn't known: the same both ways.)
  const x = (p.ext ? w * c + d * s : Math.max(w, d)) / 2, z = (p.ext ? w * s + d * c : Math.max(w, d)) / 2
  return [p.at[0] - x, p.at[1], p.at[2] - z, p.at[0] + x, p.at[1] + e.size[2], p.at[2] + z]
})
const touch = (a: Box, b: Box) => [0, 1, 2].every((k) => a[k] <= b[k + 3] + HELD_BY && b[k] <= a[k + 3] + HELD_BY)

/**
 * The parts that stand on the ground or touch something that does, straight or through others: a lamp whose wall or a
 * window sheet whose building was not cut out with it hangs in the air, and is left out. What stands on the ground
 * round a building (a hydrant on a pavement well above the building's foundations) is set down on the map's floor
 * when it is placed (wizardModules.ts settle), however high it stood. The building itself always stays, and the ground
 * is where it stands, however far below it a lamp on the slope beside it goes.
 */
export function held(parts: ModulePart[], lib: Library, rule: (e: GameObjectEntry) => PlacementRule): ModulePart[] {
  const stands = (p: ModulePart) => { const r = p.layer === 'prop' || p.layer === 'ground' ? rule(lib.get(p.id)!) : null; return r?.attach === 'ground' && !r.onTop }
  const boxes = boxesOf(parts, lib), shells = boxes.filter((_, i) => parts[i].layer === 'shell')
  const low = Math.min(...(shells.some(Boolean) ? shells : boxes).map((b) => b?.[1] ?? Infinity))
  const ok = boxes.map((b, i) => !!b && (parts[i].layer === 'shell' || b[1] <= low + HELD_ABOVE || stands(parts[i])))
  for (let more = true; more;) {
    more = false
    boxes.forEach((b, i) => { if (b && !ok[i] && boxes.some((q, j) => q && ok[j] && touch(b, q))) { ok[i] = true; more = true } })
  }
  return parts.filter((_, i) => ok[i])
}

/** The library keeps this many of a model's joins (links.ts JOINTS): with a full list, more of them go unsaid. */
const ALL_JOINS = 8

/** A part up to this long (metres) that touches another is on it: a sign, a bracket, the side of a flight of steps. */
const SMALL = 3
/** Whether `a` sits on `b`: touching it, and small or with most of its footprint against it (a window, a door; not a strip of wall reaching out past the corner). */
function sitsOn(a: Box, b: Box): boolean {
  if (!touch(a, b)) return false
  const len = (k: 0 | 2) => Math.max(0.01, a[k + 3] - a[k]), on = (k: 0 | 2) => Math.max(0, Math.min(a[k + 3], b[k + 3] + HELD_BY) - Math.max(a[k], b[k] - HELD_BY))
  return Math.max(len(0), len(2)) <= SMALL || on(0) * on(2) >= 0.5 * len(0) * len(2)
}

/** Gap (metres) between two parts' footprints that still counts as standing together. */
const TOGETHER = 1

/** Every model `e` belongs with, whichever of the two the library noted it on. */
function matesOf(e: GameObjectEntry, rule: PlacementRule): Set<string> {
  const id = identify(e)
  return new Set([...(rule.needs ?? []), ...(rule.onlyOn ?? []), ...(id.belongsTo ?? []), ...(e.joins ?? []).map((j) => j.id), ...(e.tops ?? []).map((t) => t.id), ...(e.bases ?? []).map((b) => b.id),
    ...(e.assembly ?? []).map((a) => a.id), ...(e.kit ?? []), ...(e.layout ?? []).map((l) => l.id), ...(e.partOf ? [e.partOf] : [])])
}

/**
 * The parts of a set that make sense in it: one that never stands alone (a light switch, a traffic light's head, a
 * fence's mesh) and has none of the models it belongs with beside it is left out. It was cut off from its wall or
 * pole where the set was cut out of the city. (One that sits on another part stays: the
 * library doesn't list every building a window is on. So does one touching a model that joins more others than it lists.)
 */
export function withoutStrays(parts: ModulePart[], lib: Library, rule: (e: GameObjectEntry) => PlacementRule): ModulePart[] {
  const mates = new Map<string, Set<string>>()
  const of = (e: GameObjectEntry) => { let m = mates.get(e.id); if (!m) mates.set(e.id, m = matesOf(e, rule(e))); return m }
  const reach = (p: ModulePart, e: GameObjectEntry) => Math.hypot(...(p.ext ?? [e.size[0], e.size[1]])) / 2
  const kept = held(parts, lib, rule), boxes = boxesOf(kept, lib)
  const full = (e: GameObjectEntry) => (e.joins?.length ?? 0) >= ALL_JOINS
  return kept.filter((p, i) => {
    const e = lib.get(p.id)
    if (!e || p.layer === 'shell' || !NOT_ALONE.has(fitOf(e, identify(e), rule(e), lib).kind)) return true
    // What it needs comes with it when the map is built.
    const own = new Set((e.assembly ?? []).map((a) => a.id)), needs = rule(e).needs ?? []
    if (needs.length && needs.every((n) => own.has(n))) return true
    return kept.some((q, j) => {
      const m = q === p ? undefined : lib.get(q.id)
      if (m && (sitsOn(boxes[i]!, boxes[j]!) || ((full(e) || full(m)) && touch(boxes[i]!, boxes[j]!)))) return true
      return !!m && (of(e).has(m.id) || of(m).has(e.id)) && Math.hypot(q.at[0] - p.at[0], q.at[2] - p.at[2]) <= reach(p, e) + reach(q, m) + TOGETHER
    })
  })
}
