// The mission creator: the real city from above on the left, the mission's steps on the right. Everything placed gets
// its height from the game's own floors (this device's game files), and the finished mission comes out as a mod.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MissionMap } from '../editor/MissionMap'
import { HudIcon, MissionView3D } from '../editor/MissionView3D'
import { catalogs } from '../lib/catalogs'
import { chunksIn } from '../lib/city/city'
import { downloadBlob } from '../lib/exporter'
import { buildCityMap, connectCity, loadCityMap, NeedGameFolder, useGameObjects, workerCityFloors, workerCityRoom } from '../lib/gameObjects/client'
import type { CityMap } from '../lib/gameObjects/worker'
import { canExport, checkMission } from '../lib/mission/check'
import { pickFloor, type Floor } from '../lib/mission/floors'
import { logoFromFile } from '../lib/mission/logoFile'
import { ICON, iconPixels, LOGO, signPixels, type OwnMarker } from '../lib/mission/marker'
import { missionZip, zipName } from '../lib/mission/mod'
import {
  atOnce, BYSTANDERS, COMES, comesOf, ENEMY_WEAPONS, FRIENDS, GANGS, hasCrew, LOOKS, MAX_CROWD, MAX_EXTRAS, MAX_GROUP, MAX_START_WEAPONS, MAX_STEPS, newEnemy, newMission, newStep, OBJECTS, PICKUPS, ROLES, SLOTS, spot, START_WEAPONS, STEP_KINDS, stepCentre, stepLabel, WEAPONS,
  type Comes, type Enemy, type Extra, type Friend, type Look, type Mission, type Slot, type Step, type StepKind, type Toughness,
} from '../lib/mission/model'
import { charLabel, extraName, firstPart, pinsOf, roomAsk, spotOf, withSpot, type Pin, type Target } from '../lib/mission/pins'
import { roomKey, SIGHT, type Room, type RoomAsk } from '../lib/mission/room'
import { getMission, listMissions, saveMission } from '../lib/mission/store'
import { Check, Field, NumberInput, Status, toast, toastError } from '../ui'

/** What the next click on the map puts down. */
type Tool = { put: 'start' } | { put: 'step'; kind: StepKind } | { put: 'enemy'; step: number } | { put: 'extra'; like: Omit<Extra, 'spot'> }

const HINT: Record<StepKind, string> = {
  go: 'Click where the player has to go.', fight: 'Click where the first enemy stands.', pickup: 'Click where the item lies.', take: 'Click where the vehicle is parked.', wreck: 'Click where the vehicle is parked.', hold: 'Click where the first enemy stands.',
  protect: 'Click where the person to protect stands.', meet: 'Click where the person waits.', lose: '',
}
const hint = (t: Tool | null) => !t ? '' : t.put === 'start' ? 'Click where the mission starts.' : t.put === 'step' ? HINT[t.kind] : t.put === 'enemy' ? 'Click where each enemy stands. Press Done when the group is complete.' : `Click to put it down: ${extraName(t.like)}. Click again for another, and press Done when you have enough.`

const CHARS = catalogs.human_char_types.filter((c) => GANGS.some((g) => c.toUpperCase().startsWith(g.prefix)))
const weaponLabel = (id: string) => catalogs.weapons.find(([, w]) => w.toLowerCase() === id.toLowerCase())?.[0] ?? id
/** Everything that can be put into the city, by kind. A person's gang decides whether they can attack. */
const LIBRARY: { kind: Extra['kind']; label: string; list: [string, string][]; more?: Partial<Extra> }[] = [
  { kind: 'person', label: 'People', list: [...BYSTANDERS, ...FRIENDS, ...CHARS.map((c): [string, string] => [c, charLabel(c)])] },
  { kind: 'vehicle', label: 'Vehicles', list: catalogs.vehicles.map(([l, v]): [string, string] => [v, l]) },
  { kind: 'item', label: 'Weapons', list: WEAPONS.map(([l, w]): [string, string] => [w, l]) },
  { kind: 'item', label: 'Objects', list: OBJECTS },
]
/** How someone behaves unless they're told otherwise: gang members attack, Saints help, everyone else stands there. */
const asExtra = (kind: Extra['kind'], type: string): Omit<Extra, 'spot'> => {
  if (kind !== 'person') return { kind, type }
  const role = CHARS.includes(type) ? 'guard' : FRIENDS.some(([c]) => c === type) ? 'friend' : 'bystander'
  return { kind, type, role, weapon: role === 'bystander' ? '' : 'beretta', tough: role === 'friend' ? 'tough' : 'normal', vital: false }
}
const FRIEND_WEAPONS: [string, string][] = [['', 'No weapon'], ...ENEMY_WEAPONS.map((w): [string, string] => [w, weaponLabel(w)])]
const TOUGH: [Toughness, string][] = [['normal', 'Normal'], ['tough', 'Tough'], ['boss', 'Boss']]

