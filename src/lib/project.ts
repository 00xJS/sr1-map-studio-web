// Project format. scene_items/markers/lights keep the desktop SR1 Map Studio
// schema exactly, so the original Python can read them unchanged. File paths
// are virtual paths inside the Pyodide file system:
//   /work/f/<sha256>/<name>  user files (content addressed)
//   /studio/<folder>/...     the user's local data pack (never uploaded)
import { fromLegacy, pictureSlot } from './recipes'
import { REGION_BOXES, retailMarkerDefaults } from './retailModes'
import { prefs } from './prefs'

export type Vec3 = [number, number, number]

export interface SceneItem {
  uid: string
  name: string
  path: string
  source_path?: string
  original_import_path?: string
  position: Vec3
  rotation: Vec3
  scale: number
  pivot?: Vec3
  textures: Record<string, string>
  alpha: Record<string, boolean>
  /**
   * Materials drawn blended and lit by themselves (0-1, the game's Self_Illumination: a lamp's glowing glass, a
   * light pool), as the map they were opened from had them; exported as the game's glow-class materials.
   */
  glow?: Record<string, number>
  surface_ids?: Record<string, number>
  physics_intent?: string
  asset_ref?: string
  double_sided?: boolean
  collision_disabled?: boolean
  collision_excluded_faces?: number[]
  /** Only these materials are solid; the rest are drawn but players and shots pass through (a decoy dummy's body boxes). */
  collision_materials?: string[]
  native_prefab?: string
  glass_style?: string
  glass_custom_texture?: string
  native_mesh_obj?: string
  native_breakable_kind?: 'glass' | 'wood'
  native_opacity?: number
  native_use_alpha?: boolean
  native_prop_behavior?: 'movable' | 'explosive'
  native_original_name?: string
  native_prop_original_name?: string
  /** Stock damage profile for a native object (a weight or breaking preset); unset = the mode's default. */
  native_profile?: string
  /** Physics prop behaviour preset (see physicsProps.ts), collision shape and a lowered centre of mass. */
  physics_preset?: string
  physics_shape?: 'box' | 'sphere' | 'cylinder' | 'hull' | 'parts'
  physics_bottom_heavy?: boolean
  /** Players can swim in it: exported as water (no collision, see-through, water surface). */
  swimmable_water?: boolean
  /** With swimmable_water: only these materials are the water (a prefab's water part); unset = the whole object. */
  water_materials?: string[]
  /** Players can pull up onto its flat top: the top's edges are exported as the game's climb ledges (py/climb.py). */
  climbable?: boolean
  triangles?: number
  /** Block-out shape this item's OBJ was generated from (see shapes.ts). */
  shape?: import('./shapes').Shape
  /** Prefab this item was built from, with its settings and its original textures (to keep the user's repaints on a rebuild). */
  prefab?: { key: string; params: Record<string, number | string>; defaults: Record<string, string> }
  /** An object from the player's own game files ("From my game"): where it came from, so it can be rebuilt. Never shared. */
  game_object?: import('./gameObjects/place').GameObjectRef
  /** How the game draws an object from the game (its look file and layer pictures, origin 'game'); the editor's view only. */
  game_look?: import('./gameObjects/lookFile').GameLookRef
  /** A decoy dummy: the character, pose and look it was made from, and its shareable stand-in (dummies/place.ts). */
  dummy?: import('./dummies/standIn').DummyRef
  /** Items with the same group id are selected, moved and copied together. */
  group?: string
  /** The layer it is in (layers.ts); unset: none. */
  layer?: string
  [key: string]: unknown
}

export interface Asset {
  uid: string
  name: string
  path: string
  source_path: string
  original_import_path?: string
  textures: Record<string, string>
  alpha: Record<string, boolean>
  triangles: number
  native_prefab?: string
  glass_style?: string
  [key: string]: unknown
}

