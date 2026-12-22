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

const s = vi.hoisted(() => ({ missions: [] as any[], floors: vi.fn(), at: 0, y: null as number | null, zip: vi.fn() }))
vi.mock('../../src/lib/db', () => ({ db: { getMeta: async () => s.missions, setMeta: async (_: string, v: any[]) => { s.missions = v } }, requestPersistence: async () => true }))
vi.mock('../../src/lib/exporter', () => ({ downloadBlob: s.zip }))
vi.mock('../../src/lib/gameObjects/client', () => ({
  loadCityMap: async () => ({ summaries: [] }), connectCity: async () => {}, buildCityMap: async () => null, workerCityFloors: s.floors, NeedGameFolder: class extends Error {},
}))
vi.mock('../../src/editor/MissionMap', () => ({
  MissionMap: (p: any) => <div><button onClick={() => { s.at += 10; p.onPlace(s.at, 100) }}>map</button><button onClick={() => p.onMove({ at: 'start' }, 500, 500, true)}>drag start</button><i data-testid="hint">{p.placing}</i><i data-testid="pins">{p.pins.length}</i></div>,
}))
// The 3D view needs a graphics card: here it's the same stand-in, which knows the height it was clicked at.
vi.mock('../../src/editor/MissionView3D', () => ({
  HudIcon: () => null,
  MissionView3D: (p: any) => <div><button onClick={() => { s.at += 10; p.onPlace(s.at, 100, s.y) }}>map</button><button onClick={() => p.onMove({ at: 'start' }, 500, 500, s.y, true)}>drag start</button><i data-testid="hint">{p.placing}</i><i data-testid="pins">{p.pins.length}</i><i data-testid="view">3D</i></div>,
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

beforeEach(() => { s.at = 0; s.y = null; s.floors.mockReset().mockResolvedValue([{ y: -4, room: Infinity }]); s.zip.mockReset() })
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
    expect(s.zip.mock.calls[0][1]).toBe('Mission - Mine.zip')
  })

  it('undoes one thing at a time, and every place comes back with its height', async () => {
    await open(proofMission())
    // Three quick clicks: the heights arrive after the last of them.
    click('Hold out'); click('map'); click('map'); click('map'); click('Done')
    click('Undo')
    expect(screen.getByText(/Enemies \(2 of/)).toBeTruthy()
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
})
