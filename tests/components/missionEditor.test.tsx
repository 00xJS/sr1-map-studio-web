// @vitest-environment jsdom
/// <reference types="vite/client" />
// The mission creator's page: what the panel shows and changes. The map itself is a canvas (jsdom draws nothing), so
// it's a stand-in here with one button per click; the finished mod is tested in tests/mission.test.ts.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mission } from '../../src/lib/mission/model'
import { newMission } from '../../src/lib/mission/model'
import { proofMission } from '../../src/lib/mission/proof'

const s = vi.hoisted(() => ({ missions: [] as any[], floors: vi.fn(), room: vi.fn(), at: 0, y: null as number | null, zip: vi.fn() }))
vi.mock('../../src/lib/db', async (orig) => ({ ...(await orig<typeof import('../../src/lib/db')>()), db: { getMeta: async () => s.missions, updateMeta: async (_: string, f: (now: any[], binned: boolean) => any[]) => { s.missions = f(s.missions, false) } }, requestPersistence: async () => true }))
vi.mock('../../src/lib/exporter', () => ({ downloadBlob: s.zip }))
vi.mock('../../src/lib/gameObjects/client', () => ({
  loadCityMap: async () => ({ summaries: [] }), connectCity: async () => {}, buildCityMap: async () => null, workerCityFloors: s.floors, workerCityRoom: s.room, useGameObjects: (f: any) => f({ connected: true }), NeedGameFolder: class extends Error {},
}))
vi.mock('../../src/editor/MissionMap', () => ({
  MissionMap: (p: any) => <div><button onClick={() => { s.at += 10; p.onPlace(s.at, 100) }}>map</button><button onClick={() => p.onMove({ at: 'start' }, 500, 500, true)}>drag start</button><i data-testid="hint">{p.placing}</i><i data-testid="pins">{p.pins.length}</i></div>,
}))
// The 3D view needs a graphics card: here it's the same stand-in, which knows the height it was clicked at.
vi.mock('../../src/editor/MissionView3D', () => ({
  HudIcon: () => null,
  MissionView3D: (p: any) => <div><button onClick={() => { s.at += 10; p.onPlace(s.at, 100, s.y) }}>map</button><button onClick={() => p.onMove({ at: 'start' }, 500, 500, s.y, true)}>drag start</button><i data-testid="hint">{p.placing}</i><i data-testid="pins">{p.pins.length}</i><i data-testid="view">3D</i><i data-testid="ghost">{p.ghost?.name ?? p.ghost?.kind}</i><i data-testid="tally">{p.tally}</i></div>,
}))
const MissionEditor = (await import('../../src/pages/MissionEditor')).default

const open = async (m: Mission) => {
  s.missions = [m]
  render(<MemoryRouter initialEntries={['/missions/' + m.id]}><Routes><Route path="/missions/:id" element={<MissionEditor />} /></Routes></MemoryRouter>)
  await screen.findByText('Steps, in order')
}
const saved = () => s.missions[0] as Mission
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const download = () => screen.getByRole('button', { name: 'Download the mod' }) as HTMLButtonElement

beforeEach(() => { s.at = 0; s.y = null; s.floors.mockReset().mockResolvedValue([{ y: -4, room: Infinity }]); s.zip.mockReset(); s.room.mockReset().mockResolvedValue('ok') })
afterEach(cleanup)