function Pick<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {!options.some(([v]) => v === value) && <option value={value}>{value}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  )
}
/** A small picture from its pixels. */
function Pixels({ rgba, side, label }: { rgba: Uint8Array; side: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => { const g = ref.current?.getContext('2d'); if (g) { const d = g.createImageData(side, side); d.data.set(rgba); g.putImageData(d, 0, 0) } }, [rgba, side])
  return <canvas ref={ref} width={side} height={side} role="img" aria-label={label} style={{ width: 56, height: 56, borderRadius: 6 }} />
}
/** The mission's own marker: its colour, and a logo if it has one. */
function MarkerFields({ marker, onChange }: { marker: OwnMarker; /** `done` false while a colour is still being chosen: it's one undo step in all. */ onChange: (m: OwnMarker, done: boolean) => void }) {
  const file = useRef<HTMLInputElement>(null)
  const sign = useMemo(() => signPixels(marker), [marker]), icon = useMemo(() => iconPixels(marker), [marker])
  const pick = async (f: File | undefined) => { if (f) try { onChange({ ...marker, logo: await logoFromFile(f) }, true) } catch (e) { toastError(e) } }
  return (
    <div className="col" style={{ gap: 8 }}>
      <Field label="Its color"><input type="color" value={marker.color} onChange={(e) => onChange({ ...marker, color: e.target.value }, false)} onBlur={() => onChange(marker, true)} /></Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <input ref={file} type="file" accept="image/*" hidden aria-label="Logo picture" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
        <button type="button" className="sm" onClick={() => file.current?.click()}>{marker.logo ? 'Change the logo' : 'Add a logo'}</button>
        {marker.logo && <button type="button" className="sm quiet" onClick={() => onChange({ color: marker.color }, true)}>Remove the logo</button>}
      </div>
      <div className="row" style={{ gap: 10 }}>
        {sign && <Pixels rgba={sign} side={LOGO} label="The sign in the street" />}
        <Pixels rgba={icon} side={ICON} label="The icon on the map" />
        <span className="small muted">{sign ? 'The turning sign in the street, and the icon on the map.' : "The icon on the map. In the street, the gang's emblem turns in your color."}</span>
      </div>
      <span className="small muted">{marker.logo ? 'A square picture with a see-through background works best. The color shows behind it. ' : ''}The game makes the marker from its own files on your PC. Only your color and logo are in the mod.</span>
    </div>
  )
}
const VEHICLES = catalogs.vehicles.map(([l, v]) => [v, l] as const)

