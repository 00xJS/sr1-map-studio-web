// The backup of everything the player set by hand (labelBackup.ts) and how it is kept (labels.ts): all three kinds come
// back as they were, older files are read, bad ones do no harm, and a rebuilt library doesn't move a correction onto
// another module. Everything here is made up.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { openDb } from '../src/lib/db'
import {
  freeKey, labelSet, loadCityLabels, loadLabels, markCorrections, markOf, matchCity, refreshLabels, replaceLabels, setCityLabels, setLabels, useCityLabels, useGameLabels, useLabelStorage, withCityLabels,
  type CityLabel, type LabelSet, type PlacementFix,
} from '../src/lib/gameObjects/labels'
import { backupCodes, countLabels, lostLabels, notBackedUp, planImport, readBackup, undoImport, writeBackup } from '../src/lib/gameObjects/labelBackup'
import type { CityGroup, CityModule } from '../src/lib/gameObjects/cityModules'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'

const entry = (id: string, p: Partial<GameObjectEntry> = {}): GameObjectEntry => ({ id, name: id, cat: '', profile: '', pack: 'p', chunk: 'c', record: 0, size: [1, 1, 1], tris: 10, tex: [], seen: 1, ...p })
const group = (id: string, parts: string[]): CityGroup => ({ id, name: id, kind: 'street', settings: [], anchor: 'ground', size: [2, 2], seen: 3, examples: [], parts: parts.map((p) => ({ id: p, at: [0, 0, 0], yaw: 0, layer: 'prop' })) })
/** A module of `building` standing at (x, z) in the city, reaching `reach` metres past it to the east. */
const module = (id: string, building: string, x: number, z: number, reach = 0): CityModule => ({
  id, name: id, kind: 'block', district: 'Downtown', settings: [], source: { pack: 'p', chunk: 'c', rect: [x - 5, z - 5, x + 5 + reach, z + 5] }, size: [10 + reach, 10], floor: [0, 0], edges: [], entrances: [],
  parts: [{ id: building, at: [-reach / 2, 0, 0], yaw: 0, layer: 'shell' }], levels: [], tris: 10,
})

const full: LabelSet = {
  labels: {
    a1b2: { ok: true },
    c3d4: { role: 'prop', kind: 'cover', settings: ['downtown', 'docks'], cover: 0.45, form: 'model', structure: 'standalone' },
    e5f6: { place: { attach: 'wall', facing: null, needs: ['a1b2'], onlyOn: [], clearFront: 1.5, reach: 'ladder', mayVary: [], coverHeight: null, seeThrough: false, mountHeight: 2.5 } },
  },
  groups: { gx1: { name: 'Bus stop é', kind: 'shop front', settings: [], note: 'two\nlines', mark: { parts: ['a1b2', 'c3d4'] } } },
  modules: { 'mb1-2': { drop: true, mark: { building: 'b1', at: [120.5, -40] } }, mb1: { ok: true } },
}
const none: LabelSet = { labels: {}, groups: {}, modules: {} }
const file = (o: object) => JSON.stringify({ kind: 'sr1-game-labels', version: 2, ...o })

describe('a labels backup', () => {
  it('brings models, groups and modules back exactly', () => {
    expect(readBackup(writeBackup(full, null))).toEqual({ set: full, bad: 0 })
  })

  it('says what each id is for people, and never reads that back', () => {
    const lib = [entry('a1b2', { name: 'benchparka', groups: [group('gx1', ['a1b2', 'c3d4'])] }), entry('c3d4')]
    const text = writeBackup(full, lib)
    expect(JSON.parse(text).about).toMatchObject({ labels: { a1b2: { name: 'benchparka' } }, groups: { gx1: { name: 'gx1' } } })
    expect(readBackup(text)).toEqual({ set: full, bad: 0 })
  })

  it('reads version 1 files, which held models only', () => {
    expect(readBackup(JSON.stringify({ kind: 'sr1-game-labels', version: 1, labels: full.labels }))).toEqual({ set: { ...none, labels: full.labels }, bad: 0 })
  })

  it('reads game-piece-labels.json, with and without the type of each row', () => {
    const extra = { name: 'benchparka', raw: 'BENCH_01', cat: 'Props', size: [1, 2, 3], rules: 'prop', placement: { attach: 'ground', mayVary: [] } }
    const rows = [
      ...Object.entries(full.labels).map(([id, l]) => ({ type: 'model', id, ...extra, ...l })),
      ...Object.entries(full.groups).map(([id, l]) => ({ type: 'group', id, ...l })),
      ...Object.entries(full.modules).map(([id, l]) => ({ type: 'module', id, ...l })),
    ]
    expect(readBackup(JSON.stringify(rows))).toEqual({ set: full, bad: 0 })
    expect(readBackup(JSON.stringify([{ id: 'a1b2', ...extra, ok: true }])).set).toEqual({ ...none, labels: { a1b2: { ok: true } } })
  })
})