export interface Marker {
  uid: string
  type: string
  position: Vec3
  yaw: number
  label: string
  weapon: string
  vehicle: string
  radius: number
  delay_ms: number
  /** Weapon pickups: how long it stays away once taken, ms (unset: the game's default for the weapon, see player.ts). */
  respawn_ms?: number
  max_fires: number
  disabled: boolean
  trigger_action: string
  special_type: string
  char_type: string
  group: string
  leash_distance: number
  /** Box zones (Blinged Out Ride triggers, box sound zones): width, height, depth in metres. */
  size?: Vec3
  /** Sound zones: 'sphere' (uses radius) or 'box' (uses size). */
  shape?: 'sphere' | 'box'
  /** Sound zones: the sound's name in the game's ambience bank. */
  sound?: string
  /** Sound zones: 0-1. */
  volume?: number
  /** Sound zones: play now and then (with a pause between delay_min_s and delay_max_s) instead of looping. */
  sound_random?: boolean
  delay_min_s?: number
  delay_max_s?: number
  /** Indoor rooms: how bright the room's even light is, 0-1 (py/regions.py). */
  ambient?: number
  /** Item props: the name of the game's item placed here (see gameObjects/items.ts). */
  item?: string
}

export interface Light {
  uid: string
  name: string
  enabled: boolean
  position: Vec3
  color: Vec3
  intensity: number
  inner_range: number
  range: number
}

// Exact names the game accepts (it rejects anything else); Protect Tha Pimp
// loads its own <map>_ptp.cts with team spawns and pimp entrances, Blinged
// Out Ride its own <map>_bor.cts (see retailModes.ts).
export type GameMode = 'Gangsta Brawl' | 'Team Gangsta Brawl' | 'Big Ass Chains' | 'Team Big Ass Chains' | 'Protect Tha Pimp' | 'Blinged Out Ride'
export const GAME_MODES: GameMode[] = ['Gangsta Brawl', 'Team Gangsta Brawl', 'Big Ass Chains', 'Team Big Ass Chains', 'Protect Tha Pimp', 'Blinged Out Ride']
export const PIMP_EXIT = 'Pimp exit (experimental)'

export interface ProjectSettings {
  base_name: string
  display_name: string
  world_scale: number
  mirror_x: boolean
  flip_obj_v: boolean
  double_sided: boolean
  sky_texture: string
  minimap_texture: string
  sky_scale: number
  native_sky: '' | 'sr_alwayshwyf01' | 'sr_custom000001'
  /** The game's own sky (clouds, sun, moon, stars) read from the player's game files at export; unset means on. sky_texture is the fallback. */
  game_sky?: boolean
  bbcity_donor: string
  /**
   * Early surface registration (desktop v1.15's "Register surface impacts early"): the map's surface textures are
   * copied into a map-specific environment pair (sf_….bbchunk_xbox2 / .peg_xbox2) that a full-size city file loads
   * first, so footsteps and bullet impacts follow each texture's surface (py/surface_registration.py). Map file
   * names are 10 characters at most. Unset counts as off. Experimental, untested in game.
   */
  surface_preload?: boolean
  cts_template: string
  marker_game_coords: boolean
  modes: GameMode[]
  /** Weapon pickups go in <map>_ptp.cts too. Unset counts as off, like the game's own PTP maps, which have none. */
  ptp_keep_weapons?: boolean
  /** Off: the server rolls time of day and weather each match, like retail maps without the flag. */
  always_clear_weather: boolean
  /**
   * Rain stops on the floor under roofs and ceilings: the export finds it in the map's collision and puts rain
   * blockers over it (py/interiors.py). Unset counts as on; only used when the weather changes each match.
   */
  dry_interiors?: boolean
  /**
   * Leave paper-thin (sliver) triangles out of the collision at export (py/collision_fix.py): they draw nothing
   * but block players and push the camera from open air. Unset counts as on.
   */
  remove_invisible_walls?: boolean
  /** 'auto' renders the minimap from above at every export; 'custom' uses minimap_texture. Unset: custom if an image is set, else auto. */
  minimap_mode?: 'auto' | 'custom'
  /** Set at export: the square the minimap image covers, [minX, minZ, maxX, maxZ] in editor units. */
  minimap_rect?: [number, number, number, number]
  /** Picture shown while the map loads: 'auto' renders the 3D view at export (default), 'custom' uses loading_image. */
  loading_mode?: 'auto' | 'custom' | 'none'
  /** The user's own loading picture (with loading_mode 'custom'). */
  loading_image?: string
  /** The weapons players spawn with (startWeapons.ts), the first one in hand; needs the SR1 Map Studio mod. Unset or empty: the game's own. */
  start_weapons?: string[]
  /** Background sound: the file name of a retail multiplayer map's ambience to include, or '' for none. */
  ambience?: string
}

