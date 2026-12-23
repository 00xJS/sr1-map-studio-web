// The last steps of a new map, before anyone sees it: invisible ramps over the stairs too tall to run up, and every
// spawn and weapon where players can use it (moved to the nearest spot that is, and added up to what a full match
// wants), planned on its real collision with those ramps in place. The wizard finishes a map before showing it, so what
// it draws and scores is what is created; maps started any other way are finished once built (startBuild.ts), and the
// editor's "Fix spawns and weapons" uses the same plan (spawnActions.ts). Pure.
import { prepareMap } from './analysis/analyze'
import { builtInput, builtMarkers, rampInput, type Wet } from './analysis/builtInput'
import type { AnalysisInput } from './analysis/types'
import { FFA_SPAWNS } from './levels'
import { planMarkers, type MarkerPlan, type PlanMarker } from './markerPlan'
import type { MarkerSpec, Sample } from './sampleKit'
import { findStairs, scaleRuns, type StairRun } from './stairRamps'

/** Free-for-all spawns and weapons a map should have for a full 12-player match. */
export const WANT = { spawns: Math.max(12, FFA_SPAWNS), weapons: 12 }

/** How far the finishing is: what it is doing, and 0..1. */
export type OnFinish = (text: string, done: number) => void

/** Editor units per half metre: the finders measure at the usual world scale (0.5 m a unit), a map may have another. */
const scaleOf = (ws?: number) => (ws || 0.5) / 0.5
const scaled = (v: Float32Array, k: number) => (k === 1 ? v : v.map((x) => x * k))

type Solid = Pick<AnalysisInput, 'tris' | 'flags'>

/** The ramps a map needs, in its own units: its solids without any ramps it has already. */
export function rampsFor(input: Solid, ws?: number): StairRun[] {
  const k = scaleOf(ws)
  return scaleRuns(findStairs(scaled(input.tris, k), input.flags), 1 / k)
}

/** The same solids with the ramps laid over them. */
export function withRamps<T extends Solid>(input: T, runs: StairRun[]): T {
  if (!runs.length) return input
  const extra = rampInput(runs)
  const tris = new Float32Array(input.tris.length + extra.tris.length), flags = new Uint8Array(input.flags.length + extra.flags.length)
  tris.set(input.tris); tris.set(extra.tris, input.tris.length)
  flags.set(input.flags); flags.set(extra.flags, input.flags.length)
  return { ...input, tris, flags }
}

/** Where the markers should go, in the usual units: each is `scale` times the map's own. */
export function planFor(input: Solid & Pick<AnalysisInput, 'ledges'>, markers: PlanMarker[], opts: { ws?: number; wet?: Wet; onProgress?: OnFinish } = {}): { plan: MarkerPlan; scale: number } {
  const k = scaleOf(opts.ws)
  const at = markers.map((m) => ({ type: m.type, position: m.position.map((v) => v * k) as typeof m.position, weapon: m.weapon }))
  const prep = prepareMap({ tris: scaled(input.tris, k), flags: input.flags, markers: at, ledges: input.ledges && scaled(input.ledges, k) }, { cell: 2, onProgress: opts.onProgress })
  return { plan: planMarkers(prep, at, { ...WANT, wet: (opts.wet ?? []).map((a) => a.map((v) => v * k) as typeof a) }), scale: k }
}

/** A sample's markers after the plan, in the sample's own terms (its markers sit on the surface, the map's 0.1 above). */
export function plannedMarkers(specs: readonly MarkerSpec[], plan: MarkerPlan): MarkerSpec[] {
  const down = ([x, y, z]: [number, number, number]): [number, number, number] => [+x.toFixed(3), +(y - 0.1).toFixed(3), +z.toFixed(3)]
  const out = [...specs]
  for (const mv of plan.moved) out[mv.index] = [specs[mv.index][0], down(mv.to), ...specs[mv.index].slice(2)] as MarkerSpec
  for (const a of plan.added) out.push([a.type, down(a.at), { yaw: a.yaw, ...(a.weapon ? { weapon: a.weapon } : {}) }])
  return out
}

/** A sample ready to build as it is: `ramps` set (none needed: empty) says it has been finished. */
export type Finished = Sample & { ramps: StairRun[] }
export const isFinished = (s: Sample): s is Finished => !!s.ramps

/**
 * Finishes a sample of site pieces, and gives the health check's input for it. (One with game models is finished on
 * their real triangles, which only the page can read: wizardPreview.ts.)
 */
export function finishSample(s: Sample): { sample: Finished; input: AnalysisInput } {
  const { wet, ...bare } = builtInput({ ...s, ramps: undefined })
  const ramps = rampsFor(bare)
  const solid = withRamps(bare, ramps)
  const { plan } = planFor(solid, planMarkersOf(s.markers), { wet })
  const sample: Finished = { ...s, markers: plannedMarkers(s.markers, plan), ramps }
  return { sample, input: { ...solid, markers: checkedMarkers(sample.markers) } }
}

/** Every marker as the map gets it, for the plan (it goes by their order, other kinds and all). */
export const planMarkersOf = (specs: readonly MarkerSpec[]): PlanMarker[] => builtMarkers(specs).map((m) => ({ type: m.type, position: m.position, weapon: m.weapon }))
/** The markers the health check looks at, as it reads them from the open map. */
export const checkedMarkers = (specs: readonly MarkerSpec[]) => builtInput({ parts: [], markers: [...specs] }).markers
