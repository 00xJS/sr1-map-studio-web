// Pieces that belong together (src/lib/gameObjects/wholes.ts) and buildings with a side missing (eyeCover.ts
// openSides), on made-up models: no game data.
import { describe, expect, it } from 'vitest'
import { openSides } from '../src/lib/gameObjects/eyeCover'
import { byUse } from '../src/lib/gameObjects/frame'
import { wizardSample } from '../src/lib/mapWizard'
import type { CityGroup, CityModule, CityStructure, ModulePart, PlacementRule, Side } from '../src/lib/gameObjects/cityModules'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'
import { identify, type GameIdentity } from '../src/lib/gameObjects/identity'
import type { TextureLibrary, TextureUse } from '../src/lib/gameObjects/textureUse'
import { GameCity, settle, type Placed } from '../src/lib/gameObjects/wizardModules'
import { chunkSettings, completeParts, held, onOwnGround, openOf, partnerSpots, sheetOf, standsAlone, streetAt, streetsByName, structureGroups, structureModules, units } from '../src/lib/gameObjects/wholes'
import { PB, box, type Part } from '../src/lib/sampleKit'

const entry = (id: string, size: [number, number, number], extra: Partial<GameObjectEntry> = {}): GameObjectEntry =>
  ({ id, name: id, cat: 'Other', profile: '', pack: 'sr_city_stream', chunk: 'c1', record: 0, size, tris: 100, tex: [id + '_co.tga'], seen: 4, ...extra })
const lib = (...es: GameObjectEntry[]) => new Map(es.map((e) => [e.id, e]))
const part = (id: string, at: [number, number, number], layer: ModulePart['layer'] = 'prop', yaw = 0): ModulePart => ({ id, at, yaw, layer })
const rules = (r: Record<string, Partial<PlacementRule>>) => (e: GameObjectEntry): PlacementRule => ({ attach: 'ground', mayVary: [], ...r[e.id] })

