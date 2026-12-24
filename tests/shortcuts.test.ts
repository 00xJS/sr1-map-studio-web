/// <reference types="vite/client" />
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { useEditor } from '../src/editor/store'
import { RUN_HERE, SHORTCUTS, handleKey, shortcutGroups } from '../src/editor/shortcuts'
import { KEYS, keyDef } from '../src/lib/keys'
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
  it('lists every action on the sheet once, and runs each of the editor\'s own', () => {
    const sheet = shortcutGroups().flatMap(([, rows]) => rows)
    expect(sheet.map((r) => r.keys)).toEqual(expect.arrayContaining(['V', '1 … 9', 'T', 'R', 'R / Shift+R', 'Enter', 'Backspace', 'W A S D', 'Arrow keys', 'Alt+1 … 9 / Shift+1 … 9', 'Ctrl+Shift+Z / Ctrl+Y']))
    // Up and down are in the words of the arrows' row.
    const listed = [...sheet.flatMap((r) => r.ids), 'nudge-up', 'nudge-down'].sort()
    expect(listed).toEqual(KEYS.map((d) => d.id).sort())
    const elsewhere = new Set(SHORTCUTS.filter((s) => s.where).flatMap((s) => s.ids))
    expect([...RUN_HERE].sort()).toEqual(KEYS.map((d) => d.id).filter((id) => !elsewhere.has(id)).sort())
    for (const t of TOOL_ENTRIES) expect(keyDef('tool-' + t.id).what).toBe(t.label)
  })

  it('lists only actions the camera, the walk, the physics preview and the road tool really use', () => {
    const src = ['viewer/camera.ts', 'Viewer.ts', 'walk.ts', 'physicsPreview.ts', 'groundTools.ts'].map((f) => readFileSync('src/editor/' + f, 'utf8')).join()
    for (const s of SHORTCUTS) if (s.where) for (const id of s.ids) expect(src).toContain(`'${id}'`)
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