describe('the mission creator', () => {
  it('builds a mission from nothing and hands over the mod', async () => {
    await open(newMission('Mine'))
    expect(download().disabled).toBe(true)
    click('Place the start'); click('map')
    click('Beat a group'); click('map'); click('map'); click('map')
    expect(screen.getByTestId('hint').textContent).toMatch(/each enemy/)
    click('Done')
    click('Go to a place'); click('map')
    expect(screen.getByTestId('pins').textContent).toBe('5')
    await waitFor(() => expect(download().disabled).toBe(false))
    await waitFor(() => expect(saved().steps.map((x) => x.kind)).toEqual(['fight', 'go']))
    fireEvent.click(download())
    await waitFor(() => expect(s.zip).toHaveBeenCalled())
    expect(s.zip.mock.calls[0][1]).toBe('SR1 Map Studio mod - Mine.zip')
  })

  it('undoes one thing at a time, and every place comes back with its height', async () => {
    await open(proofMission())
    // Three quick clicks: the heights arrive after the last of them.
    click('Hold out'); click('map'); click('map'); click('map'); click('Done')
    click('Undo')
    expect(screen.getByText(/Enemies \(2 placed/)).toBeTruthy()
    await waitFor(() => expect(download().disabled).toBe(false))
    await waitFor(() => { const h = saved().steps[3]; expect(h.kind === 'hold' && h.enemies.map((e) => e.spot.y)).toEqual([-4, -4]) })
    click('drag start')
    await waitFor(() => expect(saved().start).toMatchObject({ x: 500, y: -4 }))
    click('Undo')
    await waitFor(() => expect(saved().start).toMatchObject({ x: -713, y: -4 }))
  })

  it('says what is wrong where it is, and keeps the text', async () => {
    await open(proofMission())
    fireEvent.click(screen.getByText(/2\. Beat a group/).closest('button')!)
    const text = await screen.findByLabelText('What the player is told')
    fireEvent.change(text, { target: { value: '' } })
    expect(screen.getAllByText(/The text is empty/).length).toBeGreaterThan(0)
    expect(download().disabled).toBe(true)
    fireEvent.change(text, { target: { value: 'Drop them all' } })
    expect(download().disabled).toBe(false)
    await waitFor(() => expect(saved().steps[1].text).toBe('Drop them all'))
    click('Move step 2 up')
    await waitFor(() => expect(saved().steps.map((x) => x.kind)).toEqual(['fight', 'go', 'go']))
  })

  it('starts in 3D, keeps the height of a floor clicked there, and has the flat map a click away', async () => {
    await open(newMission('Roof'))
    expect(screen.getByTestId('view')).toBeTruthy()
    s.y = 12.5
    click('Place the start'); click('map')
    await waitFor(() => expect(saved().start?.y).toBe(12.5))
    click('Map')
    expect(screen.queryByTestId('view')).toBeNull()
  })

  it('a place with nothing to stand on stays marked', async () => {
    s.floors.mockResolvedValue([])
    await open(newMission('Sea'))
    click('Place the start'); click('map')
    await waitFor(() => expect(s.floors).toHaveBeenCalled())
    // Asked once for the height and once for the floors to choose from, not over and over.
    await new Promise((r) => setTimeout(r, 100))
    expect(s.floors.mock.calls.length).toBeLessThanOrEqual(3)
    expect(screen.getAllByText(/height of the start isn't known/).length).toBeGreaterThan(0)
    expect(within(document.body).getByText('Read the heights')).toBeTruthy()
  })

  it('warns about a place without room, once it has been looked at, and lets the mission go out', async () => {
    s.room.mockImplementation(async (a: { x: number }) => (a.x === 500 ? 'shell' : 'ok'))
    const m = proofMission()
    await open(m)
    // One look for each place, and none again for the same one.
    await waitFor(() => expect(s.room).toHaveBeenCalledTimes(1 + m.steps.reduce((n, x) => n + ('enemies' in x ? x.enemies.length : 1), 0)))
    expect(screen.queryByText(/closed building/)).toBeNull()
    const before = s.room.mock.calls.length
    click('drag start')
    await waitFor(() => expect(screen.getAllByText('The start is inside a closed building: there seems to be no way in or out.')).toHaveLength(2))
    expect(s.room.mock.calls.length).toBe(before + 1)
    expect(download().disabled).toBe(false)
    click('Undo')
    await waitFor(() => expect(screen.queryByText(/closed building/)).toBeNull())
  })

  it('shows what it found even when the mission changed while it was looking', async () => {
    let answer = (_: string) => {}
    s.room.mockImplementation(() => new Promise((r) => { answer = r }))
    const m = newMission('Slow')
    m.start = { x: 1, y: -4, z: 1, yaw: 0 }
    await open(m)
    await waitFor(() => expect(s.room).toHaveBeenCalledTimes(1))
    fireEvent.change(screen.getByLabelText('Mission name'), { target: { value: 'Slower' } })
    answer('wall')
    await waitFor(() => expect(screen.getAllByText('The start is too close to something solid, or partly inside it. Move it a little.')).toHaveLength(2))
  })

  it('gives the mission a marker in its own color, one undo step for one choice', async () => {
    await open(proofMission())
    fireEvent.click(screen.getByLabelText('A marker with my own color or logo'))
    const color = screen.getByLabelText('Its color')
    for (const value of ['#101010', '#808080', '#ff7800']) fireEvent.change(color, { target: { value } })
    fireEvent.blur(color)
    await waitFor(() => expect(saved().marker).toEqual({ color: '#ff7800' }))
    expect(screen.getByText(/gang's emblem turns in your color/)).toBeTruthy()
    click('Undo')
    await waitFor(() => expect(saved().marker?.color).toBe('#20c0a0'))
    click('Undo')
    await waitFor(() => expect(saved().marker).toBeUndefined())
  })

  it('keeps the local gang out of a fight until told otherwise', async () => {
    await open(proofMission())
    fireEvent.click(screen.getByText(/2\. Beat a group/).closest('button')!)
    const box = screen.getByLabelText('Keep the local gang out of it') as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    await waitFor(() => expect(saved().steps[1]).toMatchObject({ locals: true }))
    expect(screen.getByText(/the step may win or lose itself/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Keep the local gang out of it'))
    await waitFor(() => expect((saved().steps[1] as { locals?: boolean }).locals).toBeUndefined())
  })

  it('puts things from the library into the world, as many as wanted, and says how each behaves', async () => {
    await open(proofMission())
    click('Rich man')
    expect(screen.getByTestId('ghost').textContent).toBe('Rich man')
    click('map'); click('map'); click('Done')
    click('Vehicles')
    fireEvent.change(screen.getByLabelText('Search what to add'), { target: { value: 'zzz' } })
    expect(document.querySelectorAll('.mission-shelf button')).toHaveLength(0)
    fireEvent.change(screen.getByLabelText('Search what to add'), { target: { value: '' } })
    fireEvent.click(document.querySelector('.mission-shelf button')!); click('map'); click('Done')
    await waitFor(() => expect(saved().extras.map((e) => e.kind)).toEqual(['person', 'person', 'vehicle']))
    fireEvent.click(screen.getAllByRole('button', { name: /Rich man just stands there/ })[0])
    fireEvent.click(screen.getByLabelText('The mission fails if they die'))
    fireEvent.change(screen.getByLabelText('Appears', { selector: 'select' }), { target: { value: saved().steps[1].id } })
    await waitFor(() => expect(saved().extras[0]).toMatchObject({ vital: true, since: saved().steps[1].id }))
    // Without its step it's there from the start again.
    click('Delete step 2')
    await waitFor(() => expect(saved().extras[0].since).toBeUndefined())
  })

  it('sets when each enemy comes, protects a person, and adds the step that has no place', async () => {
    await open(proofMission())
    click('Protect someone'); click('map')
    expect(screen.getByTestId('hint').textContent).toMatch(/each enemy/)
    click('map'); click('map'); click('Done')
    fireEvent.change(screen.getByLabelText('Enemy 2: appears'), { target: { value: 'wave' } })
    expect(screen.getByTestId('tally').textContent).toBe('Step 4: 2 of 12 people at once')
    await waitFor(() => expect(saved().steps[3]).toMatchObject({ kind: 'protect', enemies: [{}, { comes: 'wave', at: 2 }] }))
    click('Lose the police')
    await waitFor(() => expect(saved().steps[4]).toMatchObject({ kind: 'lose', stars: 2 }))
    await waitFor(() => expect(download().disabled).toBe(false))
    click('Download a test that starts here')
    await waitFor(() => expect(s.zip).toHaveBeenCalled())
    expect(s.zip.mock.calls[0][1]).toBe('SR1 Map Studio mod - First Test TEST step 5.zip')
  })
})
