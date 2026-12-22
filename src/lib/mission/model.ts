// Missions for the game's own city, made without code: a start, then steps in order (go somewhere, beat a group,
// pick something up, take a vehicle, wreck one, hold out), each with its text and what makes it fail. This file is
// the saved shape and its rules; script.ts writes the game script, cts.ts the placed things, mod.ts the mod.
//
// How the game takes a mission (research report BF): scripts register one by name (`mission_add`), and starting it
// loads <name>.lua and <name>.cts. The mod loader can only replace files that are already in the game's packfiles,
// so a mission takes over a leftover pair of files the finished game never loads (SLOTS). No story mission is
// touched. Everything here is in game coordinates: metres, heading in radians, 0 = +Z.

/**
 * Leftover file pairs a mission can use: cutscenes that were cut from the game, whose script and placed things are
 * still in misc.vpp_xbox2 but which nothing plays (and whose own packfiles aren't there). The name matters twice.
 * It has to begin with tss, lc, vk or wr: the game works out the gang from that, and without one it never shows the
 * passed or failed screen, so the mission would never end. And no name may begin with another here: when a mission
 * ends, the game unloads every placed thing whose name begins with the mission's.
 */
export const SLOTS = ['lc07_scene02b', 'lc07_scene02a', 'vk09_scene03'] as const
export type Slot = (typeof SLOTS)[number]
/** The game shows a mission's start by the gang in its name: its map icon, and the emblem turning in a column of light. */
export const startIcon = (slot: string) => 'map_start_mission_' + (/^tss/.test(slot) ? '3ss' : slot.slice(0, 2))
export const startEffect = (slot: string) => ({ ts: 'mission_saints', lc: 'mission_gang_carn', vk: 'mission_vk', wr: 'mission_rollers' })[slot.slice(0, 2)] ?? 'mission_saints'

/** A place in the city. `y` is null until its height has been read from the game's own floor. */
export interface Spot {
  x: number
  y: number | null
  z: number
  /** Heading, radians: 0 looks along +Z, a quarter turn along +X. */
  yaw: number
}

export interface Enemy { char: string; weapon: string; tough: Toughness; spot: Spot }
export type Toughness = 'normal' | 'tough' | 'boss'
/** Hit points per toughness (null: the character's own). The game's missions give their tougher people 500 to 2000. */
export const HIT_POINTS: Record<Toughness, number | null> = { normal: null, tough: 500, boss: 2000 }

/** Something lying or standing there from the start: a weapon to find, a car to take. */
export interface Extra { kind: 'item' | 'vehicle'; type: string; spot: Spot }

interface StepBase {
  id: string
  /** What the player is told to do. */
  text: string
  /** Seconds to do it in; 0 for no limit. */
  timeLimit: number
}
export interface GoStep extends StepBase {
  kind: 'go'
  spot: Spot
  radius: number
  /** The id of the "take a vehicle" step whose vehicle has to be driven here; '' for any way of getting there. */
  bring: string
}
export interface FightStep extends StepBase { kind: 'fight'; enemies: Enemy[] }
export interface PickupStep extends StepBase { kind: 'pickup'; item: string; spot: Spot }
export interface TakeStep extends StepBase {
  kind: 'take'
  vehicle: string
  spot: Spot
  /** The mission fails if it is destroyed, from this step on. */
  protect: boolean
}
export interface WreckStep extends StepBase { kind: 'wreck'; vehicle: string; spot: Spot }
export interface HoldStep extends StepBase { kind: 'hold'; seconds: number; enemies: Enemy[] }
export type Step = GoStep | FightStep | PickupStep | TakeStep | WreckStep | HoldStep
export type StepKind = Step['kind']

export const STEP_KINDS: { kind: StepKind; label: string; what: string }[] = [
  { kind: 'go', label: 'Go to a place', what: 'Done when the player reaches the marked spot.' },
  { kind: 'fight', label: 'Beat a group', what: 'Done when everyone in the group is dead.' },
  { kind: 'pickup', label: 'Pick something up', what: 'Done when the player picks the item up.' },
  { kind: 'take', label: 'Take a vehicle', what: 'Done when the player is in its driving seat.' },
  { kind: 'wreck', label: 'Destroy a vehicle', what: 'Done when the vehicle is destroyed.' },
  { kind: 'hold', label: 'Hold out', what: 'Done when the clock runs out with the player still alive.' },
]
export const stepLabel = (k: StepKind) => STEP_KINDS.find((s) => s.kind === k)!.label

