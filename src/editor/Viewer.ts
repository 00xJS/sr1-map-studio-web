// Imperative three.js scene for the editor. React calls sync() whenever the
// project or view options change; the viewer diffs by uid and only rebuilds
// what changed. Transforms follow sr1_scene.transform exactly:
//   world = T(position) · Ry · Rx · Rz · S(scale) · T(-pivot)
import * as THREE from 'three'
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import { ViewCamera, type CameraView } from './viewer/camera'
import { Picker, type SurfaceHit } from './viewer/picking'
import { captureTopDown, captureView } from './viewer/capture'
import type { MinimapRect } from '../lib/minimap'
import { RADIUS, STAND_HEIGHT, Walker, type WalkBody, type WalkState } from './walk'
import { CAMERA_FOV, FOG } from '../lib/player'
import { PhysicsPreview, type PhysicsStatus } from './physicsPreview'
import { presetOf } from '../lib/physicsProps'
import { StaticBatch, batchable, type BatchSource } from './batch'
import type { ObjModel } from '../lib/geometry'
import { solidMaterial } from '../lib/analysis/collision'
import { setNormals } from '../lib/prefabRender'
import { loadModel, peekModel, textureUrl } from '../lib/assets'
import { isCustomNative, isGlass, isProp, referencedPaths, type Light, type Marker, type Project, type SceneItem, type Vec3 } from '../lib/project'
import { RETAIL_MARKER_COLORS, syncZone } from './zones'
import { gameSkyAvailable, gameSkyWanted } from '../lib/gameSky'
import { paintGameSky, type SkyTint } from './skyLook'
import { itemLook, lookContext } from './gameMaterial'
import { NOON, type GameLight } from '../lib/gameLight'
import { cappedFog, installFogCap } from './fogCap'
import { syncVehicle } from './vehicleModels'
import { attachBoxPick, insideRect } from './viewer/boxPick'
import { isRamps } from '../lib/rampModel'
import { hiddenSet, layerHidden } from '../lib/layers'
import { Rain } from './rain'
import { itemFromGame } from '../lib/gameObjects/policy'

/**
 * How the view is lit. 'game': as the game lights a multiplayer map (a warm sun with shadows, a cool fill, a flat
 * ambient, fog that never passes its strength; see lib/gameLight.ts). 'editor': the old even, bright light.
 */
export interface LookOptions {
  mode: 'game' | 'editor'
  light: GameLight
  shadows: boolean
  /** The game's fog while editing too (always on in the walk-through and Play). */
  fogWhileEditing: boolean
}

/** Lights the map has that are drawn as real lights in the game look (the nearest ones). */
const MAX_MAP_LIGHTS = 16
/** Shadows reach this far round the middle of the view (editor units: 125 m, as the game's city shadows). */
const SHADOW_REACH = 250
/** The game's colours are the light itself: three.js's Lambert divides by pi, so lights carry it back. */
const GAME_INTENSITY = Math.PI
const tint = (v: Vec3) => new THREE.Color().setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace)
const hexOf = (v: Vec3) => '#' + tint(v).getHexString(THREE.SRGBColorSpace)

export interface ViewOptions {
  selection: { kind: 'item' | 'marker' | 'light'; index: number } | null
  gizmo: 'translate' | 'rotate' | 'scale'
  wireframe: boolean
  collisionView: 'off' | 'faces'
  soloMaterial: string | null
  faceRange: [number, number]
  snap?: boolean
  step?: number
  /** False while a click tool (paint, eraser...) is active. */
  showGizmo?: boolean
  readOnly?: boolean
  /** Several objects selected together; the gizmo moves them as one. */
  multi?: number[]
  /** Desktop-style free camera: right-drag looks around in place, WASD/QE fly, wheel sets the speed. */
  freeCam?: boolean
  /** Plan view: straight down, orthographic, no turning (viewer/camera.ts). */
  plan?: boolean
  /** The site's own shapes and prefabs drawn with retail-style layered surfaces (gameMaterial.ts; the view only). */
  layeredLook?: boolean
  /** Every light's reach as a circle; without it only the selected light's and the one under the mouse. */
  lightReach?: boolean
}

export interface ViewerEvents {
  onPick(sel: ViewOptions['selection'], additive?: boolean): void
  onSurface(point: Vec3, item: number, sourceFace: number, mode: 'click' | 'drop', data?: string, normal?: Vec3): void
  onTransform(kind: 'item' | 'marker' | 'light', index: number, t: { position: Vec3; rotation?: Vec3; scale?: number; yaw?: number }, done: boolean): void
  /** A click with a tool that puts something down, where there is nothing to put it on. */
  onNothing?(tool: string): void
  /** Eraser click: whatever is under the cursor (marker, light or object). */
  onErase(target: NonNullable<ViewOptions['selection']>): void
  /** The gizmo moved several objects at once. */
  onTransformMany?(updates: { index: number; position: Vec3; rotation: Vec3; scale: number }[], done: boolean): void
  /** A box was drawn: the objects wholly inside it. */
  onBox?(items: number[], additive: boolean): void
  /** Free camera: the flying speed changed (mouse wheel). */
  onFlySpeed?(unitsPerSecond: number): void
}

const RAD = Math.PI / 180
const DEG = 180 / Math.PI

const MARKER_COLORS: Record<string, number> = {
  'Shared spawn': 0x37e3ff, 'Red team spawn': 0xff4d5e, 'Blue team spawn': 0x4d8bff,
  'Weapon pickup': 0xffc23d, 'Vehicle spawn': 0xb98cff, 'Human NPC spawn': 0x7dff8f, 'Special spawn': 0x7dff8f,
}
const markerColor = (t: string) => MARKER_COLORS[t] ?? RETAIL_MARKER_COLORS[t] ?? (/navpoint/i.test(t) ? 0x9aa4b5 : 0xff42bf)

interface GeoInfo { geometry: THREE.BufferGeometry; faceOrder: Uint32Array; mats: string[] }
interface ItemNode {
  uid: string
  group: THREE.Group
  mesh: THREE.Mesh | null
  key: string // rebuild key: path + textures + flags
  /** Hidden by its layer (layers.ts). */
  layerOff?: boolean
  overlay: THREE.Mesh | null
  overlayKey: string
  path: string
}

