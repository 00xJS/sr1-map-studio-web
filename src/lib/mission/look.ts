// What a mission looks like in the game, from the player's own files: the markers that float in the world (the red
// and green arrows, the column of light, the gang emblems), the map icons, weapons lying about, and the gangs' people.
// Read in this browser, kept in memory for the tab, never stored or uploaded. Anything that can't be read comes back
// null and the 3D view shows a plain shape instead.
import * as THREE from 'three'
import { gamePack } from '../gameFiles'
import { dummySource, bake, gameSource, type GameSource } from '../dummies/packs'
import { PACKFILES } from '../sr1char/folder'
import { parseCmesh, stripToTriangles, type Cmesh } from '../sr1char/cmesh'
import { decodePeg, type PegImage } from '../sr1char/peg'
import { findTexture, indexPeg, type PegIndex } from '../gameObjects/textures'
import { openVpp, type Vpp } from '../sr1char/vpp'
import { ICON, iconPixels, LOGO, rgbOf, signPixels, type OwnMarker } from './marker'
import { defaultVariant, parseCarVariants } from '../vehicles/car'

/** Turning and bobbing: keys over the effect's length, from the game's own file. */
export interface Motion { length: number; turn: number[][]; move: number[][] }
export interface MarkerPart { mesh: Cmesh; motion: Motion }

/** The models in an effect file (WB17 v5, research report AU): 48-byte nodes, each a mesh with its keys. */
export function effectParts(u8: Uint8Array): MarkerPart[] {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  if (u8.length < 76 || dv.getUint32(0) !== 0x57423137) throw new Error('not an effect file')
  const count = dv.getInt32(32), at = dv.getUint32(36), length = dv.getFloat32(16)
  const out: MarkerPart[] = []
  for (let i = 0; i < count; i++) {
    const o = at + 48 * i
    const keys = (n: number, size: number) => {
      const c = dv.getInt32(o + n), p = dv.getUint32(o + n + 4)
      return Array.from({ length: Math.max(0, Math.min(c, 256)) }, (_, k) => Array.from({ length: size }, (_, q) => dv.getFloat32(p + k * size * 4 + q * 4)))
    }
    out.push({ mesh: parseCmesh(u8, { at: dv.getUint32(o + 44) }), motion: { length, move: keys(12, 4), turn: keys(20, 5) } })
  }
  return out
}

/** Where a motion is at time `t` (seconds, looping), put onto an object in the view's space (the game's X mirrored). */
export function pose(o: THREE.Object3D, m: Motion, t: number) {
  const at = m.length > 0 ? t % m.length : 0
  const between = (keys: number[][]) => { let i = 0; while (i + 1 < keys.length && keys[i + 1][0] <= at) i++; const a = keys[i], b = keys[i + 1] ?? a; return [a, b, b[0] > a[0] ? (at - a[0]) / (b[0] - a[0]) : 0] as const }
  if (m.move.length) { const [a, b, k] = between(m.move); o.position.set(-(a[1] + (b[1] - a[1]) * k), a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k) }
  if (m.turn.length) { const [a, b, k] = between(m.turn); Q.set(b[1], -b[2], -b[3], b[4]); o.quaternion.set(a[1], -a[2], -a[3], a[4]).slerp(Q, k) }
}
const Q = new THREE.Quaternion()