export interface Mission {
  format: 'sr1-mission-v1'
  id: string
  name: string
  author: string
  updated_at: string
  slot: Slot
  start: Spot | null
  steps: Step[]
  extras: Extra[]
  /** Paid once, the first time the mission is won. */
  cash: number
  respect: number
  /** 'intro': the marker appears once the first story mission is done. 'now': from the start of a new game. */
  opens: 'intro' | 'now'
  /** Whether the police stay out of it. */
  noPolice: boolean
  /** After it's won once, a marker at the start plays it again. */
  replay: boolean
  /** Shown when the clock runs out, and when a protected vehicle is lost. */
  failTime: string
  failVehicle: string
}

/** Gang characters the catalog lists, by gang: the ones that can be enemies. */
export const GANGS: { prefix: string; label: string; team: string }[] = [
  { prefix: 'LC_', label: 'Los Carnales', team: 'Los Carnales' },
  { prefix: 'VK_', label: 'Vice Kings', team: 'Vice Lords' },
  { prefix: 'WR_', label: 'Westside Rollerz', team: 'Rollerz' },
]
export const gangOf = (char: string) => GANGS.find((g) => char.toUpperCase().startsWith(g.prefix))

/** Weapons the game's own missions hand their enemies. */
export const ENEMY_WEAPONS = ['beretta', 'glock', 'tec9', 'mac10', 'ak47', 'm16', 'pump_action_shotgun', 'twelve_gauge', 'spas12', 'magnum', 'desert eagle', 'rpg_launcher', 'molotov', 'grenade', 'baseball_bat']
/** Items to pick up that the game's own missions and strongholds place. */
export const PICKUPS: [string, string][] = [['Keys', 'keys'], ['Pile of money', 'big_money'], ['Bomb', 'bombsml']]

export const MAX_STEPS = 20
/** People alive in one group: the game keeps about 12 different people's models at a time. */
export const MAX_GROUP = 12

const uid = () => crypto.randomUUID()
export const spot = (x: number, z: number, y: number | null = null, yaw = 0): Spot => ({ x, y, z, yaw })

/** A slot no other mission here uses, or the first when they're all taken. */
export const freeSlot = (used: Iterable<string>): Slot => { const u = new Set(used); return SLOTS.find((s) => !u.has(s)) ?? SLOTS[0] }

export function newMission(name = 'New mission', used: Iterable<string> = []): Mission {
  return {
    format: 'sr1-mission-v1', id: uid(), name, author: '', updated_at: new Date().toISOString(), slot: freeSlot(used),
    start: null, steps: [], extras: [], cash: 500, respect: 0, opens: 'intro', noPolice: true, replay: true,
    failTime: 'You ran out of time.', failVehicle: 'The vehicle was destroyed.',
  }
}

export const newEnemy = (at: Spot, like?: Enemy): Enemy => ({ char: like?.char ?? 'VK_X_M_Thug1-02', weapon: like?.weapon ?? 'beretta', tough: like?.tough ?? 'normal', spot: at })

const DEFAULT_TEXT: Record<StepKind, string> = {
  go: 'Go to the marked spot.', fight: 'Take them all out.', pickup: 'Pick up the package.', take: 'Get in the car.', wreck: 'Destroy the car.', hold: 'Stay alive.',
}

/** A new step at a place (its first enemy, item or vehicle goes there). */
export function newStep(kind: StepKind, at: Spot): Step {
  const base = { id: uid(), text: DEFAULT_TEXT[kind], timeLimit: 0 }
  if (kind === 'go') return { ...base, kind, spot: at, radius: 3, bring: '' }
  if (kind === 'fight') return { ...base, kind, enemies: [newEnemy(at)] }
  if (kind === 'pickup') return { ...base, kind, item: 'keys', spot: at }
  if (kind === 'take') return { ...base, kind, vehicle: 'car_2dr_standard02', spot: at, protect: true }
  if (kind === 'wreck') return { ...base, kind, vehicle: 'car_4dr_lowrider01', spot: at }
  return { ...base, kind, seconds: 60, enemies: [newEnemy(at)] }
}

