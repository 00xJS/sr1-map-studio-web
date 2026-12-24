// Sample maps to start from: block-out shapes, generated or starter-library
// textures, spawns for every mode, weapons and lights. Built in the browser
// from these descriptions, so they need no downloads or game files.
// Coordinates are editor units (the default world scale of 0.5 halves them in game).
import { fileVPath, newLight, newProject, uid, type FileRef, type Light, type Marker, type Project, type SceneItem, type Vec3 } from './project'
import { KINDS } from './procedural'
import { fitTextures, fullSize, paramsOf } from './textureFit'
import { itemPictures } from './textureBudget'
import { pictureSize } from './pictureSize'
import { generatedPng } from './texgen'
import { storeFile } from './files'
import { db } from './db'
import { tagRecipe } from './recipes'
import { ALL_MODES, GB, LOGO_WALL, PB, box, logoTile, type Part, type Sample, type Tex, type Theme } from './sampleKit'
import { PAINTBALL, poster, put } from './samplesPaintball'
import { CYBER } from './samplesCyber'
import { URBAN } from './samplesUrban'
import { mapSize, spreadSample } from './sampleScale'
import { FULL_TARGETS, populate, type PopulateTargets } from './samplePopulate'
import { DENSE, LIGHT_DRESS, dress, type DressOptions } from './sampleDress'
import { detailize } from './sampleDetail'
import { cyberLife } from './prefabsCyberLife'
import { mapUnit, partGroups, type MapUnit } from './mapUnits'
import { builtMarkers } from './analysis/builtInput'
import { RAMP_TEXTURE, rampItem, rampModels } from './rampModel'
import type { StairRun } from './stairRamps'

export type { Sample, Theme }

// Textures used by the samples.
const T = {
  floorWorn: { lib: 'concrete_floor_worn_001', surface: 0 } as Tex,
  brick: { lib: 'red_brick', surface: 0 } as Tex,
  oldBrick: { lib: 'brick_4', surface: 0 } as Tex,
  plywood: { lib: 'plywood', surface: 21 } as Tex,
  corrugated: { lib: 'corrugated_iron', surface: 16 } as Tex,
  beige: { lib: 'beige_wall_001', surface: 5 } as Tex,
  plaster: { lib: 'painted_plaster_wall', surface: 5 } as Tex,
  concrete: { gen: 'concrete' } as Tex,
  darkConcrete: { gen: 'concrete', tweak: { color: '#6f6d69', seed: 4, wear: 0.6 } } as Tex,
  metal: { gen: 'metal_plate' } as Tex,
  diamond: { gen: 'diamond_plate' } as Tex,
  wood: { gen: 'wood_planks' } as Tex,
  asphalt: { gen: 'asphalt', tweak: { line: 'none' } } as Tex,
  road: { gen: 'asphalt', tweak: { line: 'yellow' } } as Tex,
  tiles: { gen: 'tiles', tweak: { color: '#b9b6ae', accent: '#7d7a73', scale: 4 } } as Tex,
  grass: { gen: 'grass' } as Tex,
}

const DOOR: Tex = { gen: 'garage_door', tweak: { seed: 322 } }

/** Four spawns per team on opposite sides, facing each other. */
const teams = (x: number, y: number, zs: number[]): [string, Vec3, Partial<Marker>?][] => [
  ...zs.map((z): [string, Vec3, Partial<Marker>] => ['Red team spawn', [-x, y, z], { yaw: 90 }]),
  ...zs.map((z): [string, Vec3, Partial<Marker>] => ['Blue team spawn', [x, y, z], { yaw: -90 }]),
]
const weapon = (id: string, at: Vec3): [string, Vec3, Partial<Marker>] => ['Weapon pickup', at, { weapon: id }]

