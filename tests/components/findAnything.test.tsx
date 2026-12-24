// @vitest-environment jsdom
/// <reference types="vite/client" />
// Find anything outside the editor: its key and button on any page, what it finds, and where each find leads.
import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../src/pages/HeroReel', () => ({ default: () => null }))
import { FindAnything, FindButton } from '../../src/find/FindAnything'
import { CONNECT, SETTINGS } from '../../src/find/siteEntries'
import { useFind } from '../../src/find/store'
import { useOverlays } from '../../src/editor/overlays'
import Connect from '../../src/pages/Connect'
import Home from '../../src/pages/Home'
import Settings from '../../src/pages/Settings'
import { change, db, wrap } from '../../src/lib/db'
import { setKey } from '../../src/lib/keys'
import { newMission } from '../../src/lib/mission/model'
import { saveMission } from '../../src/lib/mission/store'
import { moveToBin } from '../../src/lib/myWork'
import { resetPrefs } from '../../src/lib/prefs'
import { newProject } from '../../src/lib/project'
import { noteWalkFirst } from '../../src/lib/walkFirst'
import { Modal } from '../../src/ui'

const map = async (name: string) => { const p = newProject(name); await db.putProject({ id: p.id, name, updated_at: p.updated_at, project: p }); return p }
const site = (at = '/about') => {
  history.replaceState(null, '', at)
  return render(<BrowserRouter><FindButton /><input aria-label="Name" /><FindAnything /><Routes>
    <Route path="/" element={<Home />} /><Route path="/settings" element={<Settings />} /><Route path="*" element={<p>some page</p>} />
  </Routes></BrowserRouter>)
}
const press = (key: string, o: object = {}, at: Element | Window = document.body) => fireEvent.keyDown(at, { key, ...o })
const box = () => screen.findByRole('combobox', { name: 'Search' })
const dialog = () => screen.queryByRole('dialog', { name: 'Find anything' })
const open = async () => { press('k', { ctrlKey: true }); return box() }
const options = () => [...document.querySelectorAll<HTMLElement>('#palette-list [role="option"]')]
const found = () => options().map((o) => o.querySelector('.grow')!.firstChild!.textContent)
const find = (q: string) => { fireEvent.change(screen.getByRole('combobox', { name: 'Search' }), { target: { value: q } }); return found() }

beforeEach(async () => {
  localStorage.clear()
  resetPrefs()
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  await change(['projects', 'meta'], async (at) => { await wrap(at('projects').clear()); await wrap(at('meta').clear()) })
})
afterEach(() => { cleanup(); useOverlays.setState({ palette: false }); useFind.setState({ editor: null, playing: false }) })

it('opens and closes with its key, and the keyboard goes back where it was', async () => {
  site()
  const button = screen.getByRole('button', { name: 'Find anything' })
  expect(button.textContent).toBe('FindCtrl+K')
  button.focus()
  const input = await open()
  expect(document.activeElement).toBe(input)
  press('k', { ctrlKey: true }, input)
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(button)
  fireEvent.click(button)
  press('Escape', {}, await box())
  expect(dialog()).toBeNull()
  expect(document.activeElement).toBe(button)
})

it("follows the player's own key, which types as usual in a field", async () => {
  site()
  act(() => { expect(setKey('palette', 'j')).toBeNull() })
  expect(screen.getByRole('button', { name: 'Find anything' }).textContent).toBe('FindJ')
  expect(press('k', { ctrlKey: true })).toBe(true)
  expect(press('j', {}, screen.getByLabelText('Name'))).toBe(true)
  expect(dialog()).toBeNull()
  expect(press('j')).toBe(false)
  // In its own box it is a letter too.
  expect(press('j', {}, await box())).toBe(true)
  expect(dialog()).toBeTruthy()
})

it('stays shut over another dialog, and while a map is played', async () => {
  const { rerender } = render(<MemoryRouter><FindAnything /><Modal title="Sure?" onClose={() => {}}>x</Modal></MemoryRouter>)
  expect(press('k', { ctrlKey: true })).toBe(true)
  rerender(<MemoryRouter><FindAnything /></MemoryRouter>)
  useFind.setState({ playing: true })
  expect(press('k', { ctrlKey: true })).toBe(true)
  useFind.setState({ playing: false })
  Object.defineProperty(document, 'pointerLockElement', { value: document.body, configurable: true })
  expect(press('k', { ctrlKey: true })).toBe(true)
  Object.defineProperty(document, 'pointerLockElement', { value: null, configurable: true })
  expect(useOverlays.getState().palette).toBe(false)
  expect(press('k', { ctrlKey: true })).toBe(false)
  await box()
})

