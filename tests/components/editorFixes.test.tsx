// @vitest-environment jsdom
/// <reference types="vite/client" />
// Small things in the editor's panels that used to lose work or hide what they did: a prefab's settings, the object
// list, the layers' controls, saved versions, menus and the note when the map isn't saved.
import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const updatePrefab = vi.hoisted(() => vi.fn())
vi.mock('../../src/editor/Viewport', () => ({ getViewer: () => null }))
vi.mock('../../src/editor/actions', async (orig) => ({ ...(await orig<typeof import('../../src/editor/actions')>()), updatePrefab }))

const { useEditor } = await import('../../src/editor/store')
const { SelectionInspector } = await import('../../src/editor/Inspector')
const { BuildTab } = await import('../../src/editor/tabs/BuildTab')
const { VersionsDialog, restoreVersion } = await import('../../src/editor/VersionsDialog')
const { SaveNotice } = await import('../../src/editor/SaveNotice')
const { ViewsMenu } = await import('../../src/editor/ViewsMenu')
const { useSavedViews } = await import('../../src/editor/savedViews')
const { GroundToolOptions } = await import('../../src/editor/GroundToolOptions')
const { useGround } = await import('../../src/editor/groundTools')
const { MemoryRouter } = await import('react-router-dom')
const { Dialogs } = await import('../../src/ui')
const { mapChecklist } = await import('../../src/lib/checklist')
const { saveVersion, listVersions } = await import('../../src/lib/versions')
const { newMarker, newProject } = await import('../../src/lib/project')
type SceneItem = import('../../src/lib/project').SceneItem

