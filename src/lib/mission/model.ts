// Missions for the game's own city, made without code: a start, then steps in order (go somewhere, beat a group,
// pick something up, take a vehicle, wreck one, hold out, protect someone, bring someone along, lose the police),
// each with its text and what makes it fail, and whatever else stands around. This file is the saved shape and its
// rules; script.ts writes the game script, cts.ts the placed things, mod.ts the mod.
//
// How the game takes a mission (research report BF): scripts register one by name (`mission_add`), and starting it
// loads <name>.lua and <name>.cts. The mod loader can only replace files that are already in the game's packfiles,
// so a mission takes over a leftover pair of files the finished game never loads (SLOTS). No story mission is
// touched. Everything here is in game coordinates: metres, heading in radians, 0 = +Z.
import { catalogs } from '../catalogs'
import { readMarker, type OwnMarker } from './marker'
import { prefs } from '../prefs'

/**
 * Leftover file pairs a mission can use: cutscenes that were cut from the game, whose script and placed things are
 * still in misc.vpp_xbox2 but which nothing plays (and whose own packfiles aren't there). The name matters twice.
 * It has to begin with tss, lc, vk or wr: the game works out the gang from that, and without one it never shows the
 * passed or failed screen, so the mission would never end. And no name may begin with another here: when a mission
 * ends, the game unloads every placed thing whose name begins with the mission's.
 */
export const SLOTS = ['lc07_scene02b', 'lc07_scene02a', 'vk09_scene03'] as const
export type Slot = (typeof SLOTS)[number]
/**
 * How a mission shows in the game: a gang's map icon, its emblem turning in a column of light, and its name on the
 * title. The game takes it from the start of the mission's name; the mod answers with this one (game-mod/looks.lua).
 */
export const LOOKS = [
  { id: 'tss', label: 'Saints, purple', icon: 'map_start_mission_3ss', effect: 'mission_saints' },
  { id: 'lc', label: 'Los Carnales, red', icon: 'map_start_mission_lc', effect: 'mission_gang_carn' },
  { id: 'vk', label: 'Vice Kings, yellow', icon: 'map_start_mission_vk', effect: 'mission_vk' },
  { id: 'wr', label: 'Westside Rollerz, blue', icon: 'map_start_mission_wr', effect: 'mission_rollers' },
] as const
export type Look = (typeof LOOKS)[number]['id']
export const lookOf = (m: Pick<Mission, 'look'>) => LOOKS.find((l) => l.id === m.look) ?? LOOKS[0]
/** The look its slot's name gives a mission without the mod's say: what missions had before there was a choice. */
const slotLook = (slot: string): Look => LOOKS.find((l) => slot.startsWith(l.id))?.id ?? 'tss'

/** A place in the city. `y` is null until its height has been read from the game's own floor. */
export interface Spot {
  x: number
  y: number | null
  z: number
  /** Heading, radians: 0 looks along +Z, a quarter turn along +X. */
  yaw: number
}

/** Someone on the player's side: a person to protect or to bring along. `weapon` '' for empty hands. */
export interface Friend { char: string; weapon: string; tough: Toughness }
export interface Enemy {
  char: string; weapon: string; tough: Toughness; spot: Spot
  /** When they appear; not given: with the step. */
  comes?: Comes
  /** 'time': seconds into the step. 'near': metres from the player. 'wave': which wave, 2 or more. */
  at?: number
  /** The step can be done with them still alive. */
  spare?: boolean
}
/** With the step, some seconds later, once the player is close, or once everyone before them is beaten. */
export type Comes = 'start' | 'time' | 'near' | 'wave'
export const COMES: { id: Comes; label: string; at: number; unit: string }[] = [
  { id: 'start', label: 'with the step', at: 0, unit: '' },
  { id: 'time', label: 'after some time', at: 15, unit: 's' },
  { id: 'near', label: 'when the player is close', at: 25, unit: 'm' },
  { id: 'wave', label: 'when the ones before are beaten', at: 2, unit: '' },
]
export type Toughness = 'normal' | 'tough' | 'boss'
/** Hit points per toughness (null: the character's own). The game's missions give their tougher people 500 to 2000. */
export const HIT_POINTS: Record<Toughness, number | null> = { normal: null, tough: 500, boss: 2000 }

