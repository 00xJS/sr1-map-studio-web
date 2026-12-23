// The player's own corrections (gameObjects/labels.ts) come before what the game's models and sets were seen to be
// (checked.ts, checkedSets.ts): made-up models, with a made-up file of what was seen.
import { describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/gameObjects/checked.json', () => ({ default: { names: [['Railing part', 'Building pieces'], ['Vase', 'Furniture'], ['Crate', 'Containers and crates']], models: { part: 'nf0', vase: 'ao1', same: 'af2' } } }))
vi.mock('../src/lib/gameObjects/checkedSets.json', async () => {
  const { keyId } = await vi.importActual<typeof import('../src/lib/gameObjects/indexer')>('../src/lib/gameObjects/indexer')
  const m = (id: string) => 'm' + keyId(`${id}@5,5`)
  return { default: { names: ['Corner shop'], sets: { [m('broken')]: 'x', [m('named')]: '0' }, without: { [m('named')]: ['Crate'] } } }
})

import { cityModules, cutModules, type CityModule } from '../src/lib/gameObjects/cityModules'
import { setKey } from '../src/lib/gameObjects/checkedSets'
import { identify, identifyByRules } from '../src/lib/gameObjects/identity'
import { correctionsTo, fixRule, setLabels, useGameLabels, withCityLabels, withLabels, withPlacementLabels, type CityLabel, type GameLabel } from '../src/lib/gameObjects/labels'
import { lostLabels } from '../src/lib/gameObjects/labelBackup'
import { placementRule } from '../src/lib/gameObjects/placement'
import { prepare } from '../src/lib/gameObjects/wizardPieces'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'

const entry = (id: string, more: Partial<GameObjectEntry> = {}) => ({ id, name: 'crate01', names: [], raw: ['crate01'], tex: ['crate_wo.tga'], cat: 'Other', size: [1, 1, 1], long: 'x', seen: 9, tris: 10, profile: '', pack: 'p', chunk: 'c', record: 0, ...more }) as unknown as GameObjectEntry
const module = (id: string): CityModule => ({ id: 'mod-' + id, name: 'by the rules', kind: 'block', settings: [], edges: [], source: { pack: '', chunk: '', rect: [5, 5, 5, 5] }, parts: [{ id, at: [0, 0, 0], yaw: 0, layer: 'shell' }, { id: 'same', at: [1, 0, 0], yaw: 0, layer: 'prop' }] }) as unknown as CityModule

describe('sets', () => {
  const lib = [entry('same'), ...['broken', 'named', 'nobody'].map((id) => entry(id, { modules: [module(id)] }))]
  const given = (labels: Record<string, CityLabel> = {}) => withCityLabels(cityModules(lib, correctionsTo(labels)), labels).map((m) => [m.id, m.name, m.parts.length])
  it('go by what they were seen to be, and their code holds no place', () => {
    expect(setKey(module('named'))).toMatch(/^m[0-9a-z]+$/)
    expect(given()).toEqual([['mod-named', 'Corner shop', 1], ['mod-nobody', 'by the rules', 2]])
  })
  it('seen to be broken stay when the player says right or renames them, and go when they say wrong', () => {
    expect(given({ 'mod-broken': { ok: true } })[0]).toEqual(['mod-broken', 'by the rules', 2])
    expect(given({ 'mod-broken': { name: 'Mine' } })[0]).toEqual(['mod-broken', 'Mine', 2])
    expect(given({ 'mod-broken': { drop: true } })).toHaveLength(2)
    expect(given({ 'mod-broken': { settings: ['docks'] } })).toHaveLength(3)
  })
  it('seen to be broken stay out when the player only noted what is wrong', () => {
    expect(given({ 'mod-broken': { note: 'no walls' } })).toHaveLength(2)
    expect(given({ 'mod-broken': { note: 'no walls', kind: 'yard' } })).toHaveLength(3)
  })
  it('are the same ones every time, but for the one corrected', () => {
    const [a, b] = [{}, { 'mod-nobody': { name: 'Mine' } } as Record<string, CityLabel>].map((l: Record<string, CityLabel>) => cityModules(lib, correctionsTo(l)))
    expect(b).toHaveLength(2)
    b.forEach((m, i) => expect(m).toBe(a[i]))
  })
  it('called right before they were looked at stay whole; after, as they were seen', () => {
    expect(given({ 'mod-named': { ok: true } })[0]).toEqual(['mod-named', 'by the rules', 2])
    expect(given({ 'mod-named': { ok: true, seen: true } })[0]).toEqual(['mod-named', 'Corner shop', 1])
  })
  it('a correction to a broken one is not called lost', () => {
    expect(cutModules(lib)).toHaveLength(3)
    expect(lostLabels({ labels: {}, groups: {}, modules: { 'mod-broken': { ok: true }, gone: { ok: true } } }, lib).modules).toEqual(['gone'])
  })
})

describe('models', () => {
  const part = entry('part'), vase = entry('vase'), same = entry('same')
  const id = (e: GameObjectEntry, l: GameLabel) => withLabels({ [e.id]: l })(e)
  const rule = (e: GameObjectEntry, l: GameLabel) => withPlacementLabels({ [e.id]: l })(e)
  it('are what the player says over what they were seen to be', () => {
    expect([identify(part).role, identifyByRules(part).role]).toEqual(['piece', 'prop'])
    expect(id(part, { ok: true })).toEqual(identifyByRules(part))
    expect(id(part, { ok: true, seen: true })).toEqual(identify(part))
    expect(id(part, { role: 'prop' })).toMatchObject({ role: 'prop', name: identifyByRules(part).name })
    expect(id(same, { role: 'prop' }).name).toBe(identify(same).name)
    expect(id(part, { cover: 0.4 })).toEqual(identify(part))
  })
  it('called right are placed by the wizard', () => {
    const has = (l: Record<string, GameLabel>, v: number) => [...prepare([part, same], 'downtown', undefined, l, v).props.values()].flat().some((c) => c.e.id === 'part')
    expect(has({}, 901)).toBe(false)
    expect(has({ part: { ok: true } }, 902)).toBe(true)
  })
  it('put together as the player says are placed or left out by it', () => {
    let v = 910
    const has = (e: string, l: GameLabel) => [...prepare([part, same], 'downtown', undefined, { [e]: l }, v++).props.values()].flat().some((c) => c.e.id === e)
    expect(has('part', { structure: 'standalone' })).toBe(true)
    expect(has('part', { kind: 'cover' })).toBe(true)
    expect(has('part', { cover: 0.4 })).toBe(false)
    expect(has('same', { structure: 'part' })).toBe(false)
    expect(has('same', { form: 'flat' })).toBe(false)
    expect(has('same', { kind: 'cover' })).toBe(true)
    // (What they say changes nothing about its name where it isn't against what was seen.)
    expect(id(same, { kind: 'cover' })).toMatchObject({ kind: 'cover', name: identify(same).name })
  })
  it('go where the player says, not on top of something', () => {
    expect(rule(vase, { place: { attach: 'ground' } })).toEqual({ ...placementRule(vase, undefined, false), attach: 'ground' })
    expect(placementRule(vase)).toMatchObject({ attach: 'ground', onTop: true })
    expect(rule(vase, { place: { attach: 'ground' } }).onTop).toBeUndefined()
    expect(rule(vase, { place: { attach: 'wall' } })).toMatchObject({ attach: 'wall' })
    expect(rule(vase, { place: { attach: 'wall' } }).onTop).toBeUndefined()
    expect(rule(vase, { place: { ok: true } })).toEqual(placementRule(vase, undefined, false))
    expect(rule(vase, { place: { ok: true, seen: true } })).toEqual(placementRule(vase))
    expect(rule(vase, { place: { clearFront: 2 } })).toMatchObject({ onTop: true, clearFront: 2 })
    expect(rule(vase, { role: 'fence' }).onTop).toBeUndefined()
    expect(fixRule({ attach: 'ground', onTop: true, mayVary: [] }, { ok: true, seen: true })).toEqual({ attach: 'ground', onTop: true, mayVary: [] })
  })
  it('remember which "right" it was', async () => {
    useGameLabels.setState({ labels: { old: { ok: true } } })
    await setLabels({ old: { ok: true, settings: ['docks'] }, now: { ok: true }, spot: { place: { ok: true } }, look: { cover: 0.2 } })
    const at = () => useGameLabels.getState().labels
    expect(at()).toEqual({ old: { ok: true, settings: ['docks'] }, now: { ok: true, seen: true }, spot: { place: { ok: true, seen: true } }, look: { cover: 0.2 } })
    await setLabels({ now: { ok: undefined, seen: true }, look: { cover: 0.3 } })
    expect(at().now).toBeUndefined()
  })
})
