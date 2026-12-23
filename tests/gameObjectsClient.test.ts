// The library on the page (client.ts) when it is built again: what an older one knew is used before it is replaced.
// The worker and the library are made up.
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { openDb } from '../src/lib/db'
import { INDEX_VERSION, buildIndex, readersFor, setDevPackfiles } from '../src/lib/gameObjects/client'
import { labelSet } from '../src/lib/gameObjects/labels'

it('gives corrections their mark from the old library before the new one takes its place', async () => {
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: unknown }) => void) | null = null
    terminate() {}
    postMessage(m: { id: number; type: string }) {
      queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ok: true, value: ({ jobs: [], directory: {}, merge: { entries: [], textures: null } } as Record<string, unknown>)[m.type] } }))
    }
  })
  const meta = async (mode: IDBTransactionMode) => (await openDb()).transaction('meta', mode).objectStore('meta')
  const get = async (k: string) => { const r = (await meta('readonly')).get(k); return new Promise<any>((ok) => { r.onsuccess = () => ok(r.result) }) }
  const put = async (k: string, v: unknown) => { const r = (await meta('readwrite')).put(v, k); return new Promise((ok) => { r.onsuccess = ok }) }
  const module = { id: 'mb-2', name: 'Shop', kind: 'block', settings: [], source: { pack: 'p', chunk: 'c', rect: [295, -5, 305, 5] }, parts: [{ id: 'b', at: [0, 0, 0], yaw: 0, layer: 'shell' }] }
  await put('gameObjects:index', { version: INDEX_VERSION - 2, sig: 'old', entries: [{ id: 'b', name: 'b', modules: [module] }] })
  await put('gameObjects:cityLabels', { groups: {}, modules: { 'mb-2': { drop: true } } })
  setDevPackfiles({ sr_city_stream: { size: 1 } as never })
  await buildIndex(false)
  expect((await get('gameObjects:index')).version).toBe(INDEX_VERSION)
  const marked = { 'mb-2': { drop: true, mark: { building: 'b', at: [300, 0] } } }
  expect(labelSet().modules).toEqual(marked)
  expect((await get('gameObjects:cityLabels')).modules).toEqual(marked)
})

it('shares the chunks out, biggest first, and puts them together in the packfiles\' order', async () => {
  const asked: string[] = []
  let workers = 0, order: string[] = []
  const given: string[] = []
  vi.stubGlobal('navigator', { hardwareConcurrency: 8 })
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: unknown }) => void) | null = null
    constructor() { workers++ }
    terminate() {}
    postMessage(m: { id: number; type: string; chunk?: string; key?: string; order?: string[] }) {
      if (m.type === 'chunk') asked.push(m.chunk!)
      if (m.type === 'give') given.push(m.key!)
      if (m.type === 'merge') order = m.order!
      const value = m.type === 'jobs' ? [1, 5, 3, 4, 2].map((size) => ({ pack: 'p', chunk: 'c' + size, size }))
        : m.type === 'chunk' ? (m.chunk === 'c3' ? { candidates: [], error: 'c3: broken' } : { candidates: [] })
          : m.type === 'merge' ? { entries: [{ id: 'x', name: 'x' }], textures: null } : {}
      setTimeout(() => this.onmessage?.({ data: { id: m.id, ok: true, value } }), 1)
    }
  })
  // A fresh copy: the one above keeps its worker.
  vi.resetModules()
  const { buildIndex, setDevPackfiles, useGameObjects } = await import('../src/lib/gameObjects/client')
  setDevPackfiles({ sr_city_stream: { size: 1 } as never })
  await buildIndex(false, true)
  expect(asked.slice(0, 4).sort()).toEqual(['c2', 'c3', 'c4', 'c5'])
  expect(asked).toHaveLength(5)
  expect(workers).toBe(6) // four reading, one putting together, and the one that stays
  expect(order).toEqual(['p/c1', 'p/c5', 'p/c3', 'p/c4', 'p/c2'])
  expect(given.sort()).toEqual([...order].sort())
  expect(useGameObjects.getState()).toMatchObject({ status: 'ready', info: { chunks: 5, failed: ['c3: broken'] } })
})

it('reads fewer at once on a small PC', () => {
  expect([readersFor(12, 8), readersFor(4, 8), readersFor(16, 4), readersFor(1, 8), readersFor(32, 8)]).toEqual([6, 2, 2, 1, 6])
})