let missingTexture: THREE.Texture | null = null
function checker(): THREE.Texture {
  if (missingTexture) return missingTexture
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = (x + y) % 2 ? '#ff42bf' : '#1a0f19'; g.fillRect(x * 8, y * 8, 8, 8) }
  missingTexture = new THREE.CanvasTexture(c)
  missingTexture.wrapS = missingTexture.wrapT = THREE.RepeatWrapping
  missingTexture.colorSpace = THREE.SRGBColorSpace
  return missingTexture
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer
  readonly scene = new THREE.Scene()
  /** The camera, the plan view, framing and the free camera (viewer/camera.ts). */
  readonly view: ViewCamera
  /** What's under the cursor (viewer/picking.ts). */
  readonly picker: Picker
  readonly gizmo: TransformControls
  private mapRoot = new THREE.Group()
  private markerRoot = new THREE.Group()
  private lightRoot = new THREE.Group()
  private grid: THREE.GridHelper
  private box = new THREE.Box3Helper(new THREE.Box3(), 0xff42bf)
  /** Handle the gizmo holds when several objects are selected. */
  private pivot = new THREE.Object3D()
  private pivotStart: { center: THREE.Vector3; items: { index: number; pos: Vec3; rot: Vec3; scale: number }[] } | null = null
  private items = new Map<string, ItemNode>()
  private hemi = new THREE.HemisphereLight(0xffffff, 0x3a2a38, 2.2)
  private sunLight = new THREE.DirectionalLight(0xffffff, 1.4)
  private fillLight = new THREE.DirectionalLight(0x000000, 0)
  private ambientLight = new THREE.AmbientLight(0x000000, 0)
  private mapLights = new THREE.Group()
  private look: LookOptions = { mode: 'game', light: NOON, shadows: true, fogWhileEditing: false }
  private geos = new Map<string, Promise<GeoInfo>>()
  private textures = new Map<string, THREE.Texture | null>()
  private project: Project | null = null
  private opts: ViewOptions = { selection: null, gizmo: 'translate', wireframe: false, collisionView: 'off', soloMaterial: null, faceRange: [0, 0] }
  private raf = 0
  private dragging = false
  private framed = false
  private resizeObs: ResizeObserver
  private loaded = new THREE.LoadingManager()
  private texLoader = new THREE.TextureLoader(this.loaded)

  constructor(private host: HTMLElement, private events: ViewerEvents) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    host.appendChild(this.renderer.domElement)
    this.renderer.domElement.tabIndex = 0
    this.view = new ViewCamera({
      canvas: this.renderer.domElement,
      requestRender: () => this.requestRender(),
      freeCam: () => !!this.opts.freeCam,
      busy: () => !!this.walker || this.dragging,
      pointerDown: () => this.pointerDown,
      mapRadius: () => { const box = new THREE.Box3().setFromObject(this.mapRoot); return box.isEmpty() ? 50 : box.getSize(new THREE.Vector3()).length() / 2 },
      onFlySpeed: (v) => this.events.onFlySpeed?.(v),
    })
    this.picker = new Picker({
      canvas: this.renderer.domElement,
      camera: () => this.camera,
      meshes: () => [...this.items.values()].flatMap((n) => (n.mesh ? [{ uid: n.uid, mesh: n.mesh, visible: n.group.visible }] : [])),
      indexOf: (uid) => this.project?.scene_items.findIndex((it) => it.uid === uid) ?? -1,
      handles: () => [...this.markerRoot.children, ...this.lightRoot.children],
      groundY: () => this.grid.position.y,
    })
    this.scene.background = new THREE.Color(0x120f15)
    installFogCap()
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    const sh = this.sunLight.shadow
    sh.mapSize.set(4096, 4096)
    Object.assign(sh.camera, { left: -SHADOW_REACH, right: SHADOW_REACH, top: SHADOW_REACH, bottom: -SHADOW_REACH, near: 1, far: 3000 })
    sh.bias = -0.0004
    sh.normalBias = 0.6
    this.scene.add(this.hemi, this.sunLight, this.sunLight.target, this.fillLight, this.ambientLight, this.mapLights)
    this.applyLook()
    this.grid = new THREE.GridHelper(200, 40, 0x6b2a5a, 0x2b1c2b)
    this.scene.add(this.grid, this.mapRoot, this.markerRoot, this.lightRoot, this.box, this.pivot, this.batch.root, this.rain.root)
    this.box.visible = false
    this.gizmo = new TransformControls(this.camera, this.renderer.domElement)
    this.gizmo.setSize(0.9)
    this.scene.add(this.gizmo.getHelper())
    this.gizmo.addEventListener('dragging-changed', (e: any) => {
      this.dragging = e.value
      this.view.syncFreeCam()
      if (!e.value) this.emitTransform(true)
    })
    this.gizmo.addEventListener('objectChange', () => this.emitTransform(false))
    this.loaded.onLoad = () => this.requestRender()
    this.bindInput()
    this.offBox = attachBoxPick({
      host, canvas: this.renderer.domElement,
      starts: (e) => {
        if (this.opts.readOnly || this.walker || this.dragging || !this.events.onBox) return false
        const place = this.host.dataset.place
        // Shift on one of the gizmo's arrows is still the gizmo's.
        return place === 'box' || (!place && e.shiftKey && e.pointerType !== 'touch' && !(this.gizmo.object && this.gizmo.axis))
      },
      drawn: (a, b, add) => this.events.onBox?.(this.inBox(a, b), add),
      clicked: (x, y, add) => { if (this.host.dataset.place !== 'box') this.click(x, y, add) },
    })
    this.renderer.domElement.addEventListener('pointermove', (e) => { this.moveGhost(e.clientX, e.clientY); this.moveOverLights(e) })
    this.renderer.domElement.addEventListener('pointerleave', () => this.setHoverLight(-1))
    this.renderer.domElement.addEventListener('pointerleave', () => { if (this.ghost?.visible) { this.ghost.visible = false; this.requestRender() } })
    this.resizeObs = new ResizeObserver(() => this.resize())
    this.resizeObs.observe(host)
    this.resize()
    this.loop()
  }

  private offBox = () => {}

  dispose() {
    this.offBox()
    this.batch.dispose()
    this.stopWalk()
    cancelAnimationFrame(this.raf)
    this.resizeObs.disconnect()
    // TransformControls.dispose() in r169 assumes an Object3D; detach manually.
    this.gizmo.detach()
    this.gizmo.disconnect()
    this.view.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  private needsRender = true
  requestRender() { this.needsRender = true }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    if (this.walker) {
      const now = performance.now()
      this.walker.step((now - this.lastWalk) / 1000)
      this.rain.step(Math.min((now - this.lastWalk) / 1000, 0.1), this.camera.position)
      this.physics?.step(Math.min((now - this.lastWalk) / 1000, 0.1))
      this.lastWalk = now
      this.followSun(this.walker.pos)
      this.renderer.render(this.scene, this.camera)
      return
    }
    const moved = this.view.flyStep() || this.tourStep()
    const damped = this.orbit.update()
    if (this.needsRender || moved || damped || this.dragging) {
      this.needsRender = false
      this.followSun(this.orbit.target)
      this.renderer.render(this.scene, this.camera)
    }
  }

  // ---------------- lighting ----------------

  /** Changes how the view is lit (see LookOptions). */
  setLook(o: Partial<LookOptions>) {
    this.look = { ...this.look, ...o }
    this.gameSkyLook = null
    this.applyLook()
    if (this.walker) this.showGameSky()
    this.requestRender()
  }

  get lookOptions(): LookOptions { return this.look }

  private applyLook() {
    const game = this.look.mode === 'game', L = this.look.light
    this.hemi.visible = !game
    this.ambientLight.visible = this.fillLight.visible = game
    if (!game) {
      this.sunLight.color.set(0xffffff)
      this.sunLight.intensity = 1.4
      this.sunLight.visible = true
      this.sunLight.castShadow = false
    } else {
      this.ambientLight.color = tint(L.ambient)
      this.ambientLight.intensity = GAME_INTENSITY
      this.sunLight.color = tint(L.sun)
      this.sunLight.intensity = GAME_INTENSITY
      this.sunLight.visible = L.sun.some((c) => c > 0)
      this.sunLight.castShadow = this.look.shadows && L.shadows && this.sunLight.visible
      this.fillLight.color = tint(L.fill)
      this.fillLight.intensity = GAME_INTENSITY
      this.fillLight.position.set(...L.fillDir)
    }
    if (!this.walker) this.scene.fog = this.editFog()
    this.syncMapLights()
  }

  /** The sun over the middle of the view, its shadow box snapped to a grid so shadows don't shimmer as it moves. */
  private followSun(at: THREE.Vector3) {
    const dir = this.look.mode === 'game' ? this.look.light.sunDir : [0.4, 1, 0.3]
    const snap = (v: number) => Math.round(v / 16) * 16
    this.sunLight.target.position.set(snap(at.x), at.y, snap(at.z))
    this.sunLight.target.updateMatrixWorld()
    const d = new THREE.Vector3(...dir).normalize()
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(d, 1200)
  }

  /** Fog while editing: the game's, when asked for, but never in the plan view (its camera sits far above the map). */
  private editFog(): THREE.Fog | null {
    return this.look.mode === 'game' && this.look.fogWhileEditing && !this.view?.plan ? this.gameFog() : null
  }

  /** The game's fog (metres in the tables, editor units here). */
  private gameFog(): THREE.Fog {
    const f = this.look.light.fog
    return cappedFog(tint(f.color), f.start * 2, Math.max(f.start * 2 + 1, f.end * 2), f.strength)
  }

  /** The map's own lights, drawn as real lights in the game look: the ones nearest the view, full brightness out to
   * their inner range and fading to nothing at their range (metres, so twice that in editor units). */
  private syncMapLights() {
    for (const l of [...this.mapLights.children]) { this.mapLights.remove(l); (l as THREE.PointLight).dispose() }
    if (this.look.mode !== 'game' || !this.project) return
    const t = this.view?.target ?? new THREE.Vector3()
    const lights = this.project.lights.filter((l) => l.enabled && l.intensity > 0)
      .sort((a, b) => t.distanceToSquared(new THREE.Vector3(...a.position)) - t.distanceToSquared(new THREE.Vector3(...b.position)))
      .slice(0, MAX_MAP_LIGHTS)
    for (const l of lights) {
      const pl = new THREE.PointLight(tint(l.color as Vec3), l.intensity * GAME_INTENSITY, Math.max(1, l.range * 2), 0)
      pl.position.set(...l.position)
      this.mapLights.add(pl)
    }
  }

  /** The sky picture for the current light: the clear noon one, or tinted for another time and weather. */
  private skyTint(): SkyTint | undefined {
    const L = this.look.light
    if (this.look.mode !== 'game' || L === NOON) return undefined
    const night = L.sun.every((c) => c < 0.6) && L.sky.top.every((c) => c < 0.25)
    const bright = Math.max(...L.sun)
    return { top: hexOf(L.sky.top), horizon: hexOf(L.sky.horizon), haze: hexOf(L.sky.haze), sun: hexOf(L.sun), night, clouds: Math.max(0.15, Math.min(1, bright * 1.2)) }
  }

  private resize() {
    const w = this.host.clientWidth || 1
    const h = this.host.clientHeight || 1
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.view.resize(w, h)
    this.requestRender()
  }

  // ---------------- input ----------------

  private pointerDown: { x: number; y: number } | null = null
  /** Fingers on the screen; a tap only counts when one finger went down and came up. */
  private fingers = new Set<number>()

  private bindInput() {
    const el = this.renderer.domElement
    el.style.touchAction = 'none'
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this.fingers.add(e.pointerId)
      if (e.button === 0) this.pointerDown = this.fingers.size > 1 ? null : { x: e.clientX, y: e.clientY }
      el.focus()
    })
    el.addEventListener('pointerup', (e) => {
      const d = this.pointerDown
      this.pointerDown = null
      const pinch = this.fingers.size > 1
      this.fingers.delete(e.pointerId)
      if (!d || e.button !== 0 || this.dragging || pinch) return
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > (e.pointerType === 'touch' ? 12 : 5)) return
      this.click(e.clientX, e.clientY, e.shiftKey)
    })
    el.addEventListener('pointercancel', (e) => { this.fingers.delete(e.pointerId); this.pointerDown = null })
    el.addEventListener('keydown', (e) => {
      // (Only the flying keys: shortcuts.ts has the rest, and leaves alone what flying used.)
      if (e.ctrlKey || e.metaKey || e.altKey) return
      this.view.keyDown(e)
    })
    el.addEventListener('keyup', (e) => this.view.keyUp(e))
    el.addEventListener('blur', () => this.view.clearKeys())
    el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('application/x-sr1-asset')) e.preventDefault() })
    el.addEventListener('drop', (e) => {
      const data = e.dataTransfer?.getData('application/x-sr1-asset')
      if (!data) return
      e.preventDefault()
      const hit = this.raycast(e.clientX, e.clientY)
      const point = hit ? hit.point : this.openGround(e.clientX, e.clientY) ?? this.orbit.target.toArray() as Vec3
      this.events.onSurface(point, hit?.item ?? -1, hit?.face ?? -1, 'drop', data, hit?.normal)
    })
  }

  // ---------------- camera and picking (viewer/camera.ts, viewer/picking.ts) ----------------

  /** The camera that's showing: the perspective one, or the plan view's. */
  get camera() { return this.view.camera }
  get orbit(): OrbitControls { return this.view.orbit }
  /** Units per second while flying in the free camera. */
  get flySpeed() { return this.view.flySpeed }

  /** Nearest scene-item surface under the cursor. */
  raycast(x: number, y: number): SurfaceHit | null { return this.picker.surface(x, y) }

  /** A surface under the cursor, else the point on the ground; null looking at the sky. */
  pointAt(x: number, y: number): Vec3 | null { return this.picker.point(x, y) }

  /** The height of the map's lowest floor (0 on an empty map), where a piece goes when it's put down beside the map. */
  private floorY = 0

  /** Where the cursor meets the ground beside the map (or on an empty one), so a first floor has somewhere to go. In
   *  the plan view the camera is far up, so only the slanted view has a limit: near the horizon a click is miles off. */
  private openGround(x: number, y: number): Vec3 | null {
    return this.picker.ground(x, y, this.floorY, this.view.plan ? Infinity : Math.max(400, this.orbit.getDistance() * 4))
  }

  /** Plan view on or off (the gizmo follows the camera that's showing). */
  private setPlan(on: boolean) {
    this.view.setPlan(on)
    this.gizmo.camera = this.camera
    if (!this.walker) this.scene.fog = this.editFog()
  }

  // ---------------- walk-through ----------------

  private walker: Walker | null = null
  private physics: PhysicsPreview | null = null
  private walkBody: WalkBody | null = null
  private beforeWalk: { pos: THREE.Vector3; target: THREE.Vector3; fov: number; hidden: [THREE.Object3D, boolean][]; background: THREE.Scene['background']; fog: THREE.Scene['fog'] } | null = null
  private lastWalk = performance.now()
  private daySky: THREE.Texture | null = null

  /** A noon sky: deep blue overhead fading to a hazy horizon, like the game's clear weather. */
  private sky(): THREE.Texture {
    if (this.daySky) return this.daySky
    const c = document.createElement('canvas')
    c.width = 2; c.height = 256
    const g = c.getContext('2d')!
    const grad = g.createLinearGradient(0, 0, 0, 256)
    grad.addColorStop(0, '#3f78c4'); grad.addColorStop(0.45, '#8db7e2'); grad.addColorStop(0.5, '#cfdbe4'); grad.addColorStop(1, '#8e8a84')
    g.fillStyle = grad; g.fillRect(0, 0, 2, 256)
    this.daySky = new THREE.CanvasTexture(c)
    this.daySky.colorSpace = THREE.SRGBColorSpace
    this.daySky.mapping = THREE.EquirectangularReflectionMapping
    return this.daySky
  }

  private gameSkyLook: THREE.Texture | null = null

  /** A stand-in for the game's own sky (skyLook.ts), painted once. */
  private gameSky(): THREE.Texture {
    if (this.gameSkyLook) return this.gameSkyLook
    const c = document.createElement('canvas')
    c.width = 2048; c.height = 1024
    paintGameSky(c, 7, this.skyTint())
    this.gameSkyLook = new THREE.CanvasTexture(c)
    this.gameSkyLook.colorSpace = THREE.SRGBColorSpace
    this.gameSkyLook.mapping = THREE.EquirectangularReflectionMapping
    return this.gameSkyLook
  }

  /**
   * What the game will show overhead: the game's own sky when the export can read it from the player's game files,
   * else the map's sky picture, a native sky preset, or black (a map with none has no sky in game). Pictures and the
   * game-files check arrive a moment later; black until then.
   */
  private showGameSky() {
    const s = this.project?.settings
    this.scene.fog = null
    this.scene.background = new THREE.Color(0x000000)
    if (!s || !gameSkyWanted(s)) return this.showMapSky()
    gameSkyAvailable().then((ok) => {
      if (!this.walker || !this.project || !gameSkyWanted(this.project.settings)) return
      if (!ok) return this.showMapSky()
      this.scene.background = this.gameSky()
      this.scene.fog = this.look.mode === 'game' ? this.gameFog() : cappedFog(0xc8d6e0, FOG.near, FOG.far, FOG.max)
      this.requestRender()
    })
  }

  /** The sky without the game's own: the map's sky picture, the native sky preset, or black. */
  private showMapSky() {
    const s = this.project?.settings
    if (s?.sky_texture) {
      this.scene.background = new THREE.Color(0x000000)
      const path = s.sky_texture
      textureUrl(this.project, path).then((url) => {
        if (!url) return
        this.texLoader.load(url, (t) => {
          if (!this.walker || this.project?.settings.sky_texture !== path) return
          t.colorSpace = THREE.SRGBColorSpace
          t.mapping = THREE.EquirectangularReflectionMapping
          this.scene.background = t
          this.scene.fog = this.look.mode === 'game' ? this.gameFog() : cappedFog(0xb9c9d6, FOG.near, FOG.far, FOG.max)
          this.requestRender()
        })
      })
    } else if (s?.native_sky) {
      this.scene.background = this.sky()
      this.scene.fog = this.look.mode === 'game' ? this.gameFog() : cappedFog(0xb9c9d6, FOG.near, FOG.far, FOG.max)
    } else this.scene.background = new THREE.Color(0x000000)
  }

  get walking() { return !!this.walker }

  /** The walk-through's rain (editor/rain.ts): set how hard it rains and where it stops. */
  readonly rain = new Rain()

  /** Solid scene objects the walker bumps into (not ones marked pass-through). */
  private solids(): THREE.Object3D[] {
    const out: THREE.Object3D[] = []
    for (const it of this.project?.scene_items ?? []) {
      if (it.collision_disabled) continue
      const n = this.items.get(it.uid)
      if (n?.mesh && n.group.visible) out.push(n.mesh)
    }
    return out
  }

  /** Puts the camera at player height at `at` (a spawn, say) and hands the controls to the walker. */
  startWalk(at: Vec3, yaw: number, onExit: () => void, onState?: (s: WalkState) => void) {
    this.stopWalk()
    // The walk sees through the perspective camera; the plan view comes back after.
    this.setPlan(false)
    const cam = this.view.persp
    const hidden: [THREE.Object3D, boolean][] = [this.grid, this.box, this.lightRoot, this.markerRoot, this.gizmo.getHelper(), this.pivot].map((o) => [o, o.visible])
    hidden.forEach(([o]) => { o.visible = false })
    this.beforeWalk = { pos: cam.position.clone(), target: this.orbit.target.clone(), fov: cam.fov, hidden, background: this.scene.background, fog: this.scene.fog }
    this.orbit.enabled = false
    this.gizmo.enabled = false
    cam.fov = CAMERA_FOV
    cam.near = 0.05
    cam.updateProjectionMatrix()
    const solids = this.solids()
    // Props blown away in the physics preview are hidden: the walker no longer bumps into them.
    this.walker = new Walker({ camera: cam, scene: this.scene, canvas: this.renderer.domElement, solids: () => solids.filter((o) => o.parent?.visible !== false) }, at, yaw, onExit, this.walkBody)
    this.walker.onState = onState
    this.showGameSky()
    const walker = this.walker
    // Physics props move in the walk-through (the engine loads only for maps that have some).
    if (this.project?.scene_items.some((it) => presetOf(it))) this.physics = new PhysicsPreview({
      scene: this.scene, camera: cam, canvas: this.renderer.domElement,
      objects: () => (this.project?.scene_items ?? []).flatMap((it) => { const n = this.items.get(it.uid); return n ? [{ it, group: n.group, mesh: n.mesh }] : [] }),
      player: () => ({ pos: walker.pos, height: STAND_HEIGHT, radius: RADIUS }),
    })
    this.lastWalk = performance.now()
  }

  /** The third-person body for this and later walks (null: the stand-in). The caller owns it. */
  setWalkBody(body: WalkBody | null) {
    this.walkBody = body
    this.walker?.setBody(body)
  }

  /** Spawn and pickup markers while walking: hidden by default so they don't cover the player. */
  showWalkMarkers(on: boolean) { if (this.walker) this.markerRoot.visible = on }

  /** Moves the walker to another spot without leaving the walk. */
  walkTo(at: Vec3, yaw: number) { this.walker?.respawn(at, yaw) }

  /** The running walk (position, touch input), or null. */
  get walk(): Walker | null { return this.walker }

  /** Resolves once every object's model has loaded or failed (start a walk after it, so all of them are solid). */
  async whenLoaded() {
    await Promise.allSettled([...this.geos.values()])
    await new Promise((r) => setTimeout(r, 0)) // the meshes attach in the models' own handlers
  }

  /** The walk-through's physics preview: loading, how many props, how many destroyed. */
  physicsStatus(): PhysicsStatus | null { return this.physics?.status() ?? null }

  stopWalk() {
    if (!this.walker) return
    this.rain.stop()
    this.physics?.dispose()
    this.physics = null
    this.walker.dispose()
    this.walker = null
    const b = this.beforeWalk!
    b.hidden.forEach(([o, v]) => { o.visible = v })
    this.scene.background = b.background
    this.scene.fog = b.fog
    const cam = this.view.persp
    cam.position.copy(b.pos)
    this.orbit.target.copy(b.target)
    cam.fov = b.fov
    cam.updateProjectionMatrix()
    this.gizmo.enabled = true
    this.beforeWalk = null
    this.view.syncFreeCam()
    this.view.resetClock()
    if (this.opts.plan) this.setPlan(true)
    this.requestRender()
  }

  private overlay: THREE.Object3D | null = null
  /** Something drawn over the map (the health checks' heatmaps and sight lines); the caller disposes it. */
  setOverlay(object: THREE.Object3D | null) {
    if (this.overlay) this.scene.remove(this.overlay)
    this.overlay = object
    if (object) this.scene.add(object)
    this.requestRender()
  }

  /** The mesh drawn for a scene object (its local frame is the object's own), or null while it loads. */
  itemMesh(index: number): THREE.Mesh | null {
    const it = this.project?.scene_items[index]
    return (it && this.items.get(it.uid)?.mesh) || null
  }

  /** Shows a new mesh for an object until the project catches up (terrain sculpting draws every frame this way). */
  previewItem(index: number, model: ObjModel) {
    const mesh = this.itemMesh(index)
    if (!mesh) return
    const info = buildGeometry(model)
    const mats = mesh.material as THREE.Material[]
    const byName = new Map(mats.map((m) => [m.userData.mat as string, m]))
    if (mesh.userData.preview) mesh.geometry.dispose()
    mesh.geometry = info.geometry
    // Materials by name; one the object doesn't have yet borrows the last one until the real mesh arrives.
    mesh.material = info.mats.map((n) => byName.get(n || 'default') ?? mats[mats.length - 1])
    mesh.userData.faceOrder = info.faceOrder
    mesh.userData.preview = true
    this.requestRender()
  }

  /** World box of one scene object, or null while it is loading. */
  itemBounds(index: number): [Vec3, Vec3] | null {
    const it = this.project?.scene_items[index]
    const g = it && this.items.get(it.uid)?.group
    if (!g) return null
    const b = new THREE.Box3().setFromObject(g)
    return b.isEmpty() ? null : [b.min.toArray() as Vec3, b.max.toArray() as Vec3]
  }

  /** Height of the first scene surface straight below (x, z), or null. */
  surfaceBelow(x: number, y: number, z: number): number | null { return this.picker.surfaceBelow(x, y, z) }

  /** The objects wholly inside a box on the screen. */
  private inBox(a: { x: number; y: number }, b: { x: number; y: number }): number[] {
    const p = this.picker.ndc(a.x, a.y), q = this.picker.ndc(b.x, b.y)
    const rect = { left: Math.min(p.x, q.x), right: Math.max(p.x, q.x), top: Math.max(p.y, q.y), bottom: Math.min(p.y, q.y) }
    this.camera.updateMatrixWorld()
    return (this.project?.scene_items ?? []).flatMap((it, i) => {
      const n = this.items.get(it.uid)
      if (!n?.mesh || !n.group.visible || isRamps(it)) return []
      n.group.updateMatrixWorld(true)
      return insideRect(n.mesh, this.camera, rect) ? [i] : []
    })
  }

  private click(x: number, y: number, additive = false) {
    if (this.opts.readOnly || this.walker) return
    // Markers and lights first: they are small and sit on top of geometry.
    const handle = this.picker.handle(x, y)
    const surface = this.raycast(x, y)
    const placing = this.host.dataset.place || ''
    if (placing === 'erase') {
      const target = handle ?? (surface && surface.item >= 0 ? { kind: 'item' as const, index: surface.item } : null)
      if (target) this.events.onErase(target)
      return
    }
    if (placing) {
      if (surface) this.events.onSurface(surface.point, surface.item, surface.face, 'click', undefined, surface.normal)
      // Measuring works off the map too: on the ground, at the guide grid's height. So do shapes and prefabs.
      else if (placing === 'measure' || placing === 'shape') {
        const p = placing === 'shape' ? this.openGround(x, y) : this.picker.point(x, y)
        if (p) this.events.onSurface(p, -1, -1, 'click')
        else this.events.onNothing?.(placing)
      } else this.events.onNothing?.(placing)
      return
    }
    if (handle) { this.events.onPick(handle); return }
    this.events.onPick(surface && surface.item >= 0 ? { kind: 'item', index: surface.item } : null, additive)
  }

  // ---------------- sync ----------------

  // ---------------- placement ghost ----------------

  private ghost: THREE.Object3D | null = null
  private ghostRot = 0

  /** The see-through preview that follows the mouse while placing (null removes it). */
  setGhost(obj: THREE.Object3D | null) {
    if (this.ghost) this.scene.remove(this.ghost)
    this.ghost = obj
    if (obj) { obj.visible = false; obj.rotation.y = (this.ghostRot * Math.PI) / 180; this.scene.add(obj) }
    this.requestRender()
  }

  /** The ghost's turn in degrees (the same heading a placed piece gets). */
  setGhostRot(deg: number) {
    this.ghostRot = deg
    if (this.ghost) { this.ghost.rotation.y = (deg * Math.PI) / 180; this.requestRender() }
  }

  /** Moves the ghost to where a click at (x, y) would place it, snapped like a real placement. */
  private moveGhost(x: number, y: number) {
    if (!this.ghost) return
    const p = this.host.dataset.place === 'shape' && !this.walker ? this.raycast(x, y)?.point ?? this.openGround(x, y) : null
    if (!p) { if (this.ghost.visible) { this.ghost.visible = false; this.requestRender() } return }
    const r = (v: number) => (this.opts.snap ? Math.round(v / (this.opts.step || 1)) * (this.opts.step || 1) : v)
    this.ghost.position.set(r(p[0]), p[1], r(p[2]))
    this.ghost.visible = true
    this.requestRender()
  }

  sync(project: Project | null, opts: ViewOptions) {
    const firstProject = this.project?.id !== project?.id
    this.project = project
    const freeCam = !!opts.freeCam !== !!this.opts.freeCam
    this.opts = opts
    if (freeCam) this.view.freeCamToggled(!!opts.freeCam)
    if (!!opts.plan !== this.view.plan && !this.walker) this.setPlan(!!opts.plan)
    if (firstProject) this.framed = false
    this.syncItems()
    this.syncMarkers(project?.markers || [])
    this.syncLights(project?.lights || [])
    this.syncMapLights()
    this.syncGizmo()
    this.requestRender()
  }

  /**
   * Drops the drawn geometry and textures of files the map no longer uses (a rebuilt dummy's old character), once
   * the view has moved on to the new ones. They load again if the map uses them again (undo).
   */
  forget(paths: string[]) {
    setTimeout(() => {
      const live = new Set(this.project ? referencedPaths(this.project) : [])
      for (const p of paths) {
        if (live.has(p)) continue
        this.geos.get(p)?.then((g) => g.geometry.dispose(), () => {})
        this.geos.delete(p)
        this.textures.get(p)?.dispose()
        this.textures.delete(p)
      }
    }, 3000)
  }

  private geometry(path: string): Promise<GeoInfo> {
    let g = this.geos.get(path)
    if (!g) {
      g = (peekModel(path) || loadModel(this.project, path)).then((m) => buildGeometry(m))
      g.catch(() => this.geos.delete(path))
      this.geos.set(path, g)
    }
    return g
  }

  private texture(path: string | undefined): THREE.Texture | null | undefined {
    if (!path) return null
    if (this.textures.has(path)) return this.textures.get(path)
    this.textures.set(path, undefined as any)
    textureUrl(this.project, path).then((url) => {
      if (!url) { this.textures.set(path, null); this.applyTexture(path, null); return }
      this.texLoader.load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace
        t.wrapS = t.wrapT = THREE.RepeatWrapping
        t.anisotropy = 4
        this.textures.set(path, t)
        this.applyTexture(path, t)
      }, undefined, () => { this.textures.set(path, null); this.applyTexture(path, null) })
    })
    return undefined
  }

  /**
   * A texture arrived (or turned out missing): put it into the materials waiting for it, in place. Rebuilding
   * every object's mesh per texture made big maps (hundreds of objects and textures) freeze while they opened.
   */
  private applyTexture(path: string, t: THREE.Texture | null) {
    for (const n of this.items.values()) {
      for (const m of (n.mesh?.material as THREE.MeshLambertMaterial[] | undefined) ?? []) {
        if (m.userData.tex !== path) continue
        m.map = t ?? checker()
        m.color.setHex(0xffffff)
        m.needsUpdate = true
      }
    }
    // The merged copies hold the old look: merge again once the textures stop arriving.
    this.batch.invalidate()
    this.requestRender()
  }


  private itemKey(it: SceneItem, index: number) {
    const o = this.opts
    const s = this.project!.settings
    return JSON.stringify([it.path, it.textures, it.alpha, it.glow, it.double_sided, s.double_sided, o.wireframe, o.soloMaterial?.startsWith(index + ':') ? o.soloMaterial : o.soloMaterial ? 'other' : null, it.native_opacity, it.glass_custom_texture, it.game_look?.path, !!o.layeredLook && !!(it.shape || it.prefab)])
  }

  private syncItems() {
    const items = this.project?.scene_items || []
    const seen = new Set<string>()
    const hidden = this.project ? hiddenSet(this.project) : new Set<string>()
    items.forEach((it, index) => {
      seen.add(it.uid)
      let node = this.items.get(it.uid)
      if (!node) {
        node = { uid: it.uid, group: new THREE.Group(), mesh: null, key: '', overlay: null, overlayKey: '', path: it.path }
        node.group.userData = { kind: 'item' }
        this.items.set(it.uid, node)
        this.mapRoot.add(node.group)
      }
      node.group.userData.index = index
      // Its layer hidden (layers.ts): out of the view, picking and the walk-through.
      const off = layerHidden(hidden, it)
      if (node.layerOff !== off) { node.layerOff = off; node.group.visible = !off }
      applyTransform(node.group, it)
      const key = this.itemKey(it, index)
      if (node.key !== key || node.path !== it.path) {
        node.key = key
        node.path = it.path
        this.buildItemMesh(node, it, index)
      } else if (node.mesh) {
        node.mesh.position.set(...(it.pivot ? (it.pivot.map((v) => -v) as Vec3) : [0, 0, 0] as Vec3))
      }
      this.syncOverlay(node, it, index)
    })
    for (const [uid, node] of this.items) {
      if (!seen.has(uid)) {
        this.mapRoot.remove(node.group)
        node.overlay?.geometry.dispose()
        this.items.delete(uid)
      }
    }
    if (!this.framed && items.length) {
      const first = this.items.get(items[0].uid)
      if (first?.mesh) { this.framed = true; this.frame(first.group) }
    }
    this.updateSelectionBox()
    this.batch.update(this.batchSources())
  }

  // Big maps draw unselected, unchanging objects merged by material (batch.ts).
  private batch = new StaticBatch(() => this.batchSources(), () => this.requestRender())
  private batchTimer: ReturnType<typeof setTimeout> | null = null
  /** One batch check for a burst of objects finishing loading, not one per object (each walks the whole map). */
  private batchSoon() {
    if (this.batchTimer) return
    this.batchTimer = setTimeout(() => { this.batchTimer = null; this.batch.update(this.batchSources()) }, 60)
  }
  private batchSources(): BatchSource[] | null {
    const o = this.opts
    if (o.wireframe || o.collisionView !== 'off' || o.soloMaterial) return null
    const live = new Set(o.multi?.length ? o.multi : o.selection?.kind === 'item' ? [o.selection.index] : [])
    const out: BatchSource[] = []
    this.project?.scene_items.forEach((it, i) => {
      const n = this.items.get(it.uid)
      // Physics props move on their own in the walk-through.
      if (live.has(i) || !n?.mesh || !n.group.visible || presetOf(it) || !batchable(n.mesh)) return
      out.push({ uid: it.uid, mesh: n.mesh, sig: n.key + JSON.stringify([it.position, it.rotation, it.scale, it.pivot]) })
    })
    return out
  }

  /** Objects from the game: drawn with their own layers (gameMaterial.ts). */
  private looks = lookContext(() => this.project, () => this.renderer, () => { this.batch.invalidate(); this.requestRender() })

  private buildItemMesh(node: ItemNode, it: SceneItem, index: number) {
    const s = this.project!.settings
    const opts = this.opts
    Promise.all([this.geometry(it.path), itemLook(this.looks, it, { layered: opts.layeredLook })]).then(([info, look]) => {
      if (this.items.get(it.uid) !== node || node.path !== it.path) return
      look?.prepare(info.geometry)
      // Fixed glass panes are flat quads; show both faces like the game does.
      const side = s.double_sided || it.double_sided || (isGlass(it) && !isCustomNative(it)) ? THREE.DoubleSide : THREE.FrontSide
      const custom = isCustomNative(it)
      const materials = info.mats.map((raw) => {
        const mat = raw || 'default'
        const texPath = custom ? it.glass_custom_texture : it.textures?.[mat]
        const tex = this.texture(texPath)
        const alpha = !!it.alpha?.[mat] || (custom && (it.native_opacity ?? 100) < 100)
        const solo = opts.soloMaterial
        const m = new THREE.MeshLambertMaterial({
          map: tex || (tex === null || !texPath ? checker() : null),
          color: tex === undefined && texPath ? 0x554455 : 0xffffff,
          side, wireframe: opts.wireframe,
          transparent: alpha, alphaTest: alpha ? 0.02 : 0,
          opacity: custom ? Math.max(0.15, (it.native_opacity ?? 100) / 100) : 1,
          depthWrite: !alpha,
        })
        // Lit by itself (a lamp's glass): its picture glows.
        const glow = custom ? 0 : it.glow?.[mat] ?? 0
        if (glow > 0) { m.emissive.set(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = glow }
        m.visible = !solo || solo === `${index}:${mat}`
        m.userData.mat = mat
        m.userData.tex = texPath
        return look ? look.material(m, mat) : m
      })
      if (node.mesh) {
        node.group.remove(node.mesh)
        ;(node.mesh.material as THREE.Material[]).forEach((m) => m.dispose())
      }
      const mesh = new THREE.Mesh(info.geometry, materials)
      mesh.castShadow = mesh.receiveShadow = true
      // Drawn from the player's game or the data pack (for pictures of the view: drawsGameData).
      mesh.userData.game = itemFromGame(it, this.project!.files)
      mesh.userData.faceOrder = info.faceOrder
      mesh.position.set(...(it.pivot ? (it.pivot.map((v) => -v) as Vec3) : [0, 0, 0] as Vec3))
      node.mesh = mesh
      node.group.add(mesh)
      if (!this.framed && index === 0) { this.framed = true; this.frame(node.group) }
      this.syncOverlay(node, it, index, true)
      this.updateSelectionBox()
      this.batchSoon()
      this.requestRender()
    }).catch(() => { /* missing file: shown in the scene list */ })
  }

  private syncOverlay(node: ItemNode, it: SceneItem, index: number, force = false) {
    const on = this.opts.collisionView === 'faces'
    const sel = this.opts.selection?.kind === 'item' && this.opts.selection.index === index ? this.opts.faceRange : null
    const key = on ? JSON.stringify([it.path, it.collision_disabled, it.collision_excluded_faces?.length, it.collision_excluded_faces?.slice(0, 50), it.collision_materials, isGlass(it), sel]) : ''
    if (!force && key === node.overlayKey) return
    node.overlayKey = key
    if (node.overlay) { node.mesh?.remove(node.overlay); node.overlay.geometry.dispose(); node.overlay = null }
    if (!on || !node.mesh) return
    const model = peekModel(it.path)
    model?.then((m) => {
      if (node.overlayKey !== key || !node.mesh) return
      const excluded = new Set(it.collision_excluded_faces || [])
      const native = isGlass(it) || isProp(it)
      const tris = m.faces.length / 3
      const pos = new Float32Array(tris * 9)
      const col = new Float32Array(tris * 9)
      const green = [0.2, 0.95, 0.45], red = [1, 0.25, 0.3], blue = [0.35, 0.6, 1], orange = [1, 0.6, 0.1]
      for (let f = 0; f < tris; f++) {
        const c = native ? blue : sel && f >= Math.min(...sel) && f <= Math.max(...sel) ? orange : it.collision_disabled || excluded.has(f) || !solidMaterial(it, m.mats[m.faceMat[f]]) ? red : green
        for (let k = 0; k < 3; k++) {
          const v = m.faces[f * 3 + k] * 3
          pos.set([m.positions[v], m.positions[v + 1], m.positions[v + 2]], f * 9 + k * 3)
          col.set(c, f * 9 + k * 3)
        }
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      g.setAttribute('color', new THREE.BufferAttribute(col, 3))
      const overlay = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: THREE.DoubleSide }))
      overlay.raycast = () => {}
      node.overlay = overlay
      node.mesh.add(overlay)
      this.requestRender()
    })
  }

  /** Once a vehicle model arrives (vehicleModels.ts). */
  private redrawMarkers = () => { this.syncMarkers(this.project?.markers || []); this.requestRender() }

  private syncMarkers(markers: Marker[]) {
    const root = this.markerRoot
    while (root.children.length > markers.length) root.remove(root.children[root.children.length - 1])
    markers.forEach((m, i) => {
      let g = root.children[i] as THREE.Group | undefined
      if (!g || g.userData.type !== m.type) {
        if (g) root.remove(g)
        g = markerObject(m.type)
        root.children.splice(i, 0, g)
        g.parent = root
      }
      g.userData = { kind: 'marker', index: i, type: m.type }
      g.position.set(...m.position)
      g.rotation.set(0, -m.yaw * RAD, 0)
      const selected = this.opts.selection?.kind === 'marker' && this.opts.selection.index === i
      // Marker meshes are ~1 game unit across; editor units are game units / world scale.
      const scale = (selected ? 1.25 : 1) / (this.project?.settings.world_scale || 0.5)
      g.scale.setScalar(scale)
      syncZone(g, m, scale, markerColor(m.type))
      syncVehicle(g, m, selected ? 1.25 : 1, this.redrawMarkers)
    })
  }

  private syncLights(lights: Light[]) {
    const root = this.lightRoot
    while (root.children.length > lights.length) root.remove(root.children[root.children.length - 1])
    lights.forEach((l, i) => {
      let g = root.children[i] as THREE.Group | undefined
      if (!g) { g = lightObject(); root.add(g) }
      g.userData = { kind: 'light', index: i }
      g.position.set(...l.position)
      const color = new THREE.Color(...l.color)
      ;((g.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color = color
      const ring = g.children[1] as THREE.LineLoop
      ring.scale.setScalar(l.range)
      ;(ring.material as THREE.LineBasicMaterial).color = color
      ;(ring.material as THREE.LineBasicMaterial).opacity = l.enabled ? 0.8 : 0.25
      ring.visible = this.reachShown(i)
    })
  }

  /** The light under the mouse (its reach shows), or -1. */
  private hoverLight = -1
  /** A big map's reaches all at once bury the map, so by default only one shows. */
  private reachShown(i: number) {
    return !!this.opts.lightReach || i === this.hoverLight || (this.opts.selection?.kind === 'light' && this.opts.selection.index === i)
  }
  private moveOverLights(e: PointerEvent) {
    if (this.walker || e.pointerType === 'touch') return
    const h = !e.buttons && this.lightRoot.children.length ? this.picker.handle(e.clientX, e.clientY) : null
    this.setHoverLight(h?.kind === 'light' ? h.index : -1)
  }
  private setHoverLight(i: number) {
    if (i === this.hoverLight) return
    this.hoverLight = i
    this.lightRoot.children.forEach((g, k) => { g.children[1].visible = this.reachShown(k) })
    this.requestRender()
  }

  private get many() { return (this.opts.multi?.length ?? 0) > 1 }

  private target(): THREE.Object3D | null {
    const sel = this.opts.selection
    if (!sel || !this.project) return null
    if (this.many) return this.pivot
    if (sel.kind === 'item') {
      const it = this.project.scene_items[sel.index]
      return it ? this.items.get(it.uid)?.group ?? null : null
    }
    if (sel.kind === 'marker') return this.markerRoot.children[sel.index] ?? null
    return this.lightRoot.children[sel.index] ?? null
  }

  /** Union box of the selected objects. */
  private manyBox(): THREE.Box3 {
    const box = new THREE.Box3()
    for (const i of this.opts.multi ?? []) {
      const it = this.project?.scene_items[i]
      const g = it && this.items.get(it.uid)?.group
      if (g) box.expandByObject(g)
    }
    return box
  }

  private syncGizmo() {
    if (this.dragging) return
    if (this.many && this.project) {
      // Put the handle at the bottom centre of the selection, square to the world.
      const box = this.manyBox()
      const center = box.isEmpty() ? new THREE.Vector3() : new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2)
      this.pivot.position.copy(center); this.pivot.rotation.set(0, 0, 0); this.pivot.scale.set(1, 1, 1)
      this.pivotStart = {
        center: center.clone(),
        items: (this.opts.multi ?? []).flatMap((i) => { const it = this.project!.scene_items[i]; return it ? [{ index: i, pos: [...it.position] as Vec3, rot: [...it.rotation] as Vec3, scale: it.scale }] : [] }),
      }
    }
    const t = this.opts.readOnly || this.opts.showGizmo === false ? null : this.target()
    const sel = this.opts.selection
    if (!t || !sel) { this.gizmo.detach(); return }
    let mode = this.opts.gizmo
    const it = sel.kind === 'item' ? this.project!.scene_items[sel.index] : null
    if (sel.kind === 'light') mode = 'translate'
    if (sel.kind === 'marker' && mode === 'scale') mode = 'translate'
    if (it && mode === 'scale' && isGlass(it) && !isCustomNative(it)) mode = 'translate'
    this.gizmo.setMode(mode)
    const snap = !!this.opts.snap
    this.gizmo.setTranslationSnap(snap ? this.opts.step ?? 0.5 : null)
    this.gizmo.setRotationSnap(snap ? Math.PI / 12 : null)
    this.gizmo.setScaleSnap(snap ? 0.1 : null)
    this.gizmo.setSpace(mode === 'rotate' && sel.kind === 'item' && !this.many ? 'local' : 'world')
    const yawOnly = (sel.kind === 'marker' || this.many) && mode === 'rotate'
    this.gizmo.showX = !yawOnly
    this.gizmo.showZ = !yawOnly
    this.gizmo.showY = true
    if (this.gizmo.object !== t) this.gizmo.attach(t)
  }

  private emitTransform(done: boolean) {
    const sel = this.opts.selection
    const o = this.gizmo.object
    if (!sel || !o) return
    if (this.many && o === this.pivot && this.pivotStart) {
      // Move, turn (about the vertical) and scale every selected object about the shared handle.
      const st = this.pivotStart
      const yaw = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ').y
      const sc = [o.scale.x, o.scale.y, o.scale.z].reduce((b, v) => (Math.abs(v - 1) > Math.abs(b - 1) ? v : b), 1)
      o.scale.setScalar(sc)
      const up = new THREE.Vector3(0, 1, 0)
      const updates = st.items.map((m) => {
        const rel = new THREE.Vector3(...m.pos).sub(st.center).applyAxisAngle(up, yaw).multiplyScalar(sc)
        const p = rel.add(o.position)
        return { index: m.index, position: [+p.x.toFixed(4), +p.y.toFixed(4), +p.z.toFixed(4)] as Vec3, rotation: [m.rot[0], +(m.rot[1] + yaw * DEG).toFixed(3), m.rot[2]] as Vec3, scale: +(m.scale * sc).toFixed(5) }
      })
      this.events.onTransformMany?.(updates, done)
      this.updateSelectionBox()
      return
    }
    const position = o.position.toArray() as Vec3
    if (sel.kind === 'item') {
      const it = this.project!.scene_items[sel.index]
      const e = new THREE.Euler().setFromQuaternion(o.quaternion, 'YXZ')
      const prev = it.scale
      const s = [o.scale.x, o.scale.y, o.scale.z]
      const scale = s.reduce((best, v) => (Math.abs(v - prev) > Math.abs(best - prev) ? v : best), prev)
      o.scale.setScalar(scale)
      this.events.onTransform('item', sel.index, { position, rotation: [e.x * DEG, e.y * DEG, e.z * DEG], scale }, done)
    } else if (sel.kind === 'marker') {
      this.events.onTransform('marker', sel.index, { position, yaw: -o.rotation.y * DEG }, done)
    } else {
      this.events.onTransform('light', sel.index, { position }, done)
    }
    this.updateSelectionBox()
  }

  private updateSelectionBox() {
    const sel = this.opts.selection
    if (sel?.kind !== 'item') { this.box.visible = false; return }
    if (this.many) {
      const b = this.manyBox()
      this.box.box.copy(b)
      this.box.visible = !b.isEmpty()
      return
    }
    const t = this.target()
    if (!t) { this.box.visible = false; return }
    this.box.box.setFromObject(t)
    this.box.visible = !this.box.box.isEmpty()
  }

  // ---------------- camera ----------------

  private frame(obj: THREE.Object3D | THREE.Box3) {
    const box = obj instanceof THREE.Box3 ? obj : new THREE.Box3().setFromObject(obj)
    const size = this.view.frame(box)
    if (!size) return
    const span = Math.max(20, Math.ceil(size / 10) * 10)
    const shown = this.grid.visible
    this.scene.remove(this.grid)
    this.grid = new THREE.GridHelper(span * 2, 40, 0x6b2a5a, 0x2b1c2b)
    this.grid.visible = shown
    // At the map's lowest ground, a hair under it, so floors hide it instead of flickering with it; never up at
    // the bottom of a wall or balcony that was zoomed to, where it would cut through the buildings.
    const all = new THREE.Box3().setFromObject(this.mapRoot).union(new THREE.Box3().setFromObject(this.batch.root))
    const floor = all.isEmpty() ? box.min.y : Math.min(all.min.y, box.min.y)
    this.grid.position.y = floor - Math.max(0.05, size * 0.002)
    this.floorY = floor
    this.scene.add(this.grid)
    this.requestRender()
  }

  focusSelection() {
    if (this.many) { this.frame(this.manyBox()); return }
    const t = this.target()
    if (t) this.frame(t)
    else if (this.project?.scene_items[0]) {
      const n = this.items.get(this.project.scene_items[0].uid)
      if (n) this.frame(n.group)
    }
  }

  resetView() { this.framed = false; this.focusSelection() }

  /** Fit the whole map in view. */
  frameAll() { this.frame(this.mapRoot) }

  /** The guide grid on or off. */
  showGrid(on: boolean) { this.grid.visible = on; this.requestRender() }
  get gridShown() { return this.grid.visible }

  /** Showreel (the home page): no grid or handles, the camera circles the map at `degPerSec`; 0 stops. */
  flythrough(degPerSec: number) {
    this.view.flythrough(degPerSec)
    for (const o of [this.grid, this.markerRoot, this.lightRoot, this.box]) o.visible = !degPerSec
    this.requestRender()
  }
  private tourStep(): boolean {
    if (!this.view.tourStep()) return false
    this.grid.visible = false
    return true
  }

  /** Camera buttons: circle the target by `deg` degrees (not in plan view). */
  orbitBy(deg: number) { this.view.orbitBy(deg) }

  /** Camera buttons: move toward (factor < 1) or away from the target. */
  zoomBy(factor: number) { this.view.zoomBy(factor) }

  /** Looks at `at` from where the camera is, `distance` away (the Check tab's Show buttons). */
  lookAt(at: Vec3, distance: number) { this.view.lookAt(at, distance) }

  /** Where the camera is and what it looks at (saved views). */
  cameraView(): CameraView { return this.view.view() }

  /** Back to a saved view; the plan view must already match (the editor sets it first). */
  setCameraView(v: CameraView) { if (v.plan === this.view.plan) this.view.setView(v) }

  /** The way the camera looks (for the arrow keys: ahead is away from it). */
  lookDirection(): Vec3 { return this.camera.getWorldDirection(new THREE.Vector3()).toArray() as Vec3 }

  /** Point at the camera target (used to place things "in front of you"). */
  center(): Vec3 { return this.orbit.target.toArray() as Vec3 }

  /** Square area the minimap covers, in editor units: the map's footprint plus `padUnits` on every side. */
  minimapRect(padUnits: number): MinimapRect | null {
    const box = new THREE.Box3().setFromObject(this.mapRoot, true)
    if (box.isEmpty()) return null
    const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + padUnits
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2
    const r = (v: number) => +v.toFixed(3)
    return [r(cx - half), r(cz - half), r(cx + half), r(cz + half)]
  }

  /**
   * Everything drawn over the map for the person editing it, which no picture of the map should show: the grid,
   * markers (with any car from the player's game), lights' circles, the selection, what a tool is measuring or about
   * to put down, and the health checks' tiles and lines.
   */
  drawings(): THREE.Object3D[] {
    const onItems = [...this.items.values()].flatMap((n) => (n.overlay ? [n.overlay] : []))
    return [this.grid, this.markerRoot, this.lightRoot, this.box, this.gizmo.getHelper(), ...this.helpers, ...(this.ghost ? [this.ghost] : []), ...(this.overlay ? [this.overlay] : []), ...onItems]
  }

  /** Straight-down picture of `rect` for the minimap (viewer/capture.ts). */
  captureTopDown(o: { size: number; rect: MinimapRect; mirror?: boolean }): Promise<Blob | null> {
    return captureTopDown(this, this.drawings(), o)
  }

  /**
   * The view as the camera sees it, for the map's thumbnail, its loading picture and a share's preview, without the
   * editor's own drawings.
   */
  capture(width = 640, height = 360): Promise<Blob | null> {
    return captureView({ ...this.captureHost(), camera: this.view.perspective() }, this.drawings(), width, height)
  }

  /**
   * Whether an object on screen now is drawn from the player's game or the data pack: what a picture of the view
   * would show, even while a swapped object's old model is still drawn until its new one loads.
   */
  drawsGameData(): boolean {
    for (const n of this.items.values()) if (n.mesh?.userData.game && n.group.visible) return true
    return false
  }

  private captureHost() { return { renderer: this.renderer, scene: this.scene, root: this.mapRoot, camera: this.camera, requestRender: () => this.requestRender() } }

  /** Things drawn over the map for a tool (the measured line): left out of the thumbnail and the minimap, as the
   *  placement ghost is (it may be an object from the game). */
  private helpers: THREE.Object3D[] = []
  addHelper(o: THREE.Object3D) { this.helpers.push(o); this.scene.add(o); this.requestRender() }
  removeHelper(o: THREE.Object3D) { this.helpers = this.helpers.filter((h) => h !== o); this.scene.remove(o); this.requestRender() }

  /** The map's objects (capture.ts). */
  get root(): THREE.Object3D { return this.mapRoot }
}

