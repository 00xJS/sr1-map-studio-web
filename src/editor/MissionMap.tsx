// The city from above for the mission creator: the mission's places as pins to click, drag and turn, the way from
// step to step, and a click to put the next thing down.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CityMap } from '../lib/gameObjects/worker'
import { MAP } from '../lib/city/city'
import { extent, picture, toGame, toMap } from '../lib/city/picture'
import { sameTarget, type Pin, type Target } from '../lib/mission/pins'

const COLOR: Record<Pin['kind'], string> = { start: '#ffd84d', place: '#5ac8ff', enemy: '#ff5a5a', item: '#6ee787', vehicle: '#c69bff', extra: '#c9c9c9' }
const R = 10

type Drag = { kind: 'pan' | 'pin' | 'turn'; x: number; y: number; ox: number; oy: number; moved: boolean; pin?: Pin }

export function MissionMap(props: {
  map: CityMap; pins: Pin[]; path: { x: number; z: number }[]; selected: Target | null
  /** What a click on the map puts down ('' for nothing: a click then only clears the selection). */
  placing: string
  onPlace: (x: number, z: number) => void
  onSelect: (t: Target | null) => void
  /** `done` on release: the moment to look up the new height and keep it as one undo step. */
  onMove: (t: Target, x: number, z: number, done: boolean) => void
  onTurn: (t: Target, yaw: number, done: boolean) => void
}) {
  const { map, pins, path, selected, placing } = props
  const ref = useRef<HTMLCanvasElement>(null)
  const img = useMemo(() => picture(map), [map])
  const view = useRef({ s: 1, ox: 0, oy: 0 })
  const drag = useRef<Drag | null>(null)
  const [cursor, setCursor] = useState('grab')
  const [, redraw] = useState(0)

  const screen = (gx: number, gz: number): [number, number] => { const { s, ox, oy } = view.current, [mx, my] = toMap(gx, gz); return [ox + mx * s, oy + my * s] }
  const local = (e: { clientX: number; clientY: number }): [number, number] => { const b = ref.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] }
  const game = (px: number, py: number) => { const { s, ox, oy } = view.current; return toGame((px - ox) / s, (py - oy) / s) }
  // The map shows the game's +X to the left, so a heading's X is turned round on screen.
  const tip = (p: Pin): [number, number] => { const [x, y] = screen(p.spot.x, p.spot.z); return [x - Math.sin(p.spot.yaw) * R * 2.6, y + Math.cos(p.spot.yaw) * R * 2.6] }

  const fit = (box: [number, number, number, number]) => {
    const c = ref.current!
    const [x0, y0, x1, y1] = box, s = Math.min(6, Math.min(c.clientWidth / (x1 - x0 + 20), c.clientHeight / (y1 - y0 + 20)))
    view.current = { s, ox: (c.clientWidth - (x1 + x0) * s) / 2, oy: (c.clientHeight - (y1 + y0) * s) / 2 }
    redraw((n) => n + 1)
  }
  /** The mission's own part of the city, or all of it when nothing is placed. */
  const fitMission = () => {
    if (!pins.length) return fit(extent(map))
    const at = pins.map((p) => toMap(p.spot.x, p.spot.z)), xs = at.map((p) => p[0]), ys = at.map((p) => p[1])
    fit([Math.min(...xs) - 30, Math.min(...ys) - 30, Math.max(...xs) + 30, Math.max(...ys) + 30])
  }
  useEffect(() => { fitMission() }, [map])
  useEffect(() => {
    const o = new ResizeObserver(() => redraw((n) => n + 1))
    o.observe(ref.current!)
    return () => o.disconnect()
  }, [])
  // The wheel zooms the map, so the page mustn't scroll with it (React's own wheel events can't stop that).
  const wheel = useRef((_: WheelEvent) => {})
  wheel.current = (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8, ...local(e)) }
  useEffect(() => {
    const c = ref.current!, on = (e: WheelEvent) => wheel.current(e)
    c.addEventListener('wheel', on, { passive: false })
    return () => c.removeEventListener('wheel', on)
  }, [])

  const hit = (px: number, py: number): { pin: Pin; turn: boolean } | null => {
    const sel = pins.find((p) => sameTarget(p.target, selected))
    if (sel?.turns) { const [x, y] = tip(sel); if (Math.hypot(px - x, py - y) < 8) return { pin: sel, turn: true } }
    // The selected pin first, then the one on top.
    for (const p of [...(sel ? [sel] : []), ...[...pins].reverse()]) { const [x, y] = screen(p.spot.x, p.spot.z); if (Math.hypot(px - x, py - y) < R + 3) return { pin: p, turn: false } }
    return null
  }

  useEffect(() => {
    const c = ref.current!, dpr = window.devicePixelRatio || 1
    c.width = c.clientWidth * dpr; c.height = c.clientHeight * dpr
    const g = c.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.fillStyle = '#0d0e12'; g.fillRect(0, 0, c.clientWidth, c.clientHeight)
    const { s, ox, oy } = view.current
    g.imageSmoothingEnabled = s < 2
    g.drawImage(img as CanvasImageSource, ox, oy, MAP.size * s, MAP.size * s)
    if (path.length > 1) {
      g.setLineDash([7, 6]); g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 2
      g.beginPath(); path.forEach((p, i) => { const [x, y] = screen(p.x, p.z); if (i) g.lineTo(x, y); else g.moveTo(x, y) }); g.stroke(); g.setLineDash([])
    }
    g.font = '700 11px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
    for (const p of pins) {
      const [x, y] = screen(p.spot.x, p.spot.z), on = sameTarget(p.target, selected)
      if (p.radius) { g.fillStyle = COLOR[p.kind] + '44'; g.beginPath(); g.arc(x, y, (p.radius / MAP.cell) * s, 0, 7); g.fill() }
      if (p.turns) {
        const [tx, ty] = tip(p)
        g.strokeStyle = COLOR[p.kind]; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); g.lineTo(tx, ty); g.stroke()
        if (on) { g.fillStyle = '#fff'; g.beginPath(); g.arc(tx, ty, 5, 0, 7); g.fill() }
      }
      g.fillStyle = COLOR[p.kind]; g.strokeStyle = on ? '#fff' : 'rgba(0,0,0,0.75)'; g.lineWidth = on ? 3 : 1.5
      g.beginPath(); g.arc(x, y, R, 0, 7); g.fill(); g.stroke()
      g.fillStyle = '#111'; g.fillText(p.label, x, y + 0.5)
      if (p.spot.y === null) { g.fillStyle = '#ffb02e'; g.beginPath(); g.arc(x + R, y - R, 5, 0, 7); g.fill(); g.fillStyle = '#111'; g.fillText('?', x + R, y - R + 0.5) }
    }
  })

  const zoom = (k: number, px: number, py: number) => {
    const v = view.current, s = Math.max(0.05, Math.min(40, v.s * k)), f = s / v.s
    v.ox = px - (px - v.ox) * f; v.oy = py - (py - v.oy) * f; v.s = s
    redraw((n) => n + 1)
  }
  const middle = () => { const c = ref.current!; return [c.clientWidth / 2, c.clientHeight / 2] as const }

  return (
    <div className="mission-map">
      <canvas ref={ref} className="city-map" style={{ cursor: placing ? 'crosshair' : cursor }} aria-label="Map of Stilwater with the mission's places"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          const at = placing || e.button !== 0 ? null : hit(...local(e))
          drag.current = { kind: at ? (at.turn ? 'turn' : 'pin') : 'pan', x: e.clientX, y: e.clientY, ox: view.current.ox, oy: view.current.oy, moved: false, pin: at?.pin }
          if (at) props.onSelect(at.pin.target)
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) { setCursor(hit(...local(e)) ? 'pointer' : 'grab'); return }
          if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
          d.moved = true
          if (d.kind === 'pan') { view.current.ox = d.ox + e.clientX - d.x; view.current.oy = d.oy + e.clientY - d.y; redraw((n) => n + 1); return }
          const [px, py] = local(e)
          if (d.kind === 'pin') props.onMove(d.pin!.target, ...game(px, py), false)
          else { const [x, y] = screen(d.pin!.spot.x, d.pin!.spot.z); props.onTurn(d.pin!.target, Math.atan2(x - px, py - y), false) }
        }}
        onPointerUp={(e) => {
          const d = drag.current
          drag.current = null
          if (!d) return
          const [px, py] = local(e)
          if (d.kind === 'pan') { if (!d.moved && e.button === 0) { if (placing) props.onPlace(...game(px, py)); else props.onSelect(null) } return }
          if (!d.moved) return
          if (d.kind === 'pin') props.onMove(d.pin!.target, ...game(px, py), true)
          else { const [x, y] = screen(d.pin!.spot.x, d.pin!.spot.z); props.onTurn(d.pin!.target, Math.atan2(x - px, py - y), true) }
        }}
      />
      <div className="mission-map-tools">
        <button className="sm" onClick={() => zoom(1.5, ...middle())} aria-label="Zoom in">+</button>
        <button className="sm" onClick={() => zoom(1 / 1.5, ...middle())} aria-label="Zoom out">−</button>
        <button className="sm" onClick={fitMission} title="Show the whole mission">Fit</button>
      </div>
      {placing && <div className="mission-map-hint" role="status">{placing}</div>}
    </div>
  )
}
