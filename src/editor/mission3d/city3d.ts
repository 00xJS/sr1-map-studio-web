// Stilwater in 3D for the mission creator. All of it at once from the stored city map (its heights with the picture
// from above laid over them), and round the camera the real thing: the game's own streets and buildings with their
// textures, a 128 m square at a time, cut from the player's game files by the game-objects worker.
//
// Space: metres, the game's Y and Z, and X the other way round (the game's world is a mirror image of three.js's).
import * as THREE from 'three'
import { MAP, chunksIn, type Rect } from '../../lib/city/city'
import { picture } from '../../lib/city/picture'
import { connectCity, NeedGameFolder, workerCityTile } from '../../lib/gameObjects/client'
import type { ObjectMesh } from '../../lib/gameObjects/extract'
import { INVISIBLE_TEXTURE } from '../../lib/gameObjects/textures'
import type { CityMap, CityTile, ObjectTexture } from '../../lib/gameObjects/worker'

/** Side of a square, in map pixels and metres. */
const PX = 64, SIDE = PX * MAP.cell
const N = Math.ceil(MAP.size / PX)
/** Pixels between two points of the far model. */
const STEP = 2
/** Metres round the focus that get the real thing, and how many squares are kept once read. */
const NEAR = 230, KEEP = 26
/** Above this height (m over the focus) nobody sees the difference, so nothing is read. */
const TOO_HIGH = 900
const TEX = 256
const NOTHING = -32768, SEA_BED = -9

/** Grime, markings, grass tufts and the like are left out of squares farther off than this (m). */
const DETAIL = 170
const PLAIN = new THREE.MeshLambertMaterial({ color: 0x8a8790, side: THREE.DoubleSide })
const UNDER = new THREE.MeshBasicMaterial({ color: 0x4c4a46, side: THREE.DoubleSide })

export const viewX = (gameX: number) => -gameX

interface Tile { i: number; j: number; far: THREE.Mesh | null; near: THREE.Group | null; state: 'none' | 'loading' | 'ready' | 'empty' | 'failed'; used: number }

/** Pictures shared by every square that uses them. Ones no square shows any more stay a while: the next may want them. */
class Textures {
  private all = new Map<string, { t: THREE.Texture; mat: THREE.MeshLambertMaterial; uses: number }>()
  names() { return [...this.all.keys()] }
  add(name: string, img: ObjectTexture) {
    if (!this.all.has(name)) {
      const t = new THREE.DataTexture(new Uint8Array(img.rgba), img.width, img.height, THREE.RGBAFormat)
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.colorSpace = THREE.SRGBColorSpace
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4
      t.needsUpdate = true
      // One material per picture for the whole city: far fewer changes between draws.
      this.all.set(name, { t, mat: new THREE.MeshLambertMaterial({ map: t, side: THREE.DoubleSide, alphaTest: img.alpha ? 0.4 : 0 }), uses: 0 })
    }
  }
  take(name: string) { const e = this.all.get(name); if (e) e.uses++; return e }
  drop(names: Iterable<string>, max = 1500) {
    for (const n of names) { const e = this.all.get(n); if (e) e.uses-- }
    for (const [n, e] of this.all) { if (this.all.size <= max) break; if (!e.uses) { e.t.dispose(); e.mat.dispose(); this.all.delete(n) } }
  }
  dispose() { for (const e of this.all.values()) { e.t.dispose(); e.mat.dispose() } this.all.clear() }
}

export class City3D {
  readonly group = new THREE.Group()
  private tiles: Tile[] = []
  private farMat: THREE.MeshLambertMaterial
  private textures = new Textures()
  private busy = false
  private gone = false
  private clock = 0
  private at: { x: number; z: number } | null = null
  /** Waiting for the player to open their game files: only the far model until wake(). */
  private closed = false

