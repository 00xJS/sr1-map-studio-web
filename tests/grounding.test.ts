// Loose things stand on what is really under them (src/lib/gameObjects/grounding.ts), and no deeper in the ground than
// makes sense (stand.ts), on made-up models: no game data. A new label or a new library can't bring back a car in the
// air or a box under the floor: whatever the wizard marks goes through this before the map is made.
import { describe, expect, it } from 'vitest'
import { parseObj, type ObjModel } from '../src/lib/geometry'
import { groundThings, type Stood } from '../src/lib/gameObjects/grounding'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'
import { sinkOf } from '../src/lib/gameObjects/stand'
import { shapeObj } from '../src/lib/shapes'
import { PB, box, ground, type Part } from '../src/lib/sampleKit'

type Size = [number, number, number]
/** Models by id, their sizes in units (2 a metre); 'table' stands on four legs, 'stand' is a post on one side of a plate. */
const SIZES: Record<string, Size> = { crate: [2, 2, 2], porch: [12, 1.2, 8], plate: [6, 0.2, 6], cup: [0.4, 0.4, 0.4], post: [0.4, 8, 0.4], foot: [1, 0.8, 1], sign: [2, 1, 0.2], wall: [20, 12, 1], tile: [30, 0.4, 30] }
const models = new Map<string, ObjModel>(Object.entries(SIZES).map(([id, size]) => [id, parseObj(shapeObj({ kind: 'box', size, tile: 4 }))]))
const sits = (o: Partial<NonNullable<GameObjectEntry['sits']>> = {}): GameObjectEntry['sits'] => ({ n: 8, ground: 8, wall: 0, roof: 0, hang: 0, inside: 0, back: [0, 0, 0, 0], ceiling: 0, lift: 0, open: [3, 3, 3, 3], ...o })
const entry = (name: string, height: number, extra: Partial<GameObjectEntry> = {}): GameObjectEntry =>
  ({ id: name, name, cat: 'Other', profile: '', pack: 'p', chunk: 'c', record: 0, size: [1, 1, height], tris: 10, tex: [], seen: 9, ...extra })

let n = 0
/** A thing `y` metres over the floor, at (x, z) metres. */
const put = (id: string, x: number, y: number, z: number, stands?: 'floor' | 'wall' | 'set', unit?: { n: number; x: number; z: number }, rot = 0): Stood => {
  const at: [number, number, number] = [x * 2, 1 + y * 2, z * 2]
  return { id, at, rot, p: { ...box(id, SIZES[id], at, PB.concrete), game: { id, name: id, ...(stands ? { stands, unit: unit ?? { n: ++n, x: at[0], z: at[2] } } : {}) } } }
}
const FLOOR = [ground(200, 200, PB.concrete)]
/** Each thing's height over the floor after (metres), or null when left out. */
const settle = (items: Stood[], plain: Part[] = FLOOR) => {
  const r = groundThings(items, plain, (id) => models.get(id), (id) => entry(id, SIZES[id][1] / 2), 0.5)
  return items.map((x) => { const at = r.has(x) ? r.get(x)! : x.at; return at === null ? null : +((at[1] - 1) / 2).toFixed(2) })
}

