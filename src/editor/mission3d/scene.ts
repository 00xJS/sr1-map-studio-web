// The mission creator's 3D view without React: the city, everything the mission places as it looks in the game (people,
// cars, weapons, the turning markers over them), the numbers that say which step it is, and the mouse.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { carObject } from '../../lib/vehicles/render'
import { loadCar } from '../../lib/vehicles/client'
import { dropOwn, loadIcon, loadItem, loadMarker, loadOwnMarker, loadPerson, ownIcon, pose, type Motion } from '../../lib/mission/look'
import { canPut, groundOf, tight, type Ground } from '../../lib/mission/floors'
import { bodyOf, PIN_COLOR, sameTarget, type Pin, type Target } from '../../lib/mission/pins'
import type { Room, RoomAsk } from '../../lib/mission/room'
import type { CityMap } from '../../lib/gameObjects/worker'
import { City3D, viewX } from './city3d'

export interface SceneEvents {
  onPlace(x: number, z: number, y: number | null, yaw: number): void
  /** What the mouse is over while something is being placed. */
  onAim(g: Ground): void
  /** Whether there is room at a place, from the city's own geometry; null when that can't be read. */
  onRoom(a: RoomAsk): Promise<Room | null>
  onSelect(t: Target | null): void
  onMove(t: Target, x: number, z: number, y: number | null, done: boolean): void
  onTurn(t: Target, yaw: number, done: boolean): void
  onCity(state: 'loading' | 'done' | 'closed'): void
}

const COLOR = PIN_COLOR
/** Names show over things this close to the camera (m), and over what's selected. */
const NAMED = 75
/** How far over the ground each thing's floating marker sits (m): a person's head, a car's roof, an item. */
const OVER: Record<string, number> = { person: 1.95, vehicle: 1.7, item: 0.5 }
/** Length of the turning handle (m). */
const REACH: Record<string, number> = { person: 2.2, vehicle: 4, item: 1.5 }
const EYE = 1.7
/** How long the mouse rests (ms) before the room there is looked at. */
const REST = 120

export interface Place { x: number; z: number; y?: number | null }

interface Entity { pin: Pin; root: THREE.Group; body: THREE.Group; label: THREE.Sprite; name: THREE.Sprite | null; live: boolean; key: string; spin: { o: THREE.Object3D; m: Motion }[]; handle: THREE.Object3D | null }

