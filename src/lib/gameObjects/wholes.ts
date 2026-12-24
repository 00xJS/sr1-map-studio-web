// What the labelling work found out about pieces, made ready for the map wizard: which pieces are never placed
// without another (completeParts), which are left hanging once a module or group stands on the map's flat floor
// (held), which joined structures can stand on their own (standsAlone), and which of those go in a building's plot
// and which on open ground (structureModules, structureGroups).
//
// Pure: library entries and rules in, parts out. Game frame (metres, the game's axes), as cityModules.ts.
import type { Part } from '../sampleKit'
import type { WizardSetting } from '../mapWizard'
import { UNITS_PER_M } from '../player'
import { local, world } from './cityStudy'
import type { CityGroup, CityModule, CityStructure, ModulePart, PlacementRule, Side } from './cityModules'
import { OPEN_SIDE } from './eyeCover'
import type { GameObjectEntry } from './indexer'
import { identify, type GameIdentity } from './identity'
import { NEEDS_SHARE, type Library } from './placement'

type Rule = (e: GameObjectEntry) => PlacementRule
/** What each model is: identify(), with the player's corrections on top. */
type Who = (e: GameObjectEntry) => GameIdentity
type Spot = { at: [number, number, number]; yaw: number }

const r2 = (v: number) => Math.round(v * 100) / 100
const RAD = Math.PI / 180

// ---------------- partners ----------------

/** A partner this near its own spot (metres) is there. */
const AT_SPOT = 0.6

/** Where the game puts `need` round `e` (in `e`'s own frame, radians): from its parts, or from the whole it is part of. */
export function partnerSpots(e: GameObjectEntry, need: string, lib: Library): Spot[] {
  const own = (e.assembly ?? []).filter((a) => a.id === need).map((a): Spot => ({ at: a.at, yaw: a.yaw }))
  if (own.length) return own
  return (lib.get(need)?.assembly ?? []).filter((a) => a.id === e.id).map((a) => ({ at: local([-a.at[0], -a.at[1], -a.at[2]], a.yaw), yaw: -a.yaw }))
}

/**
 * The places of `need` that `e` is never without: all of its own the game nearly always fills (both wheels a wrecked
 * van has left), but only one of a whole it is part of.
 */
export function neededSpots(e: GameObjectEntry, need: string, lib: Library): Spot[] {
  const own = (e.assembly ?? []).filter((a) => a.id === need && a.share >= NEEDS_SHARE)
  return own.length ? own.map((a) => ({ at: a.at, yaw: a.yaw })) : partnerSpots(e, need, lib).slice(0, 1)
}

/** Things that only make sense on water: a set cut round a pond comes without its water. */
export const ON_WATER = /^lily pad/i

export interface Completed { parts: ModulePart[]; added: number; dropped: number }

/** How far (metres) a part's box may be from its building's and still be on it. */
const ON_BUILDING = 0.6
/** The same for a piece made for that building: a porch, its front steps. */
const PORCH = 4
const STANDS: ReadonlySet<string> = new Set(['ground', 'fence', 'building'])

/** Whether the middle of `p` is over `b`'s footprint, `m` metres to spare, no higher than its top. */
function onto(p: ModulePart, pe: GameObjectEntry, b: ModulePart, be: GameObjectEntry, m: number): boolean {
  const [w, d] = b.ext ?? [be.size[0], be.size[1]]
  const [x, , z] = local([p.at[0] - b.at[0], 0, p.at[2] - b.at[2]], b.yaw * RAD)
  // (A thin thing on the wall is turned any way: half its short side is what reaches out from it.)
  const reach = m + pe.size[1] / 2
  return Math.abs(x) <= w / 2 + reach && Math.abs(z) <= d / 2 + reach && p.at[1] <= b.at[1] + be.size[2] + m && p.at[1] + pe.size[2] >= b.at[1] - m
}

