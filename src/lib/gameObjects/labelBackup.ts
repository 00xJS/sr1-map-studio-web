// A backup file of everything the player set by hand (labels.ts): labels for models, corrections to groups and to
// modules. One format for every page:
//
//   { kind: 'sr1-game-labels', version: 2, savedAt, labels, groups, modules, about }
//
// `about` says which model or group each id is, for people reading the file; it is never read back. Older files are
// read too: version 1 (models only) and the list "Download my labels" used to save (game-piece-labels.json).
//
// A file may come from anywhere, so nothing in it is trusted: every field is checked against what the pages can set,
// unknown ones are left out, and ids are plain short words. Pure: no storage, no page. The file names things from the
// player's game, so it is only ever saved on their device.
import { cityModules, cutGroups, cutModules, groups as cityGroups, placementOf, type CityGroup, type CityModule, type GroupKind, type ModuleKind, type PlacementRule, type Side } from './cityModules'
import type { Form, Structure } from './catalog'
import { identify, type GameRole, type PropKind } from './identity'
import { keyId, type GameObjectEntry } from './indexer'
import { correctionsTo, freeKey, matchCity, sameMark, type CityLabel, type CityMark, type GameLabel, type LabelPatch, type LabelSet, type PlacementFix, type SavedBackup } from './labels'
import { SETTINGS, type WizardSetting } from '../mapWizard'

const KIND = 'sr1-game-labels'
const VERSION = 2
/** Bigger files than this aren't labels (every model in the game labelled is about 20 MB). */
export const MAX_BYTES = 64 * 1024 * 1024
const MAX_ENTRIES = 200_000
const MAX_IDS = 5000

const WHICH = ['labels', 'groups', 'modules'] as const
type Which = (typeof WHICH)[number]
type AnyLabel = GameLabel | CityLabel

// ---------------- checking what a file says ----------------

/** The value when it is one the pages can set, undefined when it isn't. */
type Check<T> = (v: unknown) => T | undefined
type Shape<T> = { [K in keyof T]-?: Check<T[K]> }

// (Written as records, so a value added to one of these types has to be added here too.)
const ROLES: Record<GameRole, 1> = { building: 1, piece: 1, prop: 1, fence: 1, ground: 1, skip: 1 }
const KINDS: Record<PropKind, 1> = { cover: 1, clutter: 1, street: 1, nature: 1, light: 1, vehicle: 1, sign: 1, furniture: 1, machine: 1 }
const FORMS: Record<Form, 1> = { model: 1, flat: 1, line: 1, invisible: 1, water: 1, light: 1, sky: 1 }
const STRUCTURES: Record<Structure, 1> = { standalone: 1, assembly: 1, part: 1, kit: 1, connector: 1, copy: 1, base: 1, top: 1 }
const ATTACH: Record<PlacementRule['attach'], 1> = { ground: 1, wall: 1, roof: 1, hang: 1, building: 1 }
const SIDE: Record<Side, 1> = { '+x': 1, '-x': 1, '+z': 1, '-z': 1 }
const REACH: Record<NonNullable<PlacementRule['reach']>, 1> = { stairs: 1, ramp: 1, ladder: 1 }
const VARY: Record<PlacementRule['mayVary'][number], 1> = { turn: 1, mirror: 1, variant: 1, nudge: 1 }
const GROUP_KINDS: Record<GroupKind, 1> = { street: 1, cover: 1, alley: 1, 'shop front': 1, yard: 1, industrial: 1, parking: 1, decor: 1, other: 1 }
const MODULE_KINDS: Record<ModuleKind, 1> = { block: 1, corner: 1, street: 1, alley: 1, yard: 1, plaza: 1, lot: 1, landmark: 1 }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const NEVER = new Set(['__proto__', 'constructor', 'prototype'])
const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w:~-]{1,80}$/.test(v) && !NEVER.has(v)

const bool: Check<boolean> = (v) => (typeof v === 'boolean' ? v : undefined)
const number = (min: number, max: number): Check<number> => (v) => (typeof v === 'number' && v >= min && v <= max ? v : undefined)
const text = (max: number): Check<string> => (v) => (typeof v === 'string' && v ? v.slice(0, max) : undefined)
const oneOf = <T extends string>(of: Record<T, unknown>): Check<T> => (v) => (typeof v === 'string' && Object.hasOwn(of, v) ? (v as T) : undefined)
const listOf = <T>(check: Check<T>, max: number): Check<T[]> => (v) => {
  if (!Array.isArray(v) || v.length > max) return undefined
  const out = v.map(check)
  return out.every((x) => x !== undefined) ? (out as T[]) : undefined
}
const ids = listOf<string>((v) => (isId(v) ? v : undefined), MAX_IDS)
/** Or null: "clear what the rules say". */
const orNull = <T>(check: Check<T>): Check<T | null> => (v) => (v === null ? null : check(v))
const metres = orNull(number(-10_000, 10_000))
const settings = listOf<WizardSetting>(oneOf(SETTINGS), 50)