/** Moves a whole map sideways so its middle is at x 0 (maps are mirrored around the center). */
function centerX(s: Sample, dx: number): Sample {
  const mv = (p: Vec3): Vec3 => [p[0] + dx, p[1], p[2]]
  return { ...s, parts: s.parts.map((p) => ({ ...p, at: mv(p.at) })), markers: s.markers.map(([t, p, m]) => [t, mv(p), m]), lights: s.lights?.map(([p, c]) => [mv(p), c]) }
}

const STARTER: Sample[] = [
  {
    id: 'flat', theme: 'Starter', name: 'Flat ground', icon: '▭', modes: GB,
    description: 'One big concrete floor with four spawns. A clean canvas for building your own layout.',
    parts: [box('Floor', [80, 1, 80], [0, 0, 0], T.floorWorn, T.concrete)],
    markers: [['Shared spawn', [-25, 1, -25]], ['Shared spawn', [25, 1, -25]], ['Shared spawn', [-25, 1, 25]], ['Shared spawn', [25, 1, 25]], weapon('ak47', [0, 1, 0])],
  },
  {
    id: 'arena', theme: 'Starter', name: 'Arena', icon: '🏟', modes: ALL_MODES, ambience: 'amb_mp_arena',
    description: 'Walled square with a raised center platform, four ramps, pillars and cover. Set up for every mode.',
    parts: [
      box('Floor', [100, 1, 100], [0, 0, 0], T.floorWorn, T.concrete),
      box('Wall', [104, 8, 2], [0, 1, -51], T.concrete, LOGO_WALL, 0, logoTile(8)),
      box('Wall', [104, 8, 2], [0, 1, 51], T.concrete, LOGO_WALL, 0, logoTile(8)),
      box('Wall', [100, 8, 2], [51, 1, 0], T.concrete, LOGO_WALL, 90, logoTile(8)),
      box('Wall', [100, 8, 2], [-51, 1, 0], T.concrete, LOGO_WALL, 90, logoTile(8)),
      box('Platform', [16, 4, 16], [0, 1, 0], T.metal, T.darkConcrete),
      { label: 'Ramp', kind: 'ramp', size: [6, 4, 12], at: [0, 1, 14], top: T.wood, side: T.darkConcrete },
      { label: 'Ramp', kind: 'ramp', size: [6, 4, 12], at: [0, 1, -14], rot: 180, top: T.wood, side: T.darkConcrete },
      { label: 'Ramp', kind: 'ramp', size: [6, 4, 12], at: [14, 1, 0], rot: 90, top: T.wood, side: T.darkConcrete },
      { label: 'Ramp', kind: 'ramp', size: [6, 4, 12], at: [-14, 1, 0], rot: -90, top: T.wood, side: T.darkConcrete },
      ...[[-30, -30], [30, -30], [-30, 30], [30, 30]].map(([x, z]): Part => ({ label: 'Pillar', kind: 'cylinder', size: [3, 10, 3], at: [x, 1, z], top: T.concrete, side: T.oldBrick, segments: 16 })),
      ...[[-20, 10], [20, -10], [10, 25], [-10, -25]].map(([x, z]) => box('Box', [4, 3, 4], [x, 1, z], T.plywood, T.plywood, 0, 3)),
      // Floodlights in the corners, facing the middle.
      ...([[-46, -46, 45], [46, -46, 315], [46, 46, 225], [-46, 46, 135]] as const).flatMap(([x, z, r]) => put('floodlight', x, z, r)),
    ],
    markers: [
      ...[[-40, -40], [40, -40], [-40, 40], [40, 40], [0, -40], [0, 40], [-40, 0], [40, 0]].map(([x, z]): [string, Vec3] => ['Shared spawn', [x, 1, z]]),
      ...teams(44, 1, [-12, -4, 4, 12]),
      weapon('rpg_launcher', [0, 5, 0]), weapon('ak47', [-25, 1, 0]), weapon('ak47', [25, 1, 0]),
      weapon('pump_action_shotgun', [0, 1, -25]), weapon('pump_action_shotgun', [0, 1, 25]), weapon('sniper_rifle', [-30, 1, 22]),
      ['Chains drop-off', [0, 1, -35]], ['Chains drop-off', [0, 1, 35]],
      ['Pimp entrance', [0, 1, -45]],
    ],
    lights: [[[0, 12, 0], [1, 0.85, 0.65]], [[-30, 12, -30]], [[30, 12, 30]]],
  },
  {
    id: 'warehouse', theme: 'Starter', name: 'Warehouse', icon: '🏭', modes: ALL_MODES, ambience: 'amb_mp_ptp_02',
    description: 'Indoor hall with corrugated walls, crate stacks, support columns and a catwalk reached by stairs.',
    parts: [
      box('Floor', [90, 1, 60], [0, 0, 0], T.darkConcrete, T.concrete),
      box('Wall', [94, 14, 2], [0, 1, -31], T.metal, LOGO_WALL, 0, logoTile(14)),
      box('Wall', [94, 14, 2], [0, 1, 31], T.metal, LOGO_WALL, 0, logoTile(14)),
      box('Wall', [60, 14, 2], [46, 1, 0], T.metal, LOGO_WALL, 90, logoTile(14)),
      box('Wall', [60, 14, 2], [-46, 1, 0], T.metal, LOGO_WALL, 90, logoTile(14)),
      box('Catwalk', [80, 1, 4], [0, 8, -26], T.diamond, T.metal),
      { label: 'Stairs', kind: 'stairs', size: [4, 8, 12], at: [-35, 1, -18], top: T.diamond, side: T.metal, segments: 12 },
      { label: 'Stairs', kind: 'stairs', size: [4, 8, 12], at: [35, 1, -18], top: T.diamond, side: T.metal, segments: 12 },
      ...[[-25, -10], [0, -10], [25, -10], [-25, 12], [0, 12], [25, 12]].map(([x, z]) => box('Column', [2, 13, 2], [x, 1, z], T.metal, T.metal)),
      ...([[-15, 1, 5], [-12, 1, 5], [-15, 4, 5], [10, 1, -2], [13, 1, -2], [10, 1, 1], [20, 1, 18], [20, 4, 18], [-30, 1, 20], [-27, 1, 20]] as Vec3[]).map((at) => box('Crate', [3, 3, 3], at, T.plywood, T.plywood, 0, 3)),
      // Racking along the back wall, a roll-up loading door and an exit sign at each end, and a painted walkway.
      ...([-33, -18, 18, 33] as const).flatMap((x) => put('racking', x, 28.4, 180, { bays: 2, levels: 3 })),
      ...([[44.9, 270], [-44.9, 90]] as const).flatMap(([x, r]) => [
        { ...box('Roll-up door', [12, 9, 0.12], [x, 1, -20], DOOR, DOOR, r), fit: true },
        poster('EXIT', 2.4, 0.9, [Math.sign(x) * 44.97, 10.6, -20], r, '#1f7a34', '#ffffff'),
      ]),
      ...[-21.5, -19.5].map((z) => box('Walkway paint', [80, 0.04, 0.4], [0, 1, z], PB.yellow)),
    ],
    markers: [
      ...[[-38, -15], [38, -15], [-38, 22], [38, 22], [0, 24], [-10, 0], [10, 8], [0, -20]].map(([x, z]): [string, Vec3] => ['Shared spawn', [x, 1, z]]),
      ...teams(40, 1, [-8, 0, 8, 16]),
      weapon('ak47', [0, 9, -26]), weapon('pump_action_shotgun', [-15, 1, 10]), weapon('tec9', [13, 1, 4]), weapon('pipe_bomb', [24, 1, 18]),
      ['Chains drop-off', [-20, 1, -15]], ['Chains drop-off', [20, 1, 25]],
      ['Pimp entrance', [0, 9, -26]],
    ],
    lights: [[[-25, 13, 0]], [[0, 13, 0]], [[25, 13, 0]]],
  },
  {
    id: 'rooftops', theme: 'Starter', name: 'Rooftops', icon: '🏙', modes: ALL_MODES, ambience: 'amb_mp_bac_03',
    description: 'Eight buildings around a plaza, joined by bridges. Stairs lead up from the plaza.',
    parts: [
      box('Ground', [140, 1, 140], [0, 0, 0], T.asphalt, T.concrete, 0, 6),
      ...([[-35, -35], [0, -35], [35, -35], [-35, 0], [35, 0], [-35, 35], [0, 35], [35, 35]] as [number, number][])
        .map(([x, z], i) => box('Building', [24, 16, 24], [x, 1, z], T.concrete, i % 2 ? T.oldBrick : T.beige)),
      ...([[-17.5, -35], [17.5, -35], [-17.5, 35], [17.5, 35]] as [number, number][]).map(([x, z]) => box('Bridge', [11, 1, 4], [x, 16, z], T.wood, T.metal)),
      ...([[-35, -17.5], [35, -17.5], [-35, 17.5], [35, 17.5]] as [number, number][]).map(([x, z]) => box('Bridge', [4, 1, 11], [x, 16, z], T.wood, T.metal)),
      { label: 'Stairs', kind: 'stairs', size: [6, 16, 20], at: [0, 1, -13], top: T.concrete, side: T.darkConcrete, segments: 20 },
      { label: 'Stairs', kind: 'stairs', size: [6, 16, 20], at: [0, 1, 13], rot: 180, top: T.concrete, side: T.darkConcrete, segments: 20 },
    ],
    markers: [
      ...[[-35, -35], [35, -35], [-35, 35], [35, 35]].map(([x, z]): [string, Vec3] => ['Shared spawn', [x, 17, z]]),
      ...[[-15, 0], [15, 0], [8, -8], [-8, 8]].map(([x, z]): [string, Vec3] => ['Shared spawn', [x, 1, z]]),
      ['Red team spawn', [-38, 17, -4], { yaw: 90 }], ['Red team spawn', [-38, 17, 4], { yaw: 90 }], ['Red team spawn', [-32, 17, -4], { yaw: 90 }], ['Red team spawn', [-32, 17, 4], { yaw: 90 }],
      ['Blue team spawn', [38, 17, -4], { yaw: -90 }], ['Blue team spawn', [38, 17, 4], { yaw: -90 }], ['Blue team spawn', [32, 17, -4], { yaw: -90 }], ['Blue team spawn', [32, 17, 4], { yaw: -90 }],
      weapon('sniper_rifle', [0, 17, -35]), weapon('sniper_rifle', [0, 17, 35]), weapon('rpg_launcher', [0, 1, 0]), weapon('ak47', [-35, 17, 0]), weapon('ak47', [35, 17, 0]),
      ['Chains drop-off', [0, 17, -40]], ['Chains drop-off', [0, 17, 40]],
      ['Pimp entrance', [0, 1, 0]],
    ],
    lights: [[[0, 8, 0], [1, 0.8, 0.55]]],
  },
  centerX({
    id: 'street', theme: 'Starter', name: 'Street', icon: '🛣', modes: ALL_MODES, ambience: 'amb_mp_bac_01',
    description: 'A city block: road with a center line, curbs and sidewalks, buildings on both sides and parked cover.',
    parts: [
      // The road sits at x 0..24 so the texture's center line lands in the middle of the lane.
      box('Road', [24, 1, 140], [12, 0, 0], T.road, T.darkConcrete, 0, 24),
      box('Sidewalk', [8, 1.4, 140], [-4, 0, 0], T.tiles, T.concrete),
      box('Sidewalk', [8, 1.4, 140], [28, 0, 0], T.tiles, T.concrete),
      ...([[-55, 12, T.beige], [-20, 18, T.brick], [15, 14, T.plaster], [50, 20, T.oldBrick]] as [number, number, Tex][]).map(([z, h, side]) => box('Building', [24, h, 26], [-20, 0, z], T.concrete, side)),
      ...([[-55, 20, T.oldBrick], [-20, 14, T.plaster], [15, 18, T.brick], [50, 12, T.beige]] as [number, number, Tex][]).map(([z, h, side]) => box('Building', [24, h, 26], [44, 0, z], T.concrete, side)),
      box('Barrier', [40, 4, 1], [12, 0, -70.5], T.concrete, T.concrete),
      box('Barrier', [40, 4, 1], [12, 0, 70.5], T.concrete, T.concrete),
      ...([[6, -30, '#d0d0d0'], [18, -5, '#2a5ab8'], [6, 22, '#e0b020'], [18, 45, '#202020']] as const).map(([x, z, c], i) => box('Car', [4, 3, 8], [x, 1, z], PB.car(c, 371 + i), PB.car(c, 371 + i), x < 12 ? 180 : 0)),
      // Street lamps along the curbs, their heads over the road.
      ...([[-1, -40, 90], [-1, 10, 90], [25, -10, 270], [25, 40, 270]] as const).flatMap(([x, z, r]) => put('lamp', x, z, r, {}, 1.4)),
    ],
    markers: [
      ...[[-4, -50], [28, -35], [-4, -10], [28, 10], [-4, 30], [28, 55]].map(([x, z]): [string, Vec3] => ['Shared spawn', [x, 1.4, z]]),
      ['Shared spawn', [12, 1, -60]], ['Shared spawn', [12, 1, 60]],
      // Yaw 0 faces -Z: red (south end) looks north with 180, blue (north end) looks south with 0.
      ['Red team spawn', [-4, 1.4, -64], { yaw: 180 }], ['Red team spawn', [28, 1.4, -64], { yaw: 180 }], ['Red team spawn', [8, 1, -64], { yaw: 180 }], ['Red team spawn', [16, 1, -64], { yaw: 180 }],
      ['Blue team spawn', [-4, 1.4, 64], { yaw: 0 }], ['Blue team spawn', [28, 1.4, 64], { yaw: 0 }], ['Blue team spawn', [8, 1, 64], { yaw: 0 }], ['Blue team spawn', [16, 1, 64], { yaw: 0 }],
      weapon('ak47', [12, 1, 0]), weapon('pump_action_shotgun', [-4, 1.4, 20]), weapon('tec9', [28, 1.4, -20]), weapon('molotov', [12, 1, 35]),
      ['Chains drop-off', [12, 1, -40]], ['Chains drop-off', [12, 1, 40]],
      ['Pimp entrance', [-4, 1.4, 0]],
    ],
    lights: [[[0.8, 10, -40]], [[0.8, 10, 10]], [[23.2, 10, -10]], [[23.2, 10, 40]]],
  }, -12),

]