  constructor(private map: CityMap, private changed: (state: 'loading' | 'done' | 'closed') => void) {
    const pic = new THREE.CanvasTexture(picture(map) as HTMLCanvasElement)
    pic.colorSpace = THREE.SRGBColorSpace
    pic.anisotropy = 8
    this.farMat = new THREE.MeshLambertMaterial({ map: pic, side: THREE.DoubleSide })
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const far = this.farTile(i, j)
      if (far) this.group.add(far)
      this.tiles.push({ i, j, far, near: null, state: far ? 'none' : 'empty', used: 0 })
    }
  }

  /**
   * A square of the far model: blocks, one per 4 m, as high as what stands there, with walls down to lower
   * neighbours. Blocks of one height in a row are one, so the whole city stays light enough to draw at once.
   */
  private farTile(i: number, j: number): THREE.Mesh | null {
    const n = PX / STEP, top = this.map.top, near9 = new Int16Array(9)
    // The middle height of the nine pixels round a point: masts, wires and lamp posts would stand up as spikes.
    const height = (a: number, b: number) => {
      const x = Math.min(MAP.size - 2, Math.max(1, i * PX + a * STEP)), z = Math.min(MAP.size - 2, Math.max(1, j * PX + b * STEP))
      let c = 0
      for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) near9[c++] = top[(z + q) * MAP.size + x + p]
      const v = near9.sort()[4]
      return v === NOTHING ? SEA_BED : Math.round(v / 5) / 2
    }
    const w = n + 2, h = new Float32Array(w * w)
    let any = false
    for (let b = -1; b <= n; b++) for (let a = -1; a <= n; a++) { const v = height(a, b); h[(b + 1) * w + a + 1] = v; if (v > SEA_BED && a >= 0 && b >= 0 && a < n && b < n) any = true }
    if (!any) return null
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [], index: number[] = []
    const vert = (a: number, y: number, b: number, nx: number, ny: number, nz: number, ua: number, ub: number) => {
      pos.push(viewX(MAP.x0 + (i * PX + a * STEP) * MAP.cell), y, MAP.z0 + (j * PX + b * STEP) * MAP.cell); nrm.push(nx, ny, nz)
      uv.push(1 - (i * PX + ua * STEP) / MAP.size, 1 - (j * PX + ub * STEP) / MAP.size)
    }
    const quad = () => { const k = pos.length / 3; index.push(k - 4, k - 3, k - 2, k - 4, k - 2, k - 1) }
    for (let b = 0; b < n; b++) for (let a = 0; a < n;) {
      const y = h[(b + 1) * w + a + 1]
      let e = a + 1
      while (e < n && h[(b + 1) * w + e + 1] === y) e++
      if (y > SEA_BED) { vert(a, y, b, 0, 1, 0, a, b); vert(e, y, b, 0, 1, 0, e, b); vert(e, y, b + 1, 0, 1, 0, e, b + 1); vert(a, y, b + 1, 0, 1, 0, a, b + 1); quad() }
      a = e
    }
    // Walls wear the colour of the block they belong to.
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const y = h[(b + 1) * w + a + 1], u = a + 0.5, v = b + 0.5
      for (const [da, db] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const o = h[(b + 1 + db) * w + a + 1 + da]
        if (o >= y) continue
        const [a0, b0, a1, b1] = da ? [a + (da > 0 ? 1 : 0), b, a + (da > 0 ? 1 : 0), b + 1] : [a, b + (db > 0 ? 1 : 0), a + 1, b + (db > 0 ? 1 : 0)]
        vert(a0, y, b0, -da, 0, db, u, v); vert(a1, y, b1, -da, 0, db, u, v); vert(a1, o, b1, -da, 0, db, u, v); vert(a0, o, b0, -da, 0, db, u, v); quad()
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    g.setIndex(index)
    const m = new THREE.Mesh(g, this.farMat)
    m.userData.city = 'far'
    return m
  }

  /** Under a real square: what shows through the thin gaps along kerbs, where there is land. */
  private under(t: Tile, ground: number): THREE.Mesh {
    const pos: number[] = [], C = 4
    for (let b = 0; b < PX; b += C) for (let a = 0; a < PX; a += C) {
      const v = this.map.top[(t.j * PX + b + 2) * MAP.size + t.i * PX + a + 2]
      if (v === undefined || v === NOTHING || v / 10 < ground - 1) continue
      const [x0, z0, x1, z1] = [(a - PX / 2) * MAP.cell, (b - PX / 2) * MAP.cell, (a + C - PX / 2) * MAP.cell, (b + C - PX / 2) * MAP.cell]
      pos.push(-x0, 0, z0, -x1, 0, z0, -x1, 0, z1, -x0, 0, z0, -x1, 0, z1, -x0, 0, z1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    const m = new THREE.Mesh(g, UNDER)
    m.position.y = -0.6
    m.userData.city = 'under'
    return m
  }

  private rect(t: Tile): Rect { const x0 = MAP.x0 + t.i * SIDE, z0 = MAP.z0 + t.j * SIDE; return { x0, z0, x1: x0 + SIDE, z1: z0 + SIDE } }
  private middle(t: Tile): [number, number] { return [MAP.x0 + (t.i + 0.5) * SIDE, MAP.z0 + (t.j + 0.5) * SIDE] }

  /** Reads what's round a place (game x, z) and lets go of what's far from it. `height`: the camera's, over the ground; `eye`: where it is. */
  focus(x: number, z: number, height: number, eye: THREE.Vector3) {
    for (const t of this.tiles) if (t.near) { const [cx, cz] = this.middle(t), close = Math.hypot(viewX(cx) - eye.x, eye.y + 4, cz - eye.z) < DETAIL; for (const o of t.near.children) if (o.userData.city === 'look') o.visible = close }
    this.at = height < TOO_HIGH ? { x, z } : null
    void this.next()
  }

  private async next() {
    if (this.busy || this.gone || this.closed || !this.at) return
    const { x, z } = this.at
    const near = this.tiles.map((t) => { const [cx, cz] = this.middle(t); return { t, d: Math.hypot(cx - x, cz - z) } }).filter((e) => e.d < NEAR).sort((a, b) => a.d - b.d)
    for (const e of near) e.t.used = ++this.clock
    const todo = near.find((e) => e.t.state === 'none')
    if (!todo) { this.changed('done'); return }
    this.busy = true
    this.changed('loading')
    const t = todo.t
    t.state = 'loading'
    try {
      await connectCity(false, this.map)
      const rect = this.rect(t), stems = chunksIn(this.map.summaries, rect)
      const cut = stems.length ? await workerCityTile(rect, stems, TEX, this.textures.names()) : null
      if (this.gone) return
      if (!cut || !(cut.solid.triangles.length + cut.look.triangles.length)) t.state = 'empty'
      else {
        t.near = this.build(cut)
        t.near.add(this.under(t, cut.ground))
        const [cx, cz] = this.middle(t)
        t.near.position.set(viewX(cx), cut.ground, cz)
        this.group.add(t.near)
        if (t.far) t.far.visible = false
        t.state = 'ready'
        this.trim()
      }
    } catch (e) {
      if (e instanceof NeedGameFolder) { t.state = 'none'; this.closed = true } else t.state = 'failed'
    } finally { this.busy = false }
    if (this.gone) return
    if (this.closed) { this.changed('closed'); return }
    this.changed('done')
    void this.next()
  }

  /** The game files are open now: carry on. */
  wake() { this.closed = false; void this.next() }

  private build(cut: CityTile): THREE.Group {
    for (const [n, img] of Object.entries(cut.pictures)) if (img) this.textures.add(n, img)
    const g = new THREE.Group(), names: string[] = []
    for (const [part, solid] of [[cut.solid, true], [cut.look, false]] as const) {
      const m = this.mesh(part, names)
      if (m) { m.userData.city = solid ? 'solid' : 'look'; g.add(m) }
    }
    g.userData.names = names
    return g
  }

  /** One mesh, its triangles sorted so each texture is one draw. */
  private mesh(m: ObjectMesh, names: string[]): THREE.Mesh | null {
    const tris = m.triangles.length / 3
    if (!tris) return null
    const slot = new Map<string, number>()
    const of = m.materials.map((n) => { const k = n.toLowerCase(); if (INVISIBLE_TEXTURE.test(n)) return -1; let s = slot.get(k); if (s === undefined) { s = slot.size; slot.set(k, s) } return s })
    const lists: number[][] = [...slot].map(() => [])
    for (let t = 0; t < tris; t++) { const s = of[m.triMaterial[t]]; if (s >= 0) lists[s].push(m.triangles[3 * t], m.triangles[3 * t + 2], m.triangles[3 * t + 1]) }
    const pos = m.positions.slice()
    for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i]
    const g = new THREE.BufferGeometry(), index = new Uint32Array(lists.reduce((a, l) => a + l.length, 0))
    const mats: THREE.Material[] = []
    let at = 0
    for (const [name, s] of slot) {
      const l = lists[s]
      if (!l.length) continue
      index.set(l, at)
      g.addGroup(at, l.length, mats.length)
      at += l.length
      const img = this.textures.take(name)
      if (img) names.push(name)
      mats.push(img ? img.mat : PLAIN)
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(m.uvs, 2))
    g.setIndex(new THREE.BufferAttribute(index, 1))
    g.computeVertexNormals()
    return new THREE.Mesh(g, mats)
  }

  private drop(t: Tile) {
    if (!t.near) return
    this.group.remove(t.near)
    for (const o of t.near.children as THREE.Mesh[]) o.geometry.dispose()
    this.textures.drop(t.near.userData.names)
    t.near = null
    t.state = 'none'
    if (t.far) t.far.visible = true
  }
  private trim() {
    const ready = this.tiles.filter((t) => t.near).sort((a, b) => a.used - b.used)
    while (ready.length > KEEP) this.drop(ready.shift()!)
  }

  /** What a ray meets: the place in game coordinates, and its height when it's a real floor (null to look it up). */
  hit(ray: THREE.Raycaster): { point: THREE.Vector3; x: number; z: number; y: number | null; steep: boolean } | null {
    const list: THREE.Object3D[] = []
    for (const t of this.tiles) { if (t.near) list.push(...t.near.children.filter((o) => o.visible)); else if (t.far?.visible) list.push(t.far) }
    const h = ray.intersectObjects(list, false)[0]
    if (!h) return null
    const real = h.object.userData.city === 'solid', up = Math.abs(h.face?.normal.y ?? 0) > 0.6
    return { point: h.point, x: viewX(h.point.x), z: h.point.z, y: real && up ? h.point.y : null, steep: real && !up }
  }

  /** Roughly how high the top surface is at a place (game x, z), from the city map. */
  heightAt(x: number, z: number): number {
    const i = Math.floor((x - MAP.x0) / MAP.cell), j = Math.floor((z - MAP.z0) / MAP.cell)
    const v = i < 0 || j < 0 || i >= MAP.size || j >= MAP.size ? NOTHING : this.map.top[j * MAP.size + i]
    return v === NOTHING ? -4 : v / 10
  }

  dispose() {
    this.gone = true
    for (const t of this.tiles) { this.drop(t); t.far?.geometry.dispose() }
    this.textures.dispose()
    this.farMat.map?.dispose()
    this.farMat.dispose()
  }
}
