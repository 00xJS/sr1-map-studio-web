// A box drawn over the view with the mouse or a finger: picks the objects wholly inside it, so the floor under them
// isn't picked with them.
import * as THREE from 'three'

export interface Rect { left: number; top: number; right: number; bottom: number }

/** Whether a mesh is wholly inside `rect`, in the camera's own coordinates (-1 to 1, up is more). */
export function insideRect(mesh: THREE.Mesh, camera: THREE.Camera, rect: Rect): boolean {
  if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
  const b = mesh.geometry.boundingBox
  if (!b || b.isEmpty()) return false
  const v = new THREE.Vector3()
  for (let k = 0; k < 8; k++) {
    v.set(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).applyMatrix4(mesh.matrixWorld).project(camera)
    // Behind the camera, z comes out past 1.
    if (v.z > 1 || v.x < rect.left || v.x > rect.right || v.y < rect.bottom || v.y > rect.top) return false
  }
  return true
}

export interface BoxHost {
  /** Takes presses before the canvas does. */
  host: HTMLElement
  canvas: HTMLCanvasElement
  /** Whether this press starts a box. */
  starts(e: PointerEvent): boolean
  /** Drawn: its corners on the screen. */
  drawn(from: { x: number; y: number }, to: { x: number; y: number }, add: boolean): void
  /** Pressed and let go without moving. */
  clicked(x: number, y: number, add: boolean): void
}

/** Listens for the box; returns how to stop. */
export function attachBoxPick(o: BoxHost): () => void {
  let from: { x: number; y: number; id: number } | null = null
  let div: HTMLDivElement | null = null
  const end = () => { from = null; div?.remove(); div = null }
  const far = (e: PointerEvent) => !!from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > (e.pointerType === 'touch' ? 12 : 5)
  const down = (e: PointerEvent) => {
    if (e.target !== o.canvas) return
    // A second finger: they meant to zoom.
    if (from) { end(); return }
    if (e.button !== 0 || !o.starts(e)) return
    e.stopPropagation()
    e.preventDefault()
    o.canvas.focus()
    from = { x: e.clientX, y: e.clientY, id: e.pointerId }
  }
  const move = (e: PointerEvent) => {
    if (!from || e.pointerId !== from.id || (!div && !far(e))) return
    if (!div) { div = document.createElement('div'); div.className = 'pick-box'; o.host.append(div) }
    const r = o.host.getBoundingClientRect()
    Object.assign(div.style, {
      left: Math.min(from.x, e.clientX) - r.left + 'px', top: Math.min(from.y, e.clientY) - r.top + 'px',
      width: Math.abs(e.clientX - from.x) + 'px', height: Math.abs(e.clientY - from.y) + 'px',
    })
  }
  const up = (e: PointerEvent) => {
    if (!from || e.pointerId !== from.id) return
    const start = from, drew = !!div
    end()
    if (drew) o.drawn(start, { x: e.clientX, y: e.clientY }, e.shiftKey)
    else o.clicked(e.clientX, e.clientY, e.shiftKey)
  }
  const key = (e: KeyboardEvent) => { if (from && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); end() } }
  const cancel = (e: PointerEvent) => { if (from?.id === e.pointerId) end() }
  o.host.addEventListener('pointerdown', down, true)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', end)
  return () => {
    end()
    o.host.removeEventListener('pointerdown', down, true)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', end)
  }
}