const texture = (img: PegImage) => {
  const t = new THREE.DataTexture(new Uint8Array(img.rgba), img.width, img.height, THREE.RGBAFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

/** The column of light round a place: its shader's hash, and the constant that holds its colour. */
const COLUMN = '9b6654e0', COLUMN_COLOUR = 'e3bed9d0'

/** A static game mesh as three.js draws it, X mirrored like everything in the view. */
export function staticMesh(c: Cmesh, find: (name: string) => PegImage | null): THREE.Mesh {
  const g = new THREE.BufferGeometry(), src = c.geometry
  const flip = (a: Float32Array) => { const o = a.slice(); for (let i = 0; i < o.length; i += 3) o[i] = -o[i]; return o }
  g.setAttribute('position', new THREE.BufferAttribute(flip(src.pos), 3))
  g.setAttribute('normal', new THREE.BufferAttribute(flip(src.nrm), 3))
  g.setAttribute('uv', new THREE.BufferAttribute(src.uv0.slice(), 2))
  const index: number[] = [], mats: THREE.Material[] = []
  for (const d of c.records[0]?.subs ?? []) {
    const from = index.length
    const tri = stripToTriangles(src.strip, d.start, d.count)
    for (let t = 0; t + 2 < tri.length; t += 3) index.push(tri[t], tri[t + 2], tri[t + 1])
    g.addGroup(from, index.length - from, mats.length)
    const m = c.materials[d.mat]
    const rgb = (v: number[] | undefined) => (v ? new THREE.Color().setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace) : new THREE.Color(0xffffff))
    if (m?.shader === COLUMN) {
      const img = find(m.slots[0]?.texture ?? '')
      mats.push(new THREE.MeshBasicMaterial({ color: rgb(m.consts[COLUMN_COLOUR]), map: img ? texture(img) : null, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }))
      continue
    }
    const img = find(m?.slots.find((s) => s.slot === 'diffuse_map')?.texture ?? '')
    const lit = (m?.consts.self_illumination?.[0] ?? 0) > 0.5, color = rgb(m?.consts.diffuse_color)
    mats.push(lit
      ? new THREE.MeshLambertMaterial({ color, map: img ? texture(img) : null, emissive: color, emissiveIntensity: 0.55, side: THREE.DoubleSide })
      : new THREE.MeshPhongMaterial({ color, map: img ? texture(img) : null, shininess: 40, side: THREE.DoubleSide }))
  }
  g.setIndex(index)
  return new THREE.Mesh(g, mats)
}

// ---------------- the files ----------------

const LOWER = 'preload_lower.vpp_xbox2', PEGS = 'pegfiles.vpp_xbox2', MISC = 'misc.vpp_xbox2', SMESH = 'smesh.vpp_xbox2'

/** A packfile opened once per tab; a failed or refused try is forgotten, so it can be asked again. */
const open = new Map<string, Promise<Vpp | null>>()
function pack(name: string): Promise<Vpp | null> {
  let p = open.get(name)
  if (!p) {
    p = gamePack(name, false).then((f) => (f ? openVpp(f, name) : null)).catch(() => null)
    open.set(name, p)
    void p.then((v) => { if (!v) open.delete(name) })
  }
  return p
}
const entry = (v: Vpp, name: string) => v.list().find((n) => n.toLowerCase() === name.toLowerCase())
const read = async (v: Vpp | null, name: string) => { const n = v && entry(v, name); return n ? v.read(n) : null }

/** Something read once: kept when it's there, asked again when it wasn't. */
function once<T>(load: (key: string) => Promise<T | null>) {
  const got = new Map<string, Promise<T | null>>()
  return (key: string) => {
    let p = got.get(key)
    if (!p) { p = load(key).catch(() => null); got.set(key, p); void p.then((v) => { if (!v) got.delete(key) }) }
    return p
  }
}

const shared = once<PegIndex>(async (name) => { const b = await read(await pack(PEGS), name); return b && indexPeg(b) })

export interface Marker { parts: { mesh: THREE.Mesh; motion: Motion }[] }
/** One of the game's in-world markers by effect name ("icon_red", "mission_complete"). */
export const loadMarker = once<Marker>(async (name) => {
  const v = await pack(LOWER), u8 = await read(v, name + '.effect_xbox2')
  if (!u8) return null
  const own = await read(v, name + '.peg_xbox2'), mine = own ? decodePeg(own) : {}
  const always = await shared('always_loaded.peg_xbox2')
  const find = (t: string) => mine[t.toLowerCase()] ?? (always && findTexture(t, [always]))
  return { parts: effectParts(u8).map((p) => ({ mesh: staticMesh(p.mesh, find), motion: p.motion })) }
})

const SIGN = 'mission_save', SIGN_PICTURE = 'saintsrow_box.tga', SQUARE = 0.46
/**
 * A gang's marker in a colour of its own, or the sign with a logo: what game-mod/marker.lua makes of the same files.
 * Its meshes are nobody else's: let go of them with dropOwn.
 */
export async function loadOwnMarker(gang: string, own: OwnMarker): Promise<Marker | null> {
  const picture = signPixels(own), name = picture ? SIGN : gang
  const v = await pack(LOWER), u8 = await read(v, name + '.effect_xbox2')
  if (!u8) return null
  const peg = await read(v, name + '.peg_xbox2'), mine = peg ? decodePeg(peg) : {}, always = await shared('always_loaded.peg_xbox2')
  const find = (t: string) => (picture && t.toLowerCase() === SIGN_PICTURE ? { width: LOGO, height: LOGO, rgba: picture } : mine[t.toLowerCase()] ?? (always && findTexture(t, [always])))
  const rgb = rgbOf(own.color).map((c) => c / 255)
  return {
    parts: effectParts(u8).map((p) => {
      for (const m of p.mesh.materials) {
        if (m.consts[COLUMN_COLOUR]) m.consts[COLUMN_COLOUR] = [...rgb, 1]
        const c = m.consts.diffuse_color
        if (c && !picture && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) > 0.1) m.consts.diffuse_color = [...rgb, 1]
      }
      if (picture && p.mesh.textures.some((t) => t.toLowerCase() === SIGN_PICTURE)) { const at = p.mesh.geometry.pos; for (let i = 0; i < at.length; i += 3) { at[i] = Math.sign(at[i]) * SQUARE; at[i + 1] = Math.sign(at[i + 1]) * SQUARE } }
      return { mesh: staticMesh(p.mesh, find), motion: p.motion }
    }),
  }
}
export function dropOwn(o: THREE.Object3D) {
  o.traverse((x) => { if (x instanceof THREE.Mesh) { x.geometry.dispose(); for (const m of [x.material].flat()) { (m as THREE.MeshBasicMaterial).map?.dispose(); m.dispose() } } })
}
/** Its icon on the map. */
export function ownIcon(own: OwnMarker): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = ICON
  const g = c.getContext('2d')
  if (g) { const d = g.createImageData(ICON, ICON); d.data.set(iconPixels(own)); g.putImageData(d, 0, 0) }
  return c
}

