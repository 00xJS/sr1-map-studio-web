// The player's own keys (lib/keys.ts): changing, clashes, what can't be used, putting back, and the editor and the
// walk following a change.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HeldKeys, KEYS, comboOf, heldAction, hints, isChanged, keyLabel, keyMap, keyRow, keysNow, meanings, pressedAction, refusal, resetKey, resetKeys, setKey, withKey, FLY, NUDGE } from '../src/lib/keys'
import { prefs, resetPrefs } from '../src/lib/prefs'
import { handleKey, shortcutGroups } from '../src/editor/shortcuts'
import { TOOL_ENTRIES } from '../src/editor/Tools'
import { useEditor } from '../src/editor/store'
import { newProject } from '../src/lib/project'

interface Press { ctrl?: boolean; shift?: boolean; alt?: boolean; code?: string; tag?: string; type?: string }
const key = (k: string, o: Press = {}) => ({ key: k, code: o.code ?? '', ctrlKey: !!o.ctrl, metaKey: false, shiftKey: !!o.shift, altKey: !!o.alt, repeat: false, target: { tagName: o.tag ?? 'DIV', type: o.type }, preventDefault() {} }) as unknown as KeyboardEvent
const st = () => useEditor.getState()
const press = (k: string, o?: Press) => handleKey(key(k, o), st())

beforeEach(() => { resetPrefs(); st().open(newProject('Keys')) })
afterEach(() => st().close())

describe('the keys it comes with', () => {
  it('have no clash among them, and none that would be refused', () => {
    expect(keyMap({})).toEqual(Object.fromEntries(KEYS.map((d) => [d.id, d.keys])))
    for (const d of KEYS) for (const c of d.keys) expect(refusal(d.id, c)).toBeNull()
  })
})

describe('changing a key', () => {
  it('moves the action to the new key: the old one does nothing', () => {
    expect(setKey('tool-shape', 'j')).toBeNull()
    press('h')
    expect(st().tool).toBe('select')
    press('j')
    expect(st().tool).toBe('shape')
    expect(TOOL_ENTRIES.find((t) => t.id === 'road')!.help).toContain('Enter')
    expect(withKey('Shape', 'tool-shape')).toBe('Shape (J)')
    expect(shortcutGroups().flatMap(([, r]) => r).find((r) => r.ids[0] === 'tool-shape')!.keys).toBe('J')
  })

  it('works with Ctrl and Shift, and in the tool that turns shapes', () => {
    setKey('undo', 'ctrl+shift+x')
    st().update('Rename', (d) => { d.name = 'b' })
    press('z', { ctrl: true })
    expect(st().project!.name).toBe('b')
    press('X', { ctrl: true, shift: true })
    expect(st().project!.name).toBe('Keys')
    setKey('turn', 'y')
    press('h')
    press('y')
    expect([st().tool, st().placeRot]).toEqual(['shape', 15])
    press('r')
    expect(st().tool).toBe('road')
  })

  it('refuses a key another action has, and says which', () => {
    expect(setKey('tool-shape', 'b')).toBe('B is already “Paint bucket”.')
    expect(setKey('tool-paint', 'w')).toBe('W is already “Fly forward”.')
    // With Shift, a key that's held means faster.
    expect(setKey('tool-paint', 'shift+w')).toBe('Shift+W is already “Fly forward”.')
    expect(setKey('tool-paint', 'alt+3')).toMatch(/Alt\+3 is already “Go to a saved view/)
    expect(setKey('view', '#')).toBe('1 … 9 is already “Quick bar: your nine favourite tools and pieces”.')
    expect(prefs().keys).toEqual({})
    // Freed, it can be used; and walking has keys of its own.
    setKey('tool-paint', 'j')
    expect(setKey('tool-shape', 'b')).toBeNull()
    expect(setKey('walk-jump', 'b')).toBeNull()
    expect(setKey('walk-crouch', 'b')).toBe('B is already “Jump”.')
  })

  it('refuses keys the browser or the page needs', () => {
    for (const c of ['ctrl+w', 'ctrl+t', 'ctrl+shift+n', 'ctrl+1', 'ctrl+plus', 'alt+arrowleft', 'alt+f4', 'f5', 'f12', 'tab', 'escape', 'capslock', 'ctrl+alt+j']) expect(setKey('tool-shape', c), c).toBeTruthy()
    expect(setKey('tool-shape', 'enter')).toMatch(/presses the button/)
    expect(setKey('fly-ahead', 'ctrl+j')).toMatch(/single key/)
    expect(setKey('tool-shape', 'shift')).toBeTruthy()
    expect(setKey('view', 'ctrl+#')).toMatch(/browser/)
    expect(setKey('walk-jump', 'enter')).toBeNull()
    expect(Object.keys(prefs().keys)).toEqual(['walk-jump'])
  })

  it('puts one back, unless its key has gone to another; and all of them', () => {
    setKey('tool-shape', 'j')
    setKey('tool-paint', 'h')
    expect(resetKey('tool-shape')).toBe('H is “Paint bucket” now. Change that one first.')
    expect(keyLabel('tool-shape')).toBe('J')
    expect(resetKey('tool-paint')).toBeNull()
    expect(resetKey('tool-shape')).toBeNull()
    expect(prefs().keys).toEqual({})
    setKey('snap', 'j')
    expect(isChanged('snap')).toBe(true)
    resetKeys()
    expect([isChanged('snap'), keyLabel('snap')]).toEqual([false, 'G'])
  })

  it('leaves out changes that make no sense, and lets one win over a key another came with', () => {
    const map = keyMap({ 'tool-shape': ['b'], 'tool-road': ['ctrl+w'], nothing: ['j'], snap: ['b'] })
    expect([map['tool-shape'], map['tool-paint'], map['tool-road'], map.snap]).toEqual([['b'], [], ['r'], ['g']])
    expect(Object.keys(map)).toHaveLength(KEYS.length)
  })
})