const PLACE: Shape<PlacementFix> = {
  ok: bool, seen: bool, attach: oneOf(ATTACH), facing: orNull(oneOf(SIDE)), needs: ids, onlyOn: ids, clearFront: metres, reach: orNull(oneOf(REACH)),
  mayVary: listOf(oneOf(VARY), 10), coverHeight: metres, seeThrough: orNull(bool), mountHeight: metres,
}

const mark: Check<CityMark> = (v) => {
  if (!isObject(v)) return undefined
  if (v.parts !== undefined) { const parts = ids(v.parts); return parts && { parts } }
  const at = listOf(number(-1e6, 1e6), 2)(v.at)
  return isId(v.building) && at?.length === 2 ? { building: v.building, at: [at[0], at[1]] } : undefined
}

/** The fields of `raw` that `shape` knows and that hold what they should; `bad` when one that it knows doesn't. */
function clean<T extends object>(raw: Record<string, unknown>, shape: Shape<T>): { value: T; bad: boolean } {
  const value: Partial<T> = {}
  let bad = false
  for (const k of Object.keys(shape) as (keyof T & string)[]) {
    if (!Object.hasOwn(raw, k) || raw[k] === undefined) continue
    const v = shape[k](raw[k])
    if (v === undefined) bad = true
    else value[k] = v
  }
  return { value: value as T, bad }
}

const cityShape = (kinds: Record<string, 1>): Shape<CityLabel> => ({ ok: bool, seen: bool, drop: bool, name: text(500), kind: oneOf(kinds), settings, note: text(20_000), mark })

/** One entry of a file checked: null when nothing in it is of use. */
function readEntry(which: Which, raw: unknown): { value: AnyLabel | null; bad: boolean } {
  if (!isObject(raw)) return { value: null, bad: true }
  let part = false
  const model: Shape<GameLabel> = {
    ok: bool, seen: bool, role: oneOf(ROLES), kind: oneOf(KINDS), settings, cover: number(0, 1), form: oneOf(FORMS), structure: oneOf(STRUCTURES),
    place: (v) => {
      if (!isObject(v)) return undefined
      const p = clean(v, PLACE)
      part ||= p.bad
      return Object.keys(p.value).length ? p.value : undefined
    },
  }
  const { value, bad } = which === 'labels' ? clean(raw, model) : clean(raw, cityShape(which === 'groups' ? GROUP_KINDS : MODULE_KINDS))
  const some = Object.keys(value).some((k) => k !== 'mark')
  return { value: some ? value : null, bad: bad || part || !some }
}

export interface ReadBackup {
  set: LabelSet
  /** Entries left out, or read without some of their fields, because they didn't make sense. */
  bad: number
}

/** Reads a backup, or an older labels file. Throws, in plain words, when it isn't one. */
export function readBackup(file: string): ReadBackup {
  if (file.length > MAX_BYTES) throw new Error('That file is too big to be a labels file.')
  let data: unknown
  try { data = JSON.parse(file) } catch { throw new Error('That file isn\'t a labels file.') }
  const lists: [Which, [string, unknown][]][] = []
  if (Array.isArray(data)) {
    // game-piece-labels.json: a row for each, `type` saying what it is (older ones held only models and didn't say).
    const of: Record<Which, [string, unknown][]> = { labels: [], groups: [], modules: [] }
    for (const row of data) {
      if (!isObject(row)) continue
      const which = row.type === undefined || row.type === 'model' ? 'labels' : row.type === 'group' ? 'groups' : row.type === 'module' ? 'modules' : null
      if (which) of[which].push([String(row.id), row])
    }
    for (const w of WHICH) lists.push([w, of[w]])
  } else {
    if (!isObject(data) || data.kind !== KIND) throw new Error('That file isn\'t a labels file.')
    if (typeof data.version === 'number' && data.version > VERSION) throw new Error('That labels file is from a newer version of Map Studio. Reload the page and try again.')
    for (const w of WHICH) lists.push([w, Object.hasOwn(data, w) && isObject(data[w]) ? Object.entries(data[w]) : []])
  }
  if (lists.reduce((n, [, l]) => n + l.length, 0) > MAX_ENTRIES) throw new Error('That file is too big to be a labels file.')
  const set: LabelSet = { labels: {}, groups: {}, modules: {} }
  let bad = 0
  for (const [which, list] of lists) for (const [id, raw] of list) {
    const r = isId(id) ? readEntry(which, raw) : { value: null, bad: true }
    if (r.bad) bad++
    if (r.value) (set[which] as Record<string, AnyLabel>)[id] = r.value
  }
  if (!countLabels(set)) throw new Error(bad ? 'None of the labels in that file could be read.' : 'That file has no labels in it.')
  return { set, bad }
}