/** origin 'game': taken from the user's own game files. Kept on this device only. */
export interface FileRef {
  hash: string
  size: number
  name: string
  type: string
  origin: 'user' | 'game'
  /** How the site made this file, so it can be rebuilt without the file (see recipes.ts). */
  recipe?: import('./recipes').FileRecipe
}

export interface RemixInfo { hub_id: string; title: string; author: string }

export interface Project {
  format: 'sr1-map-studio-web'
  version: 1
  id: string
  name: string
  description: string
  created_at: string
  updated_at: string
  settings: ProjectSettings
  scene_items: SceneItem[]
  asset_library: Asset[]
  markers: Marker[]
  lights: Light[]
  files: Record<string, FileRef>
  remix_of?: RemixInfo
  /** Who made it, as they want to be named (the Settings page's name when it was started); not in play links. */
  author?: string
  /** The layers' order and which are hidden (layers.ts); editor-only. */
  layers?: import('./layers').LayerState[]
  /** false: hidden layers are left out of the export. Unset: everything is exported. */
  export_hidden_layers?: boolean
  /** 1: markers face the way the game faces them (normalizeProject turns older opened maps' markers once). */
  facing?: 1
}

export const uid = () => crypto.randomUUID()

/**
 * The export adds the game's own sky (see gameSky.ts): on unless turned off. A native sky preset brings its own instead,
 * and so does early surface registration (its environment pair is a stock sky).
 */
export const gameSkyWanted = (s: Pick<ProjectSettings, 'game_sky' | 'native_sky' | 'surface_preload'>) => s.game_sky !== false && !s.native_sky && !s.surface_preload

/** Longest map file name: 11 characters, 10 with early surface registration (its environment pair is named from it). */
export const maxMapName = (s: Pick<ProjectSettings, 'surface_preload'>) => s.surface_preload ? 10 : 11

/** The export keeps interiors dry (dry_interiors): on unless turned off, and only on a map where it can rain. */
export const dryInteriors = (s: Pick<ProjectSettings, 'dry_interiors' | 'always_clear_weather'>) => !s.always_clear_weather && s.dry_interiors !== false

export const defaultSettings = (): ProjectSettings => ({
  base_name: 'mymap',
  display_name: 'My Map',
  world_scale: 0.5,
  mirror_x: true,
  flip_obj_v: true,
  double_sided: false,
  sky_texture: '',
  minimap_texture: '',
  sky_scale: 0,
  native_sky: '',
  bbcity_donor: '',
  cts_template: '',
  marker_game_coords: false,
  modes: ['Gangsta Brawl', 'Team Gangsta Brawl'],
  always_clear_weather: true,
})

/** An empty project. Without a name it's a blank map the player starts (the home page's), so it begins as startProject's do. */
export function newProject(name?: string): Project {
  if (name === undefined) return startProject()
  const now = new Date().toISOString()
  return {
    format: 'sr1-map-studio-web', version: 1, id: uid(), name, description: '',
    created_at: now, updated_at: now, settings: defaultSettings(),
    scene_items: [], asset_library: [], markers: [], lights: [], files: {}, facing: 1,
  }
}

/** A new map the player starts here (not one opened or imported), as their Settings page says new maps begin: its
 *  weather, and who made it. How many players and what to build with are asked before there is a map (prefs.ts). */
export const startProject = (name = 'Untitled map'): Project => startedHere(newProject(name))

