// What each AI app tool (tools.ts) does, on the map open in this window. Edits go through runAiActions like the
// editor's own AI chat: one undo step, stoppable, the player's edits never mixed in.
import { currentProject, saveNow, useEditor } from '../editor/store'
import { getViewer } from '../editor/Viewport'
import { aiMiddle, runAiActions, useAiApplying } from '../editor/aiActions'
import { assembliesOf, assemblyParts, partsPlaced, type Assembly } from '../editor/assemblyActions'
import { runHealthCheck, useHealth } from '../editor/health'
import { loadLibrary } from '../editor/paint'
import { describeMap, KNOWN_EDITS, relevantGameObjects, relevantPrefabs, setLibraryTextures, textureNames, type AiAction } from '../lib/aiChat'
import { planFromAction, planSample } from '../lib/aiReview'
import { catalogs } from '../lib/catalogs'
import { db, requestPersistence } from '../lib/db'
import { useGameObjects } from '../lib/gameObjects/client'
import { checkedOf } from '../lib/gameObjects/checked'
import { fitOf, NOT_ALONE, type Fit } from '../lib/gameObjects/fit'
import { withLabels, withPlacementLabels } from '../lib/gameObjects/labels'
import { gameRefOf } from '../lib/gameObjects/place'
import { displayName, searchable, TAG_GROUPS, tagsOf } from '../lib/gameObjects/tags'
import type { GameObjectEntry } from '../lib/gameObjects/indexer'
import type { PlacementRule } from '../lib/gameObjects/cityModules'
import { AMBIENCE_OPTIONS } from '../lib/mapFeatures'
import { factsText, gatherFacts } from '../lib/mapFacts'
import { LAYOUTS, SETTINGS } from '../lib/mapWizard'
import { queueEdits } from '../lib/pendingEdits'
import { PHYSICS_PRESETS } from '../lib/physicsProps'
import { ALL_PREFABS } from '../lib/prefabRegistry'
import { nameApart } from '../lib/myWork'
import { GAME_MODES, startProject, type Project, type Vec3 } from '../lib/project'
import { PASS } from '../lib/wizardClient'
import { refreshSetup, useSetupStore } from '../lib/setup'
import { SHAPE_PRESETS } from '../lib/shapes'
import { gamePiecesSuit } from '../lib/gameObjects/wizardPieces'
import { buildsWithGame, gameCity, gameSourceNow, type GameSource } from '../pages/BuildWith'
import { buildChoice } from '../pages/startBuild'
import { failed, type ToolResult } from './bridge'
import type { WORDS } from './tools'

type Args = Record<string, unknown>
/** Goes to a page of the app ("/editor/<id>"). */
export type Go = (path: string) => void

export const LABEL = 'AI app: '

const say = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] })
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const count = (v: unknown, fallback: number, most: number) => Math.max(1, Math.min(most, Math.round(num(v, fallback))))
const r1 = (v: number) => Math.round(v * 10) / 10
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

const NO_MAP = 'No map is open. Use create_map, or list_maps and open_map.'
/** Why there are no game models: being read right now, or not set up. */
const noLibrary = () => {
  const { status, progress } = useGameObjects.getState()
  if (status === 'indexing' || status === 'loading') return `The player's game library is being read right now${progress?.total ? ` (${progress.done} of ${progress.total})` : ''}: a minute or two, just once. Wait a little and call get_status again before using real game models. Don't send the player to set anything up.`
  return 'The player\'s game library isn\'t ready, so there are no real game models to use. They can set it up on the Connect page (Game folder, then Game library). Map Studio\'s own prefabs work without it.'
}

/** The open map, once the 3D view has loaded every object (edits land on surfaces, pictures show them). */
async function ready(id?: string, limit = 60_000): Promise<Project> {
  for (const end = Date.now() + limit; ;) {
    const p = currentProject(), v = getViewer()
    if (!id && !p) throw new Error(NO_MAP)
    if (p && (!id || p.id === id) && v && !useEditor.getState().locked && !useAiApplying.getState().running.length && p.scene_items.every((_, i) => v.itemBounds(i))) return p
    // An object whose file is missing never loads: go on without it.
    if (Date.now() > end) { if (p && (!id || p.id === id) && v) return p; throw new Error('The map didn\'t open in time. Ask the player to look at the Map Studio window.') }
    await wait(150)
  }
}

