// @vitest-environment jsdom
/// <reference types="vite/client" />
// The wizard makes the map in the picture: Create waits for this map's own picture after a reroll, what is created is
// what was drawn, and the maps before it can be gone back to and kept. The pictures and the worker are stood in for.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Preview } from '../../src/lib/wizardPreview'
import type { Sample } from '../../src/lib/sampleKit'
import type { WizardOptions } from '../../src/lib/mapWizard'

/** Maps being drawn: `draw` lands the picture, `score` the check. */
const views = vi.hoisted(() => ({ list: [] as { sample: Sample; update: (p: Preview) => void; stopped: boolean }[] }))
vi.mock('../../src/lib/wizardPreview', () => ({
  previewMap: (sample: Sample, update: (p: Preview) => void) => {
    const v = { sample, update: (p: Preview) => { if (!v.stopped) update(p) }, stopped: false }
    views.list.push(v)
    return () => { v.stopped = true }
  },
}))
vi.mock('../../src/lib/wizardClient', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/wizardClient')>()),
  wizardBuild: async (o: WizardOptions) => ({ sample: { id: 'w', name: 'Map ' + o.seed, theme: 'Urban', parts: [{ label: 'Ground', kind: 'box', size: [80, 1, 80], at: [0, 0, 0], top: {}, side: {} }], markers: [], ramps: [], seed: o.seed }, input: {} }),
}))
vi.mock('../../src/lib/gameObjects/client', async (orig) => ({ ...(await orig<typeof import('../../src/lib/gameObjects/client')>()), loadIndex: async () => null }))
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => {}, set: () => true })) as never

const { MapWizard } = await import('../../src/pages/MapWizard')

const start: WizardOptions = { setting: 'downtown', layout: 'blocks', players: 10, density: 'normal', seed: 1 }
const seedOf = (s: Sample) => (s as unknown as { seed: number }).seed
const last = () => views.list[views.list.length - 1]
const button = (name: RegExp | string) => screen.getByRole('button', { name }) as HTMLButtonElement
const create = () => button('Create this map')
const grade = () => document.querySelector('.grade')?.textContent
/** The next map's preview begins (after the wizard's pause). */
const begins = async (n: number) => { await waitFor(() => expect(views.list).toHaveLength(n), { timeout: 5000 }); return last() }
const draw = (v = last()) => act(() => v.update({ stage: 'checks', models: [0, 0], map: v.sample as never, angle: 'blob:' + seedOf(v.sample), top: 'blob:top' }))
const score = (health: number, v = last()) => act(() => v.update({ stage: 'done', models: [0, 0], map: v.sample as never, angle: 'blob:' + seedOf(v.sample), health, spawns: { ok: 10, watch: 22, campable: 0 }, findings: ['No spawn is easy to camp; 22 could use a bit more cover.', 'Longest sight line: 40 m, within what most guns hit.'] }))

const made = vi.fn<(s: Sample) => void>()
const open = (props: Partial<Parameters<typeof MapWizard>[0]> = {}) => {
  const footer = document.body.appendChild(document.createElement('div'))
  const el = (more: typeof props = {}) => <MapWizard busy={false} footer={footer} onCreate={made} initial={start} {...props} {...more} />
  const r = render(el())
  return { ...r, again: (more: typeof props) => r.rerender(el(more)) }
}
beforeEach(() => { views.list = []; localStorage.clear(); made.mockReset() })
afterEach(() => { cleanup(); document.body.innerHTML = '' })