/** Something or someone put into the city for the mission: a weapon to find, a car across the road, a guard. */
export interface Extra {
  kind: 'item' | 'vehicle' | 'person'; type: string; spot: Spot
  /** The id of the step it appears with; not given: it's there from the start. */
  since?: string
  /** People only. */
  role?: Role; weapon?: string; tough?: Toughness
  /** The mission fails if they die. */
  vital?: boolean
}
export type Role = 'bystander' | 'friend' | 'guard'
export const ROLES: [Role, string][] = [['bystander', 'just stands there'], ['friend', 'on your side'], ['guard', 'attacks you']]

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
  /** The id of the step whose vehicle has to be driven here, or whose person has to come; '' for any way of getting there. */
  bring: string
}
/** `locals`: the gang that lives there may join in. Not given: its people stay away, or they'd decide the fight themselves. */
interface CrewBase extends StepBase { enemies: Enemy[]; locals?: boolean }
export interface FightStep extends CrewBase { kind: 'fight' }
export interface PickupStep extends StepBase { kind: 'pickup'; item: string; spot: Spot }
export interface TakeStep extends StepBase {
  kind: 'take'
  vehicle: string
  spot: Spot
  /** The mission fails if it is destroyed, from this step on. */
  protect: boolean
}
export interface WreckStep extends StepBase { kind: 'wreck'; vehicle: string; spot: Spot }
export interface HoldStep extends CrewBase { kind: 'hold'; seconds: number }
export interface ProtectStep extends CrewBase {
  kind: 'protect'
  friend: Friend
  spot: Spot
  /** How long; 0: until the attackers are beaten. */
  seconds: number
}
/** Someone who joins the player and follows, until a later "go" step they're brought to. */
export interface MeetStep extends StepBase { kind: 'meet'; friend: Friend; spot: Spot }
/** The police come after the player: done when they've been lost. */
export interface LoseStep extends StepBase { kind: 'lose'; stars: number }
export type Step = GoStep | FightStep | PickupStep | TakeStep | WreckStep | HoldStep | ProtectStep | MeetStep | LoseStep
export type StepKind = Step['kind']

export const STEP_KINDS: { kind: StepKind; label: string; what: string }[] = [
  { kind: 'go', label: 'Go to a place', what: 'Done when the player reaches the marked spot.' },
  { kind: 'fight', label: 'Beat a group', what: 'Done when everyone in the group is dead.' },
  { kind: 'pickup', label: 'Pick something up', what: 'Done when the player picks the item up.' },
  { kind: 'take', label: 'Take a vehicle', what: 'Done when the player is in its driving seat.' },
  { kind: 'wreck', label: 'Destroy a vehicle', what: 'Done when the vehicle is destroyed.' },
  { kind: 'hold', label: 'Hold out', what: 'Done when the clock runs out with the player still alive.' },
  { kind: 'protect', label: 'Protect someone', what: 'Done when the attackers are beaten, or the clock runs out. Fails if the person dies.' },
  { kind: 'meet', label: 'Bring someone along', what: 'Done when the player reaches them. They follow from then on, and the mission fails if they die or are left behind.' },
  { kind: 'lose', label: 'Lose the police', what: 'The police come after the player. Done when they have been shaken off.' },
]
export const stepLabel = (k: StepKind) => STEP_KINDS.find((s) => s.kind === k)!.label