const bounds = () => { const v = getViewer(); return v ? (i: number) => v.itemBounds(i) : undefined }

// ---------------- the game library ----------------

interface Known { src: GameSource; entries: GameObjectEntry[]; lib: Map<string, GameObjectEntry>; fit: (e: GameObjectEntry) => Fit; rule: (e: GameObjectEntry) => PlacementRule }
let known: Known | null = null
/** The player's library with their corrections, or null before it is read. */
async function game(): Promise<Known | null> {
  const src = await gameSourceNow(), entries = src.entries
  if (!entries?.length) return null
  if (known && known.entries === entries && known.src.version === src.version) return known
  const lib = new Map(entries.map((e) => [e.id, e])), id = withLabels(src.labels), fixed = withPlacementLabels(src.labels)
  const rule = (e: GameObjectEntry) => fixed(e, lib)
  const fits = new Map<string, Fit>()
  const fit = (e: GameObjectEntry) => { let f = fits.get(e.id); if (!f) fits.set(e.id, f = fitOf(e, id(e), rule(e), lib)); return f }
  return (known = { src, entries, lib, fit, rule })
}

const metres = (s: number[]) => s.map(r1).join('×') + ' m'
const listed = (xs: { id: string; name: string }[], most = 6) => xs.slice(0, most).map((x) => `${x.name} [${x.id}]`).join(', ') + (xs.length > most ? `, and ${xs.length - most} more` : '')
/** (Counted by placing it: with what its parts can't stand without, and without those cut off from what they were on.) */
const assemblyLine = async (a: Assembly, k: Known) => { const parts = await assemblyParts(a, k.lib, 0, 0, 0, 0, 0.5), tris = parts.reduce((n, p) => n + (k.lib.get(p.id)?.tris ?? 0), 0); return `${a.id}: ${a.name} (${a.what}, ${a.kind}; ${a.size.map(r1).join(' across × ')} deep m; ${parts.length} models${tris ? `, ${tris.toLocaleString()} triangles` : ''}${a.seen ? `; in the game ${a.seen}×` : ''}${a.settings.length ? '; suits ' + a.settings.join(', ') : ''})`
 }
/** Somebody has looked at it: the library's makers, or the player. */
const lookedAt = (e: GameObjectEntry, k: Known) => !!checkedOf(e.id) || !!k.src.labels?.[e.id]?.ok || !!k.src.labels?.[e.id]?.role

function pieceLine(e: GameObjectEntry, k: Known): string {
  const f = k.fit(e)
  return `${e.id}: ${displayName(e)} (${e.cat}; ${metres(e.size)} long, deep, high; ${f.kind}${NOT_ALONE.has(f.kind) ? ': ' + f.advice : ''}; ${tagsOf(e).slice(0, 5).join(', ')}${lookedAt(e, k) ? '' : '; NOT CHECKED: look at it once placed'})`
}

async function findPieces(a: Args): Promise<ToolResult> {
  const query = str(a.query), source = str(a.source) || 'both', most = count(a.limit, 12, 40), out: string[] = []
  if (!query) return failed('Say what to look for in "query".')
  if (source !== 'studio') {
    const k = await game()
    if (!k) out.push(noLibrary())
    else {
      // Models somebody has looked at first among equals: what the rules say of the rest is wrong about one time in three.
      const hits = relevantGameObjects(k.entries.map((e) => ({ e, ...searchable(e), sure: lookedAt(e, k) })), query, 400).map((x) => x.e)
        .filter((e) => { const f = k.fit(e).kind; return f !== 'never placed' && (a.alone !== true || f === 'stands alone') }).slice(0, most)
      out.push(hits.length ? `Game models (add_game_object with "id"):\n${hits.map((e) => pieceLine(e, k)).join('\n')}` : 'No game model fits those words. Try other words, or one of the tags (names about "tags").')
    }
  }
  if (source !== 'game') {
    const keys = relevantPrefabs(query, most)
    out.push(keys.length ? `Map Studio prefabs (add_prefab with "key"; all stand alone):\n${keys.map((key) => {
      const d = ALL_PREFABS[key]
      return `${key}: ${d.label}${d.params?.length ? ` (settings ${d.params.map((p) => p.key + (p.options ? '=' + p.options.map(([v]) => v).join('|') : '')).join(', ')})` : ''}`
    }).join('\n')}` : 'No prefab fits those words.')
  }
  return say(out.join('\n\n'))
}