export const SAMPLES: Sample[] = [...STARTER, ...URBAN, ...PAINTBALL, ...CYBER]
export const THEMES: Theme[] = ['Starter', 'Urban', 'Urban paintball', 'Cyber']

export const THEME_INFO: Record<Theme, string> = {
  'Starter': 'Simple layouts to learn with.',
  'Urban': 'City streets, plazas, parks, docks and rooftops, drawn at full retail size.',
  'Urban paintball': 'Bunkers, containers, alleys and rooftops: symmetric fields made for team fights.',
  'Cyber': 'Neon grids, glowing blocks and colored lights.',
}

export const COMPACT_TARGETS = { shared: 8, perTeam: 6, weapons: 12, drops: 4, lights: 10 }

/** The map as it will be built: full multiplayer size (compact designs spread ×2) with spawns, weapons and lights filled in, or compact for small groups. */
export function sampleFor(id: string, compact = false): Sample {
  const s = SAMPLES.find((x) => x.id === id)
  if (!s) throw new Error('Unknown sample map')
  const small = (s.size ?? 'compact') === 'compact'
  // Cyber arenas get their screens, trims, team markings and lane arrows once the floor is dressed.
  const life = (x: Sample, lights: number, screenEvery: number) => (x.theme === 'Cyber' ? cyberLife(x, { lights, screenEvery }) : x)
  // Spawns and pickups go on the map's own floor, never on top of a dressed prop.
  const fill = (base: Sample, o: DressOptions, t: PopulateTargets, every: number) => populate(life(dress(base, o), t.lights, every), t, base.parts)
  if (compact && small) return fill(detailize(s), { ...DENSE, perArea: 900 }, COMPACT_TARGETS, 18)
  // Spread-out compact maps get filled with prefabs in the space that opened up; urban maps get street clutter.
  return small ? fill(detailize(spreadSample(s, 2)), DENSE, FULL_TARGETS, 26) : fill(detailize(s), LIGHT_DRESS, FULL_TARGETS, 26)
}