/**
 * A module's or group's parts with nothing by halves: the study cuts at a kerb or a neighbour's wall, which leaves a
 * lamp without its foot or a fence without its posts. Every part gets the models its rule says it is never placed
 * without, where the game puts them (another model of the same name at that spot will do: a bin's other foot), and
 * what can't be made whole is left out: a window whose building isn't there, a piece made for another building.
 */
export function completeParts(parts: ModulePart[], lib: Library, rule: Rule, who: Who = identify): Completed {
  const all: Completed = { parts, added: 0, dropped: 0 }
  // (What one part relied on may itself be left out: looked at again until nothing changes.)
  for (let n = 0; n < PASSES; n++) {
    const c = completeOnce(all.parts, lib, rule, who)
    if (!c.added && !c.dropped) break
    all.parts = c.parts; all.added += c.added; all.dropped += c.dropped
  }
  return all
}
const PASSES = 6

function completeOnce(parts: ModulePart[], lib: Library, rule: Rule, who: Who): Completed {
  const out = [...parts], gone = new Set<ModulePart>()
  const shells = parts.filter((p) => p.layer === 'shell' || who(lib.get(p.id)!).role === 'building')
  /** Made for this kind of building (GameObjectEntry.kitOf): its porch may stand a few metres out from its walls. */
  const madeFor = (e: GameObjectEntry, s: ModulePart) => (!!e.kitOf && lib.get(s.id)!.name.toLowerCase().includes(e.kitOf)) || !!rule(e).onlyOn?.includes(s.id)
  const onShell = (p: ModulePart, e: GameObjectEntry) => shells.some((s) => s !== p && onto(p, e, s, lib.get(s.id)!, madeFor(e, s) ? PORCH : ON_BUILDING))
  // Made for another kind of building (GameObjectEntry.kitOf): the end of the house next door, reaching over this one.
  const strange = (e: GameObjectEntry) => !!e.kitOf && shells.length > 0 && !shells.some((s) => madeFor(e, s))
  /** A piece of the world on no building (links.ts), standing on the ground: not a lamp's foot or a bin's lid, which go with theirs. */
  const loose = (e: GameObjectEntry, rl: PlacementRule) => rl.attach === 'ground' && !!e.joins?.length && who(e).role === 'piece' && !e.kitOf && !e.partOf && !e.assembly?.length && !e.tops?.length
    && !rl.needs?.length && !/ (base|lid)$|fence|barrier/i.test(who(e).name)
  /** Whether something of the module is against such a piece: with nothing there (one foot of a track that isn't) it stands for nothing. */
  const backed = (p: ModulePart, e: GameObjectEntry) => out.some((q) => {
    if (q === p || gone.has(q)) return false
    const f = lib.get(q.id)!
    if (shells.includes(q)) return e.joins!.some((j) => { const b = lib.get(j.id); return !!b && who(b).role === 'building' }) && onto(p, e, q, f, ON_BUILDING)
    if (q.layer === 'ground') return false
    return onto(p, e, q, f, TOUCH + e.size[0] / 2)
  })
  const inPlace = (p: ModulePart, spots: Spot[]) => spots.map((s) => { const [x, y, z] = world(s.at, p.yaw * RAD); return { at: [p.at[0] + x, p.at[1] + y, p.at[2] + z] as [number, number, number], yaw: p.yaw + s.yaw / RAD } })
  const spotsOf = (p: ModulePart, e: GameObjectEntry, need: string) => inPlace(p, partnerSpots(e, need, lib))
  /** Whether a partner (or another model of its name) is at one of these spots. */
  const there = (p: ModulePart, need: string, spots: Spot[]) => {
    const name = who(lib.get(need)!).name
    return out.some((q) => q !== p && !gone.has(q) && (q.id === need || who(lib.get(q.id)!).name === name) && spots.some((s) => Math.hypot(q.at[0] - s.at[0], q.at[1] - s.at[1], q.at[2] - s.at[2]) <= AT_SPOT))
  }
  let added = 0
  // (An added part's own partners are looked at in turn; never more than were there to begin with.)
  for (let i = 0; i < out.length; i++) {
    const p = out[i], e = lib.get(p.id)
    if (!e) continue
    const rl = rule(e)
    if (ON_WATER.test(who(e).name)) { gone.add(p); continue }
    // (Ground and fences stand where they are, whoever's they were.)
    if (p.layer !== 'shell' && rl.attach === 'building' && !STANDS.has(who(e).role) && (!onShell(p, e) || strange(e))) { gone.add(p); continue }
    if (p.layer !== 'shell' && loose(e, rl) && !backed(p, e)) { gone.add(p); continue }
    for (const need of rl.needs ?? []) {
      const n = lib.get(need)
      if (!n) continue
      if (who(n).role === 'building') { if (!onShell(p, e)) gone.add(p); continue }
      const spots = spotsOf(p, e, need)
      const some = there(p, need, spots)
      if (!some && (!spots.length || added >= parts.length)) { gone.add(p); break }
      // Of a whole it is part of, one place will do; of its own parts, every one it is never without.
      const missing = inPlace(p, neededSpots(e, need, lib)).filter((s) => !there(p, need, [s]))
      for (const s of some && !e.assembly?.some((a) => a.id === need) ? [] : missing) {
        out.push({ id: need, at: s.at.map(r2) as [number, number, number], yaw: Math.round(s.yaw * 10) / 10, layer: p.layer === 'shell' ? 'kit' : p.layer })
        added++
      }
    }
  }
  // What was left out takes what can't be without it along.
  for (let again = gone.size > 0; again;) {
    again = false
    for (const p of out) {
      if (gone.has(p)) continue
      const e = lib.get(p.id)
      if (!e || !(rule(e).needs ?? []).some((n) => { const q = lib.get(n); return !!q && who(q).role !== 'building' && !there(p, n, spotsOf(p, e, n)) })) continue
      gone.add(p); again = true
    }
  }
  return gone.size || added ? { parts: out.filter((p) => !gone.has(p)), added, dropped: gone.size } : { parts, added: 0, dropped: 0 }
}