async function pieceDetails(a: Args): Promise<ToolResult> {
  const k = await game()
  if (!k) return failed(noLibrary())
  const e = k.lib.get(str(a.id))
  if (!e) return failed(`There is no game model "${str(a.id)}". Use an id from find_pieces.`)
  const f = k.fit(e), rule = k.rule(e)
  const has = assembliesOf(k.entries).filter((x) => x.parts.some((p) => p.id === e.id) && partsPlaced(x, k.lib).some((p) => p.id === e.id)).sort((x, y) => x.parts.length - y.parts.length)
  const near = (e.near ?? []).flatMap((n) => { const m = k.lib.get(n.id); return m ? [{ id: m.id, name: displayName(m) }] : [] })
  return say([
    pieceLine(e, k),
    `Fit: ${f.kind}. ${f.advice}`,
    ...(f.with.length ? [`Always placed with: ${listed(f.with)}.`] : []),
    ...(f.on.length ? [`Only on these buildings: ${listed(f.on)}.`] : []),
    `Stands on: ${rule.onTop ? 'top of another object' : rule.attach}${rule.mountHeight !== undefined ? `, about ${rule.mountHeight} m up` : ''}${rule.facing ? `; its ${rule.facing} side faces out` : ''}${rule.clearFront ? `; leave ${rule.clearFront} m clear in front` : ''}${rule.reach ? `; players reach it by ${rule.reach}` : ''}.`,
    ...(rule.coverHeight ? [`Cover: ${rule.coverHeight} m high${rule.seeThrough ? ', can be seen and shot through' : ''}.`] : []),
    ...(f.joins.length ? [`Joins (join_game_object; "spot" counts places of the same model from 0):\n${spotLines(f)}`] : []),
    ...(has.length ? [`Assemblies that have it (add_assembly):\n${(await Promise.all(has.slice(0, 6).map((x) => assemblyLine(x, k)))).join('\n')}`] : []),
    ...(near.length ? [`Often near it: ${listed(near)}.`] : []),
  ].join('\n'))
}

function spotLines(f: Fit): string {
  const n = new Map<string, number>()
  return f.joins.slice(0, 12).map((j) => {
    const spot = n.get(j.id) ?? 0
    n.set(j.id, spot + 1)
    return `  ${j.id} ${j.name}, spot ${spot}: ${j.at.join(', ')} m from it, turned ${j.turn}° (seen ${j.seen}×)`
  }).join('\n')
}

async function findAssemblies(a: Args): Promise<ToolResult> {
  const k = await game()
  if (!k) return failed(noLibrary())
  const what = str(a.what) || 'any', most = count(a.limit, 10, 30), biggest = num(a.max_size, Infinity)
  // Whole words, one or several of them ("bus" is not "bush"), and the words together ("bus stop") first of all.
  const plain = (t: string) => ' ' + t.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/(?<!s)s$/, '') : w)).join(' ') + ' '
  const phrase = plain(str(a.query)), words = phrase.split(' ').filter((w) => w.length > 2)
  const hits: [Assembly, number][] = []
  for (const x of assembliesOf(k.entries)) {
    if ((what !== 'any' && x.what !== what) || Math.max(...x.size) > biggest) continue
    const title = plain(`${x.name} ${x.kind} ${x.settings.join(' ')}`)
    let parts: string | null = null, score = words.length > 1 && title.includes(phrase) ? 6 : 0
    for (const w of words) score += title.includes(` ${w} `) ? 3 : (parts ??= plain(x.parts.map((p) => displayName(k.lib.get(p.id)!)).join(' '))).includes(` ${w} `) ? 1 : 0
    if (words.length && !score) continue
    hits.push([x, score + Math.min(1, Math.log10(1 + (x.seen ?? 1)) / 3)])
  }
  hits.sort((p, q) => q[1] - p[1] || p[0].parts.length - q[0].parts.length)
  return hits.length ? say(`${hits.length} fit; the best ${Math.min(most, hits.length)}:\n${(await Promise.all(hits.slice(0, most).map(([x]) => assemblyLine(x, k)))).join('\n')}`) : say('No assembly fits. Try other words, or a bigger max_size.')
}

