// The mission creator: the real city from above on the left, the mission's steps on the right. Everything placed gets
// its height from the game's own floors (this device's game files), and the finished mission comes out as a mod.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MissionMap } from '../editor/MissionMap'
import { HudIcon, MissionView3D } from '../editor/MissionView3D'
import { catalogs } from '../lib/catalogs'
import { chunksIn } from '../lib/city/city'
import { downloadBlob } from '../lib/exporter'
import { buildCityMap, connectCity, loadCityMap, NeedGameFolder, workerCityFloors } from '../lib/gameObjects/client'
import type { CityMap } from '../lib/gameObjects/worker'
import { canExport, checkMission } from '../lib/mission/check'
import { pickFloor, type Floor } from '../lib/mission/floors'
import { missionZip, modFolder } from '../lib/mission/mod'
import {
  ENEMY_WEAPONS, GANGS, MAX_GROUP, MAX_STEPS, newEnemy, newStep, PICKUPS, SLOTS, spot, STEP_KINDS, stepCentre, stepLabel,
  type Enemy, type Extra, type Mission, type Slot, type Step, type StepKind, type Toughness,
} from '../lib/mission/model'
import { charLabel, pinsOf, spotOf, withSpot, type Target } from '../lib/mission/pins'
import { getMission, listMissions, saveMission } from '../lib/mission/store'
import { Check, Field, NumberInput, Status, toast, toastError } from '../ui'

/** What the next click on the map puts down. */
type Tool = { put: 'start' } | { put: 'step'; kind: StepKind } | { put: 'enemy'; step: number } | { put: Extra['kind'] }

const HINT: Record<StepKind, string> = {
  go: 'Click where the player has to go.', fight: 'Click where the first enemy stands.', pickup: 'Click where the item lies.', take: 'Click where the vehicle is parked.', wreck: 'Click where the vehicle is parked.', hold: 'Click where the first enemy stands.',
}
const hint = (t: Tool | null) => !t ? '' : t.put === 'start' ? 'Click where the mission starts.' : t.put === 'step' ? HINT[t.kind] : t.put === 'enemy' ? 'Click where each enemy stands. Press Done when the group is complete.' : t.put === 'item' ? 'Click where the weapon lies.' : 'Click where the vehicle is parked.'

const CHARS = catalogs.human_char_types.filter((c) => GANGS.some((g) => c.toUpperCase().startsWith(g.prefix)))
const weaponLabel = (id: string) => catalogs.weapons.find(([, w]) => w.toLowerCase() === id.toLowerCase())?.[0] ?? id
const TOUGH: [Toughness, string][] = [['normal', 'Normal'], ['tough', 'Tough'], ['boss', 'Boss']]

