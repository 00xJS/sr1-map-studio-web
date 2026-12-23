// @vitest-environment jsdom
/// <reference types="vite/client" />
// Starting a map: Describe it keeps what was typed and hands its extras to Generate, samples say when they build with
// the player's game, browsers that can't open a folder say so, and what the wizard puts right by itself reads as done.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../src/pages/MapWizard', async (orig) => ({
  ...(await orig<typeof import('../../src/pages/MapWizard')>()),
  Sketch: () => null, MapWizard: (p: { game: boolean; onPieces: (game: boolean) => void; onCreate: (s: unknown) => void }) => <>
    <button onClick={() => p.onCreate({ name: 'Tuned' })}>create tuned</button>
    <button onClick={() => p.onPieces(false)}>look at a site map</button><output>{p.game ? 'game' : 'site'}</output>
  </>,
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
const { prefs, setPrefs } = await import('../../src/lib/prefs')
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

describe('looking at a map made of the other pieces', () => {
  it('shows it as it was made, and leaves the player\'s own choice alone', async () => {
    useGameObjects.setState({ status: 'ready', entries: [{ id: 'a' }] as never })
    setPrefs({ buildWith: 'game' })
    const open = () => render(<MemoryRouter><SamplePicker onClose={() => {}} onBuilt={() => {}} initial="generate" /></MemoryRouter>)
    const pressed = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-pressed') ?? screen.getByRole('button', { name }).className
    open()
    const look = await screen.findByRole('button', { name: 'look at a site map' }, { timeout: 20_000 })
    expect(screen.getByRole('status').textContent).toBe('game')
    const [site, game] = [pressed(/^Site pieces/), pressed(/Game pieces/)]
    fireEvent.click(look)
    expect(screen.getByRole('status').textContent).toBe('site')
    expect([pressed(/^Site pieces/), pressed(/Game pieces/)]).toEqual([game, site])
    expect(prefs().buildWith).toBe('game')
    // Closed and opened again: still that map's pieces.
    cleanup()
    open()
    expect((await screen.findByRole('status')).textContent).toBe('site')
    // Choosing is another matter.
    fireEvent.click(screen.getByRole('button', { name: /Game pieces/ }))
    expect(screen.getByRole('status').textContent).toBe('game')
    fireEvent.click(screen.getByRole('button', { name: /^Site pieces/ }))
    expect(prefs().buildWith).toBe('site')
    setPrefs({ buildWith: 'auto' })
  }, 60_000)
})

describe('what the wizard puts right', () => {
  it('says what every map gets before it is shown', () => {
    expect(putRight(8, 328)).toBe('Fixed for you: ramps on 8 steep stairs, 328 invisible walls removed.')
    expect(putRight(1, 0)).toBe('Fixed for you: a ramp on 1 steep staircase.')
    expect(putRight(0, 8)).toBe('Fixed for you: 8 invisible walls removed.')
    expect(putRight(0, 0)).toBe('')
  })
})
