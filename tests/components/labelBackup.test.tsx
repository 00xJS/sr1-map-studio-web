// @vitest-environment jsdom
// The backup buttons both labelling pages show (LabelBackup in CityReview.tsx): the same on each, every kind of
// correction in the file, a question before anything here changes, and an import that can be taken back.
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AdminLabels from '../../src/pages/AdminLabels'
import GamePiecesCheck from '../../src/pages/GamePiecesCheck'
import { Dialogs } from '../../src/ui'
import { labelSet, rememberBackup, replaceLabels, setCityLabels, setLabels, useCityLabels, useGameLabels } from '../../src/lib/gameObjects/labels'
import { useGameObjects } from '../../src/lib/gameObjects/client'
import type { GameObjectEntry } from '../../src/lib/gameObjects/indexer'

vi.mock('../../src/lib/admin', () => ({ useIsAdmin: () => true }))
vi.mock('../../src/editor/PrefabThumb', () => ({ PrefabThumb: () => null }))
vi.mock('../../src/editor/gameObjectActions', () => ({}))

const entry = (id: string, name: string): GameObjectEntry => ({ id, name, cat: 'Props', profile: '', pack: 'p', chunk: 'c', record: 0, size: [2, 1, 1], tris: 10, tex: [], seen: 5 })
const page = (P: () => JSX.Element) => render(<MemoryRouter><P /><Dialogs /></MemoryRouter>)
const pick = (labels: object) => fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [new File([JSON.stringify({ kind: 'sr1-game-labels', version: 2, ...labels })], 'x.json')] } })

let saved: Blob[] = []
beforeEach(async () => {
  // (jsdom's files can't be read as text.)
  Blob.prototype.text ??= function (this: Blob) { return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsText(this) }) }
  globalThis.IntersectionObserver ??= class { observe() {} disconnect() {} } as unknown as typeof IntersectionObserver
  Element.prototype.scrollIntoView = () => {}
  saved = []
  URL.createObjectURL = (b) => { saved.push(b as Blob); return 'blob:x' }
  URL.revokeObjectURL = () => {}
  HTMLAnchorElement.prototype.click = () => {}
  const now = labelSet(), gone = (l: object) => Object.fromEntries(Object.keys(l).map((k) => [k, null]))
  await replaceLabels({ labels: gone(now.labels), groups: gone(now.groups), modules: gone(now.modules) })
  useGameLabels.setState({ labels: {} }); useCityLabels.setState({ groups: {}, modules: {} }); await rememberBackup({ at: '2026-01-01T00:00:00Z', codes: { labels: {}, groups: {}, modules: {} } })
  useGameObjects.setState({ status: 'ready', entries: [entry('bench1', 'benchparka'), entry('can1', 'trashcana')], connected: false })
})
afterEach(cleanup)

describe.each([['the labelling desk', AdminLabels], ['the game pieces page', GamePiecesCheck]])('backups on %s', (_, P) => {
  it('export everything set by hand, and say what isn\'t exported or in the library', async () => {
    page(P)
    await setLabels({ bench1: { ok: true }, old: { role: 'skip' } }); await setCityLabels('groups', { g1: { drop: true } }); await setCityLabels('modules', { m1: { name: 'Shop' } })
    await screen.findByText('4 labels not exported')
    expect(screen.getByText('3 labels not in your library')).toBeTruthy()
    fireEvent.click(screen.getByText('Export labels'))
    await screen.findByText('All labels exported')
    const text = await saved[0].text()
    expect(JSON.parse(text)).toMatchObject({ kind: 'sr1-game-labels', version: 2, labels: { bench1: { ok: true }, old: { role: 'skip' } }, groups: { g1: { drop: true } }, modules: { m1: { name: 'Shop' } }, about: { labels: { bench1: { name: 'benchparka' } } } })
    await setLabels({ can1: { ok: true } })
    await screen.findByText('1 label not exported')
  })

  it('ask before an import changes a label here, and take the import back', async () => {
    page(P)
    await setLabels({ bench1: { role: 'skip' } })
    const start = structuredClone(labelSet())
    pick({ labels: { bench1: { role: 'prop', kind: 'cover' }, can1: { ok: true } }, groups: { g1: { ok: true } } })
    await screen.findByText('1 label you have here will change. 2 will be added.')
    fireEvent.click(screen.getByText('Cancel'))
    await waitFor(() => expect(screen.queryByText('Import labels?')).toBeNull())
    expect(labelSet()).toEqual(start)
    pick({ labels: { bench1: { role: 'prop', kind: 'cover' }, can1: { ok: true } }, groups: { g1: { ok: true } } })
    fireEvent.click(await screen.findByText('Import'))
    fireEvent.click(await screen.findByText('Undo import'))
    await waitFor(() => expect(labelSet()).toEqual(start))
    expect(screen.queryByText('Undo import')).toBeNull()
  })

  it('work before the library is loaded', async () => {
    useGameObjects.setState({ status: 'idle', entries: null })
    page(P)
    await setLabels({ bench1: { ok: true } })
    await screen.findByText('1 label not exported')
    expect(screen.queryByText(/not in your library/)).toBeNull()
    expect((screen.getByText('Export labels') as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('Ctrl+Z on the labelling desk', () => {
  it('takes back an import, and fields a change added', async () => {
    page(AdminLabels)
    await setLabels({ bench1: { role: 'prop' } })
    pick({ labels: { bench1: { kind: 'cover' }, can1: { ok: true } } })
    fireEvent.click(await screen.findByText('Import'))
    await waitFor(() => expect(labelSet().labels).toEqual({ bench1: { role: 'prop', kind: 'cover' }, can1: { ok: true } }))
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
    await waitFor(() => expect(labelSet().labels).toEqual({ bench1: { role: 'prop' } }))
  })

  const z = () => fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true })
  it('keeps a placement rule corrected on its own tab after the label was changed', async () => {
    page(AdminLabels)
    fireEvent.keyDown(document.body, { key: 'Enter' })
    const id = await waitFor(() => { const k = Object.keys(labelSet().labels); expect(k).toHaveLength(1); return k[0] })
    fireEvent.click(screen.getByText('Placement rules'))
    await setLabels({ [id]: { place: { attach: 'wall' } } })
    fireEvent.click(screen.getByText('Labels'))
    z()
    await waitFor(() => expect(labelSet().labels).toEqual({ [id]: { place: { attach: 'wall' } } }))
  })

  it('keeps a module checked after the import that brought it in', async () => {
    page(AdminLabels)
    pick({ modules: { mb1: { name: 'Shop' } }, labels: { can1: { ok: true } } })
    await waitFor(() => expect(labelSet().modules).toEqual({ mb1: { name: 'Shop' } }))
    fireEvent.click(screen.getByText('Modules'))
    await setCityLabels('modules', { mb1: { ok: true } })
    fireEvent.click(screen.getByText('Labels'))
    z()
    await waitFor(() => expect(labelSet().labels).toEqual({}))
    expect(labelSet().modules).toEqual({ mb1: { name: 'Shop', ok: true, seen: true } })
  })
})