function Pick<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {!options.some(([v]) => v === value) && <option value={value}>{value}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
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
    setSel((c) => (c && spotOf(p, c) ? c : c?.at === 'step' && p.steps[c.step] ? { ...c, part: 0 } : null))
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
  const place = (x: number, z: number, y: number | null = null) => {
    if (!tool || !m) return
    const here = spot(Math.round(x * 100) / 100, Math.round(z * 100) / 100, y)
    let t: Target
    if (tool.put === 'start') { t = { at: 'start' }; change((c) => ({ ...c, start: { ...here, yaw: c.start?.yaw ?? 0 } })) }
    else if (tool.put === 'step') { t = { at: 'step', step: m.steps.length, part: 0 }; const s = newStep(tool.kind, here); change((c) => ({ ...c, steps: [...c.steps, s] })) }
    else if (tool.put === 'enemy') {
      const s = m.steps[tool.step]
      if (!s || (s.kind !== 'fight' && s.kind !== 'hold')) return setTool(null)
      t = { at: 'step', step: tool.step, part: s.enemies.length }
      const e = newEnemy(here, s.enemies[s.enemies.length - 1])
      change((c) => ({ ...c, steps: c.steps.map((x, i) => (i === tool.step ? { ...s, enemies: [...s.enemies, e] } : x)) }))
    } else { t = { at: 'extra', extra: m.extras.length }; const kind = tool.put; change((c) => ({ ...c, extras: [...c.extras, { kind, type: kind === 'item' ? 'ak47' : 'car_2dr_standard02', spot: here }] })) }
    setSel(t)
    // A group goes on taking clicks until it's done; everything else is one click.
    if (tool.put === 'step' && (tool.kind === 'fight' || tool.kind === 'hold')) setTool({ put: 'enemy', step: m.steps.length })
    else if (tool.put !== 'enemy' || (t.at === 'step' && t.part + 1 >= MAX_GROUP)) setTool(null)
  }

  const issues = useMemo(() => (m ? checkMission(m, others) : []), [m, others])
  const pins = useMemo(() => (m ? pinsOf(m) : []), [m])
  const path = useMemo(() => (m ? [...(m.start ? [m.start] : []), ...m.steps.flatMap((s) => { const c = stepCentre(s); return c ? [c] : [] })] : []), [m])

  if (m === undefined || map === undefined) return <div className="page"><p className="muted">Loading…</p></div>
  if (m === null) return <div className="page"><h1>Mission not found</h1><p>It may have been deleted, or made on another device. <Link to="/missions">Back to missions</Link></p></div>

  const iconOf = (i: number) => pins.find((p) => p.target.at === 'step' && p.target.step === i)?.icon
  const setStep = (i: number, f: (s: any) => Step) => change((c) => ({ ...c, steps: c.steps.map((s, k) => (k === i ? f(s) : s)) }))
  const moveStep = (i: number, by: number) => {
    change((c) => { const steps = [...c.steps]; const [s] = steps.splice(i, 1); steps.splice(i + by, 0, s); return { ...c, steps } })
    setSel({ at: 'step', step: i + by, part: 0 })
  }
  const selStep = sel?.at === 'step' ? sel.step : -1
  const read = () => void (async () => {
    setProgress('Opening your game files…')
    try { setMap(await buildCityMap(true, (d, t) => setProgress(`Reading the city: ${d} of ${t} parts`))) } catch (e) { toastError(e instanceof NeedGameFolder ? new Error('Choose your Saints Reborn folder (the one with dist/game/packfiles) to read the city.') : e) } finally { setProgress(null) }
  })()
  const save = async () => { try { downloadBlob(await missionZip(m), modFolder(m) + '.zip') } catch (e) { toastError(e) } }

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

  const enemyRow = (i: number, e: Enemy, j: number): ReactNode => {
    const set = (x: Partial<Enemy>) => setStep(i, (c) => ({ ...c, enemies: c.enemies.map((o: Enemy, k: number) => (k === j ? { ...o, ...x } : o)) }))
    const on = sel?.at === 'step' && sel.step === i && sel.part === j
    return (
      <div key={j} className="mission-enemy">
        <button className={'sm' + (on ? ' on' : '')} onClick={() => setSel({ at: 'step', step: i, part: j })} title="Show on the map">{j + 1}</button>
        <Pick label={`Enemy ${j + 1}: who`} value={e.char} options={CHARS.map((c) => [c, charLabel(c)] as const)} onChange={(char) => set({ char })} />
        <Pick label={`Enemy ${j + 1}: weapon`} value={e.weapon} options={ENEMY_WEAPONS.map((w) => [w, weaponLabel(w)] as const)} onChange={(weapon) => set({ weapon })} />
        <Pick label={`Enemy ${j + 1}: how tough`} value={e.tough} options={TOUGH} onChange={(tough) => set({ tough })} />
        <button className="quiet sm" aria-label={`Remove enemy ${j + 1}`} onClick={() => { setStep(i, (c) => ({ ...c, enemies: c.enemies.filter((_: Enemy, k: number) => k !== j) })); setSel(null) }}>✕</button>
      </div>
    )
  }

  const stepBody = (s: Step, i: number) => (
    <div className="body">
      <Field label="What the player is told"><input value={s.text} maxLength={160} onChange={(e) => setStep(i, (c) => ({ ...c, text: e.target.value }))} /></Field>
      {s.kind === 'go' && <>
        <Field label="Size of the place"><NumberInput value={s.radius} min={1} max={50} step={0.5} suffix="m" onChange={(radius) => setStep(i, (c) => ({ ...c, radius }))} /></Field>
        {m.steps.slice(0, i).some((x) => x.kind === 'take') && (
          <Field label="Arrive">
            <Pick label="Arrive" value={s.bring} options={[['', 'any way they like'], ...m.steps.slice(0, i).flatMap((x, k) => (x.kind === 'take' ? [[x.id, `driving the vehicle from step ${k + 1}`] as const] : []))]} onChange={(bring) => setStep(i, (c) => ({ ...c, bring }))} />
          </Field>
        )}
      </>}
      {s.kind === 'pickup' && <Field label="Item"><Pick label="Item" value={s.item} options={[...PICKUPS.map(([l, v]) => [v, l] as const), ...ENEMY_WEAPONS.map((w) => [w, weaponLabel(w)] as const)]} onChange={(item) => setStep(i, (c) => ({ ...c, item }))} /></Field>}
      {(s.kind === 'take' || s.kind === 'wreck') && <Field label="Vehicle"><Pick label="Vehicle" value={s.vehicle} options={VEHICLES} onChange={(vehicle) => setStep(i, (c) => ({ ...c, vehicle }))} /></Field>}
      {s.kind === 'take' && <Check checked={s.protect} onChange={(protect) => setStep(i, (c) => ({ ...c, protect }))}>The mission fails if it's destroyed later</Check>}
      {s.kind === 'hold' && <Field label="For how long"><NumberInput value={s.seconds} min={5} max={3600} step={5} suffix="s" onChange={(seconds) => setStep(i, (c) => ({ ...c, seconds }))} /></Field>}
      {(s.kind === 'fight' || s.kind === 'hold') && (
        <div className="col" style={{ gap: 6 }}>
          <span className="small muted">Enemies ({s.enemies.length} of at most {MAX_GROUP})</span>
          {s.enemies.map((e, j) => enemyRow(i, e, j))}
          <button className="sm" disabled={s.enemies.length >= MAX_GROUP} onClick={() => setTool({ put: 'enemy', step: i })}>Add enemies on the map</button>
        </div>
      )}
      {s.kind !== 'hold' && (
        <div className="row wrap" style={{ gap: 8 }}>
          <Check checked={s.timeLimit > 0} onChange={(v) => setStep(i, (c) => ({ ...c, timeLimit: v ? 120 : 0 }))}>Time limit</Check>
          {s.timeLimit > 0 && <NumberInput value={s.timeLimit} min={5} max={3600} step={5} suffix="s" onChange={(timeLimit) => setStep(i, (c) => ({ ...c, timeLimit }))} />}
        </div>
      )}
      {height}
      {issues.filter((x) => x.at === i).map((x, k) => <span key={k} className={'small ' + (x.level === 'stop' ? 'bad' : 'warn')}>{x.text}</span>)}
    </div>
  )

  const move = (t: Target, x: number, z: number, y: number | null, done: boolean) => change((c) => { const s = spotOf(c, t); return s ? withSpot(c, t, { ...s, x, z, y }) : c }, done)
  const turn = (t: Target, yaw: number, done: boolean) => change((c) => { const s = spotOf(c, t); return s ? withSpot(c, t, { ...s, yaw }) : c }, done)
  const missing = pins.some((p) => p.spot.y === null)
  return (
    <div className="page">
      <div className="row wrap" style={{ gap: 8, marginBottom: 10 }}>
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
      <div className="city-layout">
        {map ? (
          flat
            ? <MissionMap map={map} pins={pins} path={path} selected={sel} placing={hint(tool)} onPlace={place} onSelect={setSel} onMove={(t, x, z, done) => move(t, x, z, null, done)} onTurn={turn} />
            : <MissionView3D map={map} pins={pins} path={path} selected={sel} placing={hint(tool)} texts={m.steps.map((s) => s.text)} onPlace={place} onSelect={setSel} onMove={move} onTurn={turn} />
        ) : (
          <div className="card col mission-map" style={{ gap: 10 }}>
            <p>The map is drawn from your own game. Read the city once (about a minute or two); it's kept on this device after that.</p>
            <div className="row"><button className="primary" disabled={!!progress} onClick={read}>Choose your game folder and read the city</button>{progress && <span className="small muted">{progress}</span>}</div>
          </div>
        )}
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
                    <button className="quiet title" aria-expanded={open} onClick={() => setSel(open ? null : { at: 'step', step: i, part: 0 })}>
                      <span className="row" style={{ gap: 6 }}>{iconOf(i) && <HudIcon name={iconOf(i)!} size={16} />}<b>{i + 1}. {stepLabel(s.kind)}</b>{!!mine.length && <span className={mine.some((x) => x.level === 'stop') ? 'bad' : 'warn'} title={mine.map((x) => x.text).join('\n')}> ●</span>}</span><span className="small muted">{s.text}</span>
                    </button>
                    <button className="quiet sm" disabled={!i} aria-label={`Move step ${i + 1} up`} onClick={() => moveStep(i, -1)}>↑</button>
                    <button className="quiet sm" disabled={i === m.steps.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => moveStep(i, 1)}>↓</button>
                    <button className="quiet sm" aria-label={`Delete step ${i + 1}`} onClick={() => { change((c) => ({ ...c, steps: c.steps.filter((_, k) => k !== i) })); setSel(null); setTool(null) }}>✕</button>
                  </div>
                  {open && stepBody(s, i)}
                </div>
              )
            })}
            <span className="small muted">Add a step</span>
            <div className="row wrap" style={{ gap: 6 }}>
              {STEP_KINDS.map((k) => <button key={k.kind} className={'sm' + (tool?.put === 'step' && tool.kind === k.kind ? ' on' : '')} disabled={!map || m.steps.length >= MAX_STEPS} title={k.what} onClick={() => setTool({ put: 'step', kind: k.kind })}>{k.label}</button>)}
            </div>
            {tool && <div className="row wrap small" style={{ gap: 6 }}><span>{hint(tool)}</span><button className="sm" onClick={() => setTool(null)}>{tool.put === 'enemy' ? 'Done' : 'Cancel'}</button></div>}
          </div>
          <div className="card col" style={{ gap: 8 }}>
            <span className="section-title">There from the start</span>
            {m.extras.map((e, i) => (
              <div key={i} className="row wrap" style={{ gap: 4 }}>
                <button className={'sm' + (sel?.at === 'extra' && sel.extra === i ? ' on' : '')} onClick={() => setSel({ at: 'extra', extra: i })}>{e.kind === 'item' ? 'Weapon' : 'Vehicle'}</button>
                <Pick label={e.kind === 'item' ? 'Weapon' : 'Vehicle'} value={e.type} options={e.kind === 'item' ? ENEMY_WEAPONS.map((w) => [w, weaponLabel(w)] as const) : VEHICLES} onChange={(type) => change((c) => ({ ...c, extras: c.extras.map((x, k) => (k === i ? { ...x, type } : x)) }))} />
                <button className="quiet sm" aria-label="Remove" onClick={() => { change((c) => ({ ...c, extras: c.extras.filter((_, k) => k !== i) })); setSel(null) }}>✕</button>
              </div>
            ))}
            {sel?.at === 'extra' && height}
            <div className="row wrap" style={{ gap: 6 }}>
              <button className={'sm' + (tool?.put === 'item' ? ' on' : '')} disabled={!map} onClick={() => setTool({ put: 'item' })}>Weapon on the ground</button>
              <button className={'sm' + (tool?.put === 'vehicle' ? ' on' : '')} disabled={!map} onClick={() => setTool({ put: 'vehicle' })}>Parked vehicle</button>
            </div>
          </div>
          <details className="card">
            <summary className="section-title">Mission settings</summary>
            <div className="col" style={{ gap: 8, marginTop: 8 }}>
              <Field label="Made by"><input value={m.author} maxLength={40} onChange={(e) => change((c) => ({ ...c, author: e.target.value }))} /></Field>
              <Field label="Cash for winning" hint="Paid the first time only."><NumberInput value={m.cash} min={0} max={100000} step={100} onChange={(cash) => change((c) => ({ ...c, cash: Math.round(cash) }))} /></Field>
              <Field label="Respect for winning"><NumberInput value={m.respect} min={0} max={10000} step={100} onChange={(respect) => change((c) => ({ ...c, respect: Math.round(respect) }))} /></Field>
              <Field label="Its marker appears"><Pick label="Its marker appears" value={m.opens} options={[['intro', 'after the first story mission'], ['now', 'from the start of a new game']]} onChange={(opens) => change((c) => ({ ...c, opens }))} /></Field>
              <Check checked={m.noPolice} onChange={(noPolice) => change((c) => ({ ...c, noPolice }))}>Keep the police out of it</Check>
              <Check checked={m.replay} onChange={(replay) => change((c) => ({ ...c, replay }))}>Can be played again after winning</Check>
              <Field label="Text when time runs out"><input value={m.failTime} maxLength={160} onChange={(e) => change((c) => ({ ...c, failTime: e.target.value }))} /></Field>
              <Field label="Text when the vehicle is lost"><input value={m.failVehicle} maxLength={160} onChange={(e) => change((c) => ({ ...c, failVehicle: e.target.value }))} /></Field>
              <Field label="Slot" hint={`The game has ${SLOTS.length} leftover places for a new mission. Missions in different slots can be turned on together.`}><Pick label="Slot" value={m.slot} options={SLOTS.map((s, i) => [s, `Slot ${i + 1}`] as [Slot, string])} onChange={(slot) => change((c) => ({ ...c, slot }))} /></Field>
            </div>
          </details>
          <div className="card col small" style={{ gap: 6 }}>
            <span className="section-title">Checks</span>
            {issues.length ? issues.map((x, k) => (
              <button key={k} type="button" className="list-item" onClick={() => { if (typeof x.at === 'number') setSel({ at: 'step', step: x.at, part: 0 }); else if (x.at === 'start') setSel({ at: 'start' }) }}>
                <span className={x.level === 'stop' ? 'bad' : 'warn'}>●</span><span>{typeof x.at === 'number' ? `Step ${x.at + 1}: ` : ''}{x.text}</span>
              </button>
            )) : <span className="muted">Nothing wrong found.</span>}
            <span className="faint">As in the game's own missions, dying or being arrested fails it, and the game offers to try again. To play it: unpack the zip into SaintsReborn/dist/mods and turn it on in the mod loader. The game counts as modded while it's on. Keep a copy of your save first.</span>
          </div>
        </div>
      </div>
    </div>
  )
}