/** Every spot a step places, with what it is. */
export function stepSpots(s: Step): { what: string; spot: Spot }[] {
  if (s.kind === 'fight' || s.kind === 'hold') return s.enemies.map((e, i) => ({ what: `enemy ${i + 1}`, spot: e.spot }))
  return [{ what: s.kind === 'go' ? 'place' : s.kind === 'pickup' ? 'item' : 'vehicle', spot: s.spot }]
}
/** Where a step happens: the middle of its spots. */
export function stepCentre(s: Step): { x: number; z: number; y: number | null } | null {
  const all = stepSpots(s)
  if (!all.length) return null
  return { x: all.reduce((a, p) => a + p.spot.x, 0) / all.length, z: all.reduce((a, p) => a + p.spot.z, 0) / all.length, y: all[0].spot.y }
}

const num = (v: unknown, d: number, lo = -1e5, hi = 1e6) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d)
const str = (v: unknown, d = '', max = 200) => (typeof v === 'string' ? v.slice(0, max) : d)
const ID = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,47}$/
/** A game identifier from a file someone sent: the plain characters the game's names use, or the fallback. */
const ident = (v: unknown, d: string) => (typeof v === 'string' && ID.test(v) ? v : d)
const readSpot = (v: any): Spot | null => (v && typeof v === 'object' && Number.isFinite(v.x) && Number.isFinite(v.z) ? { x: num(v.x, 0), y: v.y === null || v.y === undefined ? null : num(v.y, 0), z: num(v.z, 0), yaw: num(v.yaw, 0, -100, 100) } : null)
const list = (v: unknown): any[] => (Array.isArray(v) ? v : [])

/** Reads a saved or shared mission, keeping only what this version knows. Throws when it isn't one. */
export function readMission(raw: unknown): Mission {
  const m = raw as any
  if (!m || typeof m !== 'object' || m.format !== 'sr1-mission-v1') throw new Error("That file isn't a Map Studio mission.")
  const base = newMission(str(m.name, 'Mission', 60))
  const enemies = (v: unknown): Enemy[] => list(v).slice(0, 40).flatMap((e) => {
    const at = readSpot(e?.spot)
    return at ? [{ char: ident(e.char, 'VK_X_M_Thug1-02'), weapon: ident(e.weapon, 'beretta'), tough: (e.tough in HIT_POINTS ? e.tough : 'normal') as Toughness, spot: at }] : []
  })
  const steps = list(m.steps).slice(0, MAX_STEPS).flatMap((s): Step[] => {
    const b = { id: str(s?.id, '', 60) || uid(), text: str(s?.text), timeLimit: num(s?.timeLimit, 0, 0, 3600) }
    const at = readSpot(s?.spot)
    switch (s?.kind) {
      case 'fight': return [{ ...b, kind: 'fight', enemies: enemies(s.enemies) }]
      case 'hold': return [{ ...b, kind: 'hold', seconds: num(s.seconds, 60, 5, 3600), enemies: enemies(s.enemies) }]
      case 'go': return at ? [{ ...b, kind: 'go', spot: at, radius: num(s.radius, 3, 0.5, 50), bring: str(s.bring, '', 60) }] : []
      case 'pickup': return at ? [{ ...b, kind: 'pickup', spot: at, item: ident(s.item, 'keys') }] : []
      case 'take': return at ? [{ ...b, kind: 'take', spot: at, vehicle: ident(s.vehicle, 'car_2dr_standard02'), protect: s.protect !== false }] : []
      case 'wreck': return at ? [{ ...b, kind: 'wreck', spot: at, vehicle: ident(s.vehicle, 'car_4dr_lowrider01') }] : []
      default: return []
    }
  })
  return {
    ...base, id: str(m.id, '', 60) || base.id, author: str(m.author, '', 60), updated_at: str(m.updated_at, base.updated_at, 40),
    slot: SLOTS.includes(m.slot) ? m.slot : base.slot, start: readSpot(m.start), steps,
    extras: list(m.extras).slice(0, 40).flatMap((e): Extra[] => { const at = readSpot(e?.spot); return at && (e.kind === 'item' || e.kind === 'vehicle') ? [{ kind: e.kind, type: ident(e.type, e.kind === 'item' ? 'ak47' : 'car_2dr_standard02'), spot: at }] : [] }),
    cash: Math.round(num(m.cash, 500, 0, 100000)), respect: Math.round(num(m.respect, 0, 0, 10000)),
    opens: m.opens === 'now' ? 'now' : 'intro', noPolice: m.noPolice !== false, replay: m.replay !== false,
    failTime: str(m.failTime, base.failTime), failVehicle: str(m.failVehicle, base.failVehicle),
  }
}
