// @vitest-environment jsdom
/// <reference types="vite/client" />
// The editor's layout: the Selected tab, the panel's width, and the quick bar on keys 1 to 9.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEditor } from '../../src/editor/store'
import { Sidebar } from '../../src/editor/EditorPage'
import { QuickBar } from '../../src/editor/QuickBar'
import { followPlaced, openTab, showPicked, widthFor } from '../../src/editor/layout'
import { addQuick, quickFor, quickNow, quickOn, resetQuick, runQuick, setQuick, swapQuick, toolKey } from '../../src/editor/quick'
import { handleKey } from '../../src/editor/shortcuts'
import { DEFAULTS, cleanPrefs, prefs, resetPrefs, setPrefs } from '../../src/lib/prefs'
import { setKey } from '../../src/lib/keys'
import { newProject, type SceneItem } from '../../src/lib/project'
import { ALL_PREFABS } from '../../src/lib/prefabRegistry'

const st = () => useEditor.getState()
const item = (uid: string, extra: Partial<SceneItem> = {}) => ({ uid, name: uid, path: 'a.obj', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {}, ...extra } as unknown as SceneItem)
const press = (k: string) => act(() => { handleKey({ key: k, code: 'Digit' + k, target: { tagName: 'DIV' }, preventDefault() {} } as unknown as KeyboardEvent, st()) })
const pick = (index: number | null) => act(() => st().select(index === null ? null : { kind: 'item', index }))

beforeEach(() => {
  resetPrefs()
  const p = newProject('Layout')
  p.scene_items = Array.from({ length: 12 }, (_, i) => item('thing ' + i))
  act(() => { st().open(p); st().set({ tab: 'build' }) })
})
afterEach(() => { cleanup(); st().close(); resetPrefs() })