describe('loose things on what is under them', () => {
  it('sets down what hovers, and leaves what stands alone', () => {
    expect(settle([put('crate', 0, 0.27, 0, 'floor'), put('crate', 5, 0, 0, 'floor'), put('crate', 10, 0.02, 0, 'floor')])).toEqual([0, 0, 0.02])
    // Its things on it come down after it.
    expect(settle([put('crate', 0, 0.27, 0, 'floor'), put('cup', 0, 1.27, 0, 'floor')])).toEqual([0, 1])
  })

  it('knows a porch from nothing', () => {
    // The very same height: on the porch (0.6 m) it stands; beside it, it comes down.
    expect(settle([put('porch', 0, 0, 0), put('crate', 0, 0.6, 0, 'floor'), put('crate', 8, 0.6, 0, 'floor')])).toEqual([0, 0.6, 0])
  })

  it('brings up what is under the floor', () => {
    expect(settle([put('crate', 0, -0.4, 0, 'floor')])).toEqual([0])
    expect(settle([put('cup', 0, -0.3, 0, 'floor')])).toEqual([0])
    // A post with its foot in the ground is right.
    expect(settle([put('post', 0, -0.5, 0, 'floor')])).toEqual([-0.5])
  })

  it('leaves out what stood on something the map has not got', () => {
    expect(settle([put('crate', 0, 2.5, 0, 'floor'), put('crate', 5, -2.4, 0, 'floor')])).toEqual([null, null])
    // Nothing on what was left out either.
    expect(settle([put('crate', 0, 2.5, 0, 'floor'), put('cup', 0, 3.5, 0, 'floor')])).toEqual([null, null])
  })

  it('leaves out what only leans on one edge', () => {
    expect(settle([put('wall', 3, 0, 0, undefined, undefined, 90), put('plate', 1.8, 6, 0, 'floor')])[1]).toBeNull()
  })

  it('moves a lamp with its foot, on its own half of the map', () => {
    const unit = { n: 900, x: 20, z: 20 }
    // The post on its foot, 0.3 m up; the other team's, right already, shares the number.
    const red = [put('foot', 10, 0.3, 10, 'floor', unit), put('post', 10, 0.7, 10, 'floor', unit)], blue = [put('foot', -10, 0, -10, 'floor', unit), put('post', -10, 0.4, -10, 'floor', unit)]
    expect(settle([...red, ...blue])).toEqual([0, 0.4, 0, 0.4])
  })

  it('keeps wall things on walls only, and set pieces only where they show', () => {
    expect(settle([put('wall', 0, 0, 0), put('sign', 2, 3, 0.31, 'wall'), put('sign', 2, 3, 6, 'wall')])).toEqual([0, 3, null])
    // A tile under the floor, one that shows, a window's frame on the wall and one whose wall isn't there.
    expect(settle([put('wall', 0, 0, 0), put('tile', 0, -0.2, 20, 'set'), put('tile', 20, -0.1, 0, 'set'), put('sign', 2, 3, 0.31, 'set'), put('sign', 40, 3, 0, 'set')])).toEqual([0, null, -0.1, 3, null])
  })

  it('changes nothing in a map with nothing marked', () => {
    expect(groundThings([put('crate', 0, 3, 0)], FLOOR, (id) => models.get(id), (id) => entry(id, 1), 0.5).size).toBe(0)
  })
})

describe('how deep a model stands in the ground', () => {
  it('goes by the city, but never so deep that players can not tell what it is', () => {
    expect(sinkOf(entry('lamppost', 7, { sits: sits({ sink: 0.5 }) }))).toBe(0.5)
    // A cardboard box measured on a shelf, trash bags measured in their dumpster.
    expect(sinkOf(entry('boxcardboarda', 0.44, { cat: 'Containers and crates', sits: sits({ sink: 0.6 }) }))).toBe(0)
    expect(sinkOf(entry('trashbag', 0.78, { sits: sits({ sink: 1.17 }) }))).toBe(0)
    // A boulder is set into the ground, but shows.
    expect(sinkOf(entry('rocka', 2, { cat: 'Nature', sits: sits({ sink: 1.2 }) }))).toBeCloseTo(0.48)
    // What hangs on walls says nothing about floors; a whole building was measured all round.
    expect(sinkOf(entry('shelf', 2, { sits: sits({ ground: 1, wall: 7, sink: 0.3 }) }))).toBe(0)
    expect(sinkOf(entry('hull', 9, { sink: 1.2 }))).toBe(1.2)
    expect(sinkOf(entry('crate', 1))).toBe(0)
  })
})