describe('one press, one action', () => {
  it('is the plain letter with Shift only when nothing has the two together', () => {
    setKey('focus', 'shift+h')
    const canvas = { shift: true, tag: 'CANVAS' }
    expect(pressedAction(key('H', canvas), ['edit'])).toBe('focus')
    press('H', canvas)
    expect(st().tool).toBe('select')
    // Off the map the press is still Zoom's, and picks no tool.
    expect(press('H', { shift: true })).toBe(false)
    expect(st().tool).toBe('select')
    resetKeys()
    setKey('snap', 'shift+f')
    expect(pressedAction(key('F', canvas), ['edit'])).toBe('snap')
    expect(pressedAction(key('F', { ...canvas, shift: false }), ['edit'])).toBe('focus')
    expect(pressedAction(key('H', canvas), ['edit'])).toBe('tool-shape')
  })

  it('goes to the road being drawn or the shape being placed first, but not past an exact key', () => {
    const road = (k: string, o?: Press) => pressedAction(key(k, o), ['road', 'edit'])
    expect([road('Backspace'), road('Backspace', { shift: true }), road('Enter')]).toEqual(['road-undo', 'road-undo', 'road-finish'])
    setKey('mirror', 'shift+backspace')
    expect(road('Backspace', { shift: true })).toBe('mirror')
    // Shift+R turns back only while placing; otherwise it's the Road tool's R.
    expect([pressedAction(key('R', { shift: true }), ['shape', 'edit']), pressedAction(key('R', { shift: true }), ['edit'])]).toEqual(['turn-back', 'tool-road'])
  })

  it('is left alone once the map has used it', () => {
    const e = Object.assign(key('h'), { defaultPrevented: true })
    expect(handleKey(e, st())).toBe(false)
    expect(st().tool).toBe('select')
  })
})

describe('typing', () => {
  it('in a text field never sets one off, whatever the keys are', () => {
    setKey('save', 'j')
    setKey('palette', 'ctrl+x')
    const text = { tag: 'INPUT', type: 'text' }
    expect(press('j', text)).toBe(false)
    expect(press('?', text)).toBe(false)
    expect(press('x', { ...text, ctrl: true })).toBe(false)
    for (const k of ['z', 'a', 'c', 'v']) expect(press(k, { ...text, ctrl: true })).toBe(false)
    expect(press('j', { tag: 'TEXTAREA' })).toBe(false)
  })
})