describe('a file that can\'t be trusted', () => {
  it('is refused when it isn\'t a labels file', () => {
    for (const bad of ['', 'nope', 'null', '3', '"x"', '{}', '{"kind":"other","labels":{"a":{"ok":true}}}']) expect(() => readBackup(bad), bad).toThrow('isn\'t a labels file')
    expect(() => readBackup('[1,null,[]]')).toThrow('no labels')
    expect(() => readBackup(file({ labels: [] }))).toThrow('no labels')
    expect(() => readBackup(file({ version: 3, labels: { a: { ok: true } } }))).toThrow('newer version')
    expect(() => readBackup(file({ labels: { a: 5, b: { role: 'king' } } }))).toThrow('None of the labels')
    expect(() => readBackup('['.repeat(200_000))).toThrow('isn\'t a labels file')
  })

  it('is refused when it holds too much', () => {
    expect(() => readBackup(file({ labels: Object.fromEntries(Array.from({ length: 200_001 }, (_, i) => ['k' + i, 1])) }))).toThrow('too big')
    expect(() => readBackup(' '.repeat(64 * 1024 * 1024 + 1))).toThrow('too big')
  })

  it('keeps what makes sense, leaves out the rest and counts it', () => {
    const { set, bad } = readBackup(file({
      labels: {
        good: { ok: true, colour: 'red', script: '<b>' },
        half: { role: 'prop', cover: 7, settings: ['downtown', 'moon'] },
        deep: { place: { attach: 'wall', clearFront: 'far', needs: ['x', { y: 1 }] } },
        empty: {}, list: [1], 'a b': { ok: true }, ['x'.repeat(81)]: { ok: true },
      },
      groups: { g1: { kind: 'block', name: 'x' } },
      modules: { m1: { mark: { building: 'b', at: [1] }, drop: true }, m2: { mark: { building: 'b', at: [1, 2] } } },
    }))
    expect(set).toEqual({ labels: { good: { ok: true }, half: { role: 'prop' }, deep: { place: { attach: 'wall' } } }, groups: { g1: { name: 'x' } }, modules: { m1: { drop: true } } })
    expect(bad).toBe(9)
  })

  it('can\'t reach the prototype of anything', () => {
    const evil = '{"kind":"sr1-game-labels","version":2,"labels":{"__proto__":{"ok":true},"constructor":{"ok":true},"prototype":{"ok":true},"fine":{"ok":true,"__proto__":{"role":"skip"},"place":{"__proto__":{"attach":"wall"},"ok":true}},"toString":{"role":"constructor","ok":true}},"groups":{"__proto__":{"drop":true}},"__proto__":{"modules":{"m1":{"drop":true}}}}'
    const { set } = readBackup(evil)
    expect(Object.keys(set.labels)).toEqual(['fine', 'toString'])
    expect(set.labels.fine).toEqual({ ok: true, place: { ok: true } })
    expect(set.labels.fine.role).toBeUndefined()
    expect(set.labels.toString).toEqual({ ok: true })
    expect([countLabels(set), Object.keys(set.groups), Object.keys(set.modules)]).toEqual([2, [], []])
    expect(({} as { ok?: boolean }).ok).toBeUndefined()
    // A name every object has isn't taken for a label that is here.
    expect(planImport(none, set)).toMatchObject({ fresh: 2, changed: 0 })
  })

  it('has long notes cut, not refused', () => {
    expect(readBackup(file({ groups: { g1: { note: 'n'.repeat(30_000) } } })).set.groups.g1.note).toHaveLength(20_000)
  })
})