describe('the Selected tab', () => {
  const show = () => render(<MemoryRouter><Sidebar onSamples={vi.fn()} onInstall={vi.fn()} onShare={vi.fn()} onPublish={vi.fn()} /></MemoryRouter>)
  const open = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')!.textContent

  it('shows what is picked, and says so when nothing is; the tab behind it keeps what was typed', { timeout: 30000 }, () => {
    show()
    expect(screen.getAllByRole('tab').map((t) => t.textContent!.replace(/\d+/, ''))).toEqual(['Selected', 'Build', 'Check', 'Game', 'Ship'])
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find in your map' }), { target: { value: 'thing 1' } })
    // Picked in the list: the list stays, with a way to its settings.
    fireEvent.click(screen.getByRole('button', { name: 'thing 1' }))
    expect(open()).toBe('Build')
    expect(screen.queryByRole('region', { name: 'Selected' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change it' }))
    expect(open()).toBe('Selected')
    expect(screen.getByRole('region', { name: 'Selected' }).textContent).toContain('thing 1')
    pick(null)
    expect(open()).toBe('Selected')
    fireEvent.click(screen.getByRole('button', { name: 'Show the list' }))
    expect((screen.getByRole('searchbox', { name: 'Find in your map' }) as HTMLInputElement).value).toBe('thing 1')
  })

  it('opens for the first piece placed, not again for the next, and never for nothing', () => {
    const stop = followPlaced()
    showPicked()
    expect(st().tab).toBe('build')
    pick(0)
    expect(st().tab).toBe('build') // (from a list: Move is the tool)
    pick(null)
    act(() => st().set({ tool: 'shape' }))
    pick(1)
    expect(st().tab).toBe('selected')
    act(() => st().set({ tab: 'build' }))
    pick(2)
    expect(st().tab).toBe('build')
    stop()
    // Another map starts on Build.
    act(() => { st().set({ tab: 'selected' }); st().open(newProject('Next')) })
    expect(st().tab).toBe('build')
  })

  it('brings a hidden panel back only for what was asked for', () => {
    setPrefs({ panelOpen: false })
    pick(0)
    showPicked()
    expect([st().tab, prefs().panelOpen]).toEqual(['selected', false])
    openTab('game')
    expect([st().tab, prefs().panelOpen]).toEqual(['game', true])
  })

  it('is sized by the arrow keys within its limits', () => {
    expect([widthFor('ArrowLeft', 360), widthFor('ArrowRight', 360), widthFor('ArrowRight', 305), widthFor('ArrowLeft', 555), widthFor('a', 360)]).toEqual([380, 340, 300, 560, null])
    expect([cleanPrefs({ panelWidth: 9000 }).panelWidth, cleanPrefs({ panelWidth: '420' }).panelWidth, cleanPrefs({}).panelWidth]).toEqual([360, 420, 360])
  })
})

describe('the quick bar', () => {
  it('comes with Move, Turn and Size on 1, 2 and 3, and pieces that exist', () => {
    press('3')
    expect([st().tool, st().gizmo]).toEqual(['select', 'scale'])
    press('2')
    expect(st().gizmo).toBe('rotate')
    press('1')
    expect(st().gizmo).toBe('translate')
    for (const id of DEFAULTS.quick) if (id.startsWith('prefab:')) expect(ALL_PREFABS[id.slice(7)], id).toBeTruthy()
    press('4')
    expect([st().tool, st().toolShape]).toEqual(['shape', 'prefab:bench'])
    press('9')
    expect(st().toolShape).toBe('prefab:bench')
    expect([toolKey('rotate'), toolKey('select'), toolKey('spawn')]).toEqual(['2', 'V', 'P'])
    setQuick(1, '')
    expect(toolKey('rotate')).toBe('')
  })

  it('takes anything: put, moved, emptied, put back; and reads only what it could have written', () => {
    addQuick('prefab:bench')
    expect(prefs().quick).toEqual(DEFAULTS.quick)
    setPrefs({ quickBar: false })
    addQuick('shape:wall')
    expect([prefs().quick[8], prefs().quickBar]).toEqual(['shape:wall', true])
    addQuick('shape:ramp')
    expect(prefs().quick).not.toContain('shape:ramp')
    swapQuick(0, 8)
    expect([prefs().quick[0], prefs().quick[8]]).toEqual(['shape:wall', 'tool:select'])
    runQuick(0)
    expect([st().tool, st().toolShape]).toEqual(['shape', 'wall'])
    resetQuick()
    expect(prefs().quick).toEqual(DEFAULTS.quick)
    expect(cleanPrefs({ quick: ['tool:select'] }).quick).toEqual(DEFAULTS.quick)
    expect(cleanPrefs({ quick: ['tool:select', 'x', 5, null, 'mine:a b', '', '', '', ''] }).quick).toEqual(['tool:select', '', '', '', 'mine:a b', '', '', '', ''])
  })

  it('knows what is in use, and what another of an object is', () => {
    const using = { tool: 'shape', gizmo: 'translate', toolShape: 'floor', placeMode: null }
    expect([quickNow(using), quickNow({ ...using, toolShape: 'mine:7' }), quickNow({ ...using, tool: 'select', gizmo: 'rotate' }), quickNow({ ...using, tool: 'erase' })]).toEqual(['shape:floor', 'mine:7', 'tool:rotate', 'tool:erase'])
    expect([quickOn('shape:floor', using), quickOn('tool:shape', using), quickOn('shape:wall', using), quickOn('', using)]).toEqual([true, true, false, false])
    const box = (size: number[]) => ({ kind: 'box', size, tile: 4 }) as never
    expect(quickFor(item('Wall 6×3×0.5 m', { shape: box([12, 6, 1]) }))).toBe('shape:wall')
    expect(quickFor(item('Rounded box 2×1×2 m', { shape: box([4, 3, 4]) }))).toBe('shape:block')
    expect(quickFor(item('My cover', { shape: box([4, 3, 4]) }))).toBe('shape:box')
    expect(quickFor(item('b', { prefab: { key: 'bench' } as never }))).toBe('prefab:bench')
    expect(quickFor(item('a model'))).toBeNull()
  })

  it('is changed on the bar itself, and a piece that is gone says so', () => {
    setQuick(4, 'mine:deleted')
    render(<QuickBar />)
    expect(screen.getByRole('button', { name: 'Quick bar 5: Gone' })).toBeTruthy()
    act(() => st().set({ tool: 'erase' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change the quick bar' }))
    fireEvent.click(screen.getByRole('button', { name: /^Place 5, Gone: put Erase here/ }))
    expect(prefs().quick[4]).toBe('tool:erase')
    fireEvent.click(screen.getByRole('button', { name: 'Empty place 1: Select and move' }))
    expect(prefs().quick[0]).toBe('')
    const dataTransfer = { types: ['application/x-sr1-asset'], getData: (t: string) => (t === 'application/x-sr1-asset' ? 'prefab:lamp' : '') }
    fireEvent.drop(screen.getByRole('button', { name: /^Place 1, Empty/ }), { dataTransfer })
    expect(prefs().quick[0]).toBe('prefab:lamp')
  })

  it('can have another key, and then 1 to 9 are free', () => {
    expect(setKey('tool-paint', '5')).toMatch(/already “Quick bar/)
    expect(setKey('view', 'alt+#')).toBeNull()
    expect(setKey('quick', 'shift+#')).toBeNull()
    expect(setKey('tool-paint', '5')).toBeNull()
    press('5')
    expect(st().tool).toBe('paint')
  })
})
