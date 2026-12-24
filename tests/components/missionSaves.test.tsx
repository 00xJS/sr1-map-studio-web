// @vitest-environment jsdom
/// <reference types="vite/client" />
// A mission that can't be saved (deleted in another tab, or the browser is full) keeps its changes and says what to do.
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const s = vi.hoisted(() => ({ zip: vi.fn() }))
vi.mock('../../src/lib/exporter', () => ({ downloadBlob: s.zip }))
vi.mock('../../src/lib/gameObjects/client', () => ({
  loadCityMap: async () => ({ summaries: [] }), connectCity: async () => {}, buildCityMap: async () => null, workerCityFloors: async () => [], workerCityRoom: async () => 'ok', useGameObjects: (f: any) => f({ connected: true }), NeedGameFolder: class extends Error {},
}))
vi.mock('../../src/editor/MissionMap', () => ({ MissionMap: () => null }))
vi.mock('../../src/editor/MissionView3D', () => ({ HudIcon: () => null, MissionView3D: () => null }))
import { change, db, wrap } from '../../src/lib/db'
import { newMission, type Mission } from '../../src/lib/mission/model'
import { getMission, saveMission } from '../../src/lib/mission/store'
import { deleteForGood, listBin, moveToBin, putBackById } from '../../src/lib/myWork'
import MissionEditor from '../../src/pages/MissionEditor'
import { Toasts } from '../../src/ui'

let m: Mission
const page = () => render(<MemoryRouter initialEntries={['/missions/' + m.id]}><Routes><Route path="/missions/:id" element={<MissionEditor />} /></Routes><Toasts /></MemoryRouter>)
const name = async () => (await screen.findByLabelText('Mission name')) as HTMLInputElement
const rename = async (to: string) => fireEvent.change(await name(), { target: { value: to } })
const saved = async () => (await getMission(m.id))?.name
const full = () => vi.spyOn(db, 'updateMeta').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))

beforeEach(async () => {
  await change(['meta'], async (at) => { await wrap(at('meta').clear()) })
  m = { ...newMission('Heist'), id: crypto.randomUUID() }
  await saveMission(m)
})
afterEach(async () => { vi.restoreAllMocks(); cleanup(); s.zip.mockReset() })

it('saves a moment after a change', async () => {
  page()
  await rename('Heist 2')
  await waitFor(async () => expect(await saved()).toBe('Heist 2'))
  expect(screen.queryByRole('alert')).toBeNull()
})

it('deleted in another tab, it keeps the changes and saves them when it is put back', async () => {
  page()
  await name()
  await moveToBin('mission', m.id)
  // Said at once, before anything is changed.
  await screen.findByText('This mission is in Recently deleted.')
  await rename('Changed here')
  await new Promise((r) => setTimeout(r, 700))
  expect([await saved(), (await listBin()).map((e) => e.name)]).toEqual([undefined, ['Heist']])
  expect(screen.getByRole('alert').textContent).toContain('Nothing here is saved until you put it back.')
  fireEvent.click(screen.getByRole('button', { name: 'Put it back' }))
  await waitFor(async () => expect([await saved(), await listBin()]).toEqual(['Changed here', []]))
  await waitFor(() => expect(screen.queryByText('This mission is in Recently deleted.')).toBeNull())
  expect((await name()).value).toBe('Changed here')
})

it('put back in the other tab, it carries on by itself', async () => {
  page()
  await name()
  await moveToBin('mission', m.id)
  await screen.findByText('This mission is in Recently deleted.')
  await rename('Changed here')
  await putBackById('mission', m.id)
  await waitFor(async () => expect(await saved()).toBe('Changed here'))
  await waitFor(() => expect(screen.queryByText('This mission is in Recently deleted.')).toBeNull())
})

it('left while it is in Recently deleted, the changes are kept with it there', async () => {
  const { unmount } = page()
  await name()
  await moveToBin('mission', m.id)
  await screen.findByText('This mission is in Recently deleted.')
  await rename('Changed here')
  unmount()
  await waitFor(async () => expect((await listBin()).map((e) => e.name)).toEqual(['Changed here']))
  expect(await saved()).toBeUndefined()
  await putBackById('mission', m.id)
  expect(await saved()).toBe('Changed here')
})

it('deleted for good meanwhile, it can still be kept from here', async () => {
  page()
  await name()
  await deleteForGood([(await moveToBin('mission', m.id))!])
  fireEvent.click(await screen.findByRole('button', { name: 'Put it back' }))
  await waitFor(async () => expect(await saved()).toBe('Heist'))
})

it('refused by the browser, it says so until it works, offers a backup, and is still there after leaving', async () => {
  const { unmount } = page()
  await name()
  const put = full()
  await rename('Big job')
  expect((await screen.findByRole('alert')).textContent).toContain("Your changes aren't being saved. This browser's storage may be full.")
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(put.mock.calls.length).toBeGreaterThan(1))
  expect(screen.getByText("Your changes aren't being saved.")).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Download a backup' }))
  expect(s.zip.mock.calls[0][1]).toBe('Big job.sr1mission.json')
  const text = await new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsText(s.zip.mock.calls[0][0]) })
  expect(JSON.parse(text).name).toBe('Big job')
  const leaving = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leaving)
  expect(leaving.defaultPrevented).toBe(true)

  unmount()
  await new Promise((r) => setTimeout(r, 50))
  expect(await saved()).toBe('Heist')
  page()
  expect((await name()).value).toBe('Big job')
  put.mockRestore()
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  await waitFor(async () => expect(await saved()).toBe('Big job'))
  await waitFor(() => expect(screen.queryByText("Your changes aren't being saved.")).toBeNull())
})