/** Those choices put on a map just made. A map built in a worker (buildMap.ts) gets them on the page: a worker can't read them. */
export function startedHere(p: Project): Project {
  const { clearWeather, playerName } = prefs()
  p.settings.always_clear_weather = clearWeather
  if (playerName.trim()) p.author = playerName.trim()
  return p
}

/** Still called what a blank map starts as ("Untitled map", or "Untitled map 2" beside another). */
export const isUntitled = (name: string) => /^Untitled map( \d+)?$/.test(name.trim())

/**
 * An open map with nothing in it becomes `p`, a map just built from a sample or the wizard: what p was built with
 * (its sky picture and background sound too) and what the player's new maps start with. A name typed for the map, or
 * for who made it, stays.
 */
export function becomeMap(d: Project, p: Project) {
  d.scene_items = p.scene_items
  d.markers = p.markers
  d.lights = p.lights
  d.files = { ...d.files, ...p.files }
  const { modes, base_name, display_name, sky_texture, ambience, always_clear_weather } = p.settings
  Object.assign(d.settings, { modes, base_name, display_name, always_clear_weather }, sky_texture && { sky_texture }, ambience && { ambience })
  if (isUntitled(d.name)) d.name = p.name
  if (!d.author?.trim() && p.author) d.author = p.author
}

export function newMarker(type: string, position: Vec3 = [0, 0, 0]): Marker {
  const m: Marker = {
    uid: uid(), type, position, yaw: 0, label: '', weapon: 'ak47', vehicle: 'car_2dr_sports03',
    radius: 0.7, delay_ms: 10000, max_fires: 0, disabled: true, trigger_action: '',
    special_type: 'Reading news', char_type: 'LC_X_F_Thug1-01_A', group: '', leash_distance: 10,
  }
  if (type === 'Weapon pickup') m.label = m.weapon
  if (type === 'Vehicle spawn') m.label = m.vehicle
  return Object.assign(m, retailMarkerDefaults(type))
}

/**
 * Changes a marker's type in place. "Starts switched off" differs by type (a drop-off starts on, a pimp entrance
 * off), so it becomes the new type's default, or a spawn changed into a drop-off would keep the spawn's unused value.
 * Choosing the type it already has changes nothing.
 */
export function setMarkerType(m: Marker, type: string) {
  if (type === m.type) return
  m.type = type
  m.disabled = newMarker(type).disabled
}

/**
 * Light ranges in game metres, as the game's own lights have them: full brightness out to the first, dark at the
 * second. Interior omni lights ("BB Omni") 1 / 3 m, street lamps (lampPostStLightA) 11 / 17 m. A light's
 * inner_range and range are in editor units; the exporter multiplies them by the map's world scale.
 */
export const LIGHT_RANGES = { interior: [1, 3], lamp: [11, 17] } as const
export type LightKind = keyof typeof LIGHT_RANGES

/** A light with the retail ranges of its kind (an interior light unless told), in units for `worldScale`. */
export function newLight(position: Vec3 = [0, 3, 0], kind: LightKind = 'interior', worldScale = 0.5): Light {
  const [inner, outer] = LIGHT_RANGES[kind].map((m) => +(m / (worldScale || 0.5)).toFixed(2))
  return { uid: uid(), name: kind === 'lamp' ? 'Street lamp' : 'Point light', enabled: true, position, color: [1, 0.85, 0.65], intensity: 1, inner_range: inner, range: outer }
}

export const SPAWN_TYPES = ['Shared spawn', 'Red team spawn', 'Blue team spawn']