describe('importing', () => {
  it('says how many labels are new, will change or are the same', () => {
    const here: LabelSet = { ...none, labels: { a: { ok: true }, b: { settings: ['docks', 'cyber'], role: 'prop' }, c: { role: 'skip', cover: 0.4 }, mine: { ok: true } } }
    const plan = planImport(here, { ...none, labels: { a: { ok: true }, b: { role: 'prop', settings: ['docks', 'cyber'] }, c: { role: 'building' }, d: { ok: true } }, groups: { g: { drop: true } } })
    expect(plan).toMatchObject({ fresh: 2, changed: 1, same: 2, after: { labels: { c: { role: 'building', cover: 0.4 }, d: { ok: true } }, groups: { g: { drop: true } } }, before: { labels: { c: { role: 'skip', cover: 0.4 }, d: null }, groups: { g: null } } })
    expect(planImport(full, readBackup(writeBackup(full, null)).set)).toEqual({ after: {}, before: {}, fresh: 0, changed: 0, same: countLabels(full) })
  })

  it('never leaves a label both right and wrong', () => {
    const plan = (h: CityLabel, f: CityLabel) => planImport({ ...none, modules: { m: h } }, { ...none, modules: { m: f } }).after.modules!.m
    expect(plan({ ok: true, name: 'Shop' }, { drop: true })).toEqual({ name: 'Shop', drop: true })
    expect(plan({ drop: true, note: 'why' }, { ok: true })).toEqual({ note: 'why', ok: true })
    expect(planImport({ ...none, labels: { a: { ok: true, cover: 0.2 } } }, { ...none, labels: { a: { role: 'skip' } } }).after.labels!.a).toEqual({ role: 'skip', cover: 0.2 })
    expect(planImport({ ...none, labels: { a: { ok: true } } }, { ...none, labels: { a: { cover: 0.2 } } }).after.labels!.a).toEqual({ ok: true, cover: 0.2 })
  })

  it('keeps every part of a label the file doesn\'t mention, and "right" unless the file says otherwise', () => {
    const city = (h: CityLabel, f: CityLabel) => planImport({ ...none, modules: { m: h } }, { ...none, modules: { m: f } })
    expect(city({ ok: true, name: 'Shop' }, { name: 'Shop' })).toMatchObject({ same: 1, changed: 0 })
    expect(city({ ok: true }, { note: 'by the docks' }).after.modules!.m).toEqual({ ok: true, note: 'by the docks' })
    expect(city({ ok: true, name: 'Shop' }, { name: 'Bar' }).after.modules!.m).toEqual({ name: 'Bar' })
    const place = (h: PlacementFix, f: PlacementFix) => planImport({ ...none, labels: { a: { place: h } } }, { ...none, labels: { a: { place: f } } }).after.labels!.a!.place
    expect(place({ attach: 'wall', needs: ['x'], mountHeight: 2.5 }, { facing: '+x' })).toEqual({ attach: 'wall', needs: ['x'], mountHeight: 2.5, facing: '+x' })
    expect(place({ ok: true }, { facing: '+x' })).toEqual({ facing: '+x' })
    expect(place({ facing: '+x' }, { ok: true })).toEqual({ ok: true })
    // (Which "right" it was goes with the word itself: never the new one's on an older one.)
    expect(place({ ok: true, seen: true }, { facing: '+x' })).toEqual({ facing: '+x' })
    expect(planImport({ ...none, labels: { a: { ok: true, seen: true } } }, { ...none, labels: { a: { ok: true } } }).after.labels!.a).toEqual({ ok: true })
    expect(planImport({ ...none, labels: { a: { ok: true, role: 'prop' } } }, { ...none, labels: { a: { role: 'prop', cover: 0.2 } } }).after.labels!.a).toEqual({ ok: true, role: 'prop', cover: 0.2 })
  })

  it('finds the correction made for the same module under another id, and never writes over another module\'s', () => {
    const west = markOf(module('m', 'b', 0, 0))!, east = markOf(module('m', 'b', 300, 0))!
    const here: LabelSet = { ...none, modules: { mb: { ok: true, mark: west }, 'mb-2': { name: 'East', mark: east } } }
    expect(planImport(here, { ...none, modules: { mb: { drop: true, mark: east } } }).after.modules).toEqual({ 'mb-2': { name: 'East', drop: true, mark: east } })
    const third = markOf(module('m', 'b', 0, 300))!
    expect(planImport(here, { ...none, modules: { mb: { drop: true, mark: third } } }).after.modules).toEqual({ 'mb~2': { drop: true, mark: third } })
  })

  it('can be taken back, leaving what was changed since', () => {
    const here: LabelSet = { ...none, labels: { a: { role: 'skip' }, b: { ok: true } } }
    const plan = planImport(here, { ...none, labels: { a: { role: 'prop' }, b: { role: 'fence' }, c: { ok: true } } })
    const now = { ...none, labels: { ...here.labels, ...plan.after.labels, b: { role: 'ground' } } } as LabelSet
    expect(undoImport(now, plan)).toEqual({ labels: { a: { role: 'skip' }, c: null } })
    expect(undoImport(here, plan)).toEqual({})
  })

  it('takes a model\'s label and its placement rule back apart, and brings back a label that was reset', () => {
    const step = { before: { labels: { a: null } }, after: { labels: { a: { ok: true } } } }
    expect(undoImport({ ...none, labels: { a: { ok: true, place: { attach: 'wall' } } } }, step)).toEqual({ labels: { a: { place: { attach: 'wall' } } } })
    expect(undoImport({ ...none, labels: { a: { role: 'skip', place: { attach: 'wall' } } } }, step)).toEqual({})
    expect(undoImport(none, { before: { labels: { a: { role: 'prop' } } }, after: { labels: { a: null } } })).toEqual({ labels: { a: { role: 'prop' } } })
  })
})

