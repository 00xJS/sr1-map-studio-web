// @vitest-environment jsdom
/// <reference types="vite/client" />
// Starting a map: Describe it keeps what was typed and hands its extras to Generate, samples say when they build with
// the player's game, browsers that can't open a folder say so, and what the wizard puts right by itself reads as done.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/pages/MapWizard', async (orig) => ({
  ...(await orig<typeof import('../../src/pages/MapWizard')>()),
  Sketch: () => null, MapWizard: (p: { onCreate: (s: unknown) => void }) => <button onClick={() => p.onCreate({ name: 'Tuned' })}>create tuned</button>,
}))
vi.mock('../../src/pages/CityWizard', () => ({ CityWizard: () => null, CitySketch: () => null }))
vi.mock('../../src/editor/paint', () => ({ loadLibrary: async () => [] }))
const built = vi.hoisted(() => ({ choice: vi.fn() }))
vi.mock('../../src/pages/startBuild', () => ({ buildChoice: async (c: unknown) => { built.choice(c); return { project: {}, job: undefined } } }))
vi.mock('../../src/lib/gameObjects/labels', async (orig) => ({ ...(await orig<typeof import('../../src/lib/gameObjects/labels')>()), loadLabels: async () => {}, loadCityLabels: async () => {} }))
vi.mock('../../src/lib/gameObjects/client', async (orig) => ({ ...(await orig<typeof import('../../src/lib/gameObjects/client')>()), loadIndex: async () => null }))

const { SamplePicker } = await import('../../src/pages/SamplePicker')
const { BuildWith, SampleNote, buildsWithGame } = await import('../../src/pages/BuildWith')
const { putRight } = await vi.importActual<typeof import('../../src/pages/MapWizard')>('../../src/pages/MapWizard')
const { useGameObjects } = await import('../../src/lib/gameObjects/client')

beforeEach(() => { localStorage.clear(); useGameObjects.setState({ status: 'idle', entries: null }) })
afterEach(() => { cleanup(); built.choice.mockReset() })

describe('Describe it', () => {
  const dialog = () => render(<MemoryRouter><SamplePicker onClose={() => {}} onBuilt={() => {}} initial="describe" /></MemoryRouter>)
  const box = () => screen.findByRole('textbox', { name: /Describe your map/ }, { timeout: 20_000 })

  it('keeps the words when the dialog closes, and gives its extras to Generate', async () => {
    dialog()
    fireEvent.change(await box(), { target: { value: 'A rainy rooftop map with a central tower for 8 players' } })
    fireEvent.click(screen.getByRole('button', { name: 'Plan my map' }))
    await screen.findByText("Then, once it's built:")
    cleanup()
    dialog()
    expect((await box() as HTMLTextAreaElement).value).toContain('rainy rooftop')
    fireEvent.click(screen.getByRole('button', { name: 'Fine-tune in Generate' }))
    expect(await screen.findByText(/From your description, once it's built:/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'create tuned' }))
    await waitFor(() => expect(built.choice).toHaveBeenCalled())
    expect(built.choice.mock.calls[0][0].edits.actions.length).toBeGreaterThan(0)
  }, 60_000)
})

describe('Build with', () => {
  it('says so where the browser can\'t open a folder, in place of a button that would do nothing', () => {
    render(<MemoryRouter><BuildWith on={false} setOn={() => {}} /></MemoryRouter>)
    expect(screen.getByText(/needs a browser that can open a folder/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'load my game library' })).toBeNull()
  })

  it('tells the home page\'s samples apart, with the way back to site pieces', () => {
    render(<SampleNote />)
    expect(screen.queryByText(/can't be shared/)).toBeNull()
    act(() => useGameObjects.setState({ status: 'ready', entries: [{ id: 'a' }] as never }))
    expect(screen.getByText(/can't be shared or synced/)).toBeTruthy()
    expect(buildsWithGame()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Use Site pieces instead' }))
    expect(buildsWithGame()).toBe(false)
    expect(screen.queryByText(/can't be shared/)).toBeNull()
  })
})

describe('what the wizard puts right', () => {
  it('claims ramps only for maps that get them as they open', () => {
    expect(putRight(8, 328, true)).toBe('Fixed for you: ramps on 8 steep stairs, 328 invisible walls removed.')
    expect(putRight(1, 0, true)).toBe('Fixed for you: a ramp on 1 steep staircase.')
    expect(putRight(16, 8, false)).toBe('Fixed for you: 8 invisible walls removed. 16 steep stairs: Fix all in the Check tab adds ramps.')
    expect(putRight(0, 0, true)).toBe('')
  })
})