// ---------------- maps ----------------

async function status(): Promise<ToolResult> {
  await refreshSetup()
  const s = useSetupStore.getState(), p = currentProject(), k = await game()
  return say([
    p ? `Open map: "${p.name}" (${p.scene_items.length} objects, ${p.markers.length} markers, ${p.lights.length} lights).` : NO_MAP,
    k ? `Game library: ready, ${k.entries.length.toLocaleString()} models, ${assembliesOf(k.entries).length.toLocaleString()} assemblies${s.gameFolder?.ready || useGameObjects.getState().connected ? '' : '. The game folder still needs the player\'s permission: ask them to press Choose another folder on the Connect page, or game models can\'t be placed'}.` : noLibrary(),
    s.datapack?.ready ? 'Data pack: loaded, so the player can put maps in their game.' : 'Data pack: not loaded. Maps can be built, but the player can\'t put them in their game until they load it on the Connect page.',
  ].join('\n'))
}

/** Opens a map in the editor, saving the one open now. */
async function show(id: string, go: Go): Promise<Project> {
  if (currentProject()?.id !== id) {
    if (useEditor.getState().saveState === 'unsaved') await saveNow()
    go('/editor/' + id)
  }
  return ready(id, 120_000)
}

async function createMap(a: Args, go: Go): Promise<ToolResult> {
  const name = str(a.name).slice(0, 40) || 'New map'
  let project: Project, note = '', checks = false
  if (a.blank === true) project = startProject(name)
  else {
    const plan = planFromAction({ do: 'generate_map', ...a, name, ...(a.city ? { generator: 'city', size: a.city } : {}) } as Extract<AiAction, { do: 'generate_map' }>)
    const want = str(a.pieces) || 'auto'
    const k = want === 'studio' || plan.city ? null : await game()
    if (want === 'game' && !k && !plan.city) return failed(noLibrary())
    const usesGame = !!k && gamePiecesSuit(plan.options.setting) && (want === 'game' || buildsWithGame())
    const sample = { ...planSample(plan, usesGame ? gameCity(k.src, plan.options.setting, plan.options.seed)?.pieces : undefined), name }
    const made = await buildChoice({ sample }, () => {})
    project = made.project
    checks = !!made.job?.checks
    if (made.job) queueEdits(project.id, made.job)
    note = plan.city ? `A whole city (${plan.city}).` : `${SETTINGS[plan.options.setting].label}, ${LAYOUTS[plan.options.layout].label}, ${plan.options.players} players, seed ${plan.options.seed}, built from ${usesGame ? 'the player\'s game models' : 'Map Studio\'s own pieces'}.`
  }
  await nameApart(project)
  await db.putProject({ id: project.id, name: project.name, updated_at: project.updated_at, project })
  void requestPersistence()
  await show(project.id, go)
  // A map of game models gets its stair ramps and its first check as it opens: indices settle once they are in.
  for (const end = Date.now() + 90_000; checks && Date.now() < end;) {
    const h = useHealth.getState()
    if (h.projectId === project.id && !h.running && (h.report || h.error)) break
    await wait(300)
  }
  const p = await ready(project.id)
  const h = useHealth.getState(), score = h.projectId === project.id ? h.report?.score : undefined
  return say(`Made and opened "${p.name}". ${note} It has ${p.scene_items.length} objects, ${p.markers.length} markers and ${p.lights.length} lights.${a.blank === true ? ' It is empty: add a ground first (add_shape).' : ' The ground top is y 1.'} Read it with describe_map before editing.${scoreNote(score)}`)
}