describe('what isn\'t backed up or doesn\'t fit', () => {
  it('counts labels added or changed since the last backup', () => {
    expect(notBackedUp(full, null)).toBe(6)
    const saved = backupCodes(full)
    expect(notBackedUp(structuredClone(full), saved)).toBe(0)
    // The order fields were set in doesn't matter.
    expect(notBackedUp({ ...full, modules: { ...full.modules, 'mb1-2': { mark: { at: [120.5, -40], building: 'b1' }, drop: true } } }, saved)).toBe(0)
    expect(notBackedUp({ ...full, labels: { ...full.labels, a1b2: { role: 'skip' }, z: { ok: true } } }, saved)).toBe(2)
  })

  it('counts the ones whose model, group or module is gone', () => {
    const lib = [entry('a1b2', { groups: [group('gx1', ['a1b2', 'c3d4'])] }), entry('c3d4'), entry('b1', { modules: [module('mb1', 'b1', 0, 0)] })]
    expect(lostLabels(full, lib)).toEqual({ labels: ['e5f6'], groups: [], modules: ['mb1-2'] })
  })
})

describe('corrections and a rebuilt library', () => {
  it('follow their module when the ranking swaps two of the same building', () => {
    const west = module('mb', 'b', 0, 0), east = module('mb-2', 'b', 300, 0)
    const labels = { mb: { drop: true, mark: markOf(west) } }
    // Rebuilt: the east one now comes first, and the west one reaches further out.
    const items = [module('mb', 'b', 300, 0), module('mb-2', 'b', 0, 0, 6)]
    expect(matchCity(items, labels)).toEqual({ keys: new Map([['mb-2', 'mb']]), lost: [] })
    expect(withCityLabels(items, labels).map((m) => m.id)).toEqual(['mb'])
    expect(withCityLabels([west, east], labels).map((m) => m.id)).toEqual(['mb-2'])
    // The other one gets a key of its own, and both are found.
    const key = freeKey(labels, 'mb')
    expect(key).toBe('mb~2')
    expect(matchCity(items, { ...labels, [key]: { ok: true, mark: markOf(items[0]) } }).keys).toEqual(new Map([['mb-2', 'mb'], ['mb', 'mb~2']]))
  })

  it('are kept and counted, not used, when their module or group is gone', () => {
    const labels = { mb: { drop: true, mark: markOf(module('mb', 'b', 0, 0)) } }
    expect(matchCity([module('mb', 'b', 300, 0)], labels)).toEqual({ keys: new Map(), lost: ['mb'] })
    expect(withCityLabels([module('mb', 'b', 300, 0)], labels)).toHaveLength(1)
    expect(matchCity([], labels).lost).toEqual(['mb'])
  })

  it('stay with a group that changed a little, and leave one that is something else now', () => {
    const labels = { ga: { name: 'Stop', mark: markOf(group('ga', ['a', 'b', 'c'])) } }
    expect(matchCity([group('ga', ['a', 'b', 'c', 'd'])], labels).keys.get('ga')).toBe('ga')
    expect(matchCity([group('ga', ['a', 'x', 'y'])], labels).lost).toEqual(['ga'])
    expect(matchCity([group('ga', ['a', 'z']), group('ga-2', ['c', 'b', 'a'])], labels)).toEqual({ keys: new Map([['ga-2', 'ga']]), lost: [] })
  })

  it('go by id when they don\'t say what they were made for (made before this was kept)', () => {
    expect(matchCity([module('mb', 'b', 0, 0), group('ga', ['a'])], { mb: { ok: true }, ga: { ok: true }, old: { ok: true } })).toEqual({ keys: new Map([['mb', 'mb'], ['ga', 'ga']]), lost: ['old'] })
  })
})

