// What the mission creator's 3D view reads from the game (src/lib/mission/look.ts): the readers on made-up bytes here,
// and with npm run test:game every marker, icon, weapon and gang member the creator can show, from a local install.
import { existsSync, openAsBlob } from 'node:fs'
import { join } from 'node:path'
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { catalogs } from '../src/lib/catalogs'
import { bakeDummy } from '../src/lib/dummies/bake'
import { effectParts, pose, sheetRects, staticMesh, itemFile } from '../src/lib/mission/look'
import { ENEMY_WEAPONS, gangOf, PICKUPS, SLOTS, startEffect, startIcon, BYSTANDERS, FRIENDS, OBJECTS, WEAPONS } from '../src/lib/mission/model'
import { pinsOf } from '../src/lib/mission/pins'
import { proofMission } from '../src/lib/mission/proof'
import { PACKFILES } from '../src/lib/sr1char/folder'
import { parseCmesh } from '../src/lib/sr1char/cmesh'
import { decodeEntry, decodePeg, type Peg } from '../src/lib/sr1char/peg'
import { openVpp, type Vpp } from '../src/lib/sr1char/vpp'
import { defaultVariant, parseCarVariants } from '../src/lib/vehicles/car'
import { GAME_TESTS } from './testMode'

describe('reading the game for the 3D view', () => {
  it('finds a picture on its sheet', () => {
    const xml = '<root><Table><BitmapSheets><Name>sheet_a</Name><Images><Properties>32<Name>one</Name>\n<StartX>4</StartX><StartY>8</StartY><ImageWidth>24</ImageWidth><ImageHeight>20</ImageHeight></Properties></Images></BitmapSheets><BitmapSheets><Name>sheet_b</Name><Images><Properties>32<Name>two</Name><StartX>0</StartX><StartY>0</StartY><ImageWidth>1</ImageWidth><ImageHeight>2</ImageHeight></Properties></Images></BitmapSheets></Table></root>'
    const r = sheetRects(xml)
    expect(r.get('one')).toEqual({ sheet: 'sheet_a', at: [4, 8, 24, 20] })
    expect(r.get('two')?.sheet).toBe('sheet_b')
  })

  it('reads the four bits of alpha a DXT3 picture keeps per pixel', () => {
    // One 4x4 block, white, alpha 0, 1, 2 ... 15 (stored as byte-swapped 16-bit words).
    const block = [0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0]
    const data = new Uint8Array(4096)
    for (let i = 0; i < 16; i += 2) { data[i] = block[i + 1]; data[i + 1] = block[i] }
    const e = { offset: 0, width: 4, height: 4, format: 401, flags: 0, mips: 1, name: 'x.tga', size: 16 }
    const img = decodeEntry({ entries: [e], data } as Peg, e)!
    expect([...img.rgba].filter((_, i) => i % 4 === 3)).toEqual(Array.from({ length: 16 }, (_, i) => i * 17))
    expect([...img.rgba.slice(0, 3)]).toEqual([255, 255, 255])
  })

  it('turns and bobs a marker, round and round', () => {
    const o = new THREE.Object3D(), m = { length: 2, move: [[0, 0, 1, 0], [2, 0, 3, 0]], turn: [[0, 0, 0, 0, 1], [2, 0, 1, 0, 0]] }
    pose(o, m, 1)
    expect(o.position.y).toBeCloseTo(2)
    expect(Math.abs(o.quaternion.y)).toBeCloseTo(Math.SQRT1_2)
    pose(o, m, 5)
    expect(o.position.y).toBeCloseTo(2)
  })

  it('shows each thing as the script marks it', () => {
    const pins = pinsOf(proofMission())
    expect(pins.map((p) => p.icon)).toEqual([startIcon(SLOTS[0]), 'map_act_location', 'map_act_kill', 'map_act_kill', 'map_act_kill', 'map_act_location'])
    expect(pins[2]).toMatchObject({ model: { kind: 'person', id: 'VK_X_M_Thug1-02', holds: 'beretta' }, marker: 'icon_red' })
  })
})

