// The player's own labels for models from their game ("Check game pieces"): what a model really is when the rules
// got it wrong (a light rig called a building, a wall panel called a prop), which settings it suits, that it was
// checked and is right, for buildings how solid it is at eye height once measured, and corrections to its
// placement rule (on a wall, not the ground; never without its base). Also the player's corrections to the city's
// groups and modules (cityModules.ts), and what the last saved backup held (labelBackup.ts). Kept in this browser
// with the library (never uploaded); the new map wizard picks by them, on top of identify(), placementOf(), groups()
// and cityModules().
import { create } from 'zustand'
import { openDb } from '../db'
import type { WizardSetting } from '../mapWizard'
import type { GameObjectEntry } from './indexer'
import { checkedOf } from './checked'
import type { Corrected } from './checkedSets'
import { identify, identifyByRules, type GameIdentity, type GameRole, type PropKind } from './identity'
import { placementOf, type PlacementRule, type Side } from './cityModules'
import type { Library } from './placement'

export interface GameLabel {
  /** Checked by the player and right as it is. */
  ok?: boolean
  /** With `ok`: said of the model as it was seen to be (checked.ts). Without it, of what the rules made of it, before that. */
  seen?: boolean
  role?: GameRole
  kind?: PropKind
  settings?: WizardSetting[]
  /** Buildings: share of the model solid at eye height, seen side-on (wizardBuild.ts eyeCover). */
  cover?: number
  /** What it is to look at, and how it is put together, when the catalogue got it wrong (catalog.ts). */
  form?: import('./catalog').Form
  structure?: import('./catalog').Structure
  /** Corrections to its placement rule: each field set replaces the rules' (null clears it). */
  place?: PlacementFix
}

/** Corrections to a placement rule; `ok`: checked and right as the rules have it. */
export interface PlacementFix {
  ok?: boolean
  /** As GameLabel.seen. */
  seen?: boolean
  attach?: PlacementRule['attach']
  facing?: Side | null
  needs?: string[]
  onlyOn?: string[]
  clearFront?: number | null
  reach?: PlacementRule['reach'] | null
  mayVary?: PlacementRule['mayVary']
  coverHeight?: number | null
  seeThrough?: boolean | null
  mountHeight?: number | null
}

export type GameLabels = Record<string, GameLabel>

const KEY = 'gameObjects:labels'

interface LabelsState {
  labels: GameLabels
  /** Bumped on every change, so what is worked out from the labels is worked out again. */
  version: number
  loaded: boolean
}

export const useGameLabels = create<LabelsState>(() => ({ labels: {}, version: 0, loaded: false }))

const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const store = async (mode: IDBTransactionMode) => (await openDb()).transaction('meta', mode).objectStore('meta')

/** Whether the last change couldn't be kept in this browser (it lasts this tab only). */
export const useLabelStorage = create<{ failed: boolean }>(() => ({ failed: false }))

let loading: Promise<GameLabels> | null = null

/** The stored labels (read once per tab). */
export function loadLabels(): Promise<GameLabels> {
  return (loading ??= (async () => {
    let labels: GameLabels = {}
    try { labels = (await req((await store('readonly')).get(KEY)) as GameLabels | undefined) ?? {} } catch { /* storage blocked: this tab only */ }
    useGameLabels.setState((s) => ({ labels: { ...labels, ...s.labels }, version: s.version + 1, loaded: true }))
    return useGameLabels.getState().labels
  })())
}

/** Changes some models' labels (undefined fields are cleared; null removes a label) and keeps them. */
export const setLabels = (patch: Record<string, GameLabel | null>) => {
  const now = useGameLabels.getState().labels
  return change({ labels: stampAll(now, patch, (was, l) => (l.place ? { ...l, place: stamped(was?.place, l.place) } : l)) }, true)
}