/** What a new map's health score means for the next step: under the Start dialog's bar, another seed is worth a try. */
export const scoreNote = (score?: number) => score === undefined ? '' : ` Its health score is ${score} of 100.${score < PASS ? ` Under ${PASS} is weak (check_map says why): create_map with another seed often does better.` : ''}`

// ---------------- edits ----------------

type Box = [Vec3, Vec3]
/**
 * New objects standing in something else, by their boxes: a tenth or more of the smaller of the two is inside the
 * other (a flight of stairs through an office is mostly outside it). What was placed together (one group) may touch; the ground and other wide floors don't count. A box is
 * bigger than an L-shaped thing, so these are for looking at, not certain.
 */
export function overlaps(added: number[], items: { name: string; group?: string }[], box: (i: number) => Box | null | undefined): string[] {
  const out: string[] = [], isNew = new Set(added)
  const size = (b: Box, k: 0 | 1 | 2) => b[1][k] - b[0][k]
  const volume = (b: Box) => size(b, 0) * size(b, 1) * size(b, 2)
  for (const i of added) {
    const a = box(i)
    if (!a) continue
    for (let j = 0; j < items.length; j++) {
      const b = j === i || (isNew.has(j) && j < i) || (items[i].group && items[i].group === items[j].group) ? null : box(j)
      if (!b || (size(b, 1) < 2 && Math.min(size(b, 0), size(b, 2)) > 16)) continue
      const deep = ([0, 1, 2] as const).map((k) => Math.min(a[1][k], b[1][k]) - Math.max(a[0][k], b[0][k]))
      if (deep.some((d) => d < 0.3) || deep[0] * deep[1] * deep[2] < Math.min(volume(a), volume(b)) / 10) continue
      out.push(`${i} ${items[i].name} is inside ${j} ${items[j].name}`)
      break
    }
  }
  return out
}

async function editMap(a: Args): Promise<ToolResult> {
  const edits = Array.isArray(a.edits) ? (a.edits as AiAction[]) : []
  if (!edits.length) return failed('"edits" is empty.')
  const unknown = edits.filter((e) => !e || typeof e !== 'object' || !KNOWN_EDITS.has(e.do) || e.do === 'generate_map')
  // Nothing is done when some of it can't be read: half a batch is harder to put right than none.
  if (unknown.length) return failed(`Nothing was changed. These aren't edits: ${unknown.map((e) => JSON.stringify(e)?.slice(0, 120)).join('; ')}. (A new map is made with create_map.)`)
  const before = await ready()
  const had = new Set(before.scene_items.map((it) => it.uid))
  const { done, skipped, stopped } = await runAiActions(edits, LABEL + (str(a.what).slice(0, 60) || 'changes'), { key: 'ai-app' })
  if (stopped === 'map') return failed('Another map was opened, so the edits stopped. Call get_status.')
  const p = await ready(before.id)
  const added = p.scene_items.flatMap((it, i) => (had.has(it.uid) ? [] : [i]))
  const k = added.some((i) => gameRefOf(p.scene_items[i])) ? await game() : null, lone = new Map<string, string>()
  const called = (i: number) => { const e = k?.lib.get(gameRefOf(p.scene_items[i])?.id ?? ''); return e ? displayName(e) : p.scene_items[i].name }
  // A connecting piece placed with nothing it joins: said now, while it is easy to put right.
  if (k) for (const i of added) {
    const it = p.scene_items[i], e = k.lib.get(gameRefOf(it)?.id ?? '')
    if (e && !it.group && NOT_ALONE.has(k.fit(e).kind)) lone.set(e.id, `${i} ${displayName(e)} is a ${k.fit(e).kind}. ${k.fit(e).advice}`)
  }
  const at = bounds(), hit = at ? overlaps(added, p.scene_items, at) : []
  const text = [
    done ? `Made ${done} change${done === 1 ? '' : 's'}.` : 'Nothing changed.',
    ...(added.length ? [`New objects: ${added.length > 40 ? `${added[0]} to ${added[added.length - 1]}` : added.map((i) => `${i} ${called(i)}`).join(', ')}.`] : []),
    ...(skipped.length ? [`Skipped: ${skipped.join('; ')}.`] : []),
    ...(stopped === 'cancel' ? ['The player pressed Cancel. Ask them what they want before going on.'] : []),
    ...(hit.length ? [`May overlap (look, then move them): ${hit.slice(0, 10).join('; ')}.`] : []),
    ...(lone.size ? [`Looks wrong alone:\n${[...lone.values()].slice(0, 8).join('\n')}`] : []),
  ].join('\n')
  return done ? say(text) : failed(text)
}