// ---------------- what holds what up ----------------

/** Boxes this near (metres) touch; feet this near the floor stand on it. */
const TOUCH = 0.3, FEET = 0.4

/**
 * The stand-ins of a module or group that something holds up, on a floor at `floor` (units): standing on it, or
 * touching something that is held up. What hangs in the air (a sign whose post was cut off, an upper corner of the
 * house next door) is left out. `fixed`: parts held by something that isn't among them (a wall behind the group).
 */
export function held(parts: Part[], floor: number, fixed: (p: Part) => boolean = () => false): Part[] {
  const M = UNITS_PER_M, box = parts.map((p) => {
    const t = ((p.rot ?? 0) * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t))
    const hx = (c * p.size[0] + s * p.size[2]) / 2 + TOUCH * M / 2, hz = (s * p.size[0] + c * p.size[2]) / 2 + TOUCH * M / 2, y = TOUCH * M / 2
    return [p.at[0] - hx, p.at[1] - y, p.at[2] - hz, p.at[0] + hx, p.at[1] + p.size[1] + y, p.at[2] + hz]
  })
  const ok = parts.map((p) => p.at[1] <= floor + FEET * M || fixed(p)), queue = parts.map((_, i) => i).filter((i) => ok[i])
  while (queue.length) {
    const a = box[queue.pop()!]
    box.forEach((b, j) => {
      if (ok[j] || a[0] > b[3] || b[0] > a[3] || a[1] > b[4] || b[1] > a[4] || a[2] > b[5] || b[2] > a[5]) return
      ok[j] = true; queue.push(j)
    })
  }
  return ok.every(Boolean) ? parts : parts.filter((_, i) => ok[i])
}

/**
 * Which parts move as one when a module is set down on a flat floor: a part and the partners it is never without
 * (a fence and its posts; not a building, which comes down by the ground round it), as a number per part (the same for
 * parts that go together).
 */