describe('pieces with their partners', () => {
  // A lamp the game always stands 1 m along +x of its base, turned a quarter.
  const L = lib(entry('lamppost', [0.3, 0.3, 5]), entry('lampfoot', [0.6, 0.6, 0.4], { assembly: [{ id: 'lamppost', at: [1, 0.4, 0], yaw: Math.PI / 2, share: 1 }] }), entry('hull', [10, 8, 9], { cat: 'Buildings' }), entry('sill', [1, 0.2, 1]))
  const rule = rules({ lamppost: { needs: ['lampfoot'] }, lampfoot: { needs: ['lamppost'] }, sill: { attach: 'building' } })

  it('finds a whole from its part as well as a part from its whole', () => {
    expect(partnerSpots(L.get('lampfoot')!, 'lamppost', L)).toEqual([{ at: [1, 0.4, 0], yaw: Math.PI / 2 }])
    const [s] = partnerSpots(L.get('lamppost')!, 'lampfoot', L)
    // Seen from the lamp, turned a quarter itself, its foot is 1 m along +z.
    expect(s.at.map((v) => +v.toFixed(6) + 0)).toEqual([0, -0.4, 1])
    expect(s.yaw).toBeCloseTo(-Math.PI / 2)
  })

  it('puts back the partner the cut left out, where the game has it, and only once', () => {
    const c = completeParts([part('lampfoot', [3, 0, 2], 'prop', 90)], L, rule)
    expect(c).toMatchObject({ added: 1, dropped: 0 })
    expect(c.parts[1]).toMatchObject({ id: 'lamppost', at: [3, 0.4, 3], yaw: 180 })
    // Whole already: untouched, the very same list.
    const again = completeParts(c.parts, L, rule)
    expect(again.added + again.dropped).toBe(0)
    expect(again.parts).toBe(c.parts)
  })

  it('puts back every wheel the game always gives a wreck, the ones already there left alone', () => {
    const wheel = (z: number, share = 1) => ({ id: 'wheel', at: [-0.9, -0.3, z] as [number, number, number], yaw: 0, share })
    const V = lib(entry('van', [2, 6, 2], { assembly: [wheel(2), wheel(-2), { ...wheel(2, 0.5), at: [0.9, -0.3, 2] }] }), entry('wheel', [0.3, 0.8, 0.8]))
    const r = rules({ van: { needs: ['wheel'] } }), at = (ps: ModulePart[]) => ps.filter((p) => p.id === 'wheel').map((p) => p.at[2])
    expect(at(completeParts([part('van', [0, 0.3, 0])], V, r).parts)).toEqual([2, -2])
    const c = completeParts([part('van', [0, 0.3, 0]), part('wheel', [-0.9, 0, -2])], V, r)
    expect([c.added, c.dropped, at(c.parts)]).toEqual([1, 0, [-2, 2]])
  })

  it('leaves out a building\'s own piece where its building isn\'t', () => {
    const c = completeParts([part('hull', [0, 0, 0], 'shell'), part('sill', [5, 3, 0], 'kit'), part('sill', [12, 3, 0], 'kit')], L, rule)
    expect(c.parts.map((p) => p.at[0])).toEqual([0, 5])
    expect(c.dropped).toBe(1)
  })

  it('leaves out a piece made for the house next door, and a joined piece with nothing it joins', () => {
    const more = lib(...L.values(), entry('ledge', [2, 0.3, 1], { kitOf: 'abcd2b', belongsTo: ['other'] }), entry('mainhull_abcd2b', [10, 8, 9], { cat: 'Buildings' }),
      entry('trackfoot', [1, 1, 2], { cat: 'Building pieces', record: -4, joins: [{ id: 'track', at: [0, 2, 0], yaw: 0, n: 5 }] }), entry('track', [6, 2, 1], { cat: 'Building pieces', record: -5 }))
    const r = rules({ ledge: { attach: 'building' }, sill: { attach: 'building' } })
    const left = (...ps: ModulePart[]) => completeParts(ps, more, r).parts.map((p) => p.id)
    expect(left(part('hull', [0, 0, 0], 'shell'), part('ledge', [0, 3, 4], 'kit'))).toEqual(['hull'])
    expect(left(part('mainhull_abcd2b', [0, 0, 0], 'shell'), part('ledge', [0, 3, 4], 'kit'))).toEqual(['mainhull_abcd2b', 'ledge'])
    expect(left(part('hull', [0, 0, 0], 'shell'), part('trackfoot', [9, 0, 0]))).toEqual(['hull'])
    expect(left(part('track', [9, 2, 0]), part('trackfoot', [9, 0, 0]))).toEqual(['track', 'trackfoot'])
  })

  it('keeps a lamp and its foot, whatever else the foot touches in the city', () => {
    const more = lib(entry('lamppost', [0.3, 0.3, 5]), entry('lampfoot', [0.6, 0.6, 0.4], { cat: 'Building pieces', record: -6, partOf: 'lamppost', joins: [{ id: 'elsewhere', at: [1, 0, 0], yaw: 0, n: 3 }] }), entry('elsewhere', [2, 1, 1], { cat: 'Building pieces', record: -7 }))
    more.get('lamppost')!.assembly = [{ id: 'lampfoot', at: [0, -0.4, 0], yaw: 0, share: 1 }]
    const parts = [part('lampfoot', [3, 0, 2]), part('lamppost', [3, 0.4, 2])]
    expect(completeParts(parts, more, rules({ lamppost: { needs: ['lampfoot'] }, lampfoot: { needs: ['lamppost'] } }))).toEqual({ parts, added: 0, dropped: 0 })
  })

  it('leaves out what hangs in the air, and keeps what stands on something or is on a wall behind it', () => {
    const b = (at: [number, number, number], size: [number, number, number] = [2, 2, 2]): Part => box('b', size, at, PB.concrete)
    const ground = b([0, 1, 0]), on = b([0, 3, 0]), air = b([20, 9, 0])
    expect(held([ground, on, air], 1)).toEqual([ground, on])
    expect(held([ground, on, air], 1, (p) => p === air)).toEqual([ground, on, air])
  })

  it('brings a fence down with its post, not past it', () => {
    // On a slope: the post 1 m up, the fence resting half a metre up on it; its middle is over nothing.
    const parts = [part('hull', [0, 0, 0], 'shell'), part('lampfoot', [20, 1, 0]), part('lamppost', [21, 1.4, 0], 'prop', 90)]
    const stand = parts.map((p) => { const e = L.get(p.id)!; return box(p.id, [e.size[0] * 2, e.size[2] * 2, e.size[1] * 2], [p.at[0] * 2, 1 + p.at[1] * 2, p.at[2] * 2], PB.concrete) })
    const u = units(parts, L, rule)
    expect(u[1]).toBe(u[2])
    expect(u[0]).not.toBe(u[1])
    const apart = (ps: Part[]) => +(ps[2].at[1] - ps[1].at[1]).toFixed(2)
    const down = settle(stand, parts.map((p) => p.layer), () => 'ground', u)
    expect(down[1].at[1]).toBe(1)
    expect(apart(down)).toBe(0.8)
    expect(apart(settle(stand, parts.map((p) => p.layer), () => 'ground'))).not.toBe(0.8)
  })
})