const GAME = process.env.SR1_PACKFILES || 'C:/Games/SaintsReborn/dist/game/packfiles'
const need = [...new Set([...PACKFILES, 'preload_lower.vpp_xbox2', 'smesh.vpp_xbox2', 'pegfiles.vpp_xbox2', 'misc.vpp_xbox2'])]

describe.skipIf(!GAME_TESTS || !need.every((n) => existsSync(join(GAME, n))))('everything the 3D view can show, from a local install', () => {
  const v: Record<string, Vpp> = {}
  const read = async (p: string, name: string) => { const n = v[p].list().find((x) => x.toLowerCase() === name.toLowerCase()); return n ? v[p].read(n) : null }
  beforeAll(async () => { for (const n of need) v[n] = await openVpp(await openAsBlob(join(GAME, n)), n) }, 60000)

  it('has every marker as a model', async () => {
    for (const name of ['icon_red', 'icon_green', 'icon_lg_c', 'icon_lg_d', 'mission_complete', 'mission_car_a', ...SLOTS.map(startEffect)]) {
      const u8 = await read('preload_lower.vpp_xbox2', name + '.effect_xbox2')
      expect(u8, name).not.toBeNull()
      const parts = effectParts(u8!)
      expect(parts.length, name).toBeGreaterThan(0)
      for (const p of parts) { expect(staticMesh(p.mesh, () => null).geometry.index!.count, name).toBeGreaterThan(30); expect(p.motion.length).toBeGreaterThan(0) }
    }
  })

  it('has every icon on a sheet it can read', async () => {
    const rects = sheetRects(new TextDecoder().decode((await read('misc.vpp_xbox2', 'bitmap_sheets.xtbl'))!))
    const sheets = decodePeg((await read('pegfiles.vpp_xbox2', 'interface-backend.peg_xbox2'))!)
    for (const n of ['map_act_kill', 'map_act_location', 'map_act_protectacquire', ...SLOTS.map(startIcon)]) {
      const r = rects.get(n)!, img = sheets[r.sheet + '.tga']
      expect(img, n).toBeTruthy()
      const [x, y, w, h] = r.at
      let seen = 0
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (img.rgba[((y + j) * img.width + x + i) * 4 + 3] > 128) seen++
      expect(seen / (w * h), n).toBeGreaterThan(0.1)
    }
  })

  it('has a model for every weapon and object that can be placed', async () => {
    const table = new TextDecoder().decode((await read('misc.vpp_xbox2', 'items_3d.xtbl'))!), none: string[] = []
    for (const item of [...new Set([...ENEMY_WEAPONS, ...PICKUPS.map(([, id]) => id), ...OBJECTS.map(([id]) => id), ...WEAPONS.map(([, w]) => w)])]) {
      const file = itemFile(table, item)
      const u8 = file && ((await read('preload_lower.vpp_xbox2', file + '.smesh_xbox2')) ?? (await read('smesh.vpp_xbox2', file + '.smesh_xbox2')))
      if (!u8) { none.push(item); continue }
      expect(staticMesh(parseCmesh(u8), () => null).geometry.index!.count, item).toBeGreaterThan(30)
    }
    expect(none).toEqual([])
  })

  it('dresses every gang member from the game’s table, heads included', async () => {
    const packs = PACKFILES.map((n) => v[n])
    for (const char of [...catalogs.human_char_types.filter(gangOf), ...[...FRIENDS, ...BYSTANDERS].map(([c]) => c)]) {
      const t = await read('misc.vpp_xbox2', char + '.xtbl'), w = t && defaultVariant(parseCarVariants(new TextDecoder().decode(t)))
      const b = await bakeDummy(packs, { model: char.toLowerCase(), pose: 'aim', look: {}, ...(w ? { wears: w } : {}) })
      expect(b.height, char).toBeGreaterThan(1.5)
      expect(b.height, char).toBeLessThan(2.2)
      // Something of theirs above the neck joint: the head is on.
      let top = 0
      for (let i = 1; i < b.positions.length; i += 3) if (b.positions[i] > b.joints.neck[1] + 0.1) top++
      expect(top, char).toBeGreaterThan(80)
      expect(Number.isFinite(b.joints.rWrist[0])).toBe(true)
    }
  }, 120000)
})
