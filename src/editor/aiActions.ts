// Carries out the edits an AI chat reply asks for, as one undo step.
import { useEditor, currentProject, editJob, isCommand, isCurrent, manualEdits, mirrorCentreNow, onSameMap, startRun, stillCurrent, withoutMirror, JobCancelled, JobTooLong, JOB_TIME_LIMIT, MapChanged, type HistoryEntry, type Run } from './store'
import type { Project } from '../lib/project'
import { create } from 'zustand'
import { getViewer } from './Viewport'
import * as actions from './actions'
import { ALL_PREFABS } from '../lib/prefabRegistry'
import { SHAPE_PRESETS } from '../lib/shapes'
import { catalogs } from '../lib/catalogs'
import { GAME_MODES, isGlass, newLight, uid, type GameMode, type Vec3 } from '../lib/project'
import { KINDS, defaultParams, type TextureKind } from '../lib/procedural'
import { relevantGameObjects, type AiAction } from '../lib/aiChat'
import { expandPlacement, findMarkerTwin, findTwin, lightPatch, lightTargets, markerPatch, markerTargets, resolveTarget, symmetricPlan, twinItem, twinMarker } from '../lib/aiEdits'
import { makePhysicsProps as physicsProps } from './physicsActions'
import { PRESET_BY_KEY } from '../lib/physicsProps'
import { AMBIENCE_OPTIONS } from '../lib/mapFeatures'
import { faceMiddle } from '../lib/markerPlacer'
import { loadLibrary, niceName, paintMaterial as paint } from './paint'
import { spreadSpawns, weaponSpots } from '../lib/markerPlacer'
import { useHealth } from './health'
import type { Swatch } from './store'

// The AI's own edits aren't mirrored (it places both halves itself when asked, mirror: true): every edit command it
// calls runs inside withoutMirror, and its own updates say noMirror. The user's edits meanwhile are mirrored as usual.
// An async command edits after an await, outside withoutMirror: only ones made with command() carry it there, so
// any other is refused here rather than quietly mirrored.
export const quiet = <F extends (...a: never[]) => unknown>(f: F, name = f.name): F => ((...a: Parameters<F>) => {
  // Refused before it starts: once running, its edits would already be on their way, mirrored.
  const refuse = () => new Error(`${name} is async but not made with command(): its edits would be mirrored`)
  if (f.constructor.name === 'AsyncFunction' && !isCommand(f)) throw refuse()
  return withoutMirror(() => {
    const out = f(...a)
    // A plain function that hands back a promise can only be caught after the call: its own failure isn't left unheard.
    if (out instanceof Promise && !isCommand(f)) { out.catch(() => {}); throw refuse() }
    return out
  })
}) as F
/** The middle the AI's twins pair about: mirror mode's while it's on (the one the Build tab counts with), else the
 *  origin, as the AI's own map description says (aiChat.ts describeMap). */
export const aiMiddle = (): [number, number] => (useEditor.getState().mirror ? mirrorCentreNow() ?? [0, 0] : [0, 0])

let quietActs: typeof actions | null = null
/** The editor's commands, each run as the AI's (built once, on first use). */
const acts = () => (quietActs ??= Object.fromEntries(Object.entries(actions).map(([k, v]) => [k, typeof v === 'function' ? quiet(v as () => unknown, k) : v])) as unknown as typeof actions)
const paintMaterial = quiet(paint, 'paintMaterial'), makePhysicsProps = quiet(physicsProps, 'makePhysicsProps')
const gameObjects = async () => quiet((await import('./gameObjectActions')).placeGameObject, 'placeGameObject')

const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const TWIN_MARKER: Record<string, string> = { 'Red team spawn': 'Blue team spawn', 'Blue team spawn': 'Red team spawn' }
const weapons = () => new Set(catalogs.weapons.map(([, id]) => id))
/** The game's lists a marker edit is checked against. */
const markerLists = () => ({ weapons: catalogs.weapons.map(([, id]) => id), vehicles: catalogs.vehicles.map(([, id]) => id), chars: catalogs.human_char_types, specials: catalogs.special_spawn_types })