export interface SampleStats { widthM: number; depthM: number; players: number; spawns: number; weapons: number; lights: number }
const statsCache = new Map<string, SampleStats>()
/** Size and contents of a sample as it builds (cached; filling a map with markers takes a few milliseconds). */
export function sampleStats(id: string, compact = false): SampleStats {
  const key = id + (compact ? ':c' : '')
  let st = statsCache.get(key)
  if (!st) {
    const s = sampleFor(id, compact)
    const count = (...t: string[]) => s.markers.filter(([m]) => t.includes(m)).length
    const { widthM, depthM, players } = mapSize(s)
    st = { widthM, depthM, players, spawns: count('Shared spawn', 'Red team spawn', 'Blue team spawn'), weapons: count('Weapon pickup'), lights: s.lights?.length ?? 0 }
    statsCache.set(key, st)
  }
  return st
}

/** True for maps drawn small, which can also be built compact for 2-6 players. */
export const hasCompact = (s: Sample) => (s.size ?? 'compact') === 'compact'

/** Turns parts into scene objects: shapes and prefabs as OBJ files, textures generated or loaded, all stored in this browser. */
// Textures are content-addressed files, so one generated or loaded texture serves every build in this session.
const texCache = new Map<string, Promise<{ vpath: string; surface: number; ref: FileRef }>>()
/** Painted textures being noted down, so the next build in this browser needn't paint them again. */
const noting = new Set<Promise<void>>()
export const texturesNoted = async (): Promise<void> => { await Promise.all(noting) }
/** `size`: what a generated texture is painted at (its usual size when left out). */
function storedTexture(t: Tex, size = 'gen' in t ? fullSize(t.gen) : 0) {
  const key = JSON.stringify(t) + (size ? '@' + size : '')
  let p = texCache.get(key)
  if (!p) {
    p = (async () => {
      if ('file' in t) return { vpath: t.file, surface: t.surface ?? 0, ref: t.ref }
      if ('game' in t) {
        // The game's own surface (a Game pieces map's frame): read from the player's files, kept as a game file.
        const [{ gameTextureFile }, { surfaceOf }] = await Promise.all([import('./gameObjects/frame'), import('./gameObjects/place')])
        const f = await gameTextureFile(t)
        const s = await storeFile(f, f.name, 'game')
        s.ref.origin = 'game'
        return { vpath: s.vpath, surface: t.surface ?? surfaceOf(t.tex), ref: s.ref }
      }
      if ('lib' in t) {
        const r = await fetch(`/textures/${t.lib}.jpg`)
        if (!r.ok) throw new Error(`Starter texture ${t.lib} could not be loaded.`)
        const s = await storeFile(tagRecipe(await r.blob(), { kind: 'library', id: t.lib }), `${t.lib}.jpg`)
        return { vpath: s.vpath, surface: t.surface, ref: s.ref }
      }
      const params = paramsOf(t, size)
      const name = `${t.gen}_${params.seed}.png`
      const surface = t.surface ?? KINDS[t.gen].surface
      // Painted before (on an earlier build in this browser) and still stored: no need to paint it again.
      const memo = 'texgen:' + JSON.stringify(params)
      const known = await db.getMeta<FileRef>(memo).catch(() => undefined)
      if (known && await db.hasBlob(known.hash).catch(() => false)) return { vpath: fileVPath(known.hash, known.name), surface, ref: known }
      const s = await storeFile(tagRecipe(await generatedPng(params, name), { kind: 'generated', params }), name)
      // (Nobody waits for it here; a worker about to be stopped does.)
      const noted: Promise<void> = db.setMeta(memo, s.ref).catch(() => {}).then(() => { noting.delete(noted) })
      noting.add(noted)
      return { vpath: s.vpath, surface, ref: s.ref }
    })()
    p.catch(() => texCache.delete(key))
    texCache.set(key, p)
  }
  return p
}