it('finds pages and settings by other words, and nothing of the editor', async () => {
  site()
  await open()
  expect(find('theme')[0]).toBe('Theme')
  expect(find('dark mode')[0]).toBe('Theme')
  expect(find('my maps')[0]).toBe('My work')
  expect(find('fog')).toEqual(['New maps: weather'])
  expect(find('undo')).toEqual(['Change your keys'])
  expect(find('install')).toContain('Maps folder')
  expect(find('export')).toContain('Data pack')
  expect(find('paint bucket')).toEqual([])
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Nothing found for “paint bucket”\. Tools, prefabs/))
})

it("opens the player's maps and missions by name, but not deleted ones or one only being walked", async () => {
  const docks = await map('Docks'), gone = await map('Docks old'), walked = await map('Docks sample')
  await saveMission(newMission('Dock job'))
  await moveToBin('map', gone.id)
  noteWalkFirst({ id: walked.id, name: walked.name, sample: 's', small: false, at: walked.updated_at })
  site()
  const input = await open()
  await waitFor(() => expect(find('dock').sort()).toEqual(['Dock job', 'Docks']))
  expect(find('deleted')).toEqual(['Recently deleted'])
  expect(find('export')).toContain('Back up everything')
  find('docks')
  press('Enter', {}, input)
  expect(location.pathname).toBe('/editor/' + docks.id)
  expect(dialog()).toBeNull()
})

it('goes by the arrow keys, and says which one is picked', async () => {
  site()
  const input = await open(), picked = () => options().findIndex((o) => o.getAttribute('aria-selected') === 'true')
  press('ArrowUp', {}, input)
  expect(picked()).toBe(0)
  press('ArrowDown', {}, input)
  expect([picked(), input.getAttribute('aria-activedescendant')]).toEqual([1, options()[1].id])
  find('about')
  expect(picked()).toBe(0)
})

it('takes the player to a setting, with the keyboard on it', async () => {
  site()
  const input = await open()
  find('text size')
  press('Enter', {}, input)
  expect(location.pathname).toBe('/settings')
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Normal'))
  expect(document.activeElement!.closest('.set-row')!.classList.contains('flash')).toBe(true)
  await open()
  find('change your keys')
  press('Enter', {}, screen.getByRole('combobox', { name: 'Search' }))
  await waitFor(() => expect(document.activeElement?.id).toBe('keys'))
})

it('opens Recently deleted, and finds the backup of everything', async () => {
  const gone = await map('Old')
  await map('Kept')
  await moveToBin('map', gone.id)
  site()
  const input = await open()
  await waitFor(() => expect(find('deleted')).toEqual(['Recently deleted']))
  press('Enter', {}, input)
  await waitFor(() => expect(document.querySelector<HTMLDetailsElement>('.work-bin')?.open).toBe(true))
  await open()
  await waitFor(() => expect(find('back up')).toEqual(['Back up everything']))
  press('Enter', {}, screen.getByRole('combobox', { name: 'Search' }))
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Back up everything…'))
})

it('has a real place for every setting it lists', () => {
  for (const [page, places] of [[<Settings key="s" />, SETTINGS], [<Connect key="c" />, CONNECT]] as const) {
    render(<MemoryRouter>{page}</MemoryRouter>)
    const names = [...document.querySelectorAll<HTMLElement>('[data-find]')].map((x) => x.dataset.find)
    for (const p of places) expect(names.includes(p.part) || !!document.getElementById(p.part!), p.label).toBe(true)
    cleanup()
  }
})

it('lists every setting of the Settings page', () => {
  render(<MemoryRouter><Settings /></MemoryRouter>)
  for (const x of document.querySelectorAll<HTMLElement>('[data-find]')) expect(SETTINGS.map((p) => p.part)).toContain(x.dataset.find)
})
