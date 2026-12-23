// Which models stand alone and which only join others (gameObjects/fit.ts), and an assembly's parts put where the
// game has them (editor/assemblyActions.ts).
import { beforeAll, describe, expect, it } from 'vitest'
import { fitOf, NOT_ALONE, held, partnersOf, withNeeds, withoutStrays } from '../src/lib/gameObjects/fit'
import { assembliesOf, assemblyParts, partsPlaced, type Assembly } from '../src/editor/assemblyActions'
import type { GameIdentity, GameRole } from '../src/lib/gameObjects/identity'
import type { PlacementRule } from '../src/lib/gameObjects/cityModules'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'

const entry = (id: string, more: Partial<GameObjectEntry> = {}) => ({ id, name: id, names: [], raw: [id], tex: [], cat: 'Other', size: [2, 1, 1], long: 'x', seen: 3, tris: 10, profile: '', pack: 'p', chunk: 'c', record: 0, ...more }) as unknown as GameObjectEntry
const is = (role: GameRole) => ({ role, category: '', name: '', settings: [] }) as GameIdentity
const on = (attach: PlacementRule['attach'], more: Partial<PlacementRule> = {}): PlacementRule => ({ attach, mayVary: [], ...more })
const lib = (...es: GameObjectEntry[]) => new Map(es.map((e) => [e.id, e]))

describe('how a model fits', () => {
  const rail = entry('rail'), post = entry('post')
  const stairs = entry('stairs', { joins: [{ id: 'rail', at: [1, 0, 0], yaw: Math.PI / 2, n: 2 }, { id: 'rail', at: [-1, 0, 0], yaw: 0, n: 5 }, { id: 'gone', at: [0, 0, 0], yaw: 0, n: 9 }] })
  const L = lib(rail, post, stairs)
  it('tells what stands alone from what does not', () => {
    const kind = (role: GameRole, rule: PlacementRule, e = post) => fitOf(e, is(role), rule, L).kind
    expect(kind('prop', on('ground'))).toBe('stands alone')
    expect(kind('building', on('ground'))).toBe('stands alone')
    expect(kind('prop', on('ground', { needs: ['rail'] }))).toBe('part of a set')
    expect(kind('piece', on('ground'), stairs)).toBe('connecting piece')
    expect(kind('piece', on('ground'))).toBe('loose part')
    expect(kind('piece', on('building', { onlyOn: ['stairs'] }))).toBe('part of a building')
    expect(kind('fence', on('ground'))).toBe('fence run')
    expect(kind('ground', on('ground'))).toBe('ground tile')
    expect(kind('skip', on('ground'))).toBe('never placed')
    expect(NOT_ALONE.has('connecting piece')).toBe(true)
    expect(NOT_ALONE.has('stands alone')).toBe(false)
  })
  it('does not ask for a model that is not in the library, or for itself', () => {
    expect(fitOf(post, is('prop'), on('ground', { needs: ['gone', 'post'] }), L).kind).toBe('stands alone')
  })
  it('lists where each partner joins, most seen first', () => {
    expect(partnersOf(stairs, L)).toEqual([{ id: 'rail', name: 'Railing', at: [-1, 0, 0], turn: 0, seen: 5 }, { id: 'rail', name: 'Railing', at: [1, 0, 0], turn: 90, seen: 2 }])
  })
})

describe('an assembly on the map', () => {
  // Loaded on first use; slow on a busy PC, and not what is timed here.
  beforeAll(async () => { await import('../src/lib/gameObjects/wizardModules') }, 60_000)
  const L = lib(entry('crate01', { size: [1, 1, 1] }), entry('crate02', { size: [1, 1, 1] }))
  const a: Assembly = { id: 'st-1', what: 'structure', name: 'Set', kind: 'other', size: [4, 2], settings: [], parts: [{ id: 'crate01', at: [2, 0, 1], yaw: 0, layer: 'kit' }, { id: 'crate02', at: [-2, 1, 0], yaw: 90, layer: 'kit' }] }
  it('puts each part where the game has it, X mirrored, two units a metre', async () => {
    const p = await assemblyParts(a, L, 10, 20, 5, 0, 0.5)
    expect(p).toEqual([{ id: 'crate01', at: [6, 5, 22], rot: 0 }, { id: 'crate02', at: [14, 7, 20], rot: 90 }])
  })
  it('keeps the parts\' distances however it is turned, and on a map of another scale', async () => {
    const gap = (p: { at: number[] }[]) => Math.hypot(...p[0].at.map((v, i) => v - p[1].at[i]))
    const want = gap(await assemblyParts(a, L, 0, 0, 0, 0, 0.5))
    for (const turn of [37, 90, 180, 271]) expect(gap(await assemblyParts(a, L, 3, 4, 0, turn, 0.5))).toBeCloseTo(want, 1)
    expect(gap(await assemblyParts(a, L, 0, 0, 0, 90, 1))).toBeCloseTo(want / 2, 1)
  })
  it('comes from the library\'s own structures, without the ones too big to place', () => {
    const s = (id: string, n: number) => ({ id, name: id, kind: 'stairs', source: { pack: '', chunk: '', at: [0, 0, 0] }, size: [1, 1], height: 1, parts: Array.from({ length: n }, () => ({ id: 'crate01', at: [0, 0, 0], yaw: 0, layer: 'kit' })), seen: 1, tris: 1 })
    expect(assembliesOf([entry('crate01', { structures: [s('ok', 3), s('huge', 500)] } as never)]).map((x) => x.id)).toEqual(['ok'])
  })
})