export interface Mission {
  format: 'sr1-mission-v1'
  id: string
  name: string
  author: string
  updated_at: string
  slot: Slot
  look: Look
  /** A marker in the player's own colour, with their own logo; not given: the gang's. */
  marker?: OwnMarker
  start: Spot | null
  steps: Step[]
  extras: Extra[]
  /** Paid once, the first time the mission is won. */
  cash: number
  respect: number
  /** What the player is given at the start (START_WEAPONS), the first one in hand. */
  weapons: string[]
  /** 'intro': the marker appears once the first story mission is done. 'now': from the start of a new game. */
  opens: 'intro' | 'now'
  /** Whether the police stay out of it. */
  noPolice: boolean
  /** After it's won once, a marker at the start plays it again. */
  replay: boolean
  /** Shown when the clock runs out, and when a protected vehicle is lost. */
  failTime: string
  failVehicle: string
  /** Shown when someone who has to live dies, and when someone who follows is left behind. */
  failFriend: string
  failBehind: string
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

/** The game's own people for the player's side: the Saints in its story, and the gang's members. */
export const FRIENDS: [string, string][] = [
  ['TS_X_M_Thug1-01', 'Saint, thug'], ['TS_X_M_Thug2-01', 'Saint, thug 2'], ['TS_X_M_Killa-A', 'Saint, killer'], ['TS_X_M_KillaB', 'Saint, killer 2'],
  ['TS_A_M_JohnnyGat', 'Johnny Gat'], ['TS_B_M_Dex-01', 'Dex'], ['TS_W_M_Troy-01', 'Troy'], ['TS_B_M_Julius', 'Julius'], ['TS_A_F_Lin', 'Lin'], ['VK_B_F_Aisha', 'Aisha'],
]
/** People of the city who can stand around. */
export const BYSTANDERS: [string, string][] = [
  ['PD_X_M_GenericYoung-01', 'Young man'], ['PD_X_M_GenericYoung-02', 'Young man 2'], ['PD_X_M_MiddleAge-02', 'Man, middle-aged'], ['PD_X_M_HighIncome', 'Rich man'],
  ['pd_x_m_businessman-01', 'Businessman'], ['PD_X_F_BusinessWoman-01', 'Businesswoman'], ['PD_X_M_Hustler-01', 'Hustler'],
]
/** The game's loose objects that look like something in a street (it has no walls, ramps or cones to place; the bomb and the bottle are with the weapons). */
export const OBJECTS: [string, string][] = [
  ['first_aid_box', 'First aid box'], ['big_money', 'Pile of money'], ['race_barrel', 'Barrel'], ['spike_strip', 'Spike strip'], ['stolen_goods', 'Box'], ['stolen_goods_tss', 'Cardboard box, Saints'],
  ['stolen_goods_lc', 'Cardboard box, Los Carnales'], ['stolen_goods_vk', 'Cardboard box, Vice Kings'], ['stolen_goods_wr', 'Cardboard box, Rollerz'], ['chairjohnny', 'Chair'], ['walker', 'Walking frame'],
  ['jackhammer', 'Jackhammer'], ['keys', 'Keys'], ['CD_collect', 'CD'], ['newspapera', 'Newspaper'], ['bouquet', 'Flowers'], ['burgera', 'Burger'], ['donut', 'Doughnut'], ['large_softdrink', 'Soft drink'],
]

/** Weapons that can lie on the ground: two of the catalog's are only ever in someone's hand. */
export const WEAPONS: [string, string][] = catalogs.weapons.filter(([, id]) => id !== 'briefcaseL' && id !== 'pimpcup')

/** Weapons a mission can hand the player at its start, with the rounds that come with each. */
export const START_WEAPONS: readonly { id: string; label: string; rounds: number }[] = [
  ['beretta', 'Beretta', 60], ['glock', 'NR4 (Glock)', 60], ['desert eagle', 'Desert Eagle', 40], ['magnum', 'Magnum', 36], ['tec9', 'TEC-9', 200], ['mac10', 'MAC-10', 200],
  ['pump_action_shotgun', 'Pump Shotgun', 32], ['twelve_gauge', 'Sawn-Off', 30], ['spas12', 'SPAS-12', 35], ['ak47', 'AK-47', 150], ['m16', 'M16', 160], ['sniper_rifle', 'Sniper Rifle', 25],
  ['rpg_launcher', 'RPG', 6], ['grenade', 'Grenades', 6], ['pipe_bomb', 'Pipe Bombs', 6], ['molotov', 'Molotovs', 6], ['baseball_bat', 'Baseball Bat', 1], ['knife', 'Knife', 1],
].map(([id, label, rounds]) => ({ id, label, rounds }) as { id: string; label: string; rounds: number })
export const MAX_START_WEAPONS = 4
/** Weapons that share a place in the player's hands: one of each at most, like the game's own pickups. */
const KINDS = [
  ['baseball_bat', 'knife'], ['beretta', 'glock', 'desert eagle', 'magnum'], ['tec9', 'mac10'], ['pump_action_shotgun', 'twelve_gauge', 'spas12'],
  ['ak47', 'm16', 'sniper_rifle'], ['rpg_launcher'], ['grenade', 'pipe_bomb', 'molotov'],
]
const kindOf = (id: string) => KINDS.findIndex((k) => k.includes(id))
/** The starting weapons in a list from anywhere: ones we know, in order, the first of each kind. */
export function startWeaponsIn(ids: unknown): typeof START_WEAPONS {
  const kinds = new Set<number>()
  return (Array.isArray(ids) ? ids : []).flatMap((id) => {
    const w = START_WEAPONS.find((x) => x.id === id), kind = kindOf(id)
    if (!w || kinds.has(kind)) return []
    kinds.add(kind)
    return [w]
  })
}
/** The ones that can still be added: none of a kind that's there already. */
export function moreWeapons(ids: unknown): typeof START_WEAPONS {
  const kinds = new Set(startWeaponsIn(ids).map((w) => kindOf(w.id)))
  return START_WEAPONS.filter((w) => !kinds.has(kindOf(w.id)))
}

export const MAX_STEPS = 20
/** People alive in one group: the game keeps about 12 different people's models at a time. */
export const MAX_GROUP = 12
/** Everyone in one step, the later waves included. */
export const MAX_CROWD = 24
export const MAX_EXTRAS = 40
/** The game lets three people follow the player. */
export const MAX_PARTY = 3

const uid = () => crypto.randomUUID()
export const spot = (x: number, z: number, y: number | null = null, yaw = 0): Spot => ({ x, y, z, yaw })

/** A slot no other mission here uses, or the first when they're all taken. */
export const freeSlot = (used: Iterable<string>): Slot => { const u = new Set(used); return SLOTS.find((s) => !u.has(s)) ?? SLOTS[0] }

export function newMission(name = 'New mission', used: Iterable<string> = []): Mission {
  return {
    format: 'sr1-mission-v1', id: uid(), name, author: prefs().playerName.trim(), updated_at: new Date().toISOString(), slot: freeSlot(used), look: 'tss',
    start: null, steps: [], extras: [], cash: 500, respect: 0, weapons: [], opens: 'intro', noPolice: true, replay: true,
    failTime: 'You ran out of time.', failVehicle: 'The vehicle was destroyed.', failFriend: 'Someone you needed alive has died.', failBehind: 'You left them behind.',
  }
}

export const newEnemy = (at: Spot, like?: Enemy): Enemy => ({ char: like?.char ?? 'VK_X_M_Thug1-02', weapon: like?.weapon ?? 'beretta', tough: like?.tough ?? 'normal', spot: at, ...(like?.comes ? { comes: like.comes, at: like.at } : {}), ...(like?.spare ? { spare: true } : {}) })
export const newFriend = (): Friend => ({ char: 'TS_X_M_Thug1-01', weapon: 'beretta', tough: 'tough' })

const DEFAULT_TEXT: Record<StepKind, string> = {
  go: 'Go to the marked spot.', fight: 'Take them all out.', pickup: 'Pick up the package.', take: 'Get in the car.', wreck: 'Destroy the car.', hold: 'Stay alive.',
  protect: 'Keep them alive.', meet: 'Go and get your friend.', lose: 'Lose the police.',
}

/** A new step at a place (its first enemy, item or vehicle goes there). */
export function newStep(kind: StepKind, at: Spot): Step {
  const base = { id: uid(), text: DEFAULT_TEXT[kind], timeLimit: 0 }
  if (kind === 'go') return { ...base, kind, spot: at, radius: 3, bring: '' }
  if (kind === 'fight') return { ...base, kind, enemies: [newEnemy(at)] }
  if (kind === 'pickup') return { ...base, kind, item: 'keys', spot: at }
  if (kind === 'take') return { ...base, kind, vehicle: 'car_2dr_standard02', spot: at, protect: true }
  if (kind === 'wreck') return { ...base, kind, vehicle: 'car_4dr_lowrider01', spot: at }
  if (kind === 'protect') return { ...base, kind, friend: newFriend(), spot: at, enemies: [], seconds: 0 }
  if (kind === 'meet') return { ...base, kind, friend: newFriend(), spot: at }
  if (kind === 'lose') return { ...base, kind, stars: 2 }
  return { ...base, kind, seconds: 60, enemies: [newEnemy(at)] }
}

/** The steps with a group of enemies. */
export type CrewStep = FightStep | HoldStep | ProtectStep
export const hasCrew = (s: Step | undefined): s is CrewStep => !!s && 'enemies' in s
export const comesOf = (e: Enemy): Comes => e.comes ?? 'start'

/** A step's enemies by when they appear: each batch is one group in the game. The first ones first, then by time, by distance, and wave after wave. */
export function batches(s: CrewStep): { comes: Comes; at: number; who: number[] }[] {
  const out = new Map<string, { comes: Comes; at: number; who: number[] }>()
  s.enemies.forEach((e, i) => {
    const comes = comesOf(e), at = comes === 'start' ? 0 : e.at ?? COMES.find((c) => c.id === comes)!.at, k = comes + at
    if (!out.has(k)) out.set(k, { comes, at, who: [] })
    out.get(k)!.who.push(i)
  })
  const order = COMES.map((c) => c.id)
  return [...out.values()].sort((a, b) => order.indexOf(a.comes) - order.indexOf(b.comes) || a.at - b.at)
}
/** The most people of a step who can be alive at the same time: each wave waits for the ones before it. */
export function atOnce(s: CrewStep): number {
  const b = batches(s), n = (c: Comes) => b.filter((x) => x.comes === c).reduce((a, x) => a + x.who.length, 0), others = n('time') + n('near')
  return (s.kind === 'protect' ? 1 : 0) + others + Math.max(n('start'), 0, ...b.filter((x) => x.comes === 'wave').map((x) => x.who.length))
}
/** The last "go" step someone or something is brought to: they stay there. -1 when never. */
export const lastBring = (m: Pick<Mission, 'steps'>, id: string) => m.steps.reduce((a, s, i) => (s.kind === 'go' && s.bring === id ? i : a), -1)

/** Every spot a step places, with what it is. */
export function stepSpots(s: Step): { what: string; spot: Spot }[] {
  if (s.kind === 'lose') return []
  if (hasCrew(s)) return [...(s.kind === 'protect' ? [{ what: 'person', spot: s.spot }] : []), ...s.enemies.map((e, i) => ({ what: `enemy ${i + 1}`, spot: e.spot }))]
  return [{ what: s.kind === 'go' ? 'place' : s.kind === 'pickup' ? 'item' : s.kind === 'meet' ? 'person' : 'vehicle', spot: s.spot }]
}
/** Where a step happens: the middle of its spots. */
export function stepCentre(s: Step): { x: number; z: number; y: number | null } | null {
  const all = s.kind === 'protect' ? [{ spot: s.spot }] : stepSpots(s)
  if (!all.length) return null
  return { x: all.reduce((a, p) => a + p.spot.x, 0) / all.length, z: all.reduce((a, p) => a + p.spot.z, 0) / all.length, y: all[0].spot.y }
}

/** Where the player stands when a test begins at step `from` (0 is the first): where the step before it happened. */
export function placeBefore(m: Mission, from: number): Spot | null {
  for (let i = Math.min(from, m.steps.length) - 1; i >= 0; i--) { const s = stepSpots(m.steps[i])[0]; if (s) return s.spot }
  return m.start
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
  const tough = (v: unknown, d: Toughness = 'normal') => (typeof v === 'string' && Object.hasOwn(HIT_POINTS, v) ? v : d) as Toughness
  const enemies = (v: unknown): Enemy[] => list(v).slice(0, 40).flatMap((e) => {
    const at = readSpot(e?.spot), comes = COMES.find((c) => c.id === e?.comes && c.id !== 'start')
    return at ? [{ char: ident(e.char, 'VK_X_M_Thug1-02'), weapon: ident(e.weapon, 'beretta'), tough: tough(e.tough), spot: at,
      ...(comes ? { comes: comes.id, at: comes.id === 'wave' ? Math.round(num(e.at, 2, 2, 9)) : num(e.at, comes.at, 1, 600) } : {}), ...(e.spare === true ? { spare: true } : {}) }] : []
  })
  const friend = (v: any): Friend => ({ char: ident(v?.char, 'TS_X_M_Thug1-01'), weapon: v?.weapon === '' ? '' : ident(v?.weapon, 'beretta'), tough: tough(v?.tough, 'tough') })
  const steps = list(m.steps).slice(0, MAX_STEPS).flatMap((s): Step[] => {
    const b = { id: str(s?.id, '', 60) || uid(), text: str(s?.text), timeLimit: num(s?.timeLimit, 0, 0, 3600) }
    const at = readSpot(s?.spot), locals = s?.locals === true ? { locals: true } : {}
    switch (s?.kind) {
      case 'fight': return [{ ...b, kind: 'fight', enemies: enemies(s.enemies), ...locals }]
      case 'hold': return [{ ...b, kind: 'hold', seconds: num(s.seconds, 60, 5, 3600), enemies: enemies(s.enemies), ...locals }]
      case 'go': return at ? [{ ...b, kind: 'go', spot: at, radius: num(s.radius, 3, 0.5, 50), bring: str(s.bring, '', 60) }] : []
      case 'pickup': return at ? [{ ...b, kind: 'pickup', spot: at, item: ident(s.item, 'keys') }] : []
      case 'take': return at ? [{ ...b, kind: 'take', spot: at, vehicle: ident(s.vehicle, 'car_2dr_standard02'), protect: s.protect !== false }] : []
      case 'protect': return at ? [{ ...b, kind: 'protect', spot: at, friend: friend(s.friend), enemies: enemies(s.enemies), seconds: num(s.seconds, 0, 0, 3600), ...locals }] : []
      case 'meet': return at ? [{ ...b, kind: 'meet', spot: at, friend: friend(s.friend) }] : []
      case 'lose': return [{ ...b, kind: 'lose', stars: Math.round(num(s.stars, 2, 1, 5)) }]
      case 'wreck': return at ? [{ ...b, kind: 'wreck', spot: at, vehicle: ident(s.vehicle, 'car_4dr_lowrider01') }] : []
      default: return []
    }
  })
  const slot: Slot = SLOTS.includes(m.slot) ? m.slot : base.slot
  const marker = readMarker(m.marker)
  return {
    ...base, ...(marker ? { marker } : {}), id: str(m.id, '', 60) || base.id, author: str(m.author, '', 60), updated_at: str(m.updated_at, base.updated_at, 40),
    slot, look: LOOKS.find((l) => l.id === m.look)?.id ?? slotLook(slot), start: readSpot(m.start), steps,
    extras: list(m.extras).slice(0, MAX_EXTRAS).flatMap((e): Extra[] => {
      const at = readSpot(e?.spot)
      if (!at || !['item', 'vehicle', 'person'].includes(e.kind)) return []
      const since = steps.some((s) => s.id === e.since) ? { since: e.since as string } : {}
      if (e.kind !== 'person') return [{ kind: e.kind, type: ident(e.type, e.kind === 'item' ? 'ak47' : 'car_2dr_standard02'), spot: at, ...since }]
      return [{ kind: 'person', type: ident(e.type, 'PD_X_M_GenericYoung-01'), spot: at, ...since, role: ROLES.find(([r]) => r === e.role)?.[0] ?? 'bystander', weapon: e.weapon ? ident(e.weapon, '') : '', tough: tough(e.tough), vital: e.vital === true }]
    }),
    cash: Math.round(num(m.cash, 500, 0, 100000)), respect: Math.round(num(m.respect, 0, 0, 10000)),
    weapons: startWeaponsIn(m.weapons).map((w) => w.id).slice(0, MAX_START_WEAPONS),
    opens: m.opens === 'now' ? 'now' : 'intro', noPolice: m.noPolice !== false, replay: m.replay !== false,
    failTime: str(m.failTime, base.failTime), failVehicle: str(m.failVehicle, base.failVehicle), failFriend: str(m.failFriend, base.failFriend), failBehind: str(m.failBehind, base.failBehind),
  }
}