describe('reading a press', () => {
  it('goes by letters, by the place of numbers, and by symbols as typed', () => {
    expect(comboOf(key('H'))).toBe('h')
    expect(comboOf(key('Z', { ctrl: true, shift: true }))).toBe('ctrl+shift+z')
    expect(comboOf(key('!', { shift: true, code: 'Digit1' }))).toBe('shift+1')
    expect(comboOf(key('¡', { alt: true, code: 'Digit1' }))).toBe('alt+1')
    // A French keyboard types its numbers with Shift.
    expect(comboOf(key('1', { shift: true, code: 'Digit1' }))).toBe('1')
    expect(comboOf(key('?', { shift: true, code: 'Slash' }))).toBe('?')
    expect(comboOf(key('ц', { code: 'KeyW' }))).toBe('w')
    expect(comboOf(key('Shift', { shift: true }))).toBe('')
    expect(meanings(key('Delete', { shift: true }))).toEqual(['shift+delete', 'delete'])
  })

  it('names Alt with a letter as typed, and by its place where a Mac types something else', () => {
    // A French keyboard has A where Q is.
    expect(comboOf(key('a', { alt: true, code: 'KeyQ' }))).toBe('alt+a')
    expect(comboOf(key('œ', { alt: true, code: 'KeyQ' }))).toBe('alt+q')
    expect(comboOf(key('Dead', { alt: true, code: 'KeyN' }))).toBe('alt+n')
  })

  it('holds only keys that are the same with Shift down', () => {
    for (const c of [',', ';', "'", '-', 'plus', 'é', 'ß']) {
      expect(setKey('walk-left', c), c).toMatch(/with Shift held/)
      expect(setKey('fly-up', c), c).toMatch(/with Shift held/)
    }
    expect(keyMap({ 'walk-left': [','] })['walk-left']).toEqual(['a', 'arrowleft'])
    // Numbers count by their place: Shift+4 types $, and a French keyboard types ' without it.
    setKey('walk-left', '4')
    for (const k of ['4', '$', "'"]) expect(heldAction(key(k, { code: 'Digit4', shift: k === '$' }), 'walk')).toBe('walk-left')
    // A symbol is fine for what isn't held.
    expect(setKey('tool-shape', ',')).toBeNull()
  })

  it('follows held keys by their place, so letting go of Shift first leaves none down', () => {
    const held = new HeldKeys('edit')
    held.down(key('w', { code: 'KeyW' }))
    held.down(key('Shift', { shift: true, code: 'ShiftLeft' }))
    expect([held.has('fly-ahead'), held.has('fly-fast'), held.any('fly-fast')]).toEqual([true, true, true])
    held.up(key('W', { shift: true, code: 'KeyW' }))
    expect(held.any('fly-fast')).toBe(false)
    setKey('fly-ahead', 'y')
    expect(held.down(key('w', { code: 'KeyW' }))).toBeNull()
    expect(held.down(key('Y', { shift: true, code: 'KeyY' }))).toBe('fly-ahead')
  })
})

describe('keys in words', () => {
  it('names several together, and leaves out what has none', () => {
    expect([keyRow(FLY), keyRow(NUDGE), keyLabel('redo'), keyLabel('view')]).toEqual(['WASD', 'Arrow keys', 'Ctrl+Shift+Z / Ctrl+Y', 'Alt+1 … 9 / Shift+1 … 9'])
    setKey('fly-ahead', 'home')
    expect(keyRow(FLY)).toBe('Home A S D')
    setKey('tool-shape', 'b')
    setKey('tool-paint', 'j')
    setKey('tool-shape', 'b')
    expect(hints(['', 'nothing'], ['J', 'paint'])).toBe('J paint')
    expect(keysNow()['tool-shape']).toEqual(['b'])
  })
})