/** The surface height under (x, z), or the usual ground height. */
const floorAt = (x: number, z: number) => getViewer()?.surfaceBelow(x, 1e4, z) ?? 1

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** A texture by name: the starter library (id or name), a generated kind, or one already in the map. */
const HEX = /^#[0-9a-f]{6}$/i

/** A texture by name; with colours, a generated one in those colours (a library photo can't be recoloured). */
async function swatchFor(name: string, tint: { color?: unknown; accent?: unknown } = {}): Promise<Swatch | null> {
  const want = squash(name)
  if (!want) return null
  const color = HEX.test(String(tint.color)) ? String(tint.color) : '', accent = HEX.test(String(tint.accent)) ? String(tint.accent) : ''
  if (color || accent) {
    const kind = (Object.keys(KINDS) as TextureKind[]).find((k) => squash(k) === want || squash(KINDS[k].label) === want || want.includes(squash(k)))
      ?? 'concrete'
    const params = { ...defaultParams(kind, 1024), ...(color ? { color } : {}), ...(accent ? { accent } : {}) }
    return { key: `gen:${kind}:${color}:${accent}`, label: KINDS[kind].label, surface: KINDS[kind].surface, source: { kind: 'generated', params } }
  }
  const lib = await loadLibrary().catch(() => [])
  const l = lib.find((t) => squash(t.id) === want) ?? lib.find((t) => squash(t.name) === want)
  if (l) return { key: 'lib:' + l.id, label: l.name, surface: l.surface, source: { kind: 'library', id: l.id } }
  const kind = (Object.keys(KINDS) as TextureKind[]).find((k) => squash(k) === want || squash(KINDS[k].label) === want)
  if (kind) return { key: 'gen:' + kind, label: KINDS[kind].label, surface: KINDS[kind].surface, source: { kind: 'generated', params: defaultParams(kind, 1024) } }
  for (const it of currentProject()?.scene_items ?? []) for (const [mat, vpath] of Object.entries(it.textures || {})) {
    if (vpath && squash(niceName(vpath)) === want) return { key: 'file:' + vpath, label: niceName(vpath), surface: it.surface_ids?.[mat] ?? 0, source: { kind: 'file', vpath } }
  }
  // Last try: a library texture whose name has the word in it ("brick" finds Red brick).
  const part = lib.find((t) => squash(t.name).includes(want) || squash(t.id).includes(want))
  return part ? { key: 'lib:' + part.id, label: part.name, surface: part.surface, source: { kind: 'library', id: part.id } } : null
}

/**
 * Runs the actions as one undo step called `label`; returns how many were done and what was skipped. An edit job:
 * it waits for Fix all to end, and Fix all waits for it, as it rewrites the undo list from where it started. Mirror
 * mode's copying is off: the AI places both halves itself when asked (mirror: true).
 */
export async function runAiActions(actions: AiAction[], label: string, opts: { limit?: number; signal?: AbortSignal; key?: string } = {}): Promise<AiOutcome> {
  const out: AiResult = { done: 0, skipped: [] }
  let stopped: AiOutcome['stopped']
  // Listed while it runs (or waits its turn) under `key`, so its Cancel is found wherever it is shown: the chat, a
  // review card, or the editor's note while the chat is closed.
  const cancel = new AbortController()
  opts.signal?.addEventListener('abort', () => cancel.abort(), { once: true })
  if (opts.signal?.aborted) cancel.abort()
  const me: AiApplying = { key: opts.key ?? 'other', label, projectId: currentProject()?.id, stop: () => cancel.abort() }
  useAiApplying.setState((s) => ({ running: [...s.running, me] }))
  try {
    // Stopped by its time or its Cancel: what it did by then is one undo step at once, before the next job begins.
    await editJob(() => applyAiActions(actions, label, out), { limit: opts.limit ?? JOB_TIME_LIMIT, signal: cancel.signal, onStop: () => oneStep(out, label) })
  } catch (err) {
    // Queued on a map since left, past the job's time, or cancelled: what it did so far stays, the rest is left out.
    if (err instanceof MapChanged) { stopped = 'map'; out.skipped.push('another map was opened') }
    else if (err instanceof JobTooLong) { stopped = 'time'; out.skipped.push(`the rest (it took over ${Math.round(err.limit / 60_000)} minutes)`) }
    else if (err instanceof JobCancelled) { stopped = 'cancel'; out.skipped.push('the rest (cancelled)') }
    else throw err
  } finally {
    useAiApplying.setState((s) => ({ running: s.running.filter((x) => x !== me) }))
  }
  if (!stopped && out.skipped.includes(MAP_OPENED)) stopped = 'map'
  return { done: out.done, skipped: [...out.skipped], ...(stopped ? { stopped } : {}) }
}