describe('the ground a set brings', () => {
  // A house whose walls go down 1.01 m under its street, and the street's own paving, called a piece of its kit.
  const L = lib(entry('mainhull', [16, 10, 18], { cat: 'Buildings', sink: 1.01 }), entry('oldhull', [16, 10, 18], { cat: 'Buildings' }), entry('hulltrim', [24, 24, 0], { cat: 'Building pieces' }),
    entry('streetgrnd', [12, 12, 0], { cat: 'Ground and roads' }), entry('streetgrnd2', [12, 12, 0.5], { cat: 'Ground and roads' }), entry('carpet', [6, 6, 0.1], { cat: 'Building pieces' }),
    entry('slab', [6, 6, 1], { cat: 'Building pieces' }), entry('markings', [5, 5, 0.1], { cat: 'Building pieces' }), entry('bin', [0.7, 0.7, 1]))
  const M = 2, rule = rules({})
  const stand = (parts: ModulePart[], size: [number, number]) => {
    const m: CityModule = { id: 'm', name: 'm', kind: 'block', district: '', settings: ['downtown'], source: { pack: 'p', chunk: 'c', rect: [0, 0, 1, 1] }, size, floor: [0, 0], edges: [], entrances: [], parts, levels: [], tris: 0 }
    const c = new GameCity([...L.values()], { setting: 'downtown', seed: 1, modules: [m], groups: [], rule })
    const kept = (c as unknown as { modules: { m: CityModule }[] }).modules[0].m
    return new Map(c.standIns(kept.parts, 0, 0, 0, 'm').map((p) => [p.game!.id, (p.at[1] - 1) / M]))
  }

  it('is a wide flat sheet that comes out from under the building, not a floor inside it or the top of a slab', () => {
    const hull = part('mainhull', [0, 0, 0], 'shell'), kind = (p: ModulePart, ...more: ModulePart[]) => sheetOf(p, [hull, p, ...more], L)
    expect(kind(part('hulltrim', [2, 1, 3], 'kit'))).toBe('piece')
    expect(kind(part('streetgrnd', [6, 1, 3], 'ground'))).toBe('ground')
    expect(kind(part('carpet', [2, 1, 0], 'kit'))).toBe(null)
    expect(kind(part('bin', [12, 1, 0]))).toBe(null)
    expect(kind(part('markings', [14, 0.95, 0], 'kit'), part('slab', [14, 0, 0], 'kit'))).toBe(null)
  })

  it('lies on the map\'s floor, with the building sunk to its street', () => {
    const at = stand([part('mainhull', [0, 0, 0], 'shell'), part('streetgrnd', [4, 1.01, 0], 'ground')], [22, 14])
    expect(at.get('streetgrnd')).toBeCloseTo(0.03)
    expect(at.get('mainhull')).toBeCloseTo(-1.01)
    // What stood on it still does.
    expect(stand([part('mainhull', [0, 0, 0], 'shell'), part('streetgrnd', [4, 1.01, 0], 'ground'), part('bin', [9, 1.01, 0])], [22, 14]).get('bin')).toBeCloseTo(0, 1)
    // A sidewalk half a metre thick shows no more of itself than players walk up.
    expect(stand([part('oldhull', [0, 0, 0], 'shell'), part('streetgrnd2', [4, 1, 0], 'ground')], [22, 14]).get('streetgrnd2')).toBeCloseTo(-0.27)
  })

  it('stays out where it reaches past the plot, and still tells where the street was', () => {
    const parts = [part('oldhull', [0, 0, 0], 'shell'), part('hulltrim', [2.23, 1.01, 3.37], 'kit')], own = onOwnGround(parts, [17.8, 10], L)
    expect(own.parts.map((p) => p.id)).toEqual(['oldhull'])
    expect(own.street).toBeCloseTo(0.98)
    expect([...stand(parts, [17.8, 10])]).toEqual([['oldhull', expect.closeTo(-0.98)]])
  })

  it('sinks a building with no ground of its own as deep as the city has it', () => {
    expect(stand([part('mainhull', [0, 0, 0], 'shell')], [18, 12]).get('mainhull')).toBeCloseTo(-1.01)
    expect(stand([part('oldhull', [0, 0, 0], 'shell')], [18, 12]).get('oldhull')).toBeCloseTo(0)
  })

  // A hydrant the city stands on the ground, and a post it sinks into it, as the library read them.
  const sits = (sink?: number): GameObjectEntry['sits'] => ({ n: 9, ground: 9, wall: 0, roof: 0, hang: 0, inside: 0, back: [0, 0, 0, 0], ceiling: 0, lift: 0, open: [3, 3, 3, 3], ...(sink ? { sink } : {}) })
  L.set('hydrant', entry('hydrant', [0.4, 0.4, 0.9], { sits: sits() })); L.set('post', entry('post', [0.2, 0.2, 3], { sits: sits(1) }))
  L.set('oldhull2', entry('oldhull2', [16, 10, 18], { cat: 'Buildings', name: 'oldhull' })); L.set('church', entry('church', [16, 10, 18], { cat: 'Buildings' }))
  const hydrants = (y: number, n = 3) => [...Array(n)].map((_, i) => part('hydrant', [9 + i / 2, y, i * 2 - 2]))

  it('goes by the known street, not by posts whose feet are down in the ground', () => {
    const at = stand([part('mainhull', [0, 0, 0], 'shell'), part('post', [9, 0.02, 0]), part('post', [9, 0.02, 2]), part('post', [9, 0.02, 4])], [24, 14])
    expect(at.get('mainhull')).toBeCloseTo(-1.01)
    // Where what stands round it is about there too, its own spot in the city counts.
    expect(stand([part('mainhull', [0, 0, 0], 'shell'), ...hydrants(0.8)], [24, 14]).get('mainhull')).toBeCloseTo(-0.8)
  })

  it('takes its outside stairs down with it, posts and all, and lets a lily pad stay on its pond', () => {
    // The stairs' posts go 0.85 m down into the ground: by their lowest point they would stand that much too high.
    L.set('hullstairs', entry('hullstairs', [4, 3, 3], { cat: 'Building pieces', name: 'stairs' })); L.set('lilly', entry('lilly', [0.6, 0.6, 0.1], { cat: 'Nature', name: 'lily pad' }))
    const r = rules({ hullstairs: { attach: 'building', onlyOn: ['mainhull'] } })
    const m: CityModule = { id: 'm', name: 'm', kind: 'block', district: '', settings: ['downtown'], source: { pack: 'p', chunk: 'c', rect: [0, 0, 1, 1] }, size: [26, 14], floor: [0, 0], edges: [], entrances: [], levels: [], tris: 0,
      parts: [part('mainhull', [0, 0, 0], 'shell'), part('hullstairs', [10.5, 0, 0], 'kit'), part('lilly', [9, 0.4, 5])] }
    const who = (e: GameObjectEntry): GameIdentity => (e.id === 'lilly' ? { role: 'prop', kind: 'nature', category: 'Nature', name: 'Lily pad', settings: [] } : identify(e))
    const c = new GameCity([...L.values()], { setting: 'downtown', seed: 1, modules: [m], groups: [], rule: r, identify: who })
    const kept = (c as unknown as { modules: { m: CityModule }[] }).modules[0].m
    const at = new Map(c.standIns(kept.parts, 0, 0, 0, 'm').map((p) => [p.game!.id, (p.at[1] - 1) / M]))
    expect([...at.keys()]).toEqual(['mainhull', 'hullstairs'])
    expect(at.get('hullstairs')).toBeCloseTo(at.get('mainhull')!)
    expect(at.get('mainhull')).toBeCloseTo(-1.01)
  })

  it('learns the street from what the city stands on the ground round it, where that agrees', () => {
    const parts = [part('oldhull', [0, 0, 0], 'shell'), ...hydrants(3.2)]
    expect(streetAt(parts, L)).toBeCloseTo(3.2)
    expect(stand(parts, [24, 14]).get('oldhull')).toBeCloseTo(-3.2)
    // A post counts by where the ground met it. One thing alone, or things all over the place, say nothing.
    expect(streetAt([part('oldhull', [0, 0, 0], 'shell'), part('post', [9, 0, 0]), part('hydrant', [9, 1, 2])], L)).toBeCloseTo(1)
    expect(streetAt([part('oldhull', [0, 0, 0], 'shell'), ...hydrants(3.2, 1)], L)).toBeUndefined()
    expect(streetAt([part('oldhull', [0, 0, 0], 'shell'), ...hydrants(0, 2), ...hydrants(2, 2)], L)).toBeUndefined()
  })

  it('learns it from the city\'s other copies of the building, where they agree', () => {
    const say = (id: string, y: number) => ({ parts: [part(id, [0, 0, 0], 'shell'), ...hydrants(y)] })
    expect(streetsByName([say('oldhull', 3.1), say('oldhull2', 3.2)], L).get('oldhull')).toBeCloseTo(3.2)
    expect(streetsByName([say('oldhull', 1), say('oldhull2', 3.2)], L).has('oldhull')).toBe(false)
    const alone = [part('oldhull', [0, 0, 0], 'shell')]
    expect(onOwnGround(alone, [18, 12], L, undefined, new Map([['oldhull', 3.2]])).street).toBe(3.2)
    expect(onOwnGround(alone, [18, 12], L).street).toBeUndefined()
  })

  it('leaves out a building that stood far below its street when there is no telling how far', () => {
    const m = (id: string, ...parts: ModulePart[]): CityModule => ({ id, name: id, kind: 'block', district: '', settings: ['downtown'], source: { pack: 'p', chunk: 'c', rect: [0, 0, 1, 1] }, size: [24, 14], floor: [0, 0], edges: [], entrances: [], parts, levels: [], tris: 0 })
    const c = new GameCity([...L.values()], { setting: 'downtown', seed: 1, groups: [], rule, modules: [m('low', part('church', [0, 0, 0], 'shell'), ...hydrants(3.4, 1)), m('fine', part('oldhull', [0, 0, 0], 'shell'), ...hydrants(3.4))] })
    expect(c.stats.leftOut).toEqual([{ name: 'low', why: 'It stood far below its street in the city, and there is no telling how far' }])
  })

  it('leaves out a terrace of the building\'s kit that lay above its street', () => {
    const at = stand([part('mainhull', [0, 0, 0], 'shell'), part('hulltrim', [0, 2.6, 0], 'kit')], [26, 26])
    expect(at.has('hulltrim')).toBe(false)
    expect(at.get('mainhull')).toBeCloseTo(-1.01)
  })
})