export const fileVPath = (hash: string, name: string) => `/work/f/${hash}/${safeName(name)}`
export const safeName = (name: string) => (name.split(/[\\/]/).pop() || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'file'
export const isDataPackPath = (p: string) => p.startsWith('/studio/')
export const baseName = (p: string) => p.split('/').pop() || p

export const isGlass = (it: { native_prefab?: string }) =>
  it.native_prefab === 'sr1_native_glass_3x3' || it.native_prefab === 'sr1_native_custom_mesh_glass_experiment'
export const isCustomNative = (it: { native_prefab?: string }) => it.native_prefab === 'sr1_native_custom_mesh_glass_experiment'
export const isProp = (it: { native_prop_behavior?: string }) => !!it.native_prop_behavior

/** Every virtual path the project refers to (for syncing files and publishing). */
export function referencedPaths(p: Project): string[] {
  const out = new Set<string>()
  const add = (v: unknown) => { if (typeof v === 'string' && v) out.add(v) }
  for (const it of [...p.scene_items, ...p.asset_library]) {
    add(it.path); add(it.native_mesh_obj); add(it.glass_custom_texture)
    Object.values(it.textures || {}).forEach(add)
    const look = (it as SceneItem).game_look
    if (look) { add(look.path); look.layers?.forEach(add) }
    // A dummy keeps its stand-in's files for share links and the Showcase.
    const stand = (it as SceneItem).dummy?.stand_in
    if (stand) { add(stand.path); Object.values(stand.textures || {}).forEach(add) }
  }
  // A photo frame keeps its stand-in picture: share links and the Showcase show it in place of the photo.
  for (const it of p.scene_items) { const pic = pictureSlot(it, p.files || {}); if (pic) add(it.prefab!.defaults[pic]) }
  const s = p.settings
  add(s.sky_texture); add(s.minimap_texture); add(s.bbcity_donor); add(s.cts_template); add(s.loading_image)
  return [...out]
}

/** A marker's yaw that faces the way an object's front does (turned 0, an object's front looks along +Z, a marker along −Z). */
export const markerYaw = (turn: number) => { const y = (((180 - turn) % 360) + 360) % 360; return y > 180 ? y - 360 : y }

/** A heading mirrored front to back (−Z for +Z), −180 to 180 degrees. */
const facingAcross = (yaw: number) => { const y = +((((-(yaw || 0)) % 360) + 360) % 360 - 180).toFixed(2); return y === -180 ? 180 : y || 0 }

/**
 * A map opened from a finished map folder (mapFolder/open.ts), not one made here: most of its geometry is models read
 * out of that map's own files. Models picked from the game library say so (game_object), prefabs, shapes and dummies
 * have their own mark, and a piece of Stilwater cut out here (city/build.ts) has its safety floor or its own map name.
 */
function wasOpened(p: Project): boolean {
  if (p.scene_items.some((i) => i.name === 'Safety floor') || /^stil\d{4}$/.test(p.settings.base_name)) return false
  let opened = 0, made = 0
  for (const i of p.scene_items) {
    const own = p.files[i.path]?.origin === 'game' && !i.game_object && !i.prefab && !i.shape && !i.dummy
    if (own) opened += i.triangles || 12
    else made += i.triangles || 12
  }
  return opened > made
}

/** Upgrade older saves and fill fields added later. */
export function normalizeProject(raw: any): Project {
  if (!raw || raw.format !== 'sr1-map-studio-web') throw new Error('Not an SR1 Map Studio web project')
  const p = raw as Project
  p.settings = { ...defaultSettings(), ...(p.settings || {}) }
  p.description ??= ''
  for (const k of ['scene_items', 'asset_library', 'markers', 'lights'] as const) {
    (p as any)[k] = ((p as any)[k] || []).map((x: any) => ({ uid: x.uid || uid(), ...x }))
  }
  // Until December 2026 opening a finished map read which way its markers face front to back, and exporting wrote it
  // back the same wrong way. Turned once here, they show the way they really face and export as they always did.
  // (Rain blockers and indoor rooms are never read from a map, and were always written the way they are drawn.)
  p.files ||= {}
  if (!p.facing) {
    if (!p.settings.marker_game_coords && wasOpened(p)) for (const m of p.markers) if (!(m.type in REGION_BOXES)) m.yaw = facingAcross(m.yaw)
    p.facing = 1
  }
  for (const ref of Object.values(p.files)) if (ref?.recipe) ref.recipe = fromLegacy(ref.recipe) as FileRef['recipe']
  return p
}