describe('keeping labels in the browser', () => {
  const meta = async (mode: IDBTransactionMode) => (await openDb()).transaction('meta', mode).objectStore('meta')
  const get = async (k: string) => { const r = (await meta('readonly')).get(k); return new Promise((ok) => { r.onsuccess = () => ok(r.result) }) }
  const put = async (k: string, v: unknown) => { const r = (await meta('readwrite')).put(v, k); return new Promise((ok) => { r.onsuccess = ok }) }
  beforeEach(async () => {
    await put('gameObjects:labels', {}); await put('gameObjects:cityLabels', { groups: {}, modules: {} })
    useGameLabels.setState({ labels: {} }); useCityLabels.setState({ groups: {}, modules: {} }); useLabelStorage.setState({ failed: false })
  })

  it('keeps stored labels when one is changed before they are read, or in another tab', async () => {
    await put('gameObjects:labels', { old: { ok: true }, a: { cover: 0.3 } })
    await put('gameObjects:cityLabels', { groups: { g: { ok: true } }, modules: { m: { drop: true } } })
    await Promise.all([setLabels({ a: { role: 'prop' } }), setLabels({ b: { ok: true } }), setCityLabels('groups', { h: { name: 'New' } })])
    expect(await get('gameObjects:labels')).toEqual({ old: { ok: true }, a: { cover: 0.3, role: 'prop' }, b: { ok: true, seen: true } })
    expect(await get('gameObjects:cityLabels')).toEqual({ groups: { g: { ok: true }, h: { name: 'New' } }, modules: { m: { drop: true } } })
    await refreshLabels()
    expect(countLabels(labelSet())).toBe(6)
    expect([(await loadLabels()).old, (await loadCityLabels()).modules.m]).toEqual([{ ok: true }, { drop: true }])
  })

  it('imports and takes back all three kinds, fields added by the import included', async () => {
    await setLabels({ c3d4: { role: 'skip' } })
    const start = structuredClone(labelSet())
    const plan = planImport(labelSet(), readBackup(writeBackup(full, null)).set)
    await replaceLabels(plan.after)
    expect(labelSet()).toEqual(full)
    expect(await get('gameObjects:cityLabels')).toEqual({ groups: full.groups, modules: full.modules })
    await replaceLabels(undoImport(labelSet(), plan))
    expect(labelSet()).toEqual(start)
    expect(await get('gameObjects:labels')).toEqual(start.labels)
  })

  it('stores a change that couldn\'t be kept along with the next one', async () => {
    const real = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => { throw new DOMException('full', 'QuotaExceededError') }
    try { await setLabels({ a: { ok: true } }) } finally { IDBObjectStore.prototype.put = real }
    expect(useLabelStorage.getState().failed).toBe(true)
    await refreshLabels()
    expect(labelSet().labels).toEqual({ a: { ok: true, seen: true } })
    await setLabels({ b: { ok: true } })
    expect(useLabelStorage.getState().failed).toBe(false)
    expect(await get('gameObjects:labels')).toEqual({ a: { ok: true, seen: true }, b: { ok: true, seen: true } })
  })

  it('tells corrections that go by id what they were made for before the library is replaced', async () => {
    const west = module('mb', 'b', 0, 0), east = module('mb-2', 'b', 300, 0), other = markOf(module('x', 'b', 50, 50))
    await setCityLabels('modules', { mb: { drop: true }, 'mb-2': { ok: true, mark: other }, gone: { ok: true } })
    await setCityLabels('groups', { ga: { name: 'Stop' } })
    await markCorrections({ groups: [group('ga', ['b', 'a'])], modules: [west, east] })
    const want = { groups: { ga: { name: 'Stop', mark: { parts: ['a', 'b'] } } }, modules: { mb: { drop: true, mark: markOf(west) }, 'mb-2': { ok: true, seen: true, mark: other }, gone: { ok: true, seen: true } } }
    expect(await get('gameObjects:cityLabels')).toEqual(want)
    // The new library ranks the two the other way round: the correction is still on the west one.
    expect(matchCity([module('mb', 'b', 300, 0), module('mb-2', 'b', 0, 0)], labelSet().modules).keys.get('mb-2')).toBe('mb')
  })

  it('forgets a correction with nothing left in it but what it was for', async () => {
    await setCityLabels('modules', { m: { drop: true, mark: { building: 'b', at: [0, 0] } } })
    await setCityLabels('modules', { m: { drop: undefined } })
    expect(labelSet().modules).toEqual({})
  })
})
