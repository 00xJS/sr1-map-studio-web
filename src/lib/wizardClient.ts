// The map wizard's worker from the page's side (wizard.worker.ts): one worker building one map at a time. The newest
// request wins: one waiting to be sent when a newer comes in is dropped (its promise rejects as superseded), so
// dragging the busy slider builds the last step, not every one. The player's game library goes over only when it
// changes. Where a worker can't start, or stops with an error, the map is built here instead (wizardJob.ts), the
// same build.
import type { WizardOptions } from './mapWizard'
import type { CityOptions } from './cityGen'
import type { WizardReply, WizardRequest } from './wizard.worker'
import { buildCity, buildWizard, finishBuilt, type Built, type CityInfo, type FinishJob, type FinishResult, type GameLibrary } from './wizardJob'

export type { Built, CityInfo, GameLibrary }

/** A map to build: how to ask the worker for it, and how to build it here. */
interface Job { ask: (id: number) => WizardRequest; game: GameLibrary | null; here: () => Built; resolve: (r: Built) => void; reject: (e: Error) => void }
interface Finish { job: FinishJob; resolve: (r: FinishResult) => void; reject: (e: Error) => void }

let worker: Worker | null | undefined
let sentKey = ''
let nextId = 1
/** The request the worker is building, and the newest one waiting for it. */
let running: (Job & { id: number }) | null = null
let queued: Job | null = null
/** Maps being finished: they never replace one another, or a build. */
const finishing = new Map<number, Finish>()

/** Rejects a request a newer one replaced. */
export class Superseded extends Error { constructor() { super('A newer map was asked for') } }
export const isSuperseded = (e: unknown) => e instanceof Superseded

/** Runs it on the main thread, a tick later (the worker's stand-in). */
const here = <T>(run: () => T, j: { resolve: (r: T) => void; reject: (e: Error) => void }) =>
  setTimeout(() => { try { j.resolve(run()) } catch (e) { j.reject(e instanceof Error ? e : new Error(String(e))) } })

function start(): Worker | null {
  if (worker !== undefined) return worker
  try {
    const w = new Worker(new URL('./wizard.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<WizardReply>) => {
      const m = e.data
      const f = finishing.get(m.id)
      if (f) {
        finishing.delete(m.id)
        if (m.kind === 'finished') f.resolve({ markers: m.markers, ramps: m.ramps })
        else f.reject(new Error(m.kind === 'error' ? m.message : 'The wizard lost its place'))
        return
      }
      const j = running
      if (!j || j.id !== m.id) return
      running = null
      if (m.kind === 'built') j.resolve({ sample: m.sample, city: m.city, input: m.input })
      else j.reject(new Error(m.kind === 'error' ? m.message : 'The wizard lost its place'))
      next()
    }
    // A worker that can't load (or dies) is dropped for good: what it had, and everything after, is built here.
    w.onerror = () => {
      w.terminate()
      worker = null
      const left = [running, queued].filter((j): j is Job => !!j), unfinished = [...finishing.values()]
      running = queued = null
      finishing.clear()
      left.forEach((j) => here(j.here, j))
      unfinished.forEach((f) => here(() => finishBuilt(f.job), f))
    }
    worker = w
  } catch {
    worker = null
  }
  return worker
}

/** Sends the waiting request, once the worker is free. */
function next() {
  const w = worker
  if (running || !queued) return
  const j = queued
  queued = null
  if (!w) { here(j.here, j); return }
  if (j.game && j.game.key !== sentKey) {
    sentKey = j.game.key
    w.postMessage({ kind: 'library', lib: j.game } satisfies WizardRequest)
  }
  running = { ...j, id: nextId++ }
  w.postMessage(j.ask(running.id))
}

function build(ask: Job['ask'], run: Job['here'], game: GameLibrary | null = null): Promise<Built> {
  return new Promise((resolve, reject) => {
    const job: Job = { ask, game, here: run, resolve, reject }
    if (!start()) { here(run, job); return }
    queued?.reject(new Superseded())
    queued = job
    next()
  })
}

/** A map from the wizard's choices, built off the main thread; `game` with the player's library, when given. */
export const wizardBuild = (o: WizardOptions, game: GameLibrary | null) => build((id) => ({ kind: 'build', id, o, game: !!game }), () => buildWizard(o, game), game)

/** A Stilwater-style city, laid out off the main thread. */
export const cityBuild = (o: CityOptions) => build((id) => ({ kind: 'city', id, o }), () => buildCity(o))

/** The ramps a map with game models needs, and its markers where players can use them, from its real solids. */
export function wizardFinish(job: FinishJob): Promise<FinishResult> {
  return new Promise((resolve, reject) => {
    const w = start()
    if (!w) { here(() => finishBuilt(job), { resolve, reject }); return }
    const id = nextId++
    finishing.set(id, { job, resolve, reject })
    w.postMessage({ kind: 'finish', id, job } satisfies WizardRequest)
  })
}

/** The Start dialog's quality gate: a map scoring this or more passes; under it, up to TRIES seeds are tried (the first included). */
export const PASS = 80, TRIES = 5

/** Seeds tried after `seed` when a map scores under the bar: the same every time for the same first seed. */
export function nextSeeds(seed: number, n: number): number[] {
  const out: number[] = []
  let h = seed >>> 0
  for (let i = 0; i < n; i++) { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; out.push(h >>> 1) }
  return out
}
