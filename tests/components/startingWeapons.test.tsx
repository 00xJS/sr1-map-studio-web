// @vitest-environment jsdom
/// <reference types="vite/client" />
// The Game tab's Starting weapons: picking, the kinds that are taken, taking one out, and undo.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { newProject } from '../../src/lib/project'

vi.mock('../../src/editor/Viewport', () => ({ getViewer: () => null }))
const { useEditor } = await import('../../src/editor/store')
const { StartingWeapons } = await import('../../src/editor/tabs/GameTab')

const menu = () => screen.getByLabelText('Add a starting weapon') as HTMLSelectElement
const add = (id: string) => fireEvent.change(menu(), { target: { value: id } })
const offered = () => [...menu().options].map((o) => o.value)
const saved = () => useEditor.getState().project!.settings.start_weapons

beforeEach(() => { useEditor.setState({ project: newProject('Arena') }); render(<StartingWeapons />) })
afterEach(cleanup)

it('starts as the game\'s own, and says the mod is needed', () => {
  expect(menu().options[0].text).toBe("The game's own. Choose…")
  expect(screen.getByText(/needs the SR1 Map Studio mod/)).toBeTruthy()
  expect(saved()).toBeUndefined()
})

it('adds one of each kind, in order, and says what lobby weapons do', () => {
  add('ak47'); add('desert eagle')
  expect(saved()).toEqual(['ak47', 'desert eagle'])
  expect(offered()).not.toContain('m16')
  expect(offered()).not.toContain('beretta')
  expect(offered()).toContain('tec9')
  expect(screen.getByText(/Weapons the host turns on in the lobby are given instead/)).toBeTruthy()
})

it('takes one out again, and undo brings it back', () => {
  add('ak47'); add('knife')
  fireEvent.click(screen.getByRole('button', { name: 'Remove AK-47' }))
  expect(saved()).toEqual(['knife'])
  useEditor.getState().undo()
  expect(saved()).toEqual(['ak47', 'knife'])
})

it('hands out the mod once a weapon is chosen, and says where it goes', async () => {
  expect(screen.queryByRole('button', { name: 'Download the mod' })).toBeNull()
  add('ak47')
  const made: Blob[] = []
  URL.createObjectURL = (b) => { made.push(b as Blob); return 'blob:x' }
  URL.revokeObjectURL = () => {}
  fireEvent.click(screen.getByRole('button', { name: 'Download the mod' }))
  expect(await screen.findByText(/Unpack it into SaintsReborn\/dist\/mods/)).toBeTruthy()
  expect(made).toHaveLength(1)
})