async function undo(): Promise<ToolResult> {
  await ready()
  const st = useEditor.getState(), top = st.past[st.past.length - 1]
  if (!top?.label.startsWith(LABEL)) return failed(top ? 'The last change in the map is the player\'s, not yours, so it was left alone. They can undo it themselves.' : 'There is nothing to undo.')
  st.undo()
  return say(`Undid "${top.label.slice(LABEL.length)}".`)
}

// ---------------- looking and checking ----------------

async function jpeg(blob: Blob | null): Promise<string> {
  if (!blob) throw new Error('There is nothing to see: the map is empty.')
  const img = await createImageBitmap(blob), c = new OffscreenCanvas(img.width, img.height)
  c.getContext('2d')!.drawImage(img, 0, 0)
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

async function look(a: Args): Promise<ToolResult> {
  await ready()
  const v = getViewer()!, view = str(a.view) || 'above'
  let data: string, text: string
  if (view === 'above') {
    const rect = v.minimapRect(4)
    if (!rect) return failed('There is nothing to see: the map is empty.')
    data = await jpeg(await v.captureTopDown({ size: 900, rect }))
    text = `Straight down. Left to right x ${r1(rect[0])} to ${r1(rect[2])}, top to bottom z ${r1(rect[1])} to ${r1(rect[3])}. Spawns, weapons and lights aren't drawn.`
  } else if (view === 'at') {
    if (typeof a.x !== 'number' || typeof a.z !== 'number') return failed('Give x and z for a look at a spot.')
    const was = v.cameraView(), d = Math.max(4, Math.min(400, num(a.distance, 40))), yaw = (num(a.from, 45) * Math.PI) / 180, y = num(a.y, 4)
    try {
      const target: Vec3 = [a.x, y, a.z]
      v.setCameraView(was.plan ? { ...was, target, half: d / 2 } : { ...was, target, position: [a.x + Math.sin(yaw) * d * 0.85, y + d * 0.5, a.z + Math.cos(yaw) * d * 0.85] })
      data = await jpeg(await v.capture(960, 600))
    } finally { v.setCameraView(was) }
    text = `Looking at (${r1(a.x)}, ${r1(a.z)}) from ${r1(num(a.from, 45))}°, ${r1(d)} units back.`
  } else { data = await jpeg(await v.capture(960, 600)); text = 'What the player sees now.' }
  return { content: [{ type: 'image', data, mimeType: 'image/jpeg' }, { type: 'text', text }] }
}

async function checkMap(): Promise<ToolResult> {
  const p = await ready()
  while (useHealth.getState().running) await wait(200)
  await runHealthCheck('off')
  const { report, error, stairs, slivers } = useHealth.getState()
  const facts = gatherFacts({ project: p, bounds: bounds(), middle: aiMiddle() })
  const fixes = facts.issues.flatMap((i) => (i.fix ? [`${i.fix.label}: ${JSON.stringify(i.fix.actions)}`] : []))
  const kept: string[] = []
  for (const f of fixes) if (kept.join('').length + f.length < 6000) kept.push(f)
  return say([
    report ? `Score ${report.score}/100.${report.findings.length ? '\n' + report.findings.map((f) => '- ' + f).join('\n') : ' Nothing to fix.'}` : `The check didn't finish${error ? `: ${error}` : ''}.`,
    ...(report?.textures ? [`Textures: ${report.textures.mb} MB (keep it under 24; a map over 25 may load black).`] : []),
    ...(stairs ? [`${stairs} step${stairs === 1 ? '' : 's'} or stairs are too tall to walk up. The player can add ramps on the Check tab.`] : []),
    ...(slivers?.count && p.settings.remove_invisible_walls === false ? [`${slivers.count} invisible walls will be kept.`] : []),
    `Measured:\n${factsText(facts)}`,
    ...(kept.length ? [`Ready-made fixes (pass the list as "edits" to edit_map):\n${kept.join('\n')}`] : []),
  ].join('\n'))
}

// ---------------- names ----------------

async function names(a: Args): Promise<ToolResult> {
  const lists: Record<(typeof WORDS)[number], () => string | Promise<string>> = {
    textures: async () => { setLibraryTextures((await loadLibrary().catch(() => [])).map((t) => t.id)); return textureNames().join(', ') },
    shapes: () => Object.keys(SHAPE_PRESETS).join(', '),
    markers: () => catalogs.marker_types.join(', '),
    weapons: () => catalogs.weapons.map(([label, id]) => `${id} (${label})`).join(', '),
    vehicles: () => catalogs.vehicles.map(([label, id]) => `${id} (${label})`).join(', '),
    characters: () => `char_type: ${catalogs.human_char_types.join(', ')}. special_type: ${catalogs.special_spawn_types.join(', ')}`,
    modes: () => GAME_MODES.join(', '),
    sounds: () => AMBIENCE_OPTIONS.map((x) => `${x.file} (${x.label})`).join(', '),
    physics: () => PHYSICS_PRESETS.map((x) => x.key).join(', '),
    tags: () => Object.entries(TAG_GROUPS).map(([g, t]) => `${g}: ${t.join(', ')}`).join('; '),
    settings: () => `Settings: ${Object.entries(SETTINGS).map(([k, s]) => `${k} (${s.hint})`).join(' ')} Layouts: ${Object.entries(LAYOUTS).map(([k, l]) => `${k} (${l.hint})`).join(' ')}`,
  }
  const about = (Array.isArray(a.about) ? a.about : [a.about]).filter((x): x is keyof typeof lists => typeof x === 'string' && Object.hasOwn(lists, x))
  if (!about.length) return failed(`"about" is a list of: ${Object.keys(lists).join(', ')}.`)
  return say((await Promise.all(about.map(async (x) => `${x}: ${await lists[x]()}`))).join('\n\n'))
}

export async function runTool(name: string, args: Args, go: Go): Promise<ToolResult> {
  switch (name) {
    case 'get_status': return status()
    case 'list_maps': {
      const all = await db.listProjects()
      return say(all.length ? all.slice(0, 60).map((p) => `${p.id}: ${p.name} (changed ${p.updated_at.slice(0, 16).replace('T', ' ')})`).join('\n') : 'No maps yet. Make one with create_map.')
    }
    case 'open_map': {
      const id = str(args.id)
      if (!(await db.getProject(id))) return failed(`There is no map "${id}". Use an id from list_maps.`)
      const p = await show(id, go)
      return say(`Opened "${p.name}" (${p.scene_items.length} objects). Read it with describe_map.`)
    }
    case 'create_map': return createMap(args, go)
    case 'describe_map': return say(describeMap(await ready(), bounds(), aiMiddle()))
    case 'look': return look(args)
    case 'find_pieces': return findPieces(args)
    case 'piece_details': return pieceDetails(args)
    case 'find_assemblies': return findAssemblies(args)
    case 'names': return names(args)
    case 'edit_map': return editMap(args)
    case 'check_map': return checkMap()
    case 'undo': return undo()
    default: return failed(`There is no tool called "${name}".`)
  }
}