export function units(parts: ModulePart[], lib: Library, rule: Rule, who: Who = identify): number[] {
  const building = (e: GameObjectEntry) => who(e).role === 'building' || parts.some((p) => p.layer === 'shell' && p.id === e.id)
  const of = parts.map((_, i) => i), root = (i: number): number => (of[i] === i ? i : (of[i] = root(of[i])))
  parts.forEach((p, i) => {
    const e = lib.get(p.id)
    if (!e || building(e)) return
    for (const need of rule(e).needs ?? []) {
      if (!lib.has(need) || building(lib.get(need)!)) continue
      const spots = partnerSpots(e, need, lib).map((s) => { const [x, y, z] = world(s.at, p.yaw * RAD); return [p.at[0] + x, p.at[1] + y, p.at[2] + z] })
      parts.forEach((q, j) => { if (j !== i && q.id === need && spots.some((s) => Math.hypot(q.at[0] - s[0], q.at[1] - s[1], q.at[2] - s[2]) <= AT_SPOT)) of[root(j)] = root(i) })
    }
  })
  return parts.map((_, i) => root(i))
}

// ---------------- the ground a set brings ----------------

/** Metres: a part this wide both ways and no thicker is a sheet of ground (or a deck), not a thing standing on it. */
const SHEET = { wide: 4, thick: 0.6 }
/** How far (metres) a sheet has to come out from under its building to be the ground round it, not a floor inside. */
const COMES_OUT = 1
/** A sheet of the city's own ground this wide (metres) is the street wherever it lies: a building's box takes in the yard of an L. */
const TILE = 8
/** How far (metres) a sheet may reach past its set's own plot: the city's are up to 90 m wide, and the map has its own ground there. */
const PAST_PLOT = 1
/** Ground this far (metres) above or below a building's feet at most is its street. */
const STREET_WITHIN = 3
/** Higher than this (metres) over the feet a sheet is a roof or a walkway: players walk under it. */
const SHEET_TOP = 5
/** Of a sheet's thickness, what may stand over the floor (metres): players walk up it. */
const LIP = 0.2
/** A sheet lies this far (metres) over the map's own floor: level with it, the two would flicker through each other. */
const CLEAR = 0.03

/** How far (metres) under the floor a sheet's lowest point goes for its top to be walked onto (less than none: it lies just over it). */
export const sheetSinks = (e: GameObjectEntry) => Math.max(0, e.size[2] - LIP) - CLEAR

/** Half a part's size along its set's x and z, turned as it stands. */
function halves(p: ModulePart, e: GameObjectEntry): [number, number] {
  const [w, d] = p.ext ?? (e.long === 'z' ? [e.size[1], e.size[0]] : [e.size[0], e.size[1]]), c = Math.abs(Math.cos(p.yaw * RAD)), s = Math.abs(Math.sin(p.yaw * RAD))
  return [(w * c + d * s) / 2, (w * s + d * c) / 2]
}

/**
 * Whether a part of a set is ground lying round its building: a wide flat sheet that comes out from under it. 'ground'
 * for the city's own ground, 'piece' for one that goes by another name (a building's kit has whole blocks of paving
 * in it); null for anything else, a floor inside the building and a sheet with something solid under it among them.
 */
