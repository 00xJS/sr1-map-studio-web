// The library on the page (client.ts) when it is built again: what an older one knew is used before it is replaced.
// The worker and the library are made up.
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { openDb } from '../src/lib/db'
import { INDEX_VERSION, buildIndex, setDevPackfiles } from '../src/lib/gameObjects/client'
import { labelSet } from '../src/lib/gameObjects/labels'

it('gives corrections their mark from the old library before the new one takes its place', async () => {
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: unknown }) => void) | null = null
    postMessage(m: { id: number; type: string }) {
      queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ok: true, value: m.type === 'index' ? { total: 0, failed: [], texDir: {} } : undefined } }))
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