/** The model file of an item, from the game's own table (items_3d.xtbl): some have other fields before it. */
export function itemFile(table: string, item: string): string | null {
  const from = table.toLowerCase().indexOf(`<name>${item.toLowerCase()}</name>`)
  if (from < 0) return null
  const end = table.indexOf('</Item>', from)
  return /<Mesh>\s*<Filename>\s*([^<.]+)/i.exec(table.slice(from, end < 0 ? undefined : end))?.[1].trim() ?? null
}

/** An item's model by the game's item name ("ak47", "keys"). */
export const loadItem = once<THREE.Mesh>(async (item) => {
  const table = await read(await pack(MISC), 'items_3d.xtbl')
  if (!table) return null
  const file = itemFile(new TextDecoder().decode(table), item)
  if (!file) return null
  for (const p of [LOWER, SMESH]) {
    const v = await pack(p), u8 = await read(v, file + '.smesh_xbox2')
    if (!u8) continue
    const peg = await read(v, file + '.peg_xbox2'), own = peg ? decodePeg(peg) : {}
    return staticMesh(parseCmesh(u8), (t) => own[t.toLowerCase()] ?? null)
  }
  return null
})

/** Where each HUD picture sits: sheet, x, y, width, height (bitmap_sheets.xtbl). */
export function sheetRects(xml: string): Map<string, { sheet: string; at: [number, number, number, number] }> {
  const out = new Map<string, { sheet: string; at: [number, number, number, number] }>()
  for (const s of xml.split('<BitmapSheets>').slice(1)) {
    const sheet = /<Name>([^<]+)<\/Name>/.exec(s)?.[1].trim() ?? ''
    for (const m of s.matchAll(/<Properties>[^<]*<Name>([^<]+)<\/Name>\s*<StartX>(\d+)<\/StartX>\s*<StartY>(\d+)<\/StartY>\s*<ImageWidth>(\d+)<\/ImageWidth>\s*<ImageHeight>(\d+)/g)) out.set(m[1].trim(), { sheet, at: [+m[2], +m[3], +m[4], +m[5]] })
  }
  return out
}
const sheets = once<ReturnType<typeof sheetRects>>(async () => { const b = await read(await pack(MISC), 'bitmap_sheets.xtbl'); return b && sheetRects(new TextDecoder().decode(b)) })
const hud = once<Record<string, PegImage>>(async () => { const b = await read(await pack(PEGS), 'interface-backend.peg_xbox2'); return b && decodePeg(b) })