describe('Create', () => {
  it('waits for the new map\'s own picture after a reroll, then makes that map', async () => {
    open()
    await begins(1)
    expect(create().disabled).toBe(true)
    draw()
    expect(create().disabled).toBe(false)
    score(91)
    fireEvent.click(button(/Reroll/))
    // The old picture is still up, dimmed: nothing can be created from it.
    expect(create().disabled).toBe(true)
    expect(screen.getByAltText('The map before this one').className).toContain('preview-old')
    expect(screen.queryByText(/Grade/)).toBeNull()
    const next = await begins(2)
    expect(create().disabled).toBe(true)
    act(() => next.update({ stage: 'shells', models: [0, 0] }))
    expect(create().disabled).toBe(true)
    // The first map's last words, arriving late, change nothing.
    draw(views.list[0])
    expect(create().disabled).toBe(true)
    draw()
    expect((screen.getByAltText('The map at a 3/4 angle') as HTMLImageElement).src).toBe('blob:' + seedOf(next.sample))
    fireEvent.click(create())
    await waitFor(() => expect(made).toHaveBeenCalledTimes(1))
    expect(seedOf(made.mock.calls[0][0])).toBe(seedOf(next.sample))
    expect(seedOf(next.sample)).not.toBe(1)
  }, 20_000)

  it('makes the finished map the picture shows, not the one it began as', async () => {
    open()
    const v = await begins(1)
    // Models came in and its spawns were moved and ramps laid (a map from the player's game).
    act(() => v.update({ stage: 'checks', models: [3, 3], angle: 'blob:x', map: { ...v.sample, markers: [['Shared spawn', [1, 1, 1]]], ramps: [{}] } as never }))
    fireEvent.click(create())
    await waitFor(() => expect(made).toHaveBeenCalled())
    expect(made.mock.calls[0][0].markers).toHaveLength(1)
    expect(made.mock.calls[0][0].ramps).toHaveLength(1)
  })

  it('waits while a game map is still coming in, and works where no picture can be drawn', async () => {
    open()
    const v = await begins(1)
    act(() => v.update({ stage: 'models', models: [1, 3], angle: 'blob:boxes' }))
    expect(create().disabled).toBe(true)
    act(() => v.update({ stage: 'done', models: [0, 0], map: v.sample as never, error: 'no WebGL' }))
    expect(create().disabled).toBe(false)
  })

  it('stops looking for a better seed once a map is being made, and locks the choices', async () => {
    const { again } = open()
    await begins(1)
    draw()
    again({ busy: true, progress: 'Building ground…', done: 0.4 })
    score(50)
    expect((screen.getByRole('textbox') as HTMLInputElement).matches(':disabled')).toBe(true)
    expect(button('Plaza'.replace('Plaza', 'Maze')).matches(':disabled')).toBe(true)
    expect(screen.getByRole('status').textContent).toContain('Building ground…')
    await new Promise((r) => setTimeout(r, 500))
    expect(views.list).toHaveLength(1)
  })
})

describe('the maps before this one', () => {
  it('can be gone back to and kept, with their score, and come back after the dialog closes', async () => {
    open()
    await begins(1)
    draw(); score(84)
    expect(grade()).toBe('Grade B · 84/100')
    expect(screen.getByText(/32 spawns: 10 safe, 22 need cover, none easy to camp\. Longest sight line/)).toBeTruthy()
    expect(button(/Next/).disabled).toBe(true)
    fireEvent.click(button(/Keep/))
    await screen.findByText('Maps you kept')
    expect(button(/Kept/).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(button(/Reroll/))
    await begins(2)
    const second = seedOf(last().sample)
    draw(); score(95)
    // On the newest of them (those of the tests before are remembered too).
    expect(screen.getByText(/^(\d+) of \1$/)).toBeTruthy()
    expect(button(/Next/).disabled).toBe(true)
    fireEvent.click(button(/Previous/))
    await begins(3)
    expect(seedOf(last().sample)).toBe(1)
    draw()
    // Its score is known: shown at once, and it isn't swapped for another seed.
    expect(grade()).toBe('Grade B · 84/100')
    fireEvent.click(button(/Next/))
    await begins(4)
    expect(seedOf(last().sample)).toBe(second)
    draw(); score(95)

    cleanup()
    open({ initial: undefined })
    await begins(5)
    fireEvent.click(await screen.findByRole('button', { name: /Map 1.*84/ }))
    await begins(6)
    expect(seedOf(last().sample)).toBe(1)
    fireEvent.click(button('Let go of Map 1'))
    expect(screen.queryByText('Maps you kept')).toBeNull()
  }, 30_000)

  it('come back with the name they were kept under, which stays theirs', async () => {
    open()
    const field = () => screen.getByRole('textbox') as HTMLInputElement
    const type = (value: string) => fireEvent.change(field(), { target: { value } })
    await begins(1)
    type('Harbor Nights')
    draw(); score(90)
    fireEvent.click(button(/Keep/))
    await screen.findByText('Maps you kept')
    fireEvent.click(button(/Reroll/))
    await begins(2)
    // Typed names go along with a reroll, as ever.
    expect(field().value).toBe('Harbor Nights')
    type('Another')
    draw(); score(90)
    fireEvent.click(screen.getByRole('button', { name: /^Harbor Nights/ }))
    await begins(3)
    expect(field().value).toBe('Harbor Nights')
    draw()
    fireEvent.click(create())
    await waitFor(() => expect(made).toHaveBeenCalled())
    expect(made.mock.calls[0][0].name).toBe('Harbor Nights')
    // Off to another map: what was typed for the others is back.
    fireEvent.click(button(/Reroll/))
    await begins(4)
    expect(field().value).toBe('Another')
    // Named after it was kept.
    draw(); score(90)
    fireEvent.click(screen.getByRole('button', { name: /^Harbor Nights/ }))
    await begins(5)
    draw()
    type('Harbor Mornings')
    expect(screen.getByRole('button', { name: /^Harbor Mornings/ })).toBeTruthy()
  }, 30_000)
})
