/// <reference types="vite/client" />
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { useEditor } from '../src/editor/store'
import { SHORTCUTS, handleKey, shortcutGroups } from '../src/editor/shortcuts'
import { TOOL_ENTRIES } from '../src/editor/Tools'
import { nudgeDirection } from '../src/editor/act/nudge'
import { newLight, newMarker, newProject, type SceneItem } from '../src/lib/project'

const key = (k: string, o: { ctrl?: boolean; shift?: boolean; tag?: string; type?: string; repeat?: boolean } = {}) =>
  ({ key: k, code: '', ctrlKey: !!o.ctrl, metaKey: false, shiftKey: !!o.shift, repeat: !!o.repeat, target: { tagName: o.tag ?? 'DIV', type: o.type }, preventDefault() {} }) as unknown as KeyboardEvent
const st = () => useEditor.getState()
const press = (k: string, o?: Parameters<typeof key>[1]) => handleKey(key(k, o), st())

const names = () => st().project!.scene_items.map((it) => it.uid)
function openItems(...uids: string[]) {
  const p = newProject('Keys')
  p.scene_items = uids.map((uid) => ({ uid, name: uid, path: '', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }) as unknown as SceneItem)
  st().open(p)
}

afterEach(() => st().close())

describe('editor shortcuts', () => {
  it('lists every tool key on the sheet', () => {
    const sheet = shortcutGroups().flatMap(([, rows]) => rows.map((r) => r.keys))
    for (const t of TOOL_ENTRIES) expect(sheet).toContain(t.key)
    expect(sheet).toEqual(expect.arrayContaining(['T', 'R', '1', 'R / Shift+R', 'Enter', 'Backspace']))
  })

  it('lists the keys the walk-through and physics preview really use', () => {
    const walk = readFileSync('src/editor/walk.ts', 'utf8')
    const physics = readFileSync('src/editor/physicsPreview.ts', 'utf8')
    for (const k of ["k === 'v'", "k === 'r'", "'c'", "' '"]) expect(walk).toContain(k)
    for (const k of ["k === 'g'", "k === 'f'", "k === 't'"]) expect(physics).toContain(k)
    const walking = SHORTCUTS.filter((s) => s.group === 'Walking').map((s) => s.keys)
    expect(walking).toEqual(expect.arrayContaining(['V', 'R', 'C', 'Space', 'G', 'F', 'T']))
  })

  it('picks tools, but not while typing in a field', () => {
    st().open(newProject('Keys'))
    press('h')
    expect(st().tool).toBe('shape')
    press('x', { tag: 'INPUT' })
    expect(st().tool).toBe('shape')
    press('3')
    expect([st().tool, st().gizmo]).toEqual(['select', 'scale'])
  })

  it('Esc goes back to Move, then clears the selection', () => {
    const p = newProject('Esc')
    p.scene_items = [{ uid: 'a', name: 'a', path: '', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } as unknown as SceneItem]
    st().open(p)
    st().select({ kind: 'item', index: 0 })
    press('h')
    press('Escape')
    expect(st().tool).toBe('select')
    expect(st().selection).not.toBeNull()
    press('Escape')
    expect(st().selection).toBeNull()
  })

  it('R turns the shape preview while placing, and undo works from the keyboard', () => {
    st().open(newProject('Undo'))
    press('h')
    press('r')
    expect([st().tool, st().placeRot]).toEqual(['shape', 15])
    st().update('Rename', (d) => { d.name = 'b' })
    press('z', { ctrl: true })
    expect(st().project!.name).toBe('Undo')
    press('z', { ctrl: true, shift: true })
    expect(st().project!.name).toBe('b')
  })

  it('works right after a tick box or a list is used, but leaves text and a list its own keys', () => {
    openItems('a', 'b')
    st().update('Rename', (d) => { d.name = 'b' })
    press('z', { ctrl: true, tag: 'INPUT', type: 'text' })
    expect(st().project!.name).toBe('b')
    press('z', { ctrl: true, tag: 'INPUT', type: 'checkbox' })
    expect(st().project!.name).toBe('Keys')
    press('z', { ctrl: true, shift: true, tag: 'SELECT' })
    expect(st().project!.name).toBe('b')
    press('h', { tag: 'SELECT' })
    expect(st().tool).toBe('select')
    st().select({ kind: 'item', index: 0 })
    press('ArrowUp', { tag: 'INPUT', type: 'range' })
    expect(st().project!.scene_items[0].position).toEqual([0, 0, 0])
  })

  it('Delete takes one thing: nothing else is picked after it, and holding it deletes no more', () => {
    openItems('a', 'b', 'c')
    st().select({ kind: 'item', index: 1 })
    press('Delete')
    press('Delete')
    expect(names()).toEqual(['a', 'c'])
    expect(st().selection).toBeNull()
    st().select({ kind: 'item', index: 0 })
    press('Delete', { repeat: true })
    expect(names()).toEqual(['a', 'c'])
  })

  it("Ctrl+A leaves out what's in hidden layers", () => {
    openItems('a', 'b', 'c')
    st().update('Hide', (d) => { d.scene_items[1].layer = 'Trees'; d.layers = [{ name: 'Trees', hidden: true }] })
    press('a', { ctrl: true })
    expect(st().multi).toEqual([0, 2])
  })

  it('Ctrl+D puts the copy beside the original, for spawns and lights too', () => {
    openItems('a')
    st().update('Setup', (d) => { d.markers.push({ ...newMarker('Weapon pickup', [1, 0, 1]), weapon: 'rpg' }); d.lights.push(newLight([0, 3, 0])) })
    st().select({ kind: 'item', index: 0 })
    press('d', { ctrl: true })
    expect(st().project!.scene_items[1].position).toEqual([4, 0, 4])
    expect(st().selection).toEqual({ kind: 'item', index: 1 })
    st().select({ kind: 'marker', index: 0 })
    press('d', { ctrl: true })
    const [m, copy] = st().project!.markers
    expect([copy.position, copy.weapon, copy.uid === m.uid]).toEqual([[5, 0, 5], 'rpg', false])
    expect(st().selection).toEqual({ kind: 'marker', index: 1 })
    st().select({ kind: 'light', index: 0 })
    press('d', { ctrl: true })
    expect(st().project!.lights).toHaveLength(2)
  })
})