/** One of the game's own map icons as a small canvas ("map_act_kill"). */
export const loadIcon = once<HTMLCanvasElement>(async (name) => {
  const rect = (await sheets(''))?.get(name), img = rect && (await hud(''))?.[rect.sheet.toLowerCase() + '.tga']
  if (!rect || !img) return null
  const [x, y, w, h] = rect.at
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  const g = c.getContext('2d')!, d = g.createImageData(w, h)
  for (let j = 0; j < h; j++) d.data.set(img.rgba.subarray(((y + j) * img.width + x) * 4, ((y + j) * img.width + x + w) * 4), j * w * 4)
  g.putImageData(d, 0, 0)
  return c
})

// ---------------- people ----------------

let source: Promise<GameSource | null> | null = null
function people(): Promise<GameSource | null> {
  source ??= (async () => {
    const s = await dummySource(false)
    if (s) return s
    // Packfiles chosen one by one.
    const files = new Map<string, Blob>()
    for (const n of PACKFILES) { const f = await gamePack(n, false).catch(() => null); if (f) files.set(n, f) }
    return files.has('misc2.vpp_xbox2') && files.has('cmesh_stream.vpp_xbox2') ? gameSource(files) : null
  })().catch(() => null)
  void source.then((s) => { if (!s) source = null })
  return source
}

/** One of the gangs' people standing with a gun up, facing the view's -Z, feet at 0. */
export const loadPerson = once<THREE.Mesh>(async (char) => {
  const src = await people()
  if (!src) return null
  // What they wear: the first look the game's own table gives them (a few people have none).
  const table = await read(await pack(MISC), char + '.xtbl'), wears = table && defaultVariant(parseCarVariants(new TextDecoder().decode(table)))
  const b = await bake(src, { model: char.toLowerCase(), pose: 'aim', look: {}, ...(wears ? { wears: { vids: wears.vids, materials: wears.materials } } : {}) })
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(b.normals, 3))
  // Its pictures come top row first; data textures start at the bottom of the UVs.
  const uv = b.uvs.slice()
  for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  const order = Array.from({ length: b.triMaterial.length }, (_, i) => i).sort((p, q) => b.triMaterial[p] - b.triMaterial[q])
  const index = new Uint32Array(order.length * 3)
  order.forEach((t, i) => index.set(b.triangles.subarray(3 * t, 3 * t + 3), 3 * i))
  for (let i = 0; i < order.length;) { let e = i; while (e < order.length && b.triMaterial[order[e]] === b.triMaterial[order[i]]) e++; g.addGroup(i * 3, (e - i) * 3, b.triMaterial[order[i]]); i = e }
  g.setIndex(new THREE.BufferAttribute(index, 1))
  const mesh = new THREE.Mesh(g, b.materials.map((m) => new THREE.MeshLambertMaterial({ map: texture(m.picture), alphaTest: m.picture.alpha ? 0.4 : 0, side: THREE.DoubleSide })))
  mesh.userData.hand = b.joints.rWrist
  return mesh
})

// Development only: `await __sr1Mission.useDevServer()` hands over the local install (scripts/devGameFiles.ts), since a
// test browser can't be driven through the folder picker.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as any).__sr1Mission = {
    async useDevServer(names = [LOWER, PEGS, MISC, SMESH, ...PACKFILES]) {
      const { addPickedFiles } = await import('../gameFiles')
      const files = await Promise.all(names.map(async (n) => new File([await (await fetch('/__sr1dev/packfiles/' + n)).blob()], n)))
      addPickedFiles(files)
      source = null
      return files.map((f) => f.name + ' ' + f.size)
    },
  }
}