export default function MissionEditor() {
  const { id = '' } = useParams()
  const [m, setM] = useState<Mission | null | undefined>(undefined)
  const [others, setOthers] = useState<Mission[]>([])
  const [map, setMap] = useState<CityMap | null | undefined>(undefined)
  const [sel, setSel] = useState<Target | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [floors, setFloors] = useState<Floor[]>([])
  const [progress, setProgress] = useState<string | null>(null)
  const [needFiles, setNeedFiles] = useState(false)
  const [flat, setFlat] = useState(false)
  const [shelf, setShelf] = useState(0)
  const [find, setFind] = useState('')
  const past = useRef<Mission[]>([])
  const [undos, setUndos] = useState(0)

  useEffect(() => {
    getMission(id).then((x) => setM(x ?? null)).catch((e) => { setM(null); toastError(e) })
    listMissions().then(setOthers).catch(() => {})
    loadCityMap().then(setMap).catch(() => setMap(null))
  }, [id])

  // Saved a moment after the last change, and at once when the page goes.
  const now = useRef<Mission | null>(null), dirty = useRef(false)
  now.current = m ?? null
  const flush = useCallback(() => { if (dirty.current && now.current) { dirty.current = false; saveMission(now.current).catch(toastError) } }, [])
  useEffect(() => { if (!dirty.current) return; const t = setTimeout(flush, 500); return () => clearTimeout(t) }, [m, flush])
  useEffect(() => { window.addEventListener('pagehide', flush); return () => { window.removeEventListener('pagehide', flush); flush() } }, [flush])

  /** Changes the mission. `keep` false while a drag is under way: the whole drag is one undo step. */
  const before = useRef<Mission | null>(null)
  const change = useCallback((f: (m: Mission) => Mission, keep = true) => {
    const cur = now.current
    if (!cur) return
    before.current ??= cur
    if (keep) { past.current = [...past.current.slice(-49), before.current]; before.current = null; setUndos(past.current.length) }
    const next = { ...f(cur), updated_at: new Date().toISOString() }
    now.current = next; dirty.current = true
    setM(next)
  }, [])
  const undo = useCallback(() => {
    const p = past.current.pop()
    if (!p) return
    setUndos(past.current.length); before.current = null; now.current = p; dirty.current = true
    // The step being worked on stays open when it's still there.
    setSel((c) => (c && spotOf(p, c) ? c : c?.at === 'step' && p.steps[c.step] ? { ...c, part: firstPart(p, c.step) } : null))
    setM(p)
  }, [])
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea, select')) return
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo() }
      if (e.key === 'Escape') setTool(null)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [undo])

  /** The floors at a place, or null when the game files aren't open (`ask`: the browser may ask for them). */
  const readFloors = useCallback(async (x: number, z: number, ask = false): Promise<Floor[] | null> => {
    if (!map) return null
    try {
      await connectCity(ask, map)
      setNeedFiles(false)
      const stems = chunksIn(map.summaries, { x0: x - 1, z0: z - 1, x1: x + 1, z1: z + 1 })
      return await workerCityFloors(x, z, stems)
    } catch (e) {
      if (e instanceof NeedGameFolder) { setNeedFiles(true); if (ask) toastError(new Error('Choose your Saints Reborn folder (the one with dist/game/packfiles) to read the city.')) } else toastError(e)
      return null
    }
  }, [map])

  /**
   * Heights are looked up for every place without one, whenever the mission changes: just put down, moved, undone or
   * opened from a file. Filling one in is part of putting it down, not an undo step.
   */
  const noFloor = useRef(new Set<string>()), filling = useRef(false)
  const fill = useCallback(async (ask = false) => {
    if (filling.current || !map) return
    filling.current = true
    if (ask) noFloor.current.clear()
    try {
      for (;;) {
        const p = before.current || !now.current ? undefined : pinsOf(now.current).find((q) => q.spot.y === null && !noFloor.current.has(q.spot.x + ',' + q.spot.z))
        if (!p) return
        const { x, z } = p.spot
        const found = await readFloors(x, z, ask)
        if (!found || !now.current) return
        const f = pickFloor(found)
        if (!f) { noFloor.current.add(x + ',' + z); toast('There is nothing to stand on there. Move it a little.', 'bad'); continue }
        let next = now.current
        for (const q of pinsOf(next)) if (q.spot.y === null && q.spot.x === x && q.spot.z === z) next = withSpot(next, q.target, { ...q.spot, y: f.y })
        // Not when it has moved on meanwhile, nor in the middle of a drag (the release asks again).
        if (next !== now.current && !before.current) { now.current = next; dirty.current = true; setM(next) }
      }
    } finally { filling.current = false }
  }, [map, readFloors])
  useEffect(() => { void fill() }, [m, fill])

  /** The room at a place, read once; null without the game files (nobody is asked for them just for this). */
  const roomsRead = useRef(new Map<string, Room>()), [rooms, setRooms] = useState<ReadonlyMap<string, Room>>(roomsRead.current)
  const readRoom = useCallback(async (a: RoomAsk): Promise<Room | null> => {
    const k = roomKey(a), known = roomsRead.current.get(k)
    if (known || !map) return known ?? null
    try {
      await connectCity(false, map)
      const r = await workerCityRoom(a, chunksIn(map.summaries, { x0: a.x - SIGHT, z0: a.z - SIGHT, x1: a.x + SIGHT, z1: a.z + SIGHT }))
      roomsRead.current.set(k, r)
      setRooms(new Map(roomsRead.current))
      return r
    } catch { return null }
  }, [map])
  // Everything placed is looked at a moment after the last change, one place at a time.
  const connected = useGameObjects((s) => s.connected)
  useEffect(() => {
    let gone = false
    const t = setTimeout(async () => {
      const todo = m && !before.current ? pinsOf(m).flatMap((p) => { const a = roomAsk(p); return a && !roomsRead.current.has(roomKey(a)) ? [a] : [] }) : []
      for (const a of todo) if (gone || !(await readRoom(a))) break
    }, 300)
    return () => { gone = true; clearTimeout(t) }
  }, [m, readRoom, connected])

  // The floors at the selected place, for choosing another (a roof, under a bridge).
  const at = m && sel ? spotOf(m, sel) : null
  const selKey = sel ? JSON.stringify(sel) : ''
  useEffect(() => {
    setFloors([])
    if (!at) return
    let gone = false
    void readFloors(at.x, at.z).then((f) => { if (!gone && f) setFloors(f) })
    return () => { gone = true }
  }, [selKey, readFloors])

  /** `y` when the click was on a real floor in 3D; otherwise it's looked up. */
  const place = (x: number, z: number, y: number | null = null, yaw = 0) => {
    if (!tool || !m) return
    const here = spot(Math.round(x * 100) / 100, Math.round(z * 100) / 100, y, yaw)
    let t: Target
    if (tool.put === 'start') { t = { at: 'start' }; change((c) => ({ ...c, start: { ...here, yaw: yaw || (c.start?.yaw ?? 0) } })) }
    else if (tool.put === 'step') { t = { at: 'step', step: m.steps.length, part: tool.kind === 'protect' ? -1 : 0 }; const s = newStep(tool.kind, here); change((c) => ({ ...c, steps: [...c.steps, s] })) }
    else if (tool.put === 'enemy') {
      const s = m.steps[tool.step]
      if (!hasCrew(s)) return setTool(null)
      t = { at: 'step', step: tool.step, part: s.enemies.length }
      const e = newEnemy(here, s.enemies[s.enemies.length - 1])
      change((c) => ({ ...c, steps: c.steps.map((x, i) => (i === tool.step ? { ...s, enemies: [...s.enemies, e] } : x)) }))
    } else {
      if (m.extras.length >= MAX_EXTRAS) return setTool(null)
      t = { at: 'extra', extra: m.extras.length }
      const like = tool.like
      change((c) => ({ ...c, extras: [...c.extras, { ...like, spot: here }] }))
    }
    setSel(t)
    // Groups and things from the library go on taking clicks until it's done; everything else is one click.
    if (tool.put === 'step' && ['fight', 'hold', 'protect'].includes(tool.kind)) setTool({ put: 'enemy', step: m.steps.length })
    else if (tool.put === 'extra' ? m.extras.length + 1 >= MAX_EXTRAS : tool.put !== 'enemy' || (t.at === 'step' && t.part + 1 >= MAX_CROWD)) setTool(null)
  }

  const issues = useMemo(() => (m ? checkMission(m, others, (a) => rooms.get(roomKey(a))) : []), [m, others, rooms])
  const pins = useMemo(() => (m ? pinsOf(m) : []), [m])
  const path = useMemo(() => (m ? [...(m.start ? [m.start] : []), ...m.steps.flatMap((s) => { const c = stepCentre(s); return c ? [c] : [] })] : []), [m])

  // What the next click puts down, as it will look: the pin of a mission with only that in it.
  const last = tool?.put === 'enemy' ? m?.steps[tool.step] : undefined
  const like = hasCrew(last) ? last.enemies[last.enemies.length - 1] : undefined
  const ghost = useMemo((): Pin | null => {
    if (!tool || !m) return null
    const at = spot(0, 0, 0), empty: Mission = { ...newMission(), slot: m.slot, look: m.look, marker: m.marker }
    if (tool.put === 'start') empty.start = at
    else if (tool.put === 'step') empty.steps = [newStep(tool.kind, at)]
    else if (tool.put === 'enemy') empty.steps = [{ ...newStep('fight', at), enemies: [newEnemy(at, like)] } as Step]
    else empty.extras = [{ ...tool.like, spot: at }]
    return pinsOf(empty)[0] ?? null
  }, [tool, m?.slot, m?.look, m?.marker, like?.char, like?.weapon, like?.spare])
  const tally = useMemo(() => {
    const all = pins.filter((p) => p.model?.kind === 'person').length, i = tool?.put === 'enemy' ? tool.step : sel?.at === 'step' ? sel.step : -1, s = m?.steps[i]
    return hasCrew(s) ? `Step ${i + 1}: ${atOnce(s)} of ${MAX_GROUP} people at once` : all ? `${all} ${all === 1 ? 'person' : 'people'} in the mission` : ''
  }, [pins, m, sel, tool])

  if (m === undefined || map === undefined) return <div className="page"><p className="muted">Loading…</p></div>
  if (m === null) return <div className="page"><h1>Mission not found</h1><p>It may have been deleted, or made on another device. <Link to="/missions">Back to missions</Link></p></div>

  const iconOf = (i: number) => pins.find((p) => p.target.at === 'step' && p.target.step === i)?.icon
  const setStep = (i: number, f: (s: any) => Step) => change((c) => ({ ...c, steps: c.steps.map((s, k) => (k === i ? f(s) : s)) }))
  const moveStep = (i: number, by: number) => {
    change((c) => { const steps = [...c.steps]; const [s] = steps.splice(i, 1); steps.splice(i + by, 0, s); return { ...c, steps } })
    setSel({ at: 'step', step: i + by, part: m.steps[i].kind === 'protect' ? -1 : 0 })
  }
  /** The one step that happens nowhere in particular. */
  const addLose = () => { setTool(null); const s = newStep('lose', spot(0, 0)); change((c) => ({ ...c, steps: [...c.steps, s] })); setSel({ at: 'step', step: m.steps.length, part: 0 }) }
  const selStep = sel?.at === 'step' ? sel.step : -1
  const read = () => void (async () => {
    setProgress('Opening your game files…')
    try { setMap(await buildCityMap(true, (d, t) => setProgress(`Reading the city: ${d} of ${t} parts`))) } catch (e) { toastError(e instanceof NeedGameFolder ? new Error('Choose your Saints Reborn folder (the one with dist/game/packfiles) to read the city.') : e) } finally { setProgress(null) }
  })()
  const save = async (from = 0) => { try { downloadBlob(await missionZip(m, from), zipName(m) + (from ? ` TEST step ${from + 1}` : '') + '.zip') } catch (e) { toastError(e) } }

  /** Which floor the selected place is on, when there is more than one. */
  const height = at && (
    <div className="row wrap small" style={{ gap: 6 }}>
      <span className="muted">At {at.x.toFixed(0)}, {at.z.toFixed(0)}{at.y === null ? ', height not read yet' : `, height ${at.y.toFixed(1)} m`}</span>
      {floors.length > 1 && (
        <select aria-label="Floor" value={String(floors.findIndex((f) => at.y !== null && Math.abs(f.y - at.y) < 0.05))} onChange={(e) => { const f = floors[+e.target.value]; if (f && sel) change((c) => withSpot(c, sel, { ...at, y: f.y })) }}>
          <option value="-1" disabled>Which floor?</option>
          {floors.map((f, i) => <option key={i} value={i}>{i ? 'Floor' : 'Lowest floor'}, {f.y.toFixed(1)} m{f.room === Infinity ? ' (open sky)' : ''}</option>)}
        </select>
      )}
    </div>
  )

  const enemyRow = (s: Step, i: number, e: Enemy, j: number): ReactNode => {
    const set = (x: Partial<Enemy>) => setStep(i, (c) => ({ ...c, enemies: c.enemies.map((o: Enemy, k: number) => (k === j ? { ...o, ...x } : o)) }))
    const on = sel?.at === 'step' && sel.step === i && sel.part === j
    return (
      <div key={j} className="mission-person">
       <div className="mission-enemy">
        <button className={'sm' + (on ? ' on' : '')} onClick={() => setSel({ at: 'step', step: i, part: j })} title="Show on the map">{j + 1}</button>
        <Pick label={`Enemy ${j + 1}: who`} value={e.char} options={CHARS.map((c) => [c, charLabel(c)] as const)} onChange={(char) => set({ char })} />
        <Pick label={`Enemy ${j + 1}: weapon`} value={e.weapon} options={ENEMY_WEAPONS.map((w) => [w, weaponLabel(w)] as const)} onChange={(weapon) => set({ weapon })} />
        <Pick label={`Enemy ${j + 1}: how tough`} value={e.tough} options={TOUGH} onChange={(tough) => set({ tough })} />
        <button className="quiet sm" aria-label={`Remove enemy ${j + 1}`} onClick={() => { setStep(i, (c) => ({ ...c, enemies: c.enemies.filter((_: Enemy, k: number) => k !== j) })); setSel(null) }}>✕</button>
       </div>
       <div className="mission-enemy">
        <Pick label={`Enemy ${j + 1}: appears`} value={comesOf(e)} options={COMES.map((c) => [c.id, c.label] as const)} onChange={(c: Comes) => set(c === 'start' ? { comes: undefined, at: undefined } : { comes: c, at: COMES.find((x) => x.id === c)!.at })} />
        {e.comes === 'time' && <NumberInput value={e.at ?? 15} min={1} max={600} step={5} suffix="s" onChange={(at) => set({ at })} />}
        {e.comes === 'near' && <NumberInput value={e.at ?? 25} min={3} max={200} step={5} suffix="m" onChange={(at) => set({ at })} />}
        {e.comes === 'wave' && <Pick label={`Enemy ${j + 1}: wave`} value={String(e.at ?? 2)} options={[2, 3, 4, 5].map((n) => [String(n), `wave ${n}`] as const)} onChange={(n) => set({ at: +n })} />}
        {(s.kind === 'fight' || (s.kind === 'protect' && !s.seconds)) && <Check checked={!e.spare} onChange={(must) => set({ spare: must ? undefined : true })}>Must be beaten</Check>}
       </div>
      </div>
    )
  }

  /** Who a friend is: for someone to protect or to bring along. */
  const friendRow = (i: number, f: Friend) => {
    const set = (x: Partial<Friend>) => setStep(i, (c) => ({ ...c, friend: { ...c.friend, ...x } }))
    return (
      <div className="mission-enemy">
        <Pick label="The person" value={f.char} options={FRIENDS} onChange={(char) => set({ char })} />
        <Pick label="Their weapon" value={f.weapon} options={FRIEND_WEAPONS} onChange={(weapon) => set({ weapon })} />
        <Pick label="How tough they are" value={f.tough} options={TOUGH} onChange={(tough) => set({ tough })} />
      </div>
    )
  }

  const stepBody = (s: Step, i: number) => (
    <div className="body">
      <Field label="What the player is told"><input value={s.text} maxLength={160} onChange={(e) => setStep(i, (c) => ({ ...c, text: e.target.value }))} /></Field>
      {s.kind === 'go' && <>
        <Field label="Size of the place"><NumberInput value={s.radius} min={1} max={50} step={0.5} suffix="m" onChange={(radius) => setStep(i, (c) => ({ ...c, radius }))} /></Field>
        {m.steps.slice(0, i).some((x) => x.kind === 'take' || x.kind === 'meet') && (
          <Field label="Arrive">
            <Pick label="Arrive" value={s.bring} options={[['', 'any way they like'], ...m.steps.slice(0, i).flatMap((x, k): (readonly [string, string])[] => (x.kind === 'take' ? [[x.id, `driving the vehicle from step ${k + 1}`] as const] : x.kind === 'meet' ? [[x.id, `with the person from step ${k + 1}`] as const] : []))]} onChange={(bring) => setStep(i, (c) => ({ ...c, bring }))} />
          </Field>
        )}
      </>}
      {s.kind === 'pickup' && <Field label="Item"><Pick label="Item" value={s.item} options={[...PICKUPS.map(([l, v]) => [v, l] as const), ...ENEMY_WEAPONS.map((w) => [w, weaponLabel(w)] as const)]} onChange={(item) => setStep(i, (c) => ({ ...c, item }))} /></Field>}
      {(s.kind === 'take' || s.kind === 'wreck') && <Field label="Vehicle"><Pick label="Vehicle" value={s.vehicle} options={VEHICLES} onChange={(vehicle) => setStep(i, (c) => ({ ...c, vehicle }))} /></Field>}
      {s.kind === 'take' && <Check checked={s.protect} onChange={(protect) => setStep(i, (c) => ({ ...c, protect }))}>The mission fails if it's destroyed later</Check>}
      {s.kind === 'hold' && <Field label="For how long"><NumberInput value={s.seconds} min={5} max={3600} step={5} suffix="s" onChange={(seconds) => setStep(i, (c) => ({ ...c, seconds }))} /></Field>}
      {(s.kind === 'protect' || s.kind === 'meet') && friendRow(i, s.friend)}
      {s.kind === 'meet' && <span className="small muted">They follow the player until a later "Go to a place" step they're brought to. The mission fails if they die or are left behind on the way.</span>}
      {s.kind === 'lose' && <Field label="How wanted the player is"><Pick label="How wanted the player is" value={String(s.stars)} options={[1, 2, 3, 4, 5].map((n) => [String(n), '★'.repeat(n)] as const)} onChange={(n) => setStep(i, (c) => ({ ...c, stars: +n }))} /></Field>}
      {s.kind === 'protect' && (
        <div className="row wrap" style={{ gap: 8 }}>
          <Pick label="Until" value={s.seconds ? 'time' : 'beaten'} options={[['beaten', 'until the attackers are beaten'], ['time', 'for some time']]} onChange={(v) => setStep(i, (c) => ({ ...c, seconds: v === 'time' ? 60 : 0 }))} />
          {s.seconds > 0 && <NumberInput value={s.seconds} min={5} max={3600} step={5} suffix="s" onChange={(seconds) => setStep(i, (c) => ({ ...c, seconds }))} />}
        </div>
      )}
      {hasCrew(s) && (
        <div className="col" style={{ gap: 6 }}>
          <span className="small muted">Enemies ({s.enemies.length} placed, {atOnce(s)} of at most {MAX_GROUP} people at once)</span>
          {s.enemies.map((e, j) => enemyRow(s, i, e, j))}
          <Check checked={!s.locals} onChange={(away) => setStep(i, (c) => ({ ...c, locals: away ? undefined : true }))}>Keep the local gang out of it</Check>
          {s.locals && <span className="small muted">Gang members who live there can join in. They shoot at rivals, so the step may win or lose itself.</span>}
          <button className="sm" disabled={s.enemies.length >= MAX_CROWD} onClick={() => setTool({ put: 'enemy', step: i })}>Add enemies on the map</button>
        </div>
      )}
      {s.kind !== 'hold' && !(s.kind === 'protect' && s.seconds > 0) && (
        <div className="row wrap" style={{ gap: 8 }}>
          <Check checked={s.timeLimit > 0} onChange={(v) => setStep(i, (c) => ({ ...c, timeLimit: v ? 120 : 0 }))}>Time limit</Check>
          {s.timeLimit > 0 && <NumberInput value={s.timeLimit} min={5} max={3600} step={5} suffix="s" onChange={(timeLimit) => setStep(i, (c) => ({ ...c, timeLimit }))} />}
        </div>
      )}
      {s.kind !== 'lose' && height}
      {i > 0 && <button className="sm" disabled={!canExport(issues)} title="A copy of the mod that begins here, so you don't have to play the steps before it again. It pays nothing." onClick={() => void save(i)}>Download a test that starts here</button>}
      {issues.filter((x) => x.at === i).map((x, k) => <span key={k} className={'small ' + (x.level === 'stop' ? 'bad' : 'warn')}>{x.text}</span>)}
    </div>
  )

  const extraRow = (e: Extra, i: number) => {
    const on = sel?.at === 'extra' && sel.extra === i, mine = issues.filter((x) => x.extra === i)
    const set = (x: Partial<Extra>) => change((c) => ({ ...c, extras: c.extras.map((o, k) => (k === i ? { ...o, ...x } : o)) }))
    const list = e.kind === 'person' ? LIBRARY[0].list : e.kind === 'vehicle' ? VEHICLES : [...LIBRARY[2].list, ...LIBRARY[3].list]
    return (
      <div key={i} className={'mission-step' + (on ? ' on' : '')}>
        <div className="head">
          <button className="quiet title" aria-expanded={on} onClick={() => setSel(on ? null : { at: 'extra', extra: i })}>
            <span>{extraName(e)}{e.kind === 'person' && <span className="small muted"> {ROLES.find(([r]) => r === e.role)?.[1]}</span>}{!!mine.length && <span className={mine.some((x) => x.level === 'stop') ? 'bad' : 'warn'}> ●</span>}</span>
          </button>
          <button className="quiet sm" aria-label={`Remove ${extraName(e)}`} onClick={() => { change((c) => ({ ...c, extras: c.extras.filter((_, k) => k !== i) })); setSel(null) }}>✕</button>
        </div>
        {on && (
          <div className="body">
            <Field label="What it is"><Pick label="What it is" value={e.type} options={list} onChange={(type) => set({ ...asExtra(e.kind, type) })} /></Field>
            {e.kind === 'person' && <>
              <Field label="They"><Pick label="They" value={e.role ?? 'bystander'} options={ROLES.filter(([r]) => r !== 'guard' || CHARS.includes(e.type))} onChange={(role) => set({ role, weapon: role === 'bystander' ? '' : e.weapon || 'beretta' })} /></Field>
              {e.role !== 'bystander' && <Field label="Weapon"><Pick label="Weapon" value={e.weapon ?? ''} options={FRIEND_WEAPONS} onChange={(weapon) => set({ weapon })} /></Field>}
              <Field label="How tough"><Pick label="How tough" value={e.tough ?? 'normal'} options={TOUGH} onChange={(tough) => set({ tough })} /></Field>
              <Check checked={!!e.vital} onChange={(vital) => set({ vital })}>The mission fails if they die</Check>
            </>}
            <Field label="Appears"><Pick label="Appears" value={e.since ?? ''} options={[['', 'from the start'], ...m.steps.map((s, k) => [s.id, `with step ${k + 1}`] as const)]} onChange={(since) => set({ since: since || undefined })} /></Field>
            {height}
            {mine.map((x, k) => <span key={k} className={'small ' + (x.level === 'stop' ? 'bad' : 'warn')}>{x.text}</span>)}
          </div>
        )}
      </div>
    )
  }

  const move = (t: Target, x: number, z: number, y: number | null, done: boolean) => change((c) => { const s = spotOf(c, t); return s ? withSpot(c, t, { ...s, x, z, y }) : c }, done)
  const turn = (t: Target, yaw: number, done: boolean) => change((c) => { const s = spotOf(c, t); return s ? withSpot(c, t, { ...s, yaw }) : c }, done)
  const missing = pins.some((p) => p.spot.y === null)
  return (
    <div className="page mission-page">
      <div className="row wrap" style={{ gap: 8 }}>
        <Link to="/missions" className="btn quiet">‹ Missions</Link>
        <input aria-label="Mission name" value={m.name} maxLength={50} style={{ fontSize: 18, fontWeight: 700, flex: '1 1 220px', maxWidth: 420 }} onChange={(e) => change((c) => ({ ...c, name: e.target.value }))} />
        <div className="seg" role="group" aria-label="View">
          <button className={flat ? '' : 'on'} aria-pressed={!flat} onClick={() => setFlat(false)}>3D</button>
          <button className={flat ? 'on' : ''} aria-pressed={flat} onClick={() => setFlat(true)}>Map</button>
        </div>
        <button disabled={!undos} onClick={undo} title="Undo (Ctrl+Z)">Undo</button>
        <button className="primary" disabled={!canExport(issues)} title={canExport(issues) ? 'A zip with the mod: unpack it into SaintsReborn/dist/mods' : 'Fix what is marked red first'} onClick={() => void save()}>Download the mod</button>
        <Status id="missions" />
      </div>
      <div className="mission-studio">
        {map ? (
          flat
            ? <MissionMap map={map} pins={pins} path={path} selected={sel} placing={hint(tool)} onPlace={(x, z) => place(x, z)} onSelect={setSel} onMove={(t, x, z, done) => move(t, x, z, null, done)} onTurn={turn} />
            : <MissionView3D map={map} pins={pins} path={path} selected={sel} placing={hint(tool)} texts={m.steps.map((s) => s.text)} ghost={ghost} tally={tally} onPlace={place} onSelect={setSel} onMove={move} onTurn={turn} onRoom={readRoom} />
        ) : (
          <div className="card col mission-map" style={{ gap: 10 }}>
            <p>The map is drawn from your own game. Read the city once (about a minute or two); it's kept on this device after that.</p>
            <div className="row"><button className="primary" disabled={!!progress} onClick={read}>Choose your game folder and read the city</button>{progress && <span className="small muted">{progress}</span>}</div>
          </div>
        )}
        <div className="mission-panel mission-library">
          <div className="card col" style={{ gap: 8 }}>
            <span className="section-title">Add to the world</span>
            <span className="small muted">People, vehicles, weapons and objects that stand around. Choose one, then click in the city.</span>
            <div className="seg" role="group" aria-label="Kind">{LIBRARY.map((l, k) => <button key={l.label} className={shelf === k ? 'on' : ''} aria-pressed={shelf === k} onClick={() => setShelf(k)}>{l.label}</button>)}</div>
            <input type="search" aria-label="Search what to add" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
            <div className="mission-shelf">
              {LIBRARY[shelf].list.filter(([, l]) => l.toLowerCase().includes(find.trim().toLowerCase())).map(([type, l]) => {
                const kind = LIBRARY[shelf].kind, on = tool?.put === 'extra' && tool.like.type === type
                return <button key={type} className={'sm' + (on ? ' on' : '')} aria-pressed={on} disabled={!map || m.extras.length >= MAX_EXTRAS} onClick={() => setTool(on ? null : { put: 'extra', like: asExtra(kind, type) })}>{l}</button>
              })}
            </div>
            {tool?.put === 'extra' && <div className="row wrap small" style={{ gap: 6 }}><span>{hint(tool)}</span><button className="sm" onClick={() => setTool(null)}>Done</button></div>}
            {!!m.extras.length && <span className="small muted">In the mission ({m.extras.length} of at most {MAX_EXTRAS})</span>}
            {m.extras.map((e, i) => extraRow(e, i))}
          </div>
        </div>
        <div className="mission-panel">
          {map && missing && (
            <div className="callout warn small col" style={{ gap: 6 }}>
              <span>{needFiles ? 'Your game files are needed to read how high the ground is at each place.' : 'Some places have no height yet (marked with a ?).'}</span>
              <button className="sm" onClick={() => void fill(true)}>Read the heights</button>
            </div>
          )}
          <div className="card col" style={{ gap: 8 }}>
            <span className="section-title">Start</span>
            <div className="row wrap" style={{ gap: 6 }}>
              <button className={tool?.put === 'start' ? 'on' : ''} disabled={!map} onClick={() => setTool({ put: 'start' })}>{m.start ? 'Move the start' : 'Place the start'}</button>
              {m.start && <button className="quiet" onClick={() => setSel({ at: 'start' })}>Show</button>}
            </div>
            {sel?.at === 'start' && height}
            {issues.filter((x) => x.at === 'start').map((x, k) => <span key={k} className={'small ' + (x.level === 'stop' ? 'bad' : 'warn')}>{x.text}</span>)}
          </div>
          <div className="card col" style={{ gap: 8 }}>
            <span className="section-title">Steps, in order</span>
            {!m.steps.length && <span className="small muted">What the player does, one after the other. Add the first one below, then click on the map.</span>}
            {m.steps.map((s, i) => {
              const mine = issues.filter((x) => x.at === i), open = selStep === i
              return (
                <div key={s.id} className={'mission-step' + (open ? ' on' : '')}>
                  <div className="head">
                    <button className="quiet title" aria-expanded={open} onClick={() => setSel(open ? null : { at: 'step', step: i, part: firstPart(m, i) })}>
                      <span className="row" style={{ gap: 6 }}>{iconOf(i) && <HudIcon name={iconOf(i)!} size={16} />}<b>{i + 1}. {stepLabel(s.kind)}</b>{!!mine.length && <span className={mine.some((x) => x.level === 'stop') ? 'bad' : 'warn'} title={mine.map((x) => x.text).join('\n')}> ●</span>}</span><span className="small muted">{s.text}</span>
                    </button>
                    <button className="quiet sm" disabled={!i} aria-label={`Move step ${i + 1} up`} onClick={() => moveStep(i, -1)}>↑</button>
                    <button className="quiet sm" disabled={i === m.steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => moveStep(i, 1)}>↓</button>
                    <button className="quiet sm" aria-label={`Delete step ${i + 1}`} onClick={() => { change((c) => ({ ...c, steps: c.steps.filter((_, k) => k !== i), extras: c.extras.map((e) => (e.since === s.id ? { ...e, since: undefined } : e)) })); setSel(null); setTool(null) }}>✕</button>
                  </div>
                  {open && stepBody(s, i)}
                </div>
              )
            })}
            <span className="small muted">Add a step</span>
            <div className="row wrap" style={{ gap: 6 }}>
              {STEP_KINDS.map((k) => <button key={k.kind} className={'sm' + (tool?.put === 'step' && tool.kind === k.kind ? ' on' : '')} disabled={!map || m.steps.length >= MAX_STEPS} title={k.what} onClick={() => k.kind === 'lose' ? addLose() : setTool({ put: 'step', kind: k.kind })}>{k.label}</button>)}
            </div>
            {tool && tool.put !== 'extra' && <div className="row wrap small" style={{ gap: 6 }}><span>{hint(tool)}</span><button className="sm" onClick={() => setTool(null)}>{tool.put === 'enemy' ? 'Done' : 'Cancel'}</button></div>}
          </div>
          <details className="card">
            <summary className="section-title">Mission settings</summary>
            <div className="col" style={{ gap: 8, marginTop: 8 }}>
              <Field label="Made by"><input value={m.author} maxLength={40} onChange={(e) => change((c) => ({ ...c, author: e.target.value }))} /></Field>
              <Field label="Starting weapons" hint="Given to the player when the mission starts, with ammo. The first one is in hand.">
                <div className="row wrap" style={{ gap: 6 }}>
                  {m.weapons.map((id) => { const l = START_WEAPONS.find((w) => w.id === id)?.label ?? id; return <button key={id} type="button" className="sm" aria-label={`Remove ${l}`} onClick={() => change((c) => ({ ...c, weapons: c.weapons.filter((w) => w !== id) }))}>{l} ✕</button> })}
                  {m.weapons.length < MAX_START_WEAPONS && <Pick label="Add a starting weapon" value="" options={[['', m.weapons.length ? 'Add another…' : 'None. Add one…'], ...START_WEAPONS.filter((w) => !m.weapons.includes(w.id)).map((w) => [w.id, w.label] as [string, string])]} onChange={(w) => w && change((c) => ({ ...c, weapons: [...c.weapons, w] }))} />}
                </div>
              </Field>
              <Field label="Cash for winning" hint="Paid the first time only."><NumberInput value={m.cash} min={0} max={100000} step={100} onChange={(cash) => change((c) => ({ ...c, cash: Math.round(cash) }))} /></Field>
              <Field label="Respect for winning"><NumberInput value={m.respect} min={0} max={10000} step={100} onChange={(respect) => change((c) => ({ ...c, respect: Math.round(respect) }))} /></Field>
              <Field label="Its look in the game" hint="The marker, the map icon and the title."><Pick label="Its look in the game" value={m.look} options={LOOKS.map((l) => [l.id, l.label] as [Look, string])} onChange={(look) => change((c) => ({ ...c, look }))} /></Field>
              <Check checked={!!m.marker} onChange={(own) => change((c) => ({ ...c, marker: own ? { color: '#20c0a0' } : undefined }))}>A marker with my own color or logo</Check>
              {m.marker && <MarkerFields marker={m.marker} onChange={(marker, done) => { if (!done || before.current || marker !== m.marker) change((c) => ({ ...c, marker }), done) }} />}
              <Field label="Its marker appears"><Pick label="Its marker appears" value={m.opens} options={[['intro', 'after the first story mission'], ['now', 'from the start of a new game']]} onChange={(opens) => change((c) => ({ ...c, opens }))} /></Field>
              <Check checked={m.noPolice} onChange={(noPolice) => change((c) => ({ ...c, noPolice }))}>Keep the police out of it</Check>
              <Check checked={m.replay} onChange={(replay) => change((c) => ({ ...c, replay }))}>Can be played again after winning</Check>
              <Field label="Text when time runs out"><input value={m.failTime} maxLength={160} onChange={(e) => change((c) => ({ ...c, failTime: e.target.value }))} /></Field>
              <Field label="Text when the vehicle is lost"><input value={m.failVehicle} maxLength={160} onChange={(e) => change((c) => ({ ...c, failVehicle: e.target.value }))} /></Field>
              <Field label="Text when someone who has to live dies"><input value={m.failFriend} maxLength={160} onChange={(e) => change((c) => ({ ...c, failFriend: e.target.value }))} /></Field>
              <Field label="Text when someone is left behind"><input value={m.failBehind} maxLength={160} onChange={(e) => change((c) => ({ ...c, failBehind: e.target.value }))} /></Field>
              <Field label="Slot" hint={`The game has ${SLOTS.length} leftover places for a new mission. Missions in different slots can be in the game together.`}><Pick label="Slot" value={m.slot} options={SLOTS.map((s, i) => [s, `Slot ${i + 1}`] as [Slot, string])} onChange={(slot) => change((c) => ({ ...c, slot }))} /></Field>
            </div>
          </details>
          <div className="card col small" style={{ gap: 6 }}>
            <span className="section-title">Checks</span>
            {issues.length ? issues.map((x, k) => (
              <button key={k} type="button" className="list-item" onClick={() => { if (typeof x.at === 'number') setSel({ at: 'step', step: x.at, part: firstPart(m, x.at) }); else if (x.extra !== undefined) setSel({ at: 'extra', extra: x.extra }); else if (x.at === 'start') setSel({ at: 'start' }) }}>
                <span className={x.level === 'stop' ? 'bad' : 'warn'}>●</span><span>{typeof x.at === 'number' ? `Step ${x.at + 1}: ` : ''}{x.text}</span>
              </button>
            )) : <span className="muted">Nothing wrong found.</span>}
            <span className="faint">As in the game's own missions, dying or being arrested fails it, and the game offers to try again. To play it: unpack the zip into SaintsReborn/dist/mods and turn on SR1 Map Studio in the mod loader. Your other missions stay in the mod. The game counts as modded while it's on. Keep a copy of your save first.</span>
          </div>
        </div>
      </div>
    </div>
  )
}