describe("the building and the player's word", () => {
  it('never moves a building with a step that needs it', () => {
    const L = lib(entry('mainhull', [10, 8, 9], { cat: 'Buildings' }), entry('step', [2, 1, 0.4], { partOf: 'mainhull' }))
    const parts = [part('mainhull', [0, 1, 0], 'shell'), part('step', [6, 0, 0], 'kit')]
    L.get('mainhull')!.assembly = [{ id: 'step', at: [6, -1, 0], yaw: 0, share: 1 }]
    const u = units(parts, L, rules({ step: { needs: ['mainhull'] } }))
    expect(u[0]).not.toBe(u[1])
  })

  it('leaves groups and modules the player checked as they are', () => {
    const L = [entry('lamppost', [0.3, 0.3, 5]), entry('sill', [1, 0.2, 1]), entry('half', [10, 8, 6], { cat: 'Buildings', eye: 1, open: [1, 1, 0, 0] })]
    const r = rules({ sill: { attach: 'building' } })
    const g = { id: 'g', name: 'g', kind: 'street', settings: [], anchor: 'ground', size: [3, 3], parts: [part('lamppost', [0, 0, 0]), part('sill', [1, 0, 0])], seen: 9, examples: [] } as unknown as CityGroup
    const m: CityModule = { id: 'm', name: 'm', kind: 'block', district: 't', settings: ['downtown'], source: { pack: 'p', chunk: 'c', rect: [0, 0, 10, 8] }, size: [10, 8], floor: [0, 0], entrances: [], levels: [], tris: 1,
      edges: (['+x', '-x', '+z', '-z'] as Side[]).map((side) => ({ side, kind: side === '+z' ? 'street' : 'wall', openings: [] })), parts: [part('half', [0, 0, 0], 'shell')] }
    const build = (ok: boolean) => {
      const city = new GameCity(L, { setting: 'downtown', seed: 3, modules: [m], groups: [g], rule: r, cityLabels: { groups: ok ? { g: { ok } } : {}, modules: ok ? { m: { ok } } : {} } })
      const s = wizardSample({ setting: 'downtown', layout: 'blocks', players: 10, density: 'packed', seed: 3 }, city.pieces)
      return { modules: city.placed.length, sills: s.parts.filter((p) => p.game?.id === 'sill').length, left: city.stats.leftOut.length }
    }
    expect(build(false)).toEqual({ modules: 0, sills: 0, left: 1 })
    const ok = build(true)
    expect(ok.modules).toBeGreaterThan(0)
    expect(ok.sills).toBeGreaterThan(0)
  })
})

