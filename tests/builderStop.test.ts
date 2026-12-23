// The map builder's worker: when it dies or is stopped, everything waiting for it is told, and the next call starts a
// fresh one from the beginning.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Msg = { id: number; type: string }
class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((e: { data: unknown }) => void) | null = null
  onerror: ((e: { message: string }) => void) | null = null
  got: Msg[] = []
  ended = false
  constructor() { FakeWorker.all.push(this) }
  // Starts and takes files at once; a call waits for the test.
  postMessage(m: Msg) { this.got.push(m); if (m.type !== 'call') queueMicrotask(() => this.answer(m, { ok: true, value: true })) }
  answer(m: Msg, a: object) { this.onmessage?.({ data: { id: m.id, ...a } }) }
  terminate() { this.ended = true }
}
vi.stubGlobal('Worker', FakeWorker)
const { py, BuilderStopped, CRASHED } = await import('../src/lib/py')
const { explainBuildError } = await import('../src/editor/buildErrors')

const last = () => FakeWorker.all[FakeWorker.all.length - 1]
/** A call the worker has got and not answered yet (in an object: awaiting this mustn't await the call). */
async function calling() {
  const call = py.call('export_project')
  call.catch(() => {})
  await vi.waitFor(() => expect(last()?.got.some((m) => m.type === 'call')).toBe(true))
  return { call }
}

beforeEach(() => { py.stop(); FakeWorker.all = [] })

describe('the map builder', () => {
  it('rejects what waits for it when it crashes, and starts again after', async () => {
    const { call: p } = await calling()
    last().onerror!({ message: 'boom' })
    await expect(p).rejects.toThrow(CRASHED)
    expect(last().ended).toBe(true)
    expect(py.status).toContain('error')
    await calling()
    expect(FakeWorker.all).toHaveLength(2)
    expect(last().got[0].type).toBe('init')
  })

  it('stops quietly on Cancel', async () => {
    const { call: p } = await calling()
    py.stop()
    const err = await p.catch((e) => e)
    expect(err).toBeInstanceOf(BuilderStopped)
    expect(err.quiet).toBe(true)
    expect(py.status).toBe('idle')
  })

  it('starts fresh after Python itself gave up, but not after an ordinary error', async () => {
    const { call: one } = await calling()
    const w = last()
    w.answer(w.got.find((m) => m.type === 'call')!, { ok: false, error: 'Place at least one spawn marker before exporting.' })
    await expect(one).rejects.toThrow('spawn marker')
    expect(w.ended).toBe(false)
    const two = py.call('export_project')
    two.catch(() => {})
    await vi.waitFor(() => expect(w.got.filter((m) => m.type === 'call')).toHaveLength(2))
    w.answer(w.got.filter((m) => m.type === 'call')[1], { ok: false, error: 'Pyodide already fatally failed and can no longer be used.' })
    await expect(two).rejects.toThrow('fatally failed')
    expect(w.ended).toBe(true)
  })
})

describe('build errors in plain words', () => {
  it('says what to do about the ones players meet, and nothing about the rest', () => {
    expect(explainBuildError('These files are not on this device yet:\nwall.obj')).toMatch(/backup/)
    expect(explainBuildError('Traceback...\nMemoryError')).toMatch(/memory/)
    expect(explainBuildError('NotFoundError: A requested file or directory could not be found')).toMatch(/Different folder/)
    expect(explainBuildError(CRASHED)).toMatch(/reload/)
    expect(explainBuildError('MOPP code overflow 70000>65535')).toBeNull()
  })
})