/** The sky new maps get, so the game doesn't show a black sky (a generated picture: shares as a recipe). */
export const DEFAULT_SKY: Tex = { gen: 'sky', tweak: { seed: 61 } }
export async function skyFile(t: Tex = DEFAULT_SKY): Promise<{ vpath: string; ref: FileRef }> {
  const x = await storedTexture(t)
  return { vpath: x.vpath, ref: x.ref }
}

/** How a build is getting on: what it is doing, and how far through the whole of it, 0..1 (left out: not known). */
export type OnBuild = (text: string, done?: number) => void
/** Share of a build that is painting textures; the rest is its objects. */
const BUILD_FROM = 0.4

/** `sizeOf`: what each generated texture is painted at (fitTextures), for a whole map; else each at its usual size. */
export async function materialize(parts: Part[], onProgress?: OnBuild, sizeOf?: (t: Tex) => number): Promise<{ items: SceneItem[]; files: Record<string, FileRef> }> {
  const files: Record<string, FileRef> = {}
  const texture = async (t: Tex) => {
    const x = await storedTexture(t, 'gen' in t ? sizeOf?.(t) : undefined)
    files[x.vpath] = x.ref
    return x
  }

  // Every texture the map uses, painted up front and several at a time (see texgen.ts).
  const unique = new Map<string, Tex>()
  for (const p of parts) for (const t of [p.top, p.side, ...(p.rock ? [p.rock] : [])]) unique.set(JSON.stringify(t), t)
  let painted = 0
  await Promise.all([...unique.values()].map(async (t) => {
    await texture(t)
    if (++painted % 10 === 0 || painted === unique.size) onProgress?.(`Painting textures (${painted}/${unique.size})…`, BUILD_FROM * (painted / unique.size))
  }))

  // Each object is its own job (model text, hash, store); several run at once, the scene keeps their order.
  const units = partGroups(parts)
  const out: SceneItem[] = new Array(units.length)
  const one = async (unit: MapUnit): Promise<SceneItem> => {
    const obj = await storeFile(tagRecipe(new Blob([unit.text()], { type: 'model/obj' }), unit.recipe), unit.file)
    files[obj.vpath] = obj.ref
    const textures: Record<string, string> = {}, surface_ids: Record<string, number> = {}
    for (const [name, t] of unit.mats) {
      const tx = await texture(t)
      textures[name] = tx.vpath; surface_ids[name] = tx.surface
    }
    return {
      uid: uid(), name: unit.name, path: obj.vpath, source_path: obj.vpath,
      position: unit.position, rotation: [0, unit.turn, 0], scale: 1, textures, alpha: unit.alpha, surface_ids, physics_intent: 'Static',
      ...unit.extra,
      ...(unit.prefab ? { prefab: { key: unit.prefab.key, params: unit.prefab.params, defaults: { ...textures } } } : {}),
    }
  }
  let taken = 0, done = 0
  await Promise.all(Array.from({ length: Math.min(8, units.length) }, async () => {
    while (taken < units.length) {
      const i = taken++
      out[i] = await one(mapUnit(units[i]))
      if (++done % 20 === 0 || done === units.length) onProgress?.(`Building ${units[i][0].label.toLowerCase()} (${done}/${units.length})…`, BUILD_FROM + (1 - BUILD_FROM) * (done / units.length))
    }
  }))
  return { items: out, files }
}