describe('buildings with a side missing', () => {
  /** Upright walls of a 10 x 8 x 6 m building, as [from, to] corners seen from above. */
  const walls = (...w: [number, number, number, number][]) => {
    const p: number[] = [], f: number[] = []
    for (const [x0, z0, x1, z1] of w) { const n = p.length / 3; p.push(x0, 0, z0, x1, 0, z1, x1, 6, z1, x0, 6, z0); f.push(n, n + 1, n + 2, n, n + 2, n + 3) }
    return [p, f] as const
  }
  const E: [number, number, number, number] = [5, -4, 5, 4], W: typeof E = [-5, -4, -5, 4], S: typeof E = [-5, 4, 5, 4], N: typeof E = [-5, -4, 5, -4]
  it('measures which side has no wall', () => {
    expect(openSides(...walls(E, W, S, N))).toEqual([0, 0, 0, 0])
    expect(openSides(...walls(W, S, N))).toEqual([1, 0, 0, 0])
    expect(openSides(...walls(E, W, S))).toEqual([0, 0, 0, 1])
    // A wall set back (an L-shaped building) is still a wall.
    expect(openSides(...walls([1, -4, 1, 4], W, S, N))[0]).toBe(0)
  })

  const L = lib(entry('half', [10, 8, 6], { cat: 'Buildings', eye: 1, open: [1, 0, 0, 0] }), entry('front', [8, 0.3, 6]), entry('whole', [10, 8, 6], { cat: 'Buildings', eye: 1 }))
  it('says which side of the module that is, once it is turned, and not when its own front closes it', () => {
    expect(openOf([part('half', [0, 0, 0], 'shell')], L)).toEqual(['+x'])
    expect(openOf([part('half', [0, 0, 0], 'shell', 90)], L)).toEqual(['+z'])
    expect(openOf([part('half', [0, 0, 0], 'shell'), part('front', [5, 0, 0], 'kit', 90)], L)).toEqual([])
    expect(openOf([part('whole', [0, 0, 0], 'shell')], L)).toEqual([])
  })

  const mod = (id: string, model: string): CityModule => ({
    id, name: id, kind: 'block', district: 'test', settings: ['downtown'], source: { pack: 'p', chunk: 'c', rect: [0, 0, 10, 8] }, size: [10, 8], floor: [0, 0],
    edges: (['+x', '-x', '+z', '-z'] as Side[]).map((side) => ({ side, kind: side === '+z' ? 'street' : 'wall', openings: [] })), entrances: [], levels: [], tris: 100, parts: [part(model, [0, 0, 0], 'shell')],
  })
  it('stands such a building only with that side against another one\'s wall', () => {
    const half = mod('half', 'half'), whole = mod('whole', 'whole')
    const city = new GameCity([...L.values()], { setting: 'downtown', seed: 1, modules: [half, whole], groups: [], rule: rules({}) })
    const at = (m: CityModule, x: number): Placed => ({ m, rot: 0, x, z: -20, x0: x - 10, x1: x + 10, z0: -28, z1: -12, area: 0 })
    const area = { x0: -60, x1: 60, z0: -40, z1: 0, sides: { E: 'lane', W: 'lane', S: 'lane', N: 'lane' } } as const
    // The game's +x is the editor's west.
    expect(city.allowed(at(whole, 0), area)).toBe(true)
    expect(city.allowed(at(half, 0), area)).toBe(false)
    city.placed.push(at(whole, 0))
    expect(city.allowed(at(half, 20), area)).toBe(true)
    expect(city.allowed(at(half, -20), area)).toBe(false)
    expect(city.allowed(at(half, 27), area)).toBe(false)
    // Two halves with their open sides away from each other don't close each other.
    city.placed[0] = at(half, 0)
    expect(city.allowed(at(whole, 20), area)).toBe(true)
  })
})

