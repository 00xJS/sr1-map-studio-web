// @vitest-environment jsdom
/// <reference types="vite/client" />
// What the editor adds to Find anything while a map is open: found by common words, gone with the editor.
import 'fake-indexeddb/auto'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { EditorEntries, type PaletteActions } from '../../src/editor/CommandPalette'
import { useEditor } from '../../src/editor/store'
import { searchEntries } from '../../src/find/search'
import { placeEntries } from '../../src/find/siteEntries'
import { useFind } from '../../src/find/store'
import { newProject } from '../../src/lib/project'
import { Dialogs } from '../../src/ui'

const did = vi.fn()
const actions = { walk: did, playHere: did, install: did, share: did, ai: did, tour: did } as PaletteActions
beforeEach(() => { act(() => useEditor.getState().open(newProject('Docks'))); render(<MemoryRouter><EditorEntries actions={actions} /><Dialogs /></MemoryRouter>) })
afterEach(() => { cleanup(); act(() => { useEditor.getState().close(); useEditor.setState({ saveProblem: null }) }) })
const search = (q: string) => searchEntries([...useFind.getState().editor!.entries(), ...placeEntries(() => {})], q)
const labels = (q: string) => search(q).map((e) => e.label)

it('finds what players call things', () => {
  expect(labels('fog').slice(0, 2)).toEqual(['Fog while editing', 'Time and weather'])
  expect(labels('weather')[0]).toBe('Time and weather')
  expect(labels('sky')[0]).toBe('Sky')
  expect(labels('export')).toContain('Install in game')
  expect(labels('install')[0]).toBe('Install in game')
  expect(labels('backup')).toContain('Saved versions')
  expect(labels('theme')[0]).toBe('Theme')
  expect(labels('my maps')[0]).toBe('My work')
  expect(labels('undo')[0]).toBe('Undo')
  expect(labels('spawn')[0]).toBe('Spawns & markers')
  expect(labels('gun')).toContain('Weapon')
  expect(labels('delete').slice(0, 2)).toContain('Delete selection')
  expect(search('crate').some((e) => e.group === 'Prefabs')).toBe(true)
  // Nothing typed: what can be done and the pages, not hundreds of prefabs.
  expect(new Set(search('').map((e) => e.group))).toEqual(new Set(['Actions', 'Tools', 'Pages']))
})

it('has no two entries with one id', () => {
  const ids = search('').concat(useFind.getState().editor!.entries()).map((e) => e.id), own = useFind.getState().editor!.entries().map((e) => e.id)
  expect(ids.length).toBeGreaterThan(own.length)
  expect(own.filter((x, i) => own.indexOf(x) !== i)).toEqual([])
})

it('asks before leaving a map that could not be saved', async () => {
  const go = vi.fn(), { leave } = useFind.getState().editor!
  leave(go)
  expect(go).toHaveBeenCalledTimes(1)
  act(() => { useEditor.setState({ saveProblem: 'failed' }); leave(go) })
  expect(go).toHaveBeenCalledTimes(1)
  act(() => screen.getByRole('button', { name: 'Leave anyway' }).click())
  await waitFor(() => expect(go).toHaveBeenCalledTimes(2))
})

it('is gone once the editor is left', () => {
  cleanup()
  expect(useFind.getState().editor).toBeNull()
})