/** The invisible stair ramps as objects of a new map, stored in this browser like the rest of it. */
export async function buildRamps(runs: readonly StairRun[]): Promise<{ items: SceneItem[]; files: Record<string, FileRef> }> {
  const files: Record<string, FileRef> = {}
  if (!runs.length) return { items: [], files }
  const { kind, size, seed } = RAMP_TEXTURE
  const tex = await storedTexture({ gen: kind, tweak: { seed }, alpha: true }, size)
  files[tex.vpath] = tex.ref
  const items: SceneItem[] = []
  for (const r of rampModels(runs)) {
    const obj = await storeFile(tagRecipe(new Blob([r.text], { type: 'model/obj' }), { kind: 'compound', pieces: r.pieces }), 'stair_ramps.obj')
    files[obj.vpath] = obj.ref
    items.push(rampItem(r, uid(), obj.vpath, tex.vpath))
  }
  return { items, files }
}

/** Builds a sample into a new project (geometry, textures and markers stored locally). */
export async function buildSample(id: string, onProgress?: OnBuild, opts: { compact?: boolean } = {}): Promise<Project> {
  const sample = sampleFor(id, opts.compact)
  return buildFrom(sample, onProgress)
}

/** A project from a finished sample (one from sampleFor, or the new map wizard's). */
export async function buildFrom(sample: Sample, onProgress?: OnBuild): Promise<Project> {
  const project = newProject(sample.name)
  // Models from the player's game (the wizard's "Game pieces") are placed from their game files; a model that
  // can't be read keeps its stand-in box.
  const game = sample.parts.filter((p) => p.game)
  const placed = game.length ? await (await import('./gameObjects/wizardBuild')).placeGameParts(game, project.settings.world_scale || 0.5, onProgress, sample.parts.filter((p) => !p.game)) : null
  const plain = [...sample.parts.filter((p) => !p.game), ...(placed?.failed ?? []).map(({ game: _, ...p }) => p)]
  // Its pictures are kept to what the game can load, counting what the game's models bring.
  const used = placed ? (await itemPictures(placed.items, placed.files, pictureSize)).bytes : 0
  const { items, files } = await materialize(plain, onProgress, fitTextures(plain, used).sizeOf)
  if (placed) { items.push(...placed.items); Object.assign(files, placed.files) }
  // A finished sample brings its stair ramps (finishMap.ts).
  const ramps = await buildRamps(sample.ramps ?? [])
  items.push(...ramps.items); Object.assign(files, ramps.files)
  project.scene_items = items
  project.markers = builtMarkers(sample.markers).map((m: Marker) => {
    if (m.type === 'Weapon pickup') m.label = m.weapon
    return m
  })
  // Overhead lamps over streets, yards and halls: the game's street-lamp ranges.
  project.lights = (sample.lights || []).map(([at, color]): Light => ({ ...newLight(at, 'lamp', project.settings.world_scale), ...(color ? { color } : {}) }))
  project.files = files
  const sky = await skyFile()
  project.files[sky.vpath] = sky.ref
  project.settings.sky_texture = sky.vpath
  project.settings.modes = sample.modes
  if (sample.ambience) project.settings.ambience = sample.ambience
  const base = sample.id.replace(/[^a-z0-9]/g, '').slice(0, 7)
  project.settings.base_name = base + Math.floor(1000 + Math.random() * 9000)
  project.settings.display_name = sample.name
  return project
}