describe('arrow keys', () => {
  it('move the selection by the snap step: one undo step a press, and one for a hold', () => {
    openItems('a', 'b')
    st().set({ step: 0.5 })
    st().selectItems([0, 1])
    // No camera here: as in the plan view, up the screen is -Z.
    press('ArrowUp')
    expect(st().project!.scene_items.map((it) => it.position)).toEqual([[0, 0, -0.5], [0, 0, -0.5]])
    press('ArrowRight')
    press('ArrowRight', { repeat: true })
    press('ArrowRight', { repeat: true })
    press('PageUp')
    expect(st().project!.scene_items[0].position).toEqual([1.5, 0.5, -0.5])
    expect(st().past.map((h) => h.label)).toEqual(['Nudge', 'Nudge', 'Nudge'])
    st().undo()
    st().undo()
    expect(st().project!.scene_items[0].position).toEqual([0, 0, -0.5])
  })

  it('do nothing with nothing picked, or in a text field', () => {
    openItems('a')
    expect(press('ArrowUp')).toBe(false)
    st().select({ kind: 'item', index: 0 })
    press('ArrowUp', { tag: 'INPUT', type: 'text' })
    expect(st().past).toHaveLength(0)
  })

  it('go along the axis nearest to where the camera looks', () => {
    expect(nudgeDirection('arrowup', [0.9, -0.4, 0.2])).toEqual([1, 0, 0])
    expect(nudgeDirection('arrowright', [0.9, -0.4, 0.2])).toEqual([0, 0, 1])
    expect(nudgeDirection('arrowleft', [0.1, -0.4, -0.8])).toEqual([-1, 0, 0])
    expect(nudgeDirection('arrowdown', [0, -1, 0])).toEqual([0, 0, 1])
  })
})