describe('structures', () => {
  const sits = { n: 2, ground: 2, wall: 0, roof: 0, hang: 0, inside: 0, back: [0, 0, 0, 0] as [number, number, number, number], ceiling: 0, lift: 0, open: [3, 3, 3, 3] as [number, number, number, number] }
  const st = (o: Partial<CityStructure>, ...parts: ModulePart[]): CityStructure => ({ id: 'st-1', name: 'Frame', kind: 'frame', source: { pack: 'sr_city_stream', chunk: 'sr_chunk05', at: [0, 0, 0] }, size: [6, 3], height: 4, parts, seen: 1, tris: 10, ...o })
  const L = lib(entry('steelpost', [6, 0.4, 4], { sits }), entry('steelbar', [6, 0.4, 0.4]), entry('joinedpost', [6, 0.4, 4], { sits, joins: [{ id: 'elsewhere', at: [0, 0, 0], yaw: 0, n: 1 }] }),
    entry('elsewhere', [5, 5, 5], { partOf: undefined, cat: 'Building pieces', record: -3 }), entry('shell', [12, 10, 8], { eye: 1, sits }), entry('window_front', [4, 0.2, 3], { sits }))
  const frame = st({}, part('steelpost', [0, 0, 0], 'kit'), part('steelbar', [0, 4, 0], 'kit'))

  it('stands alone only what the game stands on the ground and joins to nothing more', () => {
    expect(standsAlone(frame, L)).toBeNull()
    expect(standsAlone(st({ kind: 'rails' }, ...frame.parts), L)).toMatch(/part of something bigger/)
    expect(standsAlone(st({ size: [60, 5] }, ...frame.parts), L)).toMatch(/Too big/)
    expect(standsAlone(st({ source: { pack: 'sr_city_stream', chunk: 'sr_chunk05_shop', at: [0, 0, 0] } }, ...frame.parts), L)).toMatch(/streets/)
    expect(standsAlone(st({}, part('steelbar', [0, 0, 0], 'kit')), L)).toMatch(/feet/)
    expect(standsAlone(st({}, ...frame.parts, part('window_front', [0, 0, 0], 'kit')), L)).toMatch(/front without/)
  })

  it('makes a building\'s structure a module with walls all round, and the rest groups for open ground', () => {
    const house = st({ id: 'st-2', kind: 'building', size: [12, 10], height: 8 }, part('steelbar', [0, 0, 5], 'kit'), part('shell', [0, 0, 0], 'kit'))
    const [m, ...more] = structureModules([frame, house], L, new Map([['sr_chunk05', ['docks']]]))
    expect(more).toEqual([])
    expect(m).toMatchObject({ id: 'st-2', settings: ['docks'], size: [12, 10] })
    expect(m.parts.filter((p) => p.layer === 'shell').map((p) => p.id)).toEqual(['shell'])
    expect(m.edges.every((e) => e.kind === 'wall' && !e.openings.length)).toBe(true)
    expect(structureGroups([frame, house], L, new Map()).map((g) => [g.id, g.anchor, g.parts.length])).toEqual([['st-1', 'ground', 2]])
  })

  it('gives a city square the settings most of its modules have', () => {
    const m = (chunk: string, ...settings: CityModule['settings']) => ({ settings, source: { chunk } }) as CityModule
    expect(chunkSettings([m('a', 'docks'), m('a', 'docks', 'industrial'), m('a', 'docks'), m('a', 'docks'), m('b', 'suburbs')])).toEqual(new Map([['a', ['docks']], ['b', ['suburbs']]]))
  })
})