/** What a reply did; `stopped` when it ended before all of it (its time, its Cancel, another map opened). */
export interface AiOutcome { done: number; skipped: string[]; stopped?: 'time' | 'cancel' | 'map' }
const MAP_OPENED = 'another map was opened'

/** An AI reply's edits being made or waiting their turn: who started it (`key`), on which map, and how to stop it. */
export interface AiApplying { key: string; label: string; projectId?: string; stop: () => void }
/** The AI replies being applied now. It outlives the chat, so a reply applying while the chat is closed can be stopped. */
export const useAiApplying = create<{ running: AiApplying[] }>(() => ({ running: [] }))
/** The AI replies being applied to the open map (one still settling on a map left meanwhile ends by itself). */
export function useAiRunning(): AiApplying[] {
  const id = useEditor((s) => s.project?.id)
  const running = useAiApplying((s) => s.running)
  return running.filter((r) => r.projectId === id)
}
/** Stops the open map's replies (a reply on a map left meanwhile ends by itself). */
export const stopMapAiEdits = () => {
  const id = useEditor.getState().project?.id
  useAiApplying.getState().running.filter((r) => r.projectId === id).forEach((r) => r.stop())
}
/** Stops the replies started under one of `keys` (none: every one). */
export const stopAiEdits = (...keys: string[]) => useAiApplying.getState().running.filter((r) => !keys.length || keys.includes(r.key)).forEach((r) => r.stop())

interface AiResult {
  done: number
  skipped: string[]
  /** Where the reply began: the last undo step then (none: an empty list), the map then, its run, and the user's edits so far. */
  start?: { top: HistoryEntry | null; project: Project; run: Run; manual: number }
}

/**
 * Everything the reply did becomes one step on the undo list (still on its map only). Not when the user edited,
 * undid or redid meanwhile: their steps sit among the reply's, so the reply's stay as they are, and undoing them
 * never takes the user's edits too.
 */
function oneStep(out: AiResult, label: string) {
  const b = out.start
  if (!b || !onSameMap(b.run) || manualEdits() !== b.manual) return
  const { past } = useEditor.getState()
  // Its steps are the ones after the step on top when it began (the list keeps its last 150, so its length can stay
  // the same); if that step has dropped off the list, so did where the reply began, and its steps stay as they are.
  const at = b.top ? past.lastIndexOf(b.top) : -1
  if (b.top && at < 0) return
  if (past.length > at + 1) useEditor.setState({ past: [...past.slice(0, at + 1), { project: b.project, label }], future: [] })
}