export function sheetOf(p: ModulePart, parts: ModulePart[], lib: Library, who: Who = identify): 'ground' | 'piece' | null {
  const e = lib.get(p.id)
  if (!e || p.layer === 'shell' || p.layer === 'fence' || Math.abs(p.at[1]) > SHEET_TOP) return null
  const [w, d] = p.ext ?? e.size
  if (Math.min(w, d) < SHEET.wide || e.size[2] > SHEET.thick) return null
  const ground = who(e).role === 'ground'
  const [hx, hz] = halves(p, e), shell = parts.find((q) => q.layer === 'shell'), se = shell && lib.get(shell.id)
  if (shell && se && !(ground && Math.min(w, d) >= TILE)) {
    const [sx, sz] = halves(shell, se)
    if (Math.max(Math.abs(p.at[0] - shell.at[0]) + hx - sx, Math.abs(p.at[2] - shell.at[2]) + hz - sz) < COMES_OUT) return null
  }
  // (A slab with its markings on it, a planter's top.)
  const onto = parts.some((q) => {
    const f = q === p || q === shell ? undefined : lib.get(q.id)
    if (!f || f.size[2] <= LIP || q.at[1] > p.at[1] - LIP || Math.abs(q.at[1] + f.size[2] - p.at[1]) > 2 * LIP) return false
    const [qx, qz] = halves(q, f)
    return Math.abs(q.at[0] - p.at[0]) < qx && Math.abs(q.at[2] - p.at[2]) < qz && qx * qz >= (hx * hz) / 2
  })
  return onto ? null : ground ? 'ground' : 'piece'
}

/** Buildings sunk less than this (metres) are as good as not: what stands round them says more. */
const SUNK = 0.1
/** Things round a building that say where its street was: at least so many, so much of them at one height (metres apart), at most so high. */
const TELL = { least: 2, share: 0.7, within: 0.35, highest: 4.2, near: 3 }

/**
 * The height (metres over the building's feet) most of what the city stands on the ground lies at, on and round a
 * building: its hydrant, its bins, its lamp posts' feet. `n` of `of` things are at it; null when there are none.
 */
export function groundRound(parts: ModulePart[], lib: Library): { at: number; n: number; of: number } | null {
  const shell = parts.find((p) => p.layer === 'shell'), se = shell && lib.get(shell.id)
  if (!shell || !se) return null
  const [sx, sz] = halves(shell, se)
  const ys = parts.flatMap((p) => {
    const e = p === shell || (p.layer !== 'prop' && p.layer !== 'detail' && p.layer !== 'fence') ? undefined : lib.get(p.id), t = e?.sits
    if (!t?.n || t.ground < 0.8 * t.n || t.lift >= 0.15) return []
    if (Math.abs(p.at[0] - shell.at[0]) >= sx + TELL.near || Math.abs(p.at[2] - shell.at[2]) >= sz + TELL.near) return []
    return [p.at[1] + (t.sink ?? 0) - shell.at[1]]
  }).sort((a, b) => a - b)
  let best = { at: 0, n: 0, of: ys.length }
  for (let i = 0, j = 0; i < ys.length; i++) {
    while (j + 1 < ys.length && ys[j + 1] - ys[i] <= TELL.within) j++
    if (j - i + 1 > best.n) best = { at: ys[(i + j) >> 1], n: j - i + 1, of: ys.length }
  }
  return best.n ? best : null
}

/**
 * How high (metres) the street stood above a building's feet, as far as the library and its own surroundings know:
 * how deep the building is sunk in the city (GameObjectEntry.sink), else what stands on the ground round it (right for
 * 94 in 100 of the buildings whose sink is known). Undefined when neither says.
 */
export function streetAt(parts: ModulePart[], lib: Library): number | undefined {
  const shell = parts.find((p) => p.layer === 'shell'), sink = shell && lib.get(shell.id)?.sink
  if (sink && sink >= SUNK) return sink
  const g = groundRound(parts, lib)
  return g && g.n >= TELL.least && g.n >= TELL.share * g.of && g.at <= TELL.highest ? Math.max(0, g.at) : undefined
}

/** The same for buildings that can't say, from the city's other copies of them, by name, where those agree (right for 93 in 100). */
export function streetsByName(sets: { parts: ModulePart[] }[], lib: Library): Map<string, number> {
  const by = new Map<string, number[]>()
  for (const { parts } of sets) {
    const shell = parts.find((p) => p.layer === 'shell'), e = shell && lib.get(shell.id), at = e && streetAt(parts, lib)
    if (at !== undefined) (by.get(e!.name) ?? by.set(e!.name, []).get(e!.name)!).push(at)
  }
  return new Map([...by].flatMap(([name, l]): [string, number][] => {
    const m = l.sort((a, b) => a - b)[l.length >> 1]
    return l.filter((v) => Math.abs(v - m) < TELL.within).length >= TELL.share * l.length ? [[name, m]] : []
  }))
}