/** A new "right as it is" says it was given with what was seen on show; an older one keeps what it was said of. */
function stamped<T extends { ok?: boolean; seen?: boolean }>(was: T | undefined, next: T): T {
  if (!('ok' in next) && !('seen' in next)) return next
  const { seen: _, ...rest } = next, seen = next.ok ? (was?.ok ? was.seen : true) : undefined
  return { ...rest, ...(seen ? { seen } : 'ok' in next ? { seen: undefined } : {}) } as T
}
const stampAll = <T extends { ok?: boolean; seen?: boolean }>(now: Record<string, T>, patch: Record<string, T | null>, more: (was: T | undefined, l: T) => T = (_, l) => l) =>
  Object.fromEntries(Object.entries(patch).map(([id, l]) => [id, l && more(now[id], stamped(now[id], l))]))

/** Everything the player set by hand: labels for models, corrections to groups and to modules. */
export interface LabelSet { labels: GameLabels; groups: Record<string, CityLabel>; modules: Record<string, CityLabel> }
/** Changes to a LabelSet, by id; null removes one. */
export type LabelPatch = { [K in keyof LabelSet]?: Record<string, LabelSet[K][string] | null> }

export const labelSet = (): LabelSet => { const { groups, modules } = useCityLabels.getState(); return { labels: useGameLabels.getState().labels, groups, modules } }

/** Puts labels and corrections in place of the ones there now, whole (null removes one), and keeps them: for undo and import. */
export const replaceLabels = (patch: LabelPatch) => change(patch, false)

/** A list with a patch applied, each entry field by field (`merge`) or whole. */
function patched<T extends object>(list: Record<string, T>, patch: Record<string, T | null>, merge: boolean): Record<string, T> {
  const out = { ...list }
  for (const [id, l] of Object.entries(patch)) {
    const next = l && Object.fromEntries(Object.entries({ ...(merge ? out[id] : {}), ...l }).filter(([, v]) => v !== undefined)) as T
    // (What a correction was made for is nothing on its own.)
    if (next && Object.keys(next).some((k) => k !== 'mark')) out[id] = next
    else delete out[id]
  }
  return out
}
const applied = (set: LabelSet, patch: LabelPatch, merge: boolean): LabelSet => ({
  labels: patch.labels ? patched(set.labels, patch.labels, merge) : set.labels,
  groups: patch.groups ? patched(set.groups, patch.groups, merge) : set.groups,
  modules: patch.modules ? patched(set.modules, patch.modules, merge) : set.modules,
})

const show = (set: LabelSet, patch: LabelPatch) => {
  if (patch.labels) useGameLabels.setState((s) => ({ labels: set.labels, version: s.version + 1, loaded: true }))
  if (patch.groups || patch.modules) useCityLabels.setState((s) => ({ groups: set.groups, modules: set.modules, version: s.version + 1 }))
}

async function readStored(s: IDBObjectStore): Promise<LabelSet> {
  const [labels, city] = await Promise.all([req(s.get(KEY)) as Promise<GameLabels | undefined>, req(s.get(CITY_KEY)) as Promise<Partial<CityLabels> | undefined>])
  return { labels: labels ?? {}, groups: city?.groups ?? {}, modules: city?.modules ?? {} }
}

/** Changes not stored yet, oldest first: one that couldn't be is tried again with the next. */
let waiting: { patch: LabelPatch; merge: boolean }[] = []

/**
 * Applies a patch to what is shown and to what is stored. The stored lists are read again as part of the same
 * write, so changes made in another tab, or stored labels not read yet, are never written over.
 */
async function change(patch: LabelPatch, merge: boolean) {
  show(applied(labelSet(), patch, merge), patch)
  waiting.push({ patch, merge })
  try {
    const s = await store('readwrite')
    const kept = new Promise<void>((ok, no) => { s.transaction.oncomplete = () => ok(); s.transaction.onabort = () => no(s.transaction.error) })
    kept.catch(() => {}) // (Said below, unless reading failed first.)
    const stored = await readStored(s)
    const now = [...waiting]
    const next = now.reduce((set, w) => applied(set, w.patch, w.merge), stored)
    if (next.labels !== stored.labels) s.put(next.labels, KEY)
    if (next.groups !== stored.groups || next.modules !== stored.modules) s.put({ groups: next.groups, modules: next.modules }, CITY_KEY)
    await kept
    waiting = waiting.filter((w) => !now.includes(w))
    useLabelStorage.setState({ failed: false })
  } catch { useLabelStorage.setState({ failed: true }) /* storage blocked or full: this tab only, for now */ }
}