/** Applies the actions, counting into `out` as it goes (so a reply that runs out of time still says what it did). */
async function applyAiActions(actions: AiAction[], label: string, out: AiResult): Promise<void> {
  const act = acts()
  const st = { ...useEditor.getState(), update: ((l, r, o) => useEditor.getState().update(l, r, { ...o, noMirror: true })) as ReturnType<typeof useEditor.getState>['update'] }
  if (!st.project) { out.skipped.push('No map is open.'); return }
  // Another map opened mid-reply, or the reply was stopped: the edits left aren't made. Every helper it calls gets
  // this run and checks it after each load, and so does every step here after an await or in a loop.
  const run = startRun()
  out.start = { top: st.past[st.past.length - 1] ?? null, project: st.project, run, manual: manualEdits() }
  const live = () => stillCurrent(run)
  const skipped = out.skipped
  const deletes = new Set<number>()
  const count = () => currentProject()!.scene_items.length
  const item = (i: unknown) => (Number.isInteger(i) && (i as number) >= 0 && (i as number) < count() ? (i as number) : null)
  // Each placement, plus its twin across the middle when asked.
  const spots = (x: number, z: number, turn: number, mirror?: boolean): [number, number, number, boolean][] => {
    const [cx, cz] = aiMiddle()
    return mirror && (Math.abs(x - cx) > 0.5 || Math.abs(z - cz) > 0.5) ? [[x, z, turn, false], [2 * cx - x, 2 * cz - z, (turn + 180) % 360, true]] : [[x, z, turn, false]]
  }

  // Lines and rings expand into more edits in place.
  const queue = [...actions]
  for (let n = 0; n < queue.length && n < 400; n++) {
    if (!isCurrent(run)) break
    const a = queue[n]
    try {
      switch (a.do) {
        case 'add_prefab': {
          if (!ALL_PREFABS[a.key]) { skipped.push(`unknown prefab "${a.key}"`); break }
          for (const [x, z, rot] of spots(num(a.x), num(a.z), num(a.turn), a.mirror)) {
            live()
            await act.addPrefab(a.key, [x, 0, z], floorAt(x, z), { rot, params: a.settings }, run); out.done++
          }
          break
        }
        case 'fill_game_objects': {
          const { loadIndex } = await import('../lib/gameObjects/client')
          const entries = await loadIndex()
          live()
          if (!entries?.length) { skipped.push('the game object library is not loaded (From my game)'); break }
          const { varietyPick } = await import('../lib/gameObjects/tags')
          live()
          const n = Math.max(1, Math.min(40, Math.round(num(a.count, 12))))
          const mirror = a.mirror !== false, half = mirror ? Math.ceil(n / 2) : n
          const picks = varietyPick(entries, Array.isArray(a.tags) ? a.tags.map(String) : [], half, 4)
          if (!picks.length) { skipped.push(`no game objects tagged ${(a.tags ?? []).join(', ')}`); break }
          const viewer = getViewer()
          const at = weaponSpots(currentProject()!, viewer ? (i) => viewer.itemBounds(i) : undefined, picks.length, a.where === 'middle' || a.where === 'ends' ? a.where : 'spread')
          if (at.length < picks.length) skipped.push(`room for ${at.length} of ${picks.length}`)
          const placeGameObject = await gameObjects()
          live()
          for (const [i, p] of at.entries()) {
            const turn = Math.round(Math.random() * 8) * 45
            for (const [x, z, rot] of spots(p[0], p[2], turn, mirror)) { live(); await placeGameObject(picks[i].id, [x, 0, z], floorAt(x, z), rot, run); out.done++ }
          }
          break
        }
        case 'add_game_object': {
          const { loadIndex } = await import('../lib/gameObjects/client')
          const { searchable } = await import('../lib/gameObjects/tags')
          const entries = await loadIndex()
          live()
          if (!entries?.length) { skipped.push('the game object library is not loaded (From my game)'); break }
          const e = entries.find((x) => x.id === a.id) ?? (a.name ? relevantGameObjects(entries.map(searchable), String(a.name), 1)[0] : undefined)
          if (!e) { skipped.push(`no game object "${a.id ?? a.name}"`); break }
          const placeGameObject = await gameObjects()
          live()
          for (const [x, z, rot] of spots(num(a.x), num(a.z), num(a.turn), a.mirror)) { live(); await placeGameObject(e.id, [x, 0, z], floorAt(x, z), rot, run); out.done++ }
          break
        }
        case 'add_assembly': {
          const { addAssembly } = await import('./assemblyActions')
          live()
          const add = quiet(addAssembly, 'addAssembly')
          for (const [x, z, rot] of spots(num(a.x), num(a.z), num(a.turn), a.mirror)) { live(); await add(String(a.id), x, z, floorAt(x, z), rot, run); out.done++ }
          break
        }
        case 'join_game_object': {
          const i = item(a.index)
          if (i === null) { skipped.push(`no object ${a.index}`); break }
          const { joinObject } = await import('./assemblyActions')
          live()
          await quiet(joinObject, 'joinObject')(i, String(a.id), Math.max(0, Math.round(num(a.spot))), run); out.done++
          break
        }
        case 'add_shape': {
          if (!SHAPE_PRESETS[a.shape]) { skipped.push(`unknown shape "${a.shape}"`); break }
          const size = Array.isArray(a.size) && a.size.length === 3 ? a.size.map((v) => num(v, 1)) as Vec3 : undefined
          for (const [x, z, rot] of spots(num(a.x), num(a.z), num(a.turn), a.mirror)) {
            live()
            await act.addShape(a.shape, [x, 0, z], floorAt(x, z), { rot, size }, run); out.done++
          }
          break
        }
        case 'move': {
          const i = item(a.index)
          if (i === null) { skipped.push(`no object ${a.index}`); break }
          st.update('Move', (d) => {
            const p = d.scene_items[i].position
            d.scene_items[i].position = [num(a.x, p[0]) + num(a.dx), num(a.y, p[1]) + num(a.dy), num(a.z, p[2]) + num(a.dz)]
          })
          out.done++
          break
        }
        case 'turn': {
          const i = item(a.index)
          if (i === null) { skipped.push(`no object ${a.index}`); break }
          st.update('Turn', (d) => { const r = d.scene_items[i].rotation; r[1] = ((r[1] + num(a.degrees)) % 360 + 360) % 360 })
          out.done++
          break
        }
        case 'scale': {
          const i = item(a.index), f = num(a.factor, 1)
          if (i === null || f <= 0 || f > 20) { skipped.push(`can't scale ${a.index} by ${a.factor}`); break }
          st.update('Scale', (d) => { d.scene_items[i].scale = +(d.scene_items[i].scale * f).toFixed(5) })
          out.done++
          break
        }
        case 'duplicate': {
          const i = item(a.index)
          if (i === null) { skipped.push(`no object ${a.index}`); break }
          // The copy goes last, so the indices in the rest of the edits still fit; with a move of its own it starts from the same spot.
          const n = currentProject()!.scene_items.length
          act.duplicateItem(i, a.dx || a.dz ? 0 : undefined, n)
          if (a.dx || a.dz) st.update('Move', (d) => { const p = d.scene_items[n].position; d.scene_items[n].position = [p[0] + num(a.dx), p[1], p[2] + num(a.dz)] })
          out.done++
          break
        }
        case 'prefab_settings': {
          const i = item(a.index)
          if (i === null || !currentProject()!.scene_items[i].prefab) { skipped.push(`object ${a.index} isn't a prefab`); break }
          await act.updatePrefab(i, a.settings ?? {}, run)
          out.done++
          break
        }
        case 'delete': {
          const ids = resolveTarget(currentProject()!, a)
          if (!ids.length) { skipped.push('nothing matched to delete'); break }
          for (const k of ids) deletes.add(k)
          break
        }
        case 'add_marker': {
          if (!catalogs.marker_types.includes(a.type)) { skipped.push(`unknown marker "${a.type}"`); break }
          if (a.type === 'Weapon pickup' && !weapons().has(a.weapon ?? '')) { skipped.push(`unknown weapon "${a.weapon}"`); break }
          for (const [x, z, , twin] of spots(num(a.x), num(a.z), 0, a.mirror)) {
            const type = twin ? TWIN_MARKER[a.type] ?? a.type : a.type
            const { patch, bad } = markerPatch(a as unknown as Record<string, unknown>, markerLists())
            if (bad.length && !twin) skipped.push(...bad)
            act.addMarker(type, [x, floorAt(x, z) + 0.1, z], { ...patch, ...(twin && patch.yaw !== undefined ? { yaw: ((patch.yaw + 360) % 360) - 180 } : {}) }); out.done++
          }
          break
        }
        case 'spread_spawns': {
          const viewer = getViewer()
          const which = a.which === 'team' || a.which === 'all' ? a.which : 'shared'
          // The busiest spots from this map's last health check, if there is one: spawns keep 5 m from them too.
          const health = useHealth.getState()
          const hotspots = health.report && health.projectId === currentProject()!.id ? health.report.hotspots : []
          const markers = spreadSpawns(currentProject()!, viewer ? (i) => viewer.itemBounds(i) : undefined, which, typeof a.count === 'number' ? a.count : undefined, hotspots)
          if (!markers) { skipped.push('no open floor to put spawns on'); break }
          st.update('Spread spawns', (d) => { d.markers = markers })
          out.done++
          break
        }
        case 'add_weapons': {
          const known = weapons()
          const list = (Array.isArray(a.weapons) ? a.weapons : []).map(String)
          for (const w of list.filter((w) => !known.has(w))) skipped.push(`unknown weapon "${w}"`)
          const want = list.filter((w) => known.has(w))
          if (!want.length) break
          const viewer = getViewer()
          const at = weaponSpots(currentProject()!, viewer ? (i) => viewer.itemBounds(i) : undefined, want.length, a.where === 'middle' || a.where === 'ends' ? a.where : 'spread')
          if (at.length < want.length) skipped.push(`room for ${at.length} of ${want.length} weapons`)
          at.forEach((p, i) => {
            act.addMarker('Weapon pickup', [p[0], p[1] + 0.1, p[2]], { weapon: want[i] }); out.done++
            if (a.mirror !== false) { const [cx, cz] = aiMiddle(); act.addMarker('Weapon pickup', [2 * cx - p[0], p[1] + 0.1, 2 * cz - p[2]], { weapon: want[i] }); out.done++ }
          })
          break
        }
        case 'set_object': {
          const ids = resolveTarget(currentProject()!, a)
          if (!ids.length) { skipped.push('nothing matched'); break }
          if (typeof a.solid === 'boolean' || typeof a.water === 'boolean' || typeof a.double_sided === 'boolean' || typeof a.rename === 'string') {
            st.update('Change objects', (d) => {
              for (const i of ids) {
                const it = d.scene_items[i]
                if (typeof a.solid === 'boolean') { if (a.solid) delete it.collision_disabled; else it.collision_disabled = true }
                if (typeof a.water === 'boolean') { if (a.water) it.swimmable_water = true; else delete it.swimmable_water }
                if (typeof a.double_sided === 'boolean') it.double_sided = a.double_sided
                if (typeof a.rename === 'string' && a.rename.trim()) it.name = a.rename.trim().slice(0, 60)
              }
            })
            out.done += ids.length
          }
          if (typeof a.physics === 'string') {
            if (a.physics === 'none' || a.physics === 'static') {
              for (const i of ids) { live(); if (currentProject()!.scene_items[i].physics_preset || currentProject()!.scene_items[i].native_prop_behavior) { await act.returnStatic(i, run); out.done++ } }
            } else if (!PRESET_BY_KEY[a.physics]) skipped.push(`unknown physics preset "${a.physics}"`)
            else { await makePhysicsProps(ids, a.physics, run); out.done += ids.length }
          }
          break
        }
        case 'edit_marker': {
          const ids = markerTargets(currentProject()!, a as { indices?: number[]; type?: string; near?: [number, number, number] })
          if (!ids.length) { skipped.push('no marker matched'); break }
          const { patch, bad } = markerPatch(a, markerLists())
          skipped.push(...bad)
          if (!Object.keys(patch).length && a.face !== 'middle') break
          st.update('Change markers', (d) => {
            for (const i of ids) {
              Object.assign(d.markers[i], patch)
              if (a.face === 'middle') d.markers[i].yaw = faceMiddle(d.markers[i].position)
            }
          })
          out.done += ids.length
          break
        }
        case 'edit_light': {
          const ids = lightTargets(currentProject()!, a as { indices?: number[]; near?: [number, number, number]; all?: boolean })
          if (!ids.length) { skipped.push('no light matched'); break }
          const patch = lightPatch(a)
          const move = ids.length === 1 && (typeof a.x === 'number' || typeof a.y === 'number' || typeof a.z === 'number')
          st.update('Change lights', (d) => {
            for (const i of ids) {
              Object.assign(d.lights[i], patch)
              if (move) { const q = d.lights[i].position; d.lights[i].position = [num(a.x, q[0]), num(a.y, q[1]), num(a.z, q[2])] }
            }
          })
          out.done += ids.length
          break
        }
        case 'delete_lights': {
          const ids = new Set(lightTargets(currentProject()!, a))
          if (!ids.size) { skipped.push('no light matched'); break }
          st.update('Remove lights', (d) => { d.lights = d.lights.filter((_, i) => !ids.has(i)) })
          out.done += ids.size
          break
        }
        case 'set_map': {
          const amb = typeof a.ambience === 'string' ? a.ambience.replace(/\.\w+$/, '') : undefined
          if (amb && !AMBIENCE_OPTIONS.some((o) => o.file === amb)) skipped.push(`unknown background sound "${a.ambience}"`)
          st.update('Map settings', (d) => {
            if (typeof a.name === 'string' && a.name.trim()) d.settings.display_name = a.name.trim().slice(0, 40)
            if (amb === '' || AMBIENCE_OPTIONS.some((o) => o.file === amb)) d.settings.ambience = amb
            if (typeof a.game_sky === 'boolean') d.settings.game_sky = a.game_sky
            if (a.loading === 'auto' || a.loading === 'none') d.settings.loading_mode = a.loading
          })
          if (a.sky_picture === true && !currentProject()!.settings.sky_texture) { await act.addDefaultSky(); live() }
          out.done++
          break
        }
        case 'delete_markers': {
          const [nx, nz, nr] = Array.isArray(a.near) ? a.near.map((v) => num(v)) : [0, 0, Infinity]
          const only = Array.isArray(a.indices) ? new Set(a.indices) : null
          const before = currentProject()!.markers.length
          st.update('Remove markers', (d) => {
            d.markers = d.markers.filter((m, i) => !((!only || only.has(i)) && (!a.type || m.type === a.type) && Math.hypot(m.position[0] - nx, m.position[2] - nz) <= (nr || Infinity)))
          })
          out.done += before - currentProject()!.markers.length
          break
        }
        case 'add_light': {
          const color = Array.isArray(a.color) && a.color.length === 3 ? a.color.map((v) => Math.max(0, Math.min(1, num(v, 1)))) as Vec3 : undefined
          for (const [x, z] of spots(num(a.x), num(a.z), 0, a.mirror)) {
            if (currentProject()!.lights.length >= catalogs.limits.max_lights) { skipped.push(`light limit (${catalogs.limits.max_lights}) reached`); break }
            st.update('Add light', (d) => { d.lights.push({ ...newLight([x, num(a.y, 8), z], 'interior', d.settings.world_scale), ...(color ? { color } : {}) }) })
            out.done++
          }
          break
        }
        case 'set_modes': {
          const modes = (a.modes ?? []).filter((m): m is GameMode => (GAME_MODES as string[]).includes(m))
          if (!modes.length) { skipped.push('no known game modes given'); break }
          st.update('Game modes', (d) => { d.settings.modes = modes })
          out.done++
          break
        }
        case 'rename_map':
          if (typeof a.name === 'string' && a.name.trim()) { st.update('Rename map', (d) => { d.settings.display_name = a.name.trim().slice(0, 60) }); out.done++ }
          break
        case 'select':
          useEditor.getState().selectItems(resolveTarget(currentProject()!, a))
          break
        case 'move_marker': {
          const m = currentProject()!.markers[a.index]
          if (!m) { skipped.push(`no marker #${a.index}`); break }
          const x = num(a.x, m.position[0]), z = num(a.z, m.position[2])
          st.update('Move marker', (d) => { d.markers[a.index].position = [x, floorAt(x, z) + 0.1, z] })
          out.done++
          break
        }
        case 'paint': {
          const ids = resolveTarget(currentProject()!, a)
          const sw = typeof a.texture === 'string' ? await swatchFor(a.texture, a) : null
          live()
          if (!sw) { skipped.push(`unknown texture "${a.texture}"`); break }
          if (!ids.length) { skipped.push('nothing matched to paint'); break }
          // A material by its name or by its current texture's name; all of them when none is given.
          const want = typeof a.material === 'string' ? squash(a.material) : ''
          for (const i of ids) {
            live()
            const it = currentProject()!.scene_items[i]
            if (isGlass(it)) continue
            const mats = Object.entries(it.textures || {}).filter(([m, v]) => !want || squash(m) === want || (!!v && squash(niceName(v)).includes(want))).map(([m]) => m)
            for (const m of mats) { live(); await paintMaterial(i, m, sw, run); out.done++ }
          }
          break
        }
        case 'place_line':
        case 'place_ring': {
          const more = expandPlacement(a)
          if (!more.length) { skipped.push(`nothing to place for ${a.do}`); break }
          queue.splice(n + 1, 0, ...more)
          break
        }
        case 'mirror': {
          const p = currentProject()!, mid = aiMiddle()
          const ids = resolveTarget(p, a).filter((i) => findTwin(p, i, undefined, mid) === null)
          const marks = (Array.isArray(a.markers) ? a.markers : []).filter((i) => p.markers[i] && findMarkerTwin(p, i, undefined, mid) === null)
          if (!ids.length && !marks.length) { skipped.push('those already have twins'); break }
          const groups = new Map<string, string>()
          st.update('Mirror', (d) => {
            for (const i of ids) d.scene_items.push(twinItem(p.scene_items[i], uid, groups, mid))
            for (const i of marks) d.markers.push(twinMarker(p.markers[i], uid, mid))
          })
          out.done += ids.length + marks.length
          break
        }
        case 'make_symmetric': {
          const p = currentProject()!, mid = aiMiddle()
          const plan = symmetricPlan(p, a.keep === 'blue' ? 'blue' : 'red', a.only === 'objects' || a.only === 'markers' ? a.only : undefined, mid)
          const groups = new Map<string, string>()
          const dropI = new Set(plan.items.drop), dropM = new Set(plan.markers.drop), dropL = new Set(plan.lights.drop)
          st.update('Make symmetric', (d) => {
            d.scene_items = [...d.scene_items.filter((_, i) => !dropI.has(i)), ...plan.items.copy.map((i) => twinItem(p.scene_items[i], uid, groups, mid))]
            d.markers = [...d.markers.filter((_, i) => !dropM.has(i)), ...plan.markers.copy.map((i) => twinMarker(p.markers[i], uid, mid))]
            d.lights = [...d.lights.filter((_, i) => !dropL.has(i)), ...plan.lights.copy.map((i) => {
              const l = p.lights[i]
              return { ...structuredClone(l), uid: uid(), position: [2 * mid[0] - l.position[0] + 0, l.position[1], 2 * mid[1] - l.position[2] + 0] as Vec3 }
            })]
          }, { noMirror: true })
          useEditor.getState().select(null)
          out.done += plan.items.copy.length + plan.markers.copy.length + plan.lights.copy.length
          break
        }
        case 'set_weather':
          st.update('Weather', (d) => { d.settings.always_clear_weather = a.clear !== false })
          out.done++
          break
        case 'generate_map':
          skipped.push('a new map is made from the chat, not as an edit')
          break
        default:
          skipped.push(`unknown edit "${(a as { do: string }).do}"`)
      }
    } catch (err) {
      if (!(err instanceof MapChanged)) skipped.push(err instanceof Error ? err.message : String(err))
    }
  }
  // Another map opened mid-reply (a placement waiting on its model saw it too): none of the rest, no undo step.
  // Stopped (time or Cancel): editJob made its step when it stopped.
  if (!isCurrent(run)) { if (!onSameMap(run)) skipped.push(MAP_OPENED); return }
  if (deletes.size) { act.removeItems([...deletes]); useEditor.getState().select(null); out.done += deletes.size }
  oneStep(out, label)
}