export const countLabels = (s: LabelSet) => WHICH.reduce((n, w) => n + Object.keys(s[w]).length, 0)

// ---------------- writing one ----------------

/** The backup file's text. With the library, it also says what each id is (`about`, for people reading it). */
export function writeBackup(set: LabelSet, entries: GameObjectEntry[] | null, now = new Date()): string {
  return JSON.stringify({ kind: KIND, version: VERSION, savedAt: now.toISOString(), ...set, ...(entries ? { about: about(set, entries) } : {}) }, null, 1)
}

function about(set: LabelSet, entries: GameObjectEntry[]) {
  const byId = new Map(entries.map((e) => [e.id, e]))
  const models = Object.entries(set.labels).flatMap(([id, l]) => {
    const e = byId.get(id)
    return e ? [[id, { name: e.name, raw: e.raw?.[0], cat: e.cat, size: e.size, rules: identify(e).role, ...(l.place ? { placement: placementOf(e, byId) } : {}) }] as const] : []
  })
  const city = (items: { id: string; name: string; kind: string }[], labels: Record<string, CityLabel>) => {
    const { keys } = matchCity(items, labels)
    return Object.fromEntries(items.flatMap((x) => { const k = keys.get(x.id); return k ? [[k, { name: x.name, kind: x.kind }]] : [] }))
  }
  return { labels: Object.fromEntries(models), groups: city(cityGroups(entries, correctionsTo(set.groups)), set.groups), modules: city(cityModules(entries, correctionsTo(set.modules)), set.modules) }
}

// ---------------- bringing one in ----------------

/** The same value always gives the same text, whatever order its fields were set in. */
const canon = (v: unknown): string => JSON.stringify(v, (_, x: unknown) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

/** What the file says on top of what is here: fields the file doesn't mention stay, and a new verdict drops the old one. */
function mergeModel(here: GameLabel, file: GameLabel): GameLabel {
  return { ...unlessNew(here, file, ['role', 'kind', 'form', 'structure']), ...(file.ok ? { seen: undefined } : {}), ...file, ...(here.place && file.place ? { place: mergePlace(here.place, file.place) } : {}) }
}
/** (A rule is right as it is, or corrected: never both.) */
const mergePlace = (here: PlacementFix, file: PlacementFix): PlacementFix => file.ok ? file :
  tidy({ ...unlessNew(here, file, (Object.keys(PLACE) as (keyof PlacementFix)[]).filter((k) => k !== 'ok' && k !== 'seen')), ...file })
const mergeCity = (here: CityLabel, file: CityLabel): CityLabel =>
  ({ ...unlessNew(here, file, ['drop', 'name', 'kind', 'settings']), ...(file.ok ? { drop: undefined, seen: undefined } : {}), ...file })
/** What is here, no longer "right as it is" when the file says something else about one of `fixes`. */
const unlessNew = <T extends { ok?: boolean; seen?: boolean }>(here: T, file: T, fixes: (keyof T)[]): T =>
  (fixes.some((k) => file[k] !== undefined && canon(file[k]) !== canon(here[k])) ? { ...here, ok: undefined, seen: undefined } : here)
const tidy = <T extends object>(l: T): T => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined)) as T

/** Which correction here one from a file goes with: the one made for the same group or module, else by id. */
function cityKey(here: Record<string, CityLabel>, id: string, l: CityLabel): string {
  const own = Object.hasOwn(here, id) ? here[id] : undefined
  if (!l.mark || (own?.mark && sameMark(own.mark, l.mark))) return id
  for (const [k, h] of Object.entries(here)) if (h.mark && sameMark(h.mark, l.mark)) return k
  // (One with the same id made for something else keeps its place.)
  return own?.mark ? freeKey(here, id) : id
}

export interface ImportPlan {
  /** What importing changes: each label as it will be, and as it was (null: there was none). */
  after: LabelPatch
  before: LabelPatch
  fresh: number
  /** Labels here that will be different. */
  changed: number
  same: number
}

