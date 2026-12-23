// @vitest-environment jsdom
/// <reference types="vite/client" />
// My work's page: both kinds in one list, search, folders, Recently deleted, and what is read out for its pictures.
import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../src/pages/HeroReel', () => ({ default: () => null }))
import Home from '../../src/pages/Home'
import Missions from '../../src/pages/Missions'
import { change, db, wrap } from '../../src/lib/db'
import { newMission } from '../../src/lib/mission/model'
import { saveMission } from '../../src/lib/mission/store'
import { readFolders } from '../../src/lib/myWork'
import { newProject } from '../../src/lib/project'
import { useSetupStore } from '../../src/lib/setup'
import { Dialogs, Toasts } from '../../src/ui'

const map = async (name: string) => { const p = newProject(name); await db.putProject({ id: p.id, name, updated_at: p.updated_at, project: p }); return p }
const site = (at = '/') => render(<MemoryRouter initialEntries={[at]}><Routes>
  <Route path="/" element={<Home />} /><Route path="/missions" element={<Missions />} /><Route path="*" element={<p>opened</p>} />
</Routes><Dialogs /><Toasts /></MemoryRouter>)
const cards = () => screen.queryAllByRole('link', { name: /^Open ./ }).map((a) => a.getAttribute('aria-label')!.slice(5)).sort()
const card = (name: string) => screen.getByRole('link', { name: 'Open ' + name }).closest<HTMLElement>('.map-card')!

beforeEach(async () => {
  localStorage.clear()
  await change(['projects', 'meta'], async (at) => { await wrap(at('projects').clear()); await wrap(at('meta').clear()) })
  await map('Docks'); await map('Rooftops')
  await saveMission(newMission('Dock job'))
})
afterEach(cleanup)

it('lists maps and missions together, found by name, each kind at its own address', async () => {
  site()
  await waitFor(() => expect(cards()).toEqual(['Dock job', 'Docks', 'Rooftops']))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'DOCK' } })
  await waitFor(() => expect(cards()).toEqual(['Dock job', 'Docks']))
  fireEvent.click(screen.getByRole('link', { name: 'Maps 2' }))
  await waitFor(() => expect(cards()).toEqual(['Docks']))
  // The search stays on the way to the missions.
  fireEvent.click(screen.getByRole('link', { name: 'Missions 1' }))
  await waitFor(() => expect(cards()).toEqual(['Dock job']))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'x' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Show everything' }))
  await waitFor(() => expect(cards()).toEqual(['Dock job']))
  expect(card('Dock job').querySelector('a.title')!.getAttribute('href')).toMatch(/^\/missions\/./)
})

it('puts things in folders, and removing one keeps them', async () => {
  site()
  await waitFor(() => expect(cards()).toHaveLength(3))
  fireEvent.change(within(card('Docks')).getByRole('combobox', { name: 'Folder for Docks' }), { target: { value: '+' } })
  fireEvent.change(await screen.findByLabelText('Name for a new folder'), { target: { value: 'Clan night' } })
  fireEvent.click(screen.getByRole('button', { name: 'Make folder' }))
  const pick = await screen.findByRole('combobox', { name: 'Folder to show' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.change(pick, { target: { value: (await readFolders()).list[0].id } })
  await waitFor(() => expect(cards()).toEqual(['Docks']))
  fireEvent.click(screen.getByRole('button', { name: 'Folders…' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Remove the folder Clan night' }))
  await waitFor(() => expect(cards()).toHaveLength(3))
})

it('deletes into Recently deleted, with a way back from the message and from the list', async () => {
  site()
  await waitFor(() => expect(cards()).toHaveLength(3))
  fireEvent.click(within(card('Docks')).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('“Docks” is in Recently deleted for 30 days.')).toBeTruthy()
  await waitFor(() => expect(cards()).toEqual(['Dock job', 'Rooftops']))
  fireEvent.click(screen.getByRole('button', { name: 'Put back' }))
  await waitFor(() => expect(cards()).toHaveLength(3))

  fireEvent.click(within(card('Dock job')).getByRole('button', { name: 'Delete' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Put back Dock job' }))
  await waitFor(() => expect(cards()).toHaveLength(3))

  fireEvent.click(within(card('Rooftops')).getByRole('button', { name: 'Delete' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Rooftops for good' }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete for good' }))
  await waitFor(() => expect(screen.queryByText(/^Recently deleted: /)).toBeNull())
  await waitFor(() => expect(cards()).toEqual(['Dock job', 'Docks']))
})

it('keeps Recently deleted in reach when nothing else is left', async () => {
  await change(['projects', 'meta'], async (at) => { await wrap(at('projects').clear()); await wrap(at('meta').clear()) })
  await map('Only one')
  site()
  await waitFor(() => expect(cards()).toHaveLength(1))
  fireEvent.click(within(card('Only one')).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByRole('button', { name: 'Put back Only one' })).toBeTruthy()
  expect(screen.getByText('No maps or missions yet.')).toBeTruthy()
})

it('tells a new player what they need first, until the data pack is loaded', async () => {
  await change(['projects', 'meta'], async (at) => { await wrap(at('projects').clear()); await wrap(at('meta').clear()) })
  site()
  const link = await screen.findByRole('link', { name: 'See what you need.' })
  expect(link.getAttribute('href')).toBe('/connect')
  act(() => useSetupStore.setState({ loaded: true, datapack: { ready: true } as never }))
  expect(screen.queryByRole('link', { name: 'See what you need.' })).toBeNull()
})