/**
 * A set's parts without the ground that reaches far past its plot, over the neighbours and the map's outer wall; and
 * how high (metres) the street stood above its building's feet: streetAt, else by its own sheets of ground, else as
 * the city's other copies of the building have it (`copies`, streetsByName), else by the paving in its kit. Undefined
 * when nothing says.
 */
export function onOwnGround(parts: ModulePart[], size: [number, number], lib: Library, who: Who = identify, copies?: Map<string, number>): { parts: ModulePart[]; street: number | undefined } {
  const sheets = parts.flatMap((p) => { const kind = sheetOf(p, parts, lib, who); return kind ? [{ p, e: lib.get(p.id)!, kind }] : [] })
  const middle = (kind: 'ground' | 'piece') => {
    const l = sheets.filter((s) => s.kind === kind).map((s) => s.p.at[1] + sheetSinks(s.e)).filter((h) => Math.abs(h) <= STREET_WITHIN).sort((a, b) => a - b)
    return l.length ? Math.max(0, l[l.length >> 1]) : undefined
  }
  const shell = parts.find((p) => p.layer === 'shell'), e = shell && lib.get(shell.id)
  const street = e ? streetAt(parts, lib) ?? middle('ground') ?? copies?.get(e.name) ?? middle('piece') : undefined
  const far = new Set(sheets.filter(({ p, e }) => { const [hx, hz] = halves(p, e); return Math.max(Math.abs(p.at[0]) + hx - size[0] / 2, Math.abs(p.at[2]) + hz - size[1] / 2) > PAST_PLOT }).map((s) => s.p))
  return { parts: far.size ? parts.filter((p) => !far.has(p)) : parts, street }
}

// ---------------- structures ----------------

/** Metres: the widest structure a map's plot or open lot takes, the tallest, and the smallest worth placing as one. */
const WIDEST = 40, TALLEST = 40, NARROWEST = 1.5, LOWEST = 0.9
/** A part this near the structure's lowest point (metres) is one of its feet. */
const FOOT = 0.4
/** Structures that are only ever part of something: rails need their stairs or deck, stairs something to lead to, a room its building. */
const NEVER_ALONE = new Set<CityStructure['kind']>(['rails', 'stairs', 'room'])
/** Parts that hold back earth or carry something a flat map hasn't got: built against a slope, a quay, a road. */
const HOLDS_BACK = /retaining wall|guardrail|sea ?wall|grate|drain/i
/** Parts that show a building: without one they are a front with nothing behind it. */
const OF_A_BUILDING = /^(door|window|shutter|shop ?front|store ?front|marquee|awning)/i
/** Share of a structure's long side its feet have to span: on less it leans on something that isn't there. */
const STANCE = 0.4
/** The city's own streets and the multiplayer maps; not the far stand-ins, the shops' insides or the cutscenes' sets. */
const OUTDOORS = (s: CityStructure) => /^sr_chunk\d+b?$/i.test(s.source.chunk) || (s.source.pack === 'mp_city_stream' && !/_(al|mm|minimap)$/i.test(s.source.chunk))

/** A piece this tall and this long next to a building's own (shares of the building's) is its other half, not a neighbour. */
const HALF = { tall: 0.6, long: 0.4 }
/** A building lower than this share of one it is joined to is that one's porch or annex. */
const ANNEX = 0.6

/**
 * Whether what a structure touches outside itself makes it a part of that. A building with walls of its own may stand
 * wall to wall with others and still be whole, unless what it touches is its other half or the bigger building it was
 * built onto; anything else joined to a building or a piece is part of it.
 */