/** What importing a file's labels would do to the ones here. Nothing here is removed. */
export function planImport(here: LabelSet, file: LabelSet): ImportPlan {
  const plan: ImportPlan = { after: {}, before: {}, fresh: 0, changed: 0, same: 0 }
  for (const which of WHICH) {
    const work = { ...here[which] } as Record<string, AnyLabel>
    const after: Record<string, AnyLabel> = {}, before: Record<string, AnyLabel | null> = {}
    for (const [id, l] of Object.entries(file[which]) as [string, AnyLabel][]) {
      const key = which === 'labels' ? id : cityKey(work as Record<string, CityLabel>, id, l as CityLabel)
      const old = Object.hasOwn(work, key) ? work[key] : null
      const next = !old ? l : tidy(which === 'labels' ? mergeModel(old as GameLabel, l as GameLabel) : mergeCity(old as CityLabel, l as CityLabel))
      if (old && canon(old) === canon(next)) { plan.same++; continue }
      if (old) plan.changed++
      else plan.fresh++
      if (!Object.hasOwn(before, key)) before[key] = old
      after[key] = work[key] = next
    }
    if (Object.keys(after).length) Object.assign(plan, { after: { ...plan.after, [which]: after }, before: { ...plan.before, [which]: before } })
  }
  return plan
}

/** A change that can be taken back: the labels it touched as they were and as it left them (null: none). */
export type LabelStep = Pick<ImportPlan, 'after' | 'before'>

/**
 * Takes a change or an import back: what is still as it left it goes back to what it was, and later changes stay. A
 * model's placement rule is corrected on a page of its own, so it is taken back on its own too.
 */
export function undoImport(now: LabelSet, step: LabelStep): LabelPatch {
  const out: LabelPatch = {}
  for (const which of WHICH) {
    const of = (list: object | undefined, id: string) => (list && Object.hasOwn(list, id) ? (list as Record<string, AnyLabel | null>)[id] : null)
    const back: Record<string, AnyLabel | null> = {}
    for (const id of Object.keys(step.after[which] ?? {})) {
      const is = of(now[which], id), was = of(step.before[which], id), left = of(step.after[which], id)
      if (which !== 'labels') { if (canon(is) === canon(left)) back[id] = was; continue }
      const [a, b, c] = [is, was, left].map((l) => { const { place, ...rest } = (l ?? {}) as GameLabel; return { place, rest: tidy(rest) } })
      const undone = (k: 'place' | 'rest') => canon(b[k]) !== canon(c[k]) && canon(a[k]) === canon(c[k])
      if (!undone('place') && !undone('rest')) continue
      const next = tidy<GameLabel>({ ...(undone('rest') ? b : a).rest, place: (undone('place') ? b : a).place })
      back[id] = Object.keys(next).length ? next : null
    }
    if (Object.keys(back).length) Object.assign(out, { [which]: back })
  }
  return out
}

// ---------------- what isn't safe or doesn't fit ----------------

// (Worked out once per label and per library: the pages ask again after every change, with thousands of labels.)
const codes = new WeakMap<AnyLabel, string>()
const codeOf = (l: AnyLabel) => codes.get(l) ?? (codes.set(l, keyId(canon(l))), codes.get(l)!)
const codesOf = (list: Record<string, AnyLabel>) => Object.fromEntries(Object.entries(list).map(([id, l]) => [id, codeOf(l)]))

/** What to remember of a backup just saved. */
export const backupCodes = (set: LabelSet, now = new Date()): SavedBackup => ({ at: now.toISOString(), codes: { labels: codesOf(set.labels), groups: codesOf(set.groups), modules: codesOf(set.modules) } })

/** How many labels and corrections were added or changed since the last saved backup. */
export function notBackedUp(set: LabelSet, saved: SavedBackup | null): number {
  if (!saved) return countLabels(set)
  return WHICH.reduce((n, w) => n + Object.entries(set[w] as Record<string, AnyLabel>).filter(([id, l]) => saved.codes[w][id] !== codeOf(l)).length, 0)
}

const libraries = new WeakMap<GameObjectEntry[], { have: Set<string>; groups: CityGroup[]; modules: CityModule[] }>()
/** The labels and corrections whose model, group or module isn't in the library: kept, but nothing goes by them. */
export function lostLabels(set: LabelSet, entries: GameObjectEntry[]): Record<Which, string[]> {
  let lib = libraries.get(entries)
  if (!lib) libraries.set(entries, (lib = { have: new Set(entries.map((e) => e.id)), groups: cutGroups(entries), modules: cutModules(entries) }))
  const { have, groups, modules } = lib
  return {
    labels: Object.keys(set.labels).filter((id) => !have.has(id)),
    groups: matchCity(groups, set.groups).lost,
    modules: matchCity(modules, set.modules).lost,
  }
}