/** Reads the stored labels and corrections again, to show what another tab changed. */
export async function refreshLabels() {
  if (waiting.length) return
  try {
    const set = await readStored(await store('readonly'))
    if (waiting.length) return
    const now = labelSet(), differs = (k: keyof LabelSet) => JSON.stringify(set[k]) !== JSON.stringify(now[k])
    show(set, { ...(differs('labels') ? { labels: {} } : {}), ...(differs('groups') || differs('modules') ? { groups: {} } : {}) })
  } catch { /* storage blocked: what this tab has */ }
}

const PLACED: ReadonlySet<GameRole> = new Set<GameRole>(['prop', 'building', 'fence'])
/**
 * Whether the player's word on this model is against what it was seen to be: their "right" from before that, another
 * role, a kind of prop for something that isn't one, or a form or structure for something never placed by itself.
 */
function overruled(e: GameObjectEntry, l: GameLabel | undefined): boolean {
  if (!l || !checkedOf(e.id)) return false
  const { role } = identify(e)
  if (l.role) return l.role !== role
  return (!!l.ok && !l.seen) || (!!l.kind && role !== 'prop') || (!!(l.form || l.structure) && !PLACED.has(role))
}

/** identify() with the player's labels on top. */
export function withLabels(labels: GameLabels, base: (e: GameObjectEntry) => GameIdentity = identify): (e: GameObjectEntry) => GameIdentity {
  return (e) => {
    const l = labels[e.id]
    const id = base === identify && overruled(e, l) ? identifyByRules(e) : base(e)
    if (!l || (!l.role && !l.kind && !l.settings)) return id
    const role = l.role ?? id.role
    const out: GameIdentity = { ...id, role, ...(l.settings ? { settings: l.settings } : {}) }
    if (role === 'prop') out.kind = l.kind ?? id.kind ?? 'clutter'
    else delete out.kind
    if (role === 'building' && !out.building) {
      const [w, d, h] = e.size
      out.building = { footprint: [Math.max(w, d), Math.min(w, d)], height: h, storeys: Math.max(1, Math.round(h / 3.5)) }
    } else if (role !== 'building') delete out.building
    return out
  }
}

/** placementOf() with the player's corrections on top; `base` gives the same rules worked out already. */
export function withPlacementLabels(labels: GameLabels, base: (e: GameObjectEntry, lib?: Library) => PlacementRule = placementOf): (e: GameObjectEntry, lib?: Library) => PlacementRule {
  return (e, lib) => {
    return playersRule(e, labels[e.id], base(e, lib), lib)
  }
}

/** The rule for one model once the player has had their say (`rule`: without). Where that is against what the model was seen to be, their corrections go on what the rules alone say. */
export function playersRule(e: GameObjectEntry, l: GameLabel | undefined, rule: PlacementRule, lib?: Library): PlacementRule {
  const fix = l?.place
  const against = overruled(e, l) || (!!fix && !!checkedOf(e.id) && (fix.ok ? !fix.seen : !!fix.attach && (fix.attach !== rule.attach || !!rule.onTop)))
  const from = against ? placementOf(e, lib, false) : rule
  return fix ? fixRule(from, fix) : from
}

/** A rule with corrections applied (a list left empty and a null clear the rules' answer). */
export function fixRule(rule: PlacementRule, fix: PlacementFix): PlacementRule {
  const out: PlacementRule = { ...rule }
  // Where it goes, as the player says: not on top of something else any more.
  if (fix.attach) delete out.onTop
  for (const [k, v] of Object.entries(fix) as [keyof PlacementFix, unknown][]) {
    if (k === 'ok' || k === 'seen' || v === undefined) continue
    const key = k as keyof PlacementRule
    if (v === null || (Array.isArray(v) && !v.length && key !== 'mayVary')) delete out[key]
    else (out as unknown as Record<string, unknown>)[key] = v
  }
  return out
}

