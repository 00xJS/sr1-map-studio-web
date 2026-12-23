// The mission creator's 3D view: the scene (mission3d/scene.ts) with its buttons, and the player's view of the mission:
// step by step, with the words and the icon the game shows at each.
import { useEffect, useRef, useState } from 'react'
import type { CityMap } from '../lib/gameObjects/worker'
import { connectCity, NeedGameFolder, useGameObjects } from '../lib/gameObjects/client'
import { loadIcon, ownIcon } from '../lib/mission/look'
import type { OwnMarker } from '../lib/mission/marker'
import { GROUND_TEXT, tight, type Ground } from '../lib/mission/floors'
import { sameTarget, type Pin, type Target } from '../lib/mission/pins'
import type { Room, RoomAsk } from '../lib/mission/room'
import { toastError } from '../ui'
import { MissionScene, type Place } from './mission3d/scene'

export function MissionView3D(props: {
  map: CityMap; pins: Pin[]; path: Place[]; selected: Target | null; placing: string
  /** What the player reads at each step. */
  texts: string[]
  /** What the next click puts down, to show under the mouse; null when nothing is being placed. */
  ghost: Pin | null
  /** How many people there are, in words. */
  tally: string
  onPlace: (x: number, z: number, y: number | null, yaw?: number) => void
  onSelect: (t: Target | null) => void
  onMove: (t: Target, x: number, z: number, y: number | null, done: boolean) => void
  onTurn: (t: Target, yaw: number, done: boolean) => void
  onRoom: (a: RoomAsk) => Promise<Room | null>
}) {
  const { map, pins, path, selected, placing, texts, ghost, tally } = props
  const ref = useRef<HTMLCanvasElement>(null), scene = useRef<MissionScene | null>(null)
  const on = useRef(props)
  on.current = props
  const [city, setCity] = useState<'loading' | 'done' | 'closed'>('done')
  const [failed, setFailed] = useState('')
  const [play, setPlay] = useState<number | null>(null)
  const [auto, setAuto] = useState(false)
  const [ground, setGround] = useState<Ground>('ok')
  const [names, setNames] = useState(true)

  useEffect(() => {
    let s: MissionScene
    try {
      s = new MissionScene(ref.current!, map, {
        onPlace: (...a) => on.current.onPlace(...a), onSelect: (t) => on.current.onSelect(t), onMove: (...a) => on.current.onMove(...a), onTurn: (...a) => on.current.onTurn(...a), onRoom: (a) => on.current.onRoom(a), onCity: setCity, onAim: setGround,
      })
    } catch { setFailed("This browser can't show 3D. Use the map from above."); return }
    scene.current = s
    s.fit(on.current.pins.map((p) => p.spot))
    if (import.meta.env.DEV) (window as any).__sr1MissionScene = s
    return () => { scene.current = null; s.dispose() }
  }, [map])
  useEffect(() => { scene.current?.set(pins, selected, path) }, [map, pins, selected, path])
  useEffect(() => { scene.current?.place(ghost); setGround('ok') }, [map, ghost])
  useEffect(() => { if (scene.current) scene.current.names = names }, [map, names])

  // The game files opened, here or by another button: the real things can come in.
  const connected = useGameObjects((s) => s.connected)
  useEffect(() => { if (connected) { scene.current?.city.wake(); scene.current?.refresh() } }, [connected])

  /** -1 is the start. */
  const show = (i: number) => {
    const here = pins.filter((p) => (i < 0 ? p.target.at === 'start' : p.target.at === 'step' && p.target.step === i))
    setPlay(i)
    if (here.length) { props.onSelect(here[0].target); scene.current?.fit(here.map((p) => p.spot)) }
  }
  const step = (by: number) => { const n = Math.min(texts.length - 1, Math.max(-1, (play ?? -1) + by)); show(n) }
  useEffect(() => {
    if (!auto || play === null) return
    if (play >= texts.length - 1) { const t = setTimeout(() => setAuto(false), 4500); return () => clearTimeout(t) }
    const t = setTimeout(() => step(1), 4500)
    return () => clearTimeout(t)
  }, [auto, play])

  const from = selected?.at === 'step' ? selected.step : -1
  const pin = pins.find((p) => sameTarget(p.target, selected))
  const shown = play === null ? undefined : pins.find((p) => (play < 0 ? p.target.at === 'start' : p.target.at === 'step' && p.target.step === play))
  return (
    <div className="mission-map">
      <canvas ref={ref} className="city-map mission-3d" tabIndex={0} aria-label="Stilwater in 3D with the mission's places. W, A, S and D move, Q and E go down and up." />
      <div className="mission-map-tools">
        <button className="sm" onClick={() => scene.current?.fit(pins.map((p) => p.spot))} title="Show the whole mission">Mission</button>
        <button className="sm" onClick={() => scene.current?.fit([])} title="Show all of Stilwater">City</button>
        <button className={'sm' + (names ? ' on' : '')} aria-pressed={names} onClick={() => setNames(!names)} title="Show who and what everything is">Names</button>
        {pin && <button className="sm" onClick={() => scene.current?.lookAt(pin.spot.x, pin.spot.z, 14, pin.spot.y ?? undefined)} title="Close up on what's selected">Close up</button>}
        {pin && pin.spot.y !== null && <button className="sm" onClick={() => scene.current?.stand(pin.spot.x, pin.spot.y!, pin.spot.z, pin.spot.yaw)} title="Look from where it stands">Its view</button>}
      </div>
      {failed ? <div className="mission-map-hint">{failed}</div> : placing ? <div className="mission-map-hint" role="status">{placing}{ghost?.turns && ' R turns it.'}{GROUND_TEXT[ground] && <b className={tight(ground) ? 'warn' : 'stop'}> {GROUND_TEXT[ground]}</b>}</div> : play !== null ? (
        <div className="mission-hud" role="status">
          {shown?.icon && <HudIcon name={shown.icon} own={shown.own} />}
          <span>{play < 0 ? 'The mission starts here.' : texts[play] || '…'}</span>
        </div>
      ) : null}
      <div className="mission-play">
        {play === null
          ? <button className="sm" disabled={!texts.length} onClick={() => { show(from); setAuto(true) }} title="Go through the mission as the player sees it">▶ {from > 0 ? `Play from step ${from + 1}` : 'Play through'}</button>
          : <>
            <button className="sm" disabled={play < 0} onClick={() => { setAuto(false); step(-1) }} aria-label="Step before">◀</button>
            <span className="small">{play < 0 ? 'Start' : `Step ${play + 1} of ${texts.length}`}</span>
            <button className="sm" disabled={play >= texts.length - 1} onClick={() => { setAuto(false); step(1) }} aria-label="Next step">▶</button>
            <button className="sm" onClick={() => { setAuto(false); setPlay(null) }}>Stop</button>
          </>}
        {tally && <span className="small">{tally}</span>}
        {city === 'loading' && <span className="small">Loading the streets…</span>}
        {city === 'closed' && <button className="sm" title="Your browser asks for your Saints Reborn folder. It's read here and nothing is uploaded." onClick={async () => { try { await connectCity(true, map); } catch (e) { if (!(e instanceof NeedGameFolder)) toastError(e) } }}>Show the real streets and people</button>}
      </div>
    </div>
  )
}

/** One of the game's own map icons, once it has been read. */
export function HudIcon({ name, own, size = 22 }: { name: string; own?: OwnMarker; size?: number }) {
  const [src, setSrc] = useState(''), connected = useGameObjects((s) => s.connected)
  useEffect(() => { let gone = false; setSrc(''); void (own ? Promise.resolve(ownIcon(own)) : loadIcon(name)).then((c) => { if (c && !gone) setSrc(c.toDataURL()) }); return () => { gone = true } }, [name, own, connected])
  return src ? <img src={src} alt="" width={size} height={size} style={{ objectFit: 'contain' }} /> : null
}