function partOfMore(s: CityStructure, q: GameObjectEntry): boolean {
  const role = identify(q).role
  if (role !== 'building' && role !== 'piece') return false
  if (s.kind !== 'building') return true
  return role === 'building' ? s.height < ANNEX * q.size[2] : q.size[2] >= HALF.tall * s.height && q.size[0] >= HALF.long * Math.max(...s.size)
}

/**
 * Whether a structure makes sense with nothing round it: null, or why it doesn't. The game must stand its feet on the
 * ground, and it may not be a part of something bigger it is joined to (partOfMore).
 */
export function standsAlone(s: CityStructure, lib: Library): string | null {
  if (!OUTDOORS(s)) return 'Not from the streets'
  if (Math.max(...s.size) > WIDEST || s.height > TALLEST) return 'Too big for a map'
  if (Math.max(...s.size) < NARROWEST || s.height < LOWEST) return 'Too small to matter'
  if (NEVER_ALONE.has(s.kind)) return 'Only ever part of something bigger'
  const own = new Set(s.parts.map((p) => p.id))
  for (const p of s.parts) {
    const e = lib.get(p.id)
    if (!e) return 'Not whole in this library'
    const name = identify(e).name
    if (HOLDS_BACK.test(name)) return 'Built against a slope or a road'
    if (s.kind !== 'building' && OF_A_BUILDING.test(name)) return 'A front without its building'
    for (const j of e.joins ?? []) {
      const q = own.has(j.id) ? undefined : lib.get(j.id)
      if (q && partOfMore(s, q)) return 'Joined to more in the city'
    }
  }
  const feet = s.parts.filter((p) => { const t = lib.get(p.id)!.sits; return p.at[1] <= FOOT && !!t?.n && (t.ground / t.n >= 0.5 || t.lift < FOOT) })
  if (!feet.length) return 'Its feet are not on the ground in the city'
  const span = ([0, 2] as const).map((k) => {
    const ends = feet.flatMap((p) => { const [w, d] = p.ext ?? [lib.get(p.id)!.size[0], lib.get(p.id)!.size[1]], c = Math.abs(Math.cos(p.yaw * RAD)), z = Math.abs(Math.sin(p.yaw * RAD)), half = (k ? w * z + d * c : w * c + d * z) / 2; return [p.at[k] - half, p.at[k] + half] })
    return Math.max(...ends) - Math.min(...ends)
  })
  return Math.max(...span) >= STANCE * Math.max(...s.size) ? null : 'Its feet are not under it'
}

/** The settings each city chunk suits, from the modules cut out of it: most of them must agree. */
export function chunkSettings(mods: CityModule[]): Map<string, WizardSetting[]> {
  const by = new Map<string, { n: number; s: Map<WizardSetting, number> }>()
  for (const m of mods) {
    const c = by.get(m.source.chunk) ?? by.set(m.source.chunk, { n: 0, s: new Map() }).get(m.source.chunk)!
    c.n++
    for (const s of m.settings) c.s.set(s, (c.s.get(s) ?? 0) + 1)
  }
  return new Map([...by].map(([k, c]) => [k, [...c.s].filter(([, n]) => n >= c.n / 3).map(([s]) => s)]))
}

/** Solid at eye height (GameObjectEntry.eye) from here on: a building's walls. */
const SOLID = 0.7
const SIDES: Side[] = ['+x', '-x', '+z', '-z']

/** The structure's biggest solid part, its walls, when it has one. */
function wallsOf(s: CityStructure, lib: Library): ModulePart | null {
  const big = (p: ModulePart) => { const e = lib.get(p.id)!; return e.size[0] * e.size[1] * e.size[2] }
  const solid = s.parts.filter((p) => (lib.get(p.id)!.eye ?? 0) >= SOLID && lib.get(p.id)!.size[2] >= 2.5)
  return solid.length ? solid.reduce((a, b) => (big(b) > big(a) ? b : a)) : null
}