// ---------------- groups and modules ----------------

/** The player's correction to one of the city's groups or modules. */
export interface CityLabel {
  /** Checked and right as it is. */
  ok?: boolean
  /** As GameLabel.seen, for checkedSets.ts. */
  seen?: boolean
  /** Wrong: never build with it. */
  drop?: boolean
  name?: string
  kind?: string
  settings?: WizardSetting[]
  note?: string
  /** The group or module it was made for: ids can go to another one when the library is rebuilt (matchCity). */
  mark?: CityMark
}

/** What tells a group (the models in it) or a module (its building and where that stands in the city, metres) from the others. */
export type CityMark = { parts: string[] } | { building: string; at: [number, number] }

export interface CityLabels { groups: Record<string, CityLabel>; modules: Record<string, CityLabel> }

const CITY_KEY = 'gameObjects:cityLabels'

export const useCityLabels = create<CityLabels & { version: number }>(() => ({ groups: {}, modules: {}, version: 0 }))

let cityLoading: Promise<CityLabels> | null = null

/** The stored corrections to groups and modules (read once per tab). */
export function loadCityLabels(): Promise<CityLabels> {
  return (cityLoading ??= (async () => {
    let stored: Partial<CityLabels> = {}
    try { stored = (await req((await store('readonly')).get(CITY_KEY)) as Partial<CityLabels> | undefined) ?? {} } catch { /* storage blocked: this tab only */ }
    useCityLabels.setState((s) => ({ groups: { ...stored.groups, ...s.groups }, modules: { ...stored.modules, ...s.modules }, version: s.version + 1 }))
    const { groups, modules } = useCityLabels.getState()
    return { groups, modules }
  })())
}

/** Changes the corrections to some groups or modules (undefined fields are cleared; null removes one) and keeps them. */
export const setCityLabels = (which: keyof CityLabels, patch: Record<string, CityLabel | null>) => change({ [which]: stampAll(useCityLabels.getState()[which], patch) }, true)

/** The player's corrections for groups() or cityModules() to go by: a set seen to be broken that they corrected is theirs to keep. */
export const correctionsTo = (labels: Record<string, CityLabel>): Corrected => (sets) => {
  const { keys } = matchCity(sets, labels)
  return new Map([...keys].map(([id, k]) => [id, labels[k]]))
}

/**
 * Gives corrections made before marks were kept the mark of the group or module they are for, from the library they
 * were made with: called with the old one when it is about to be replaced, the last time their ids surely fit.
 */
export async function markCorrections(old: { groups: Marked[]; modules: Marked[] }) {
  await loadCityLabels()
  const patch: LabelPatch = {}
  for (const which of ['groups', 'modules'] as const) {
    const byId = new Map(old[which].map((x) => [x.id, x])), labels = useCityLabels.getState()[which]
    const marks = Object.entries(labels).flatMap(([id, l]) => {
      const x = l.mark ? undefined : byId.get(id), mark = x && markOf(x)
      return mark ? [[id, { mark }] as const] : []
    })
    if (marks.length) patch[which] = Object.fromEntries(marks)
  }
  if (patch.groups || patch.modules) await change(patch, true)
}

/** A group or module, as far as finding its correction goes. */
export interface Marked { id: string; parts?: { id: string; at: number[]; layer?: string }[]; source?: { rect: number[] } }

/** What a correction to this group or module remembers it by. */
export function markOf(x: Marked): CityMark | undefined {
  if (!x.parts?.length) return undefined
  if (!x.source) return { parts: x.parts.map((p) => p.id).sort() }
  // (Its frame's middle moves with how far it reaches; where its building stands in the city doesn't.)
  const shell = x.parts.find((p) => p.layer === 'shell') ?? x.parts[0], r = x.source.rect
  return { building: shell.id, at: [(r[0] + r[2]) / 2 + shell.at[0], (r[1] + r[3]) / 2 + shell.at[2]].map((v) => Math.round(v * 10) / 10) as [number, number] }
}