function applyTransform(g: THREE.Object3D, it: SceneItem) {
  g.position.set(...it.position)
  g.rotation.set(it.rotation[0] * RAD, it.rotation[1] * RAD, it.rotation[2] * RAD, 'YXZ')
  g.scale.setScalar(it.scale || 1)
}

function buildGeometry(m: ObjModel): GeoInfo {
  const tris = m.faces.length / 3
  const order = Array.from({ length: tris }, (_, i) => i).sort((a, b) => m.faceMat[a] - m.faceMat[b] || a - b)
  const index = new Uint32Array(tris * 3)
  const faceOrder = new Uint32Array(tris)
  const g = new THREE.BufferGeometry()
  let start = 0
  order.forEach((f, i) => {
    index.set(m.faces.subarray(f * 3, f * 3 + 3), i * 3)
    faceOrder[i] = f
    const next = order[i + 1]
    if (next === undefined || m.faceMat[next] !== m.faceMat[f]) {
      g.addGroup(start * 3, (i + 1 - start) * 3, m.faceMat[f])
      start = i + 1
    }
  })
  g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2))
  g.setIndex(new THREE.BufferAttribute(index, 1))
  setNormals(g, m)
  g.computeBoundingSphere()
  return { geometry: g, faceOrder, mats: m.mats }
}

function markerObject(type: string): THREE.Group {
  const color = markerColor(type)
  const g = new THREE.Group()
  const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 })
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.7, 12, 1, true), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide }))
  body.position.y = 0.85
  const base = new THREE.Mesh(new THREE.RingGeometry(0.25, 0.42, 24), mat)
  base.rotation.x = -Math.PI / 2
  base.position.y = 0.02
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 10), mat)
  arrow.rotation.x = -Math.PI / 2
  arrow.position.set(0, 0.25, -0.65) // yaw 0 faces -Z, like the desktop viewer
  g.add(body, base, arrow)
  g.renderOrder = 10
  return g
}

function lightObject(): THREE.Group {
  const g = new THREE.Group()
  // Seen (and clicked) through walls, as the spawns' markers are.
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.4, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd9a6, depthTest: false, transparent: true, opacity: 0.95 }))
  bulb.renderOrder = 10
  const pts: THREE.Vector3[] = []
  for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))) }
  const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd9a6, transparent: true, opacity: 0.8 }))
  ring.raycast = () => {}
  g.add(bulb, ring)
  return g
}
