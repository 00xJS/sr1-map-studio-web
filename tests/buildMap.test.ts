// @vitest-environment jsdom
// Maps are made in workers: a Stilwater-style city is laid out in the wizard's (wizardClient.ts) and built in one of its
// own (buildMap.ts), with progress as it goes and a Cancel that stops it there and then.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { citySample } from '../src/lib/cityGen'
import { buildMap, isCancelled } from '../src/lib/buildMap'
import { newProject } from '../src/lib/project'
import { resetPrefs, setPrefs } from '../src/lib/prefs'
import type { Sample } from '../src/lib/sampleKit'

const job = vi.hoisted(() => ({ buildProject: vi.fn() }))
vi.mock('../src/lib/buildMapJob', () => job)

class FakeWorker {
  static made: FakeWorker[] = []
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  sent: unknown[] = []
  stopped = false
  constructor() { FakeWorker.made.push(this) }
  postMessage(m: unknown) { this.sent.push(m) }
  terminate() { this.stopped = true }
  say(data: unknown) { this.onmessage?.({ data } as MessageEvent) }
}
const real = globalThis.Worker
beforeEach(() => { FakeWorker.made = []; globalThis.Worker = FakeWorker as unknown as typeof Worker; job.buildProject.mockReset() })
afterEach(() => { globalThis.Worker = real; vi.resetModules() })

const city = { name: 'Ironhaven', parts: [], markers: [] } as unknown as Sample

describe('building a map in a worker', () => {
  it('hands it over, passes its progress on, and lets the worker go when it is done', async () => {
    const said: [string, number | undefined][] = []
    const p = buildMap({ sample: city }, (t, d) => said.push([t, d]))
    const [w] = FakeWorker.made
    expect(w.sent).toEqual([{ sample: city }])
    w.say({ kind: 'progress', text: 'Building ground (20/387)…', done: 0.2 })
    w.say({ kind: 'progress', text: 'Checking the spawns and weapons…', done: 0.7 })
    const made = newProject('Ironhaven')
    w.say({ kind: 'built', project: made })
    expect(await p).toBe(made)
    expect(said).toEqual([['Building ground (20/387)…', 0.2], ['Checking the spawns and weapons…', 0.7]])
    expect(w.stopped).toBe(true)
    expect(job.buildProject).not.toHaveBeenCalled()
  })

  it('begins as the Settings page says new maps do, wherever it was built (a worker can\'t read those choices)', async () => {
    setPrefs({ clearWeather: false, playerName: 'Test Player' })
    try {
      const p = buildMap({ sample: city })
      FakeWorker.made[0].say({ kind: 'built', project: newProject('Ironhaven') })
      expect(await p).toMatchObject({ author: 'Test Player', settings: { always_clear_weather: false } })
      job.buildProject.mockResolvedValueOnce(newProject('Game map'))
      expect(await buildMap({ sample: { ...city, parts: [{ game: { id: 'x' } }] } as unknown as Sample })).toMatchObject({ author: 'Test Player', settings: { always_clear_weather: false } })
    } finally { resetPrefs() }
  })

  it('stops at once on Cancel, and nothing of it arrives later', async () => {
    const abort = new AbortController(), said: string[] = []
    const p = buildMap({ sample: city }, (t) => said.push(t), abort.signal)
    const [w] = FakeWorker.made
    w.say({ kind: 'progress', text: 'one', done: 0.1 })
    abort.abort()
    await expect(p).rejects.toSatisfy(isCancelled)
    expect(w.stopped).toBe(true)
    w.say({ kind: 'progress', text: 'two', done: 0.2 })
    w.say({ kind: 'built', project: {} })
    expect(said).toEqual(['one'])
    // Called off before it began: no worker is started.
    await expect(buildMap({ sample: city }, undefined, abort.signal)).rejects.toSatisfy(isCancelled)
    expect(FakeWorker.made).toHaveLength(1)
  })

  it('says why a build failed', async () => {
    const p = buildMap({ sample: city })
    FakeWorker.made[0].say({ kind: 'error', message: 'Starter texture brick could not be loaded.' })
    await expect(p).rejects.toThrow('Starter texture brick could not be loaded.')
  })

  it('builds on the page when the worker can\'t load, and Cancel still ends it at its next step', async () => {
    const here = newProject('Here')
    job.buildProject.mockResolvedValueOnce(here)
    const p = buildMap({ sample: city })
    FakeWorker.made[0].onerror!(new Event('error'))
    expect(await p).toBe(here)
    // A map with game models: its files are the page's alone.
    const abort = new AbortController()
    job.buildProject.mockImplementationOnce(async (_: unknown, on: (t: string) => void) => { on('one'); abort.abort(); on('two'); return { id: 'never' } })
    const said: string[] = []
    await expect(buildMap({ sample: { ...city, parts: [{ game: { id: 'x' } }] } as unknown as Sample }, (t) => said.push(t), abort.signal)).rejects.toSatisfy(isCancelled)
    expect(said).toEqual(['one'])
    expect(FakeWorker.made).toHaveLength(1)
  })
})

describe('laying out a city', () => {
  it('asks the wizard\'s worker, and only the newest size and seed asked for', async () => {
    const { cityBuild, isSuperseded } = await import('../src/lib/wizardClient')
    const a = cityBuild({ size: 'town', seed: 1 }), b = cityBuild({ size: 'town', seed: 2 }), c = cityBuild({ size: 'big', seed: 3 })
    await expect(b).rejects.toSatisfy(isSuperseded)
    const [w] = FakeWorker.made
    expect(w.sent).toEqual([{ kind: 'city', id: 1, o: { size: 'town', seed: 1 } }])
    w.say({ id: 1, kind: 'built', sample: city })
    expect((await a).sample).toBe(city)
    w.say({ id: 2, kind: 'built', sample: city })
    await c
    expect(w.sent[1]).toEqual({ kind: 'city', id: 2, o: { size: 'big', seed: 3 } })
  })

  it('makes the same city as ever from a seed', async () => {
    const { cityBuild } = await import('../src/lib/wizardClient')
    const p = cityBuild({ size: 'town', seed: 3 })
    FakeWorker.made[0].onerror!(new Event('error'))
    expect((await p).sample).toEqual(citySample({ size: 'town', seed: 3 }))
  }, 60_000)
})