const st = () => useEditor.getState()
const item = (uid: string, extra: Partial<SceneItem> = {}) => ({ uid, name: uid, path: 'a.obj', position: [4, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {}, ...extra } as unknown as SceneItem)
const road = (path: string, width = 14) => item('road', { prefab: { key: 'road', params: { path, width, walk: 5, lines: 'dashed', lamps: 28, crossings: 'yes' }, defaults: {} } } as unknown as Partial<SceneItem>)
const open = (items: SceneItem[]) => { const p = newProject('Panels'); p.scene_items = items; act(() => st().open(p)); return p }
const type = (input: HTMLInputElement, text: string) => { fireEvent.focus(input); fireEvent.change(input, { target: { value: text } }); fireEvent.blur(input) }
const field = (label: string) => screen.getByText(label).parentElement!.querySelector('input')!

beforeEach(() => {
  localStorage.clear()
  updatePrefab.mockReset()
  updatePrefab.mockImplementation(async (i: number, params: Record<string, string | number>) => { st().update('Change road', (d) => { d.scene_items[i].prefab!.params = params as never }) })
})
afterEach(() => { cleanup(); vi.useRealTimers(); act(() => st().close()) })

describe("a prefab's settings", () => {
  const width = () => st().project!.scene_items[1].prefab!.params

  it("a road's points moved in the view stay when its width changes after", async () => {
    open([item('floor'), road('[[[0,0],[10,0]]]')])
    act(() => st().select({ kind: 'item', index: 1 }))
    render(<SelectionInspector />)
    act(() => st().update('Move point', (d) => { d.scene_items[1].prefab!.params.path = '[[[0,0],[99,0]]]' }))
    type(field('Road width (m)'), '10')
    await waitFor(() => expect(width().width).toBe(20))
    expect(width().path).toBe('[[[0,0],[99,0]]]')
    // Undo shows in the panel, and the next change doesn't bring the undone one back.
    act(() => st().undo())
    expect(field('Road width (m)').value).toBe('7')
    type(field('Lamp spacing (m)'), '20')
    await waitFor(() => expect(width().lamps).toBe(40))
    expect(width().width).toBe(14)
  })

  it('a value typed just before clicking away is kept', async () => {
    open([item('floor'), road('[[[0,0],[10,0]]]')])
    act(() => st().select({ kind: 'item', index: 1 }))
    render(<SelectionInspector />)
    type(field('Road width (m)'), '11')
    act(() => st().select(null))
    await waitFor(() => expect(width().width).toBe(22))
    expect(updatePrefab).toHaveBeenCalledTimes(1)
  })
})

it("the road tool's numbers take what is typed, up to their limit", () => {
  open([item('floor')])
  render(<GroundToolOptions tool="road" />)
  const input = screen.getByText('Width (m)').querySelector('input')!
  type(input, '6')
  expect(useGround.getState().road.width).toBe(12)
  type(input, '31')
  expect(useGround.getState().road.width).toBe(40)
})

describe('the Build tab', () => {
  it('finds things in the map by name, weapon or layer', () => {
    open([...Array.from({ length: 12 }, (_, i) => item('Wall ' + i)), item('Oak', { layer: 'Trees' }), item('Pine', { layer: 'Trees' })])
    act(() => st().update('Setup', (d) => { d.markers.push(newMarker('Weapon pickup')) }))
    render(<MemoryRouter><BuildTab /></MemoryRouter>)
    const rows = () => [...screen.getByLabelText('Everything in your map').querySelectorAll('button.list-item')].map((x) => x.textContent)
    expect(rows()).toHaveLength(15)
    const find = screen.getByRole('searchbox', { name: 'Find in your map' })
    fireEvent.change(find, { target: { value: 'trees' } })
    expect(rows()).toEqual(['Oak', 'Pine'])
    expect(screen.getByText('Objects (2 of 14)')).toBeTruthy()
    // What is picked is the thing shown, not its place in the shorter list.
    fireEvent.click(screen.getByRole('button', { name: 'Pine' }))
    expect(st().selection).toEqual({ kind: 'item', index: 13 })
    fireEvent.click(screen.getByRole('button', { name: 'Select 2' }))
    expect(st().multi).toEqual([12, 13])
    fireEvent.change(find, { target: { value: 'ak' } })
    expect(rows().some((t) => t?.includes('AK-47'))).toBe(true)
  })

  it('has the layers\' own controls, and the checklist says what hidden layers do', () => {
    open([item('floor'), item('Oak', { layer: 'Trees' })])
    act(() => st().update('Hide', (d) => { d.layers = [{ name: 'Trees', hidden: true }] }))
    const said = () => mapChecklist(st().project!, true).find((c) => c.id === 'hidden-layers')
    expect(said()?.text).toMatch(/^1 object is in hidden layers/)
    render(<MemoryRouter><BuildTab /></MemoryRouter>)
    expect(screen.getByRole('button', { name: 'Delete layer Trees' })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Put hidden layers in the game too' }))
    expect(st().project!.export_hidden_layers).toBe(false)
    expect(said()).toBeUndefined()
  })
})

describe('saved versions', () => {
  it('asks before one is deleted for good', async () => {
    const p = open([item('floor')])
    await saveVersion(p, 'Before the roof')
    render(<><VersionsDialog /><Dialogs /></>)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete version Before the roof' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await listVersions(p.id)).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Delete version Before the roof' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(async () => expect(await listVersions(p.id)).toHaveLength(0))
  })

  it('brings back which layers were hidden', async () => {
    const p = open([item('Oak', { layer: 'Trees' })])
    const v = await saveVersion(p, 'All shown')
    act(() => st().update('Hide', (d) => { d.layers = [{ name: 'Trees', hidden: true }] }))
    act(() => restoreVersion(v))
    expect(st().project!.layers).toBeUndefined()
  })
})

it('a menu opens on its first item, moves with the arrows, and Esc closes only the menu', () => {
  open([item('floor')])
  useSavedViews.setState({ views: ['One', 'Two'].map((name) => ({ name, view: { plan: true, target: [0, 0, 0], half: 5 } })), open: false })
  const keys = vi.fn()
  window.addEventListener('keydown', keys)
  render(<ViewsMenu />)
  const button = screen.getByRole('button', { name: 'Saved views' })
  fireEvent.click(button)
  const at = () => document.activeElement!.textContent
  expect(at()).toContain('One')
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(at()).toContain('Two')
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(at()).toContain('Save this view')
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(button)
  expect(keys).not.toHaveBeenCalled()
  window.removeEventListener('keydown', keys)
})

it('says when the map is not being saved, and what to choose when another tab changed it', () => {
  open([item('floor')])
  render(<SaveNotice />)
  expect(screen.queryByRole('alert')).toBeNull()
  act(() => st().set({ saveProblem: 'failed' }))
  expect(screen.getByRole('button', { name: 'Download a backup' })).toBeTruthy()
  act(() => st().set({ saveProblem: 'elsewhere' }))
  expect(screen.getByRole('button', { name: 'Keep this one' })).toBeTruthy()
  expect(screen.getByRole('button', { name: "Use the other tab's" })).toBeTruthy()
})

it('snap, its step and the paint are remembered, but not a texture that belongs to one map', async () => {
  const swatch = { key: 'lib:brick', label: 'Brick', surface: 1, source: { kind: 'library' as const, id: 'brick' } }
  act(() => st().set({ snap: true, step: 5, swatch }))
  vi.resetModules()
  let again = (await import('../../src/editor/store')).useEditor.getState()
  expect([again.snap, again.step, again.swatch]).toEqual([true, 5, swatch])
  act(() => st().set({ swatch: { ...swatch, key: 'file:x', source: { kind: 'file', vpath: '/files/x.png' } } }))
  vi.resetModules()
  again = (await import('../../src/editor/store')).useEditor.getState()
  expect(again.swatch).toBeNull()
  act(() => st().set({ snap: false, step: 0.5, swatch: null }))
})
