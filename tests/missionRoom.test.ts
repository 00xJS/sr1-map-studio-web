// Whether there is room at a place (src/lib/mission/room.ts), on a street, a closed building and an open shop made up
// here. tests/missionGame.test.ts counts its mistakes on the places the game's own missions use.
import { describe, expect, it } from 'vitest'
import { readChunk } from '../src/lib/gameObjects/chunk'
import { roomAt, roomKey, type Body } from '../src/lib/mission/room'
import { buildChunk } from './chunkBuilder'

type P = [number, number, number]
/** Four corners in order round a surface; it faces the way a right-handed screw turns. */
type Quad = [P, P, P, P]
const flip = ([a, b, c, d]: Quad): Quad => [d, c, b, a]
/** The four walls and the roof of a box, faces outwards. `door`: the side at the low z end stays open. */
function walls(x0: number, z0: number, x1: number, z1: number, h: number, door = false): Quad[] {
  const w = (ax: number, az: number, bx: number, bz: number): Quad => [[ax, 0, az], [ax, h, az], [bx, h, bz], [bx, 0, bz]]
  return [...(door ? [] : [w(x0, z0, x1, z0)]), w(x1, z0, x1, z1), w(x1, z1, x0, z1), w(x0, z1, x0, z0), [[x0, h, z0], [x0, h, z1], [x1, h, z1], [x1, h, z0]]]
}
const GROUND: Quad = [[-60, 0, -60], [-60, 0, 60], [60, 0, 60], [60, 0, -60]]
function city(quads: Quad[]) {
  const verts = quads.flat().map(([x, y, z]) => [x, y, z, 0, 0]), strips = quads.map((_, i) => [0, 1, 3, 2].map((k) => 4 * i + k))
  return [readChunk(buildChunk({
    strings: ['wall'], vbs: [{ verts, indices: strips.flat() }], materials: [[0]],
    meshes: [{ subs: [{ vb: 0, batches: strips.map((_, i) => [4 * i, 4, 0] as [number, number, number]) }] }],
    instances: [{ pos: [0, 0, 0], mesh: 0 }], records: [{ name: 'all', instance: 0, shape: 0 }],
  }))]
}
const closed = city([GROUND, ...walls(0, 0, 20, 12, 6)])
const shop = city([GROUND, ...walls(0, 0, 20, 12, 6, true), ...walls(0.2, 0.2, 19.8, 11.8, 5.8, true).map(flip)])
const look = (c: ReturnType<typeof city>, x: number, z: number, body: Body = 'person', yaw = 0) => roomAt(c, { x, y: 0, z, yaw, body })

describe('room', () => {
  it('knows a closed building from a shop', () => {
    expect([look(closed, 10, 6), look(shop, 10, 6)]).toEqual(['shell', 'ok'])
    // For everything that goes there, and near its walls too.
    expect([look(closed, 10, 6, 'spot'), look(closed, 10, 6, 'vehicle'), look(closed, 1, 1)]).toEqual(['shell', 'shell', 'shell'])
    expect([look(closed, 10, -5), look(closed, -3, 6), look(city([GROUND]), 0, 0)]).toEqual(['ok', 'ok', 'ok'])
  })
  it('sees a wall where the body goes', () => {
    expect([look(closed, 10, -0.2), look(closed, 10, -0.5), look(closed, 10, -0.2, 'spot')]).toEqual(['wall', 'ok', 'ok'])
    // A car along the wall fits where one across it doesn't.
    expect([look(closed, 10, -1.5, 'vehicle', Math.PI / 2), look(closed, 10, -1.5, 'vehicle', 0)]).toEqual(['ok', 'wall'])
    expect(look(shop, 10, 11.6)).toBe('wall')
  })
  it('steps over a kerb, and a sign with two sides is not a building', () => {
    const kerb = city([GROUND, ...walls(0, 0, 20, 12, 0.3)])
    expect(look(kerb, 10, -0.1)).toBe('ok')
    const fence = walls(-5, -5, 5, 5, 3)
    expect(look(city([GROUND, ...fence, ...fence.map(flip)]), 0, 0)).toBe('ok')
  })
  it('remembers a place by what stands there; only a car by its heading', () => {
    const a = { x: 1, y: 2, z: 3, yaw: 1 }
    expect(roomKey({ ...a, body: 'person' })).toBe(roomKey({ ...a, yaw: 2, body: 'person' }))
    expect(roomKey({ ...a, body: 'vehicle' })).not.toBe(roomKey({ ...a, yaw: 2, body: 'vehicle' }))
  })
})