describe('an assembly brings what its parts can\'t stand without', () => {
  // A table (`table01`) with an umbrella as its part, a metre up in its middle.
  const table = entry('table01', { cat: 'Furniture', assembly: [{ id: 'umbrella01', at: [0, 1, 0], yaw: 0, share: 1 }] } as never)
  const umbrella = entry('umbrella01', { cat: 'Furniture' })
  const L = lib(table, umbrella), rule = (e: GameObjectEntry) => on('ground', e.id === 'umbrella01' ? { needs: ['table01'] } : {})
  const part = (id: string, at: [number, number, number]) => ({ id, at, yaw: 0, layer: 'prop' as const })
  it('puts the needed model where the game has it', () => {
    expect(withNeeds([part('umbrella01', [3, 1, 2])], L, rule).map((p) => [p.id, p.at])).toEqual([['umbrella01', [3, 1, 2]], ['table01', [3, 0, 2]]])
  })
  it('adds none when it is there already', () => {
    expect(withNeeds([part('umbrella01', [3, 1, 2]), part('table01', [3, 0, 2])], L, rule)).toHaveLength(2)
  })
})

describe('a set cut out of the city', () => {
  const pole = entry('pole01'), head = entry('trafficlight01', { bases: [{ id: 'pole01', n: 3 }] })
  const L = lib(pole, head), rule = (e: GameObjectEntry) => on('ground', e.id === 'trafficlight01' ? { needs: ['pole01'] } : {})
  const part = (id: string, x: number) => ({ id, at: [x, 0, 0] as [number, number, number], yaw: 0, layer: 'prop' as const })
  it('keeps a part beside what it belongs with, and leaves out one cut off from it', () => {
    expect(withoutStrays([part('trafficlight01', 0), part('pole01', 0.5), part('trafficlight01', 30)], L, rule).map((p) => p.at[0])).toEqual([0, 0.5])
  })
})

describe('a part with nothing to hold it', () => {
  const L = lib(entry('wall01', { size: [4, 0.3, 4] }), entry('walllamp01', { size: [0.3, 0.3, 0.3] }))
  const at = (id: string, x: number, y: number, z = 0) => ({ id, at: [x, y, z] as [number, number, number], yaw: 0, layer: 'kit' as const, ext: (id === 'wall01' ? [4, 0.3] : [0.3, 0.3]) as [number, number] })
  it('is left out, but not a lamp on a wall, nor one held by what the wall holds', () => {
    const parts = [at('wall01', 0, 0), at('walllamp01', 0, 3, 0.3), at('walllamp01', 0, 3, 0.6), at('walllamp01', 0, 3, 6)]
    expect(held(parts, L, () => on('wall')).map((p) => p.at[2])).toEqual([0, 0.3, 0.6])
  })
  it('stays when it stands on a street above the building\'s foundations', () => {
    const street = [at('wall01', 0, 0), { ...at('walllamp01', 9, 3), layer: 'prop' as const }]
    expect(held(street, L, () => on('ground'))).toHaveLength(2)
    expect(held(street, L, () => on('ground', { onTop: true }))).toHaveLength(1)
  })
  it('keeps the building itself, however far below it something beside it stands', () => {
    const hill = [{ ...at('wall01', 0, 4), layer: 'shell' as const }, at('walllamp01', 0, 5), at('walllamp01', 40, 0)]
    expect(held(hill, L, () => on('wall')).map((p) => p.at[1])).toEqual([4, 5, 0])
  })
})

describe('what a set really places', () => {
  const eight = Array.from({ length: 8 }, (_, n) => ({ id: 'other' + n, at: [0, 0, 0] as [number, number, number], yaw: 0, n: 9 }))
  // (Named so that the rules call them parts: a railing and a window only go with something.)
  const wall = entry('wall', { size: [10, 0.5, 6], joins: eight }), post = entry('railingpost01', { size: [0.2, 0.2, 1], partOf: 'other0' })
  const strip = entry('windowstrip01', { size: [12, 0.3, 1], partOf: 'other1' }), pane = entry('windowpane01', { size: [1, 0.2, 1], partOf: 'other1' })
  const L = lib(wall, post, strip, pane), rule = () => on('building')
  const p = (id: string, x: number, y = 0, layer = 'kit') => ({ id, at: [x, y, 0] as [number, number, number], yaw: 0, layer: layer as 'kit', ext: [L.get(id)!.size[0], L.get(id)!.size[1]] as [number, number] })
  const set = (what: Assembly['what'], parts: ReturnType<typeof p>[]): Assembly => ({ id: 'a', what, name: '', kind: '', size: [1, 1], parts, settings: [], tris: 0 })
  it('keeps a post touching a wall that joins more than the library lists', () => {
    expect(withoutStrays([p('wall', 0, 0, 'shell'), p('railingpost01', 5), p('railingpost01', 20)], L, rule).map((q) => q.at[0])).toEqual([0, 5])
  })
  it('keeps a window on a wall it is not listed with, not a strip reaching out past the corner', () => {
    const plain = lib(entry('wall', { size: [10, 0.5, 6] }), strip, pane)
    expect(withoutStrays([p('wall', 0, 0, 'shell'), p('windowpane01', 2), p('windowstrip01', 10)], plain, rule).map((q) => q.id)).toEqual(['wall', 'windowpane01'])
  })
  it('takes nothing from a structure, and counts what it places', async () => {
    const parts = [p('wall', 0), p('railingpost01', 20)]
    expect(partsPlaced(set('structure', parts), L)).toHaveLength(2)
    const module = set('module', [p('wall', 0, 0, 'shell'), p('windowstrip01', 40)])
    expect(partsPlaced(module, L)).toHaveLength((await assemblyParts(module, L, 0, 0, 0, 0, 0.5)).length)
  })
})