export class MissionScene {
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.3, 9000)
  readonly orbit: OrbitControls
  readonly city: City3D
  /** Whether the names of near things show. */
  names = true
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private things = new Map<string, Entity>()
  private route: THREE.Line | null = null
  private raf = 0
  private keys = new Set<string>()
  private last = performance.now()
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; t: number } | null = null
  private drag: { kind: 'move' | 'turn' | 'click'; pin: Pin | null; x: number; y: number; moved: boolean } | null = null
  private off: (() => void)[] = []
  private focused = 0
  private skip = false
  private stirred = 0
  /** What is being placed, following the mouse: how it will look, with a ring that says whether it can go there. */
  private ghost: { e: Entity; ring: THREE.Mesh; key: string } | null = null
  private ghostYaw = 0
  private mouse: { clientX: number; clientY: number } | null = null
  private ground: Ground = 'none'
  /** The room at the place the mouse rests on: `found` once it's known. */
  private room: { x: number; z: number; yaw: number; since: number; asked: boolean; found: Room | null } | null = null

  constructor(private canvas: HTMLCanvasElement, map: CityMap, private on: SceneEvents) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    this.scene.background = new THREE.Color(0x9fbdd6)
    this.scene.fog = new THREE.Fog(0x9fbdd6, 1500, 6500)
    this.scene.add(new THREE.HemisphereLight(0xe6f0ff, 0x6d6253, 2.1))
    const sun = new THREE.DirectionalLight(0xfff1d6, 2.2)
    sun.position.set(0.5, 1, 0.35)
    this.scene.add(sun)
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x2c5f80 }))
    sea.position.y = -5.8
    this.scene.add(sea)
    this.city = new City3D(map, on.onCity)
    this.scene.add(this.city.group)
    this.camera.position.set(0, 1800, 1900)
    this.orbit = new OrbitControls(this.camera, canvas)
    this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.18
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02
    this.orbit.minDistance = 2; this.orbit.maxDistance = 4500
    this.orbit.zoomToCursor = true
    this.orbit.screenSpacePanning = false
    const listen = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, type: K, fn: (e: HTMLElementEventMap[K]) => void, capture = false) => { el.addEventListener(type, fn as EventListener, capture); this.off.push(() => el.removeEventListener(type, fn as EventListener, capture)) }
    listen(canvas, 'pointerdown', (e) => this.down(e), true)
    listen(canvas, 'pointermove', (e) => this.move(e))
    listen(canvas, 'pointerup', (e) => this.up(e))
    listen(canvas, 'pointercancel', () => { this.drag = null; this.orbit.enabled = true })
    listen(canvas, 'keydown', (e) => { if (/^(Key[WASDQE]|Arrow\w+)$/.test(e.code)) { this.keys.add(e.code); e.preventDefault() } })
    listen(window, 'keydown', (e) => {
      if (!this.ghost || e.code !== 'KeyR' || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest?.('input, textarea, select')) return
      this.ghostYaw += (e.shiftKey ? -1 : 1) * (Math.PI / 12)
      this.stirred = performance.now()
    })
    listen(canvas, 'pointerleave', () => { this.mouse = null })
    listen(window, 'keyup', (e) => this.keys.delete(e.code))
    listen(canvas, 'blur', () => this.keys.clear())
    this.orbit.addEventListener('start', () => { this.fly = null })
    this.orbit.addEventListener('change', () => { this.stirred = performance.now() })
    const tick = () => { this.raf = requestAnimationFrame(tick); this.frame() }
    tick()
  }

  // ---------------- what's in it ----------------

  set(pins: Pin[], selected: Target | null, path: Place[] | null) {
    const seen = new Set<string>()
    for (const pin of pins) {
      const id = JSON.stringify(pin.target), look = JSON.stringify([pin.kind, pin.model, pin.marker, pin.icon, pin.label, pin.radius, pin.name, pin.own])
      seen.add(id)
      let e = this.things.get(id)
      if (e && e.key !== look) { this.remove(id); e = undefined }
      if (!e) { e = this.make(pin, look); this.things.set(id, e) }
      e.pin = pin
      const y = pin.spot.y ?? this.city.heightAt(pin.spot.x, pin.spot.z)
      e.root.position.set(viewX(pin.spot.x), y, pin.spot.z)
      // The game looks along (sin, cos) of a heading; bodies here face -Z.
      e.body.rotation.y = Math.PI - pin.spot.yaw
      const on = sameTarget(pin.target, selected)
      if (e.handle) e.handle.visible = on
      e.label.renderOrder = on ? 12 : 11
      e.label.userData.on = on
    }
    for (const id of [...this.things.keys()]) if (!seen.has(id)) this.remove(id)
    if (!path) return
    if (this.route) { this.scene.remove(this.route); this.route.geometry.dispose(); this.route = null }
    if (path.length > 1) {
      const pts = path.map((p) => new THREE.Vector3(viewX(p.x), (p.y ?? this.city.heightAt(p.x, p.z)) + 1.2, p.z))
      const g = new THREE.BufferGeometry().setFromPoints(pts)
      this.route = new THREE.Line(g, new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 3, gapSize: 2.2, depthTest: false, transparent: true, opacity: 0.8 }))
      this.route.computeLineDistances()
      this.route.renderOrder = 10
      this.scene.add(this.route)
    }
  }

  /** What the next click puts down (its spot doesn't matter), or null when nothing is being placed. */
  place(pin: Pin | null) {
    const key = pin ? JSON.stringify([pin.kind, pin.model, pin.marker, pin.radius, pin.own]) : ''
    if ((this.ghost?.key ?? '') === key) return
    if (this.ghost) { this.drop3D(this.ghost.e); this.scene.remove(this.ghost.ring); this.ghost.ring.geometry.dispose(); (this.ghost.ring.material as THREE.Material).dispose(); this.ghost = null }
    this.ground = 'none'; this.room = null
    if (!pin) return
    const e = this.make({ ...pin, icon: undefined, name: undefined, label: '' }, key)
    e.label.visible = false
    e.handle?.getObjectByName('knob')?.scale.setScalar(0.08)
    const r = pin.radius ?? (pin.model?.kind === 'vehicle' ? 2.8 : 0.8)
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + Math.max(0.15, r * 0.12), 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x5dd39e, transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide }))
    ring.renderOrder = 10
    e.root.visible = ring.visible = false
    this.scene.add(ring)
    this.ghost = { e, ring, key }
  }
  private get placing() { return !!this.ghost }
  private aim() {
    const g = this.ghost
    if (!g) return
    const h = this.mouse && !this.drag?.moved ? this.city.hit(this.ray(this.mouse)) : null, floor = groundOf(h), on = floor === 'ok' ? this.roomUnder(g.e.pin, h!.x, h!.y!, h!.z) : floor
    if (this.mouse && on !== this.ground) { this.ground = on; this.on.onAim(on) }
    g.e.root.visible = g.ring.visible = !!h
    if (!h) return
    g.e.root.position.copy(h.point); g.ring.position.copy(h.point); g.ring.position.y += 0.06
    g.e.body.visible = canPut(on)
    g.e.body.rotation.y = Math.PI - this.ghostYaw;
    (g.ring.material as THREE.MeshBasicMaterial).color.set(tight(on) ? 0xffb020 : canPut(on) ? 0x5dd39e : 0xff4d4d)
  }
  /** What is known about the room under the mouse: it's looked up once the mouse rests there. */
  private roomUnder(pin: Pin, x: number, y: number, z: number): Ground {
    const now = performance.now(), yaw = this.ghostYaw
    let r = this.room
    if (!r || Math.hypot(r.x - x, r.z - z) > 0.1 || r.yaw !== yaw) r = this.room = { x, z, yaw, since: now, asked: false, found: null }
    if (!r.asked && now - r.since > REST) {
      const asked = r
      asked.asked = true
      void this.on.onRoom({ x, y, z, yaw, body: bodyOf(pin) }).then((found) => { asked.found = found; this.stirred = performance.now() })
    }
    return r.found ?? 'ok'
  }

  /** Builds everything again: the game files have just been opened. */
  refresh() {
    if (this.ghost) { const pin = this.ghost.e.pin; this.place(null); this.place(pin) }
    const pins = [...this.things.values()].map((e) => e.pin), on = [...this.things.values()].find((e) => e.label.userData.on)?.pin.target ?? null
    for (const id of [...this.things.keys()]) this.remove(id)
    this.set(pins, on, null)
  }

  private make(pin: Pin, key: string): Entity {
    const root = new THREE.Group(), body = new THREE.Group(), color = COLOR[pin.kind], kind = pin.model?.kind ?? ''
    root.add(body)
    const label = this.label(pin.label, color, null)
    root.add(label)
    const name = pin.name ? this.tag(pin.name, color) : null
    if (name) root.add(name)
    const e: Entity = { pin, root, body, label, name, live: true, key, spin: [], handle: null }
    const alive = () => e.live
    // A plain shape until the real one is read, or for good when it can't be.
    const stand = new THREE.Mesh(
      kind === 'person' ? new THREE.CapsuleGeometry(0.3, 1.2, 4, 10).translate(0, 0.9, 0) : kind === 'vehicle' ? new THREE.BoxGeometry(1.9, 1.3, 4.6).translate(0, 0.75, 0) : new THREE.SphereGeometry(0.2).translate(0, 0.25, 0),
      new THREE.MeshLambertMaterial({ color, transparent: true, opacity: 0.8 }))
    if (pin.model) body.add(stand)
    const swap = (o: THREE.Object3D | null) => { if (o && alive()) { body.remove(stand); body.add(o) } }
    if (pin.model?.kind === 'person') {
      const { id, holds } = pin.model
      void loadPerson(id).then(async (m) => {
        swap(m && m.clone())
        const gun = m && holds ? await loadItem(holds) : null
        if (!gun || !m || !alive()) return
        // In the right hand, pointing where they look (a weapon's own model points along the game's +Z).
        const g = gun.clone(), [x, y, z] = m.userData.hand as [number, number, number]
        g.rotation.y = Math.PI
        g.position.set(x, y + 0.02, z - 0.1)
        body.add(g)
      })
    }
    if (pin.model?.kind === 'vehicle') void car(pin.model.id).then((g) => { const c = g && g.clone(); if (c) c.scale.z = -1; swap(c) })
    if (pin.model?.kind === 'item') void loadItem(pin.model.id).then((m) => { const c = m && m.clone(); if (c) { c.position.y = 0.35; c.scale.setScalar(1.5) } swap(c) })
    if (pin.marker) void (pin.own ? loadOwnMarker(pin.marker, pin.own) : loadMarker(pin.marker)).then((mk) => {
      if (!mk) return
      if (!alive()) { if (pin.own) for (const p of mk.parts) dropOwn(p.mesh); return }
      const over = pin.model ? OVER[kind] : 0
      for (const p of mk.parts) {
        const holder = new THREE.Group(), o = p.mesh.clone()
        holder.position.y = over
        holder.add(o)
        root.add(holder)
        e.spin.push({ o, m: p.motion })
      }
    })
    if (pin.icon) void (pin.own ? Promise.resolve(ownIcon(pin.own)) : loadIcon(pin.icon)).then((c) => { if (c && alive()) { const next = this.label(pin.label, color, c); root.remove(e.label); this.free(e.label); next.userData.on = e.label.userData.on; e.label = next; root.add(next) } })
    if (pin.radius) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(Math.max(0.1, pin.radius - 0.15), pin.radius, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false }))
      ring.position.y = 0.12
      root.add(ring)
    }
    if (pin.turns) {
      const r = REACH[kind] ?? 2.2, h = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true })
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, r).rotateX(Math.PI / 2).translate(0, 0.3, -r / 2), mat), knob = new THREE.Mesh(new THREE.SphereGeometry(1), mat)
      knob.position.set(0, 0.3, -r)
      bar.renderOrder = knob.renderOrder = 9
      knob.name = 'knob'
      h.add(bar, knob)
      body.add(h)
      e.handle = h
    }
    // Something to click even where there's only a column of light.
    const box = new THREE.Mesh(new THREE.CylinderGeometry(kind === 'vehicle' ? 2.2 : 0.7, kind === 'vehicle' ? 2.2 : 0.7, 2.2).translate(0, 1.1, 0), new THREE.MeshBasicMaterial({ visible: false }))
    box.name = 'grab'
    root.add(box)
    this.scene.add(root)
    return e
  }

  /** The step's number in its colour, with the icon the game shows on its map beside it. Always the same size, always on top. */
  private label(text: string, color: string, icon: HTMLCanvasElement | null): THREE.Sprite {
    const c = document.createElement('canvas'), w = icon ? 128 : 64
    c.width = w; c.height = 64
    const g = c.getContext('2d')
    if (g) {
      g.fillStyle = 'rgba(12,12,16,0.82)'; g.strokeStyle = color; g.lineWidth = 5
      g.beginPath(); g.roundRect(4, 4, w - 8, 56, 26); g.fill(); g.stroke()
      g.fillStyle = '#fff'; g.font = '700 34px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
      g.fillText(text, 32, 34)
      if (icon) { const k = 44 / Math.max(icon.width, icon.height); g.drawImage(icon, 88 - (icon.width * k) / 2, 32 - (icon.height * k) / 2, icon.width * k, icon.height * k) }
    }
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false, transparent: true }))
    s.userData.wide = w / 64
    s.center.set(0.5, 0)
    s.renderOrder = 11
    return s
  }

  /** A name on one line, drawn over everything like the number under it. */
  private tag(text: string, color: string): THREE.Sprite {
    const c = document.createElement('canvas'), g = c.getContext('2d'), font = '600 26px system-ui, sans-serif'
    let w = 128
    if (g) { g.font = font; w = Math.ceil(g.measureText(text).width) + 24 }
    c.width = w; c.height = 40
    if (g) { g.font = font; g.fillStyle = 'rgba(12,12,16,0.72)'; g.beginPath(); g.roundRect(0, 0, w, 40, 10); g.fill(); g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, 21) }
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, sizeAttenuation: false, transparent: true }))
    s.userData.wide = w / 40
    s.renderOrder = 11
    s.visible = false
    return s
  }

  private free(o: THREE.Object3D) { if (o instanceof THREE.Sprite) { o.material.map?.dispose(); o.material.dispose() } }
  private remove(id: string) {
    const e = this.things.get(id)
    if (!e) return
    this.things.delete(id)
    this.drop3D(e)
  }
  private drop3D(e: Entity) {
    e.live = false
    this.scene.remove(e.root)
    // The models are shared between everyone who wears them: only the labels are this one's own.
    this.free(e.label)
    if (e.name) this.free(e.name)
    // A marker of the mission's own is nobody else's either.
    if (e.pin.own) for (const s of e.spin) dropOwn(s.o)
  }

  // ---------------- the mouse ----------------

  private ray(e: { clientX: number; clientY: number }): THREE.Raycaster {
    const b = this.canvas.getBoundingClientRect(), r = new THREE.Raycaster()
    r.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1), this.camera)
    return r
  }
  private pick(r: THREE.Raycaster): { pin: Pin; turn: boolean } | null {
    let best: { pin: Pin; turn: boolean; d: number } | null = null
    for (const e of this.things.values()) {
      if (e.handle?.visible) { const h = r.intersectObject(e.handle.getObjectByName('knob')!, false)[0]; if (h) return { pin: e.pin, turn: true } }
      const h = r.intersectObjects([e.label, e.root.getObjectByName('grab')!], false)[0]
      // A label counts as in front of everything: that's how it's drawn.
      if (h) { const d = h.object === e.label ? h.distance * 1e-3 : h.distance; if (!best || d < best.d) best = { pin: e.pin, turn: false, d } }
    }
    if (best && best.d > 1) { const wall = this.city.hit(r); if (wall && wall.point.distanceTo(this.camera.position) < best.d - 3) return null }
    return best
  }

  private down(e: PointerEvent) {
    this.canvas.focus({ preventScroll: true })
    if (e.button !== 0) { this.drag = null; return }
    const at = this.placing ? null : this.pick(this.ray(e))
    this.drag = { kind: at ? (at.turn ? 'turn' : 'move') : 'click', pin: at?.pin ?? null, x: e.clientX, y: e.clientY, moved: false }
    if (at) { this.orbit.enabled = false; this.canvas.setPointerCapture(e.pointerId); this.on.onSelect(at.pin.target) }
  }
  private move(e: PointerEvent) {
    const d = this.drag
    this.mouse = { clientX: e.clientX, clientY: e.clientY }
    if (this.placing) this.stirred = performance.now()
    if (!d) { this.canvas.style.cursor = this.placing ? 'crosshair' : e.buttons ? 'grabbing' : ''; return }
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return
    d.moved = true
    this.drop(e, false)
  }
  private up(e: PointerEvent) {
    const d = this.drag
    if (d?.moved) this.drop(e, true)
    else if (d?.kind === 'click') {
      if (this.placing) { const h = this.city.hit(this.ray(e)), g = groundOf(h); if (h && canPut(g)) this.on.onPlace(h.x, h.z, h.y, this.ghostYaw); else { this.ground = g; this.on.onAim(g) } } else this.on.onSelect(null)
    }
    this.drag = null
    this.orbit.enabled = true
  }
  private drop(e: PointerEvent, done: boolean) {
    const d = this.drag
    if (!d?.pin || d.kind === 'click') return
    const h = this.city.hit(this.ray(e))
    if (!h) return
    if (d.kind === 'move') this.on.onMove(d.pin.target, h.x, h.z, h.y, done)
    else {
      const s = this.things.get(JSON.stringify(d.pin.target))?.pin.spot ?? d.pin.spot
      // On the flat at the thing's own height, so turning by a wall doesn't jump about.
      const p = new THREE.Vector3(), r = this.ray(e)
      if (!r.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -((s.y ?? h.point.y) + 0.3)), p)) return
      this.on.onTurn(d.pin.target, Math.atan2(viewX(p.x) - s.x, p.z - s.z), done)
    }
  }

  // ---------------- the camera ----------------

  private go(to: THREE.Vector3, target: THREE.Vector3) { this.fly = { from: this.camera.position.clone(), to, tf: this.orbit.target.clone(), tt: target, t: 0 } }
  /** Looks at a place from `back` metres away, from the side the camera is on already. */
  lookAt(x: number, z: number, back: number, y = this.city.heightAt(x, z)) {
    const t = new THREE.Vector3(viewX(x), y + 1, z), away = this.camera.position.clone().sub(this.orbit.target)
    away.y = 0
    if (away.lengthSq() < 1) away.set(0, 0, 1)
    away.normalize().multiplyScalar(back * 0.8)
    this.go(t.clone().add(away).setY(t.y + back * 0.6), t)
  }
  fit(places: { x: number; z: number }[]) {
    if (!places.length) { this.go(new THREE.Vector3(0, 2100, 2300), new THREE.Vector3(0, 0, 100)); return }
    const xs = places.map((p) => p.x), zs = places.map((p) => p.z), x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2
    this.lookAt(x, z, Math.max(35, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) * 1.25))
  }
  /** Through the eyes of someone standing at a place. */
  stand(x: number, y: number, z: number, yaw: number) {
    const eye = new THREE.Vector3(viewX(x), y + EYE, z)
    this.go(eye, eye.clone().add(new THREE.Vector3(-Math.sin(yaw) * 4, -0.15, Math.cos(yaw) * 4)))
  }

  private frame() {
    if (document.hidden) return
    const now = performance.now()
    // Only the markers turning: every other frame is plenty.
    this.skip = !this.skip && !this.fly && !this.drag && !this.keys.size && now - this.stirred > 700
    if (this.skip) return
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight
    if (!w || !h) return
    const size = this.renderer.getSize(new THREE.Vector2())
    if (size.x !== w || size.y !== h) { this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix() }
    if (this.fly) {
      const f = this.fly
      f.t = Math.min(1, f.t + dt / 1.1)
      const k = f.t * f.t * (3 - 2 * f.t)
      this.camera.position.lerpVectors(f.from, f.to, k)
      this.orbit.target.lerpVectors(f.tf, f.tt, k)
      if (f.t >= 1) this.fly = null
    } else if (this.keys.size) {
      const k = (c: string, a: string) => (this.keys.has(c) || this.keys.has(a) ? 1 : 0)
      const ahead = this.orbit.target.clone().sub(this.camera.position).setY(0).normalize(), side = new THREE.Vector3(-ahead.z, 0, ahead.x)
      const speed = Math.max(8, this.camera.position.distanceTo(this.orbit.target) * 1.1) * dt
      const by = ahead.multiplyScalar((k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown')) * speed).add(side.multiplyScalar((k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft')) * speed))
      by.y = ((this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0)) * speed
      this.camera.position.add(by); this.orbit.target.add(by)
    }
    this.orbit.update()
    this.aim()
    const t = now / 1000
    if (this.ghost) for (const s of this.ghost.e.spin) pose(s.o, s.m, t)
    for (const e of this.things.values()) {
      for (const s of e.spin) pose(s.o, s.m, t)
      // The handle's knob keeps its size on screen, so it can be caught from any distance.
      const knob = e.handle?.visible && e.handle.getObjectByName('knob')
      if (knob) knob.scale.setScalar(Math.max(0.05, this.camera.position.distanceTo(e.root.position) * 0.012))
      const k = (e.label.userData.on ? 0.05 : 0.036)
      e.label.scale.set(k * e.label.userData.wide, k, 1)
      e.label.position.y = (e.pin.model ? OVER[e.pin.model.kind] + (e.pin.model.kind === 'vehicle' ? 1.5 : 0.5) : 3)
      if (e.name) {
        const h = 0.021
        e.name.visible = this.names && (e.label.userData.on || this.camera.position.distanceTo(e.root.position) < NAMED)
        e.name.scale.set(h * e.name.userData.wide, h, 1)
        e.name.position.y = e.label.position.y
        // Just over the number, whose size on screen is k.
        e.name.center.set(0.5, -(k / h) - 0.12)
      }
    }
    if (now - this.focused > 250) { this.focused = now; this.city.focus(viewX(this.orbit.target.x), this.orbit.target.z, this.camera.position.distanceTo(this.orbit.target), this.camera.position) }
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    for (const f of this.off) f()
    this.place(null)
    for (const id of [...this.things.keys()]) this.remove(id)
    this.city.dispose()
    this.orbit.dispose()
    this.renderer.dispose()
  }
}

const cars = new Map<string, Promise<THREE.Group | null>>()
function car(id: string): Promise<THREE.Group | null> {
  let p = cars.get(id)
  if (!p) { p = loadCar(id).then((r) => (r ? carObject(r) : null)).catch(() => null); cars.set(id, p); void p.then((g) => { if (!g) cars.delete(id) }) }
  return p
}