describe('surfaces by what the game uses them for', () => {
  const uses = (t: Record<string, [TextureUse, number, string?]>): TextureLibrary => ({
    sets: {}, kindTotal: 1,
    textures: Object.fromEntries(Object.entries(t).map(([k, [value, sure, d]]) => [k + '.tga', { tex: k + '.tga', use: { value, sure, why: '' }, surface: '', area: 90000, worn: 100, ...(d ? { districts: [d] } : {}) }])),
  })
  const all = () => true
  it('keeps the named order, less what the game surely uses for something else', () => {
    const u = uses({ a: ['window', 0.9], b: ['prop', 0.5], c: ['floor', 0.9] })
    expect(byUse('deckTop', ['a', 'b', 'c'], 'downtown', u, all)).toEqual(['b', 'c', 'a'])
    expect(byUse('deckTop', ['a', 'b', 'c'], 'downtown', null, all)).toEqual(['a', 'b', 'c'])
  })
  it('puts wall pictures first on walls, and finds the setting\'s own when none is named', () => {
    expect(byUse('wall', ['a', 'b', 'c'], 'downtown', uses({ a: ['window', 0.9], b: ['ground', 0.5], c: ['wall', 0.5] }), all)).toEqual(['c', 'b', 'a'])
    const u = uses({ a: ['window', 0.9], b: ['ground', 0.5], brick_co: ['wall', 0.95, 'Suburbs'], tower_al01_co: ['wall', 0.95, 'Downtown'], stone_co: ['wall', 0.95, 'Downtown'], green01: ['wall', 0.95, 'Downtown'] })
    expect(byUse('wall', ['a', 'b'], 'downtown', u, all)).toEqual(['stone_co', 'b', 'a'])
    // Grass has to look like grass: never picked by its use alone.
    expect(byUse('grass', ['b'], 'downtown', u, all)).toEqual(['b'])
  })
})