/** Two marks are for the same group or module (a building's place is good to a metre). */
export function sameMark(a: CityMark, b: CityMark): boolean {
  if ('parts' in a) return 'parts' in b && a.parts.length === b.parts.length && a.parts.every((p, i) => p === b.parts[i])
  return 'building' in b && a.building === b.building && Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < 1
}

/** At least half of two groups' models are the same: one group that changed a little, not two. */
function alike(a: CityMark, b: CityMark): boolean {
  if (!('parts' in a) || !('parts' in b)) return false
  const left = [...b.parts]
  const both = a.parts.filter((p) => { const i = left.indexOf(p); if (i >= 0) left.splice(i, 1); return i >= 0 }).length
  return both * 2 >= a.parts.length + b.parts.length - both
}

/**
 * Which correction belongs to which group or module: `keys` by item id, and `lost`, the corrections whose group or
 * module isn't there any more. Module and second-group ids are numbered by rank, so after a rebuild an id can name
 * another one: a correction goes by what it was made for, and by id only when it doesn't say, or for a group that
 * changed a little.
 */
export function matchCity(items: Marked[], labels: Record<string, CityLabel>): { keys: Map<string, string>; lost: string[] } {
  const keys = new Map<string, string>()
  const all = Object.keys(labels)
  if (!all.length) return { keys, lost: [] }
  const byId = new Map(items.map((x) => [x.id, x]))
  const marks = new Map(items.map((x) => [x.id, markOf(x)]))
  const near = new Map<string, string[]>()
  const bin = (m: CityMark) => ('parts' in m ? m.parts.join() : m.building)
  for (const [id, m] of marks) if (m) (near.get(bin(m)) ?? near.set(bin(m), []).get(bin(m))!).push(id)
  const left: string[] = []
  for (const k of all) {
    const m = labels[k].mark
    const same = m ? (near.get(bin(m)) ?? []).filter((id) => !keys.has(id) && sameMark(m, marks.get(id)!)) : []
    if (same.length) keys.set(same.includes(k) ? k : same[0], k)
    else left.push(k)
  }
  const lost = left.filter((k) => {
    const m = labels[k].mark, now = marks.get(k)
    if (!byId.has(k) || keys.has(k) || (m && !(now && alike(m, now)))) return true
    keys.set(k, k)
    return false
  })
  return { keys, lost }
}

/** The id to keep a correction under: its own, or a numbered one when another group's or module's correction has it. */
export function freeKey(labels: Record<string, CityLabel>, id: string): string {
  let k = id
  for (let n = 2; Object.hasOwn(labels, k); n++) k = `${id}~${n}`
  return k
}

/** Groups or modules with the player's corrections: the ones marked wrong left out, names, kinds and settings fixed. */
export function withCityLabels<T extends Marked & { name: string; kind: string; settings: WizardSetting[] }>(items: T[], labels: Record<string, CityLabel>): T[] {
  const { keys } = matchCity(items, labels)
  return items.flatMap((x) => {
    const l = labels[keys.get(x.id) ?? '']
    if (!l) return [x]
    if (l.drop) return []
    return [{ ...x, ...(l.name ? { name: l.name } : {}), ...(l.kind ? { kind: l.kind } : {}), ...(l.settings ? { settings: l.settings } : {}) }]
  })
}

// ---------------- the last backup ----------------

/** The last backup saved from this browser: when, and a short code for each label in it (labelBackup.ts). */
export interface SavedBackup { at: string; codes: { [K in keyof LabelSet]: Record<string, string> } }

const BACKUP_KEY = 'gameObjects:labelsBackup'
export const useSavedBackup = create<{ saved: SavedBackup | null }>(() => ({ saved: null }))

export async function loadSavedBackup() {
  try { useSavedBackup.setState({ saved: (await req((await store('readonly')).get(BACKUP_KEY)) as SavedBackup | undefined) ?? null }) } catch { /* storage blocked */ }
}
export async function rememberBackup(saved: SavedBackup) {
  useSavedBackup.setState({ saved })
  try { await req((await store('readwrite')).put(saved, BACKUP_KEY)) } catch { /* storage blocked: this tab only */ }
}