/** Of an open side, the share other parts have to cover to close it; and how far in from it (metres) they may stand. */
const CLOSED = 0.6, NEAR_SIDE = 1.5
const TURNED: Record<Side, Side> = { '+x': '+z', '+z': '-x', '-x': '-z', '-z': '+x' }
/** The side of something turned `yaw` degrees that its own side `s` faces (the nearest). */
function turned(s: Side, yaw: number): Side { for (let n = ((Math.round(yaw / 90) % 4) + 4) % 4; n > 0; n--) s = TURNED[s]; return s }

/**
 * The sides of a building (in its module's frame) with no wall: GameObjectEntry.open of its shell, less what its other
 * parts close (a front kept as a piece of its own). The building has to stand with these against another one's wall.
 */
export function openOf(parts: ModulePart[], lib: Library): Side[] {
  const shell = parts.find((p) => p.layer === 'shell'), e = shell && lib.get(shell.id)
  if (!shell || !e?.open) return []
  const half = shell.ext ?? [e.size[0], e.size[1]]
  return SIDES.filter((_, n) => {
    if (e.open![n] < OPEN_SIDE) return false
    const k = n < 2 ? 0 : 2, sign = n % 2 ? -1 : 1, edge = half[k / 2] / 2, wide = half[1 - k / 2]
    const spans: [number, number][] = []
    for (const p of parts) {
      const q = lib.get(p.id)
      if (p === shell || !q || q.open || q.size[2] < e.size[2] / 2) continue
      const at = local([p.at[0] - shell.at[0], 0, p.at[2] - shell.at[2]], shell.yaw * RAD), t = (p.yaw - shell.yaw) * RAD, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t))
      const [w, d] = p.ext ?? [q.size[0], q.size[1]], box = [(w * c + d * s) / 2, 0, (w * s + d * c) / 2]
      if (at[k] * sign + box[k] < edge - NEAR_SIDE) continue
      spans.push([Math.max(-wide / 2, at[2 - k] - box[2 - k]), Math.min(wide / 2, at[2 - k] + box[2 - k])])
    }
    let covered = 0, to = -Infinity
    for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) { covered += Math.max(0, b - Math.max(a, to)); to = Math.max(to, b) }
    return covered < CLOSED * wide
  }).map((s) => turned(s, shell.yaw))
}

/** Whole buildings the library had only as loose walls, as modules: they stand in a building's plot, a wall on every side. */
export function structureModules(all: CityStructure[], lib: Library, settings: Map<string, WizardSetting[]>): CityModule[] {
  return all.flatMap((s): CityModule[] => {
    const shell = s.kind === 'building' && !standsAlone(s, lib) ? wallsOf(s, lib) : null
    if (!shell) return []
    const [x, z] = [s.source.at[0], s.source.at[2]], [w, d] = s.size
    return [{
      id: s.id, name: s.name, kind: 'lot', district: 'Stilwater', settings: settings.get(s.source.chunk) ?? [],
      source: { pack: s.source.pack, chunk: s.source.chunk, rect: [x - w / 2, z - d / 2, x + w / 2, z + d / 2], y: s.source.at[1] },
      size: s.size, floor: [0, 0], edges: SIDES.map((side) => ({ side, kind: 'wall', openings: [] })), entrances: [],
      parts: s.parts.map((p) => (p === shell ? { ...p, layer: 'shell' } : p)), levels: [], tris: s.tris,
    }]
  })
}

/** Free-standing structures that aren't buildings (a frame, a run of wall, a scaffold), as groups for open ground. */
export function structureGroups(all: CityStructure[], lib: Library, settings: Map<string, WizardSetting[]>): CityGroup[] {
  return all.filter((s) => s.kind !== 'building' && !standsAlone(s, lib)).map((s) => ({
    id: s.id, name: s.name, kind: 'cover', settings: settings.get(s.source.chunk) ?? [], anchor: 'ground', size: s.size, parts: s.parts, seen: s.seen,
    examples: [{ pack: s.source.pack, chunk: s.source.chunk, at: s.source.at }], arrangement: 'fixed',
  }))
}
