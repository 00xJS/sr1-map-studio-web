// Every key Map Studio listens for in the editor and while walking a map: what it does, the keys it came with, and the
// player's own (prefs.ts). The editor's handlers ask here which action a key press is, and everything on screen that
// names a key asks here for its name, so both follow a change on the Settings page. What an action runs is
// editor/shortcuts.ts (or the camera, the walk and the road tool, which listen for themselves).
//
// A key is written as its modifiers and name in lower case: 'h', 'shift+m', 'ctrl+shift+z' (Ctrl is Cmd on a Mac),
// 'arrowup', 'space'. '#' stands for the numbers 1 to 9: 'alt+#' is one key for nine things. An action that takes the
// plain numbers for itself (the quick bar) is `digits: true` with keys ['#']; Move, Turn and Size are on 1, 2 and 3
// there, unless the player put something else on them.
import { prefs, setPrefs, usePrefs } from './prefs'

/** Where a key counts: in the editor, only while placing a shape, only while drawing a road, or while walking. */
export type Scope = 'edit' | 'shape' | 'road' | 'walk'
export type KeyGroup = 'Tools' | 'Editing' | 'Map' | 'Camera' | 'Road tool' | 'Walking'

export interface KeyDef {
  id: string
  what: string
  group: KeyGroup
  scope: Scope
  /** The keys it came with. */
  keys: string[]
  /** Held down or pressed while another is held, so Shift, Ctrl and Alt with it change nothing. */
  hold?: boolean
  /** One key for each of 1 to 9. */
  digits?: boolean
}

const edit = (group: KeyGroup, id: string, what: string, ...keys: string[]): KeyDef => ({ id, what, group, scope: 'edit', keys })
const fly = (id: string, what: string, key: string): KeyDef => ({ id, what, group: 'Camera', scope: 'edit', keys: [key], hold: true })
const walk = (id: string, what: string, ...keys: string[]): KeyDef => ({ id, what, group: 'Walking', scope: 'walk', keys, hold: true })

export const KEYS: KeyDef[] = [
  edit('Tools', 'tool-select', 'Select and move', 'v'),
  edit('Tools', 'tool-rotate', 'Rotate'),
  edit('Tools', 'tool-scale', 'Scale'),
  edit('Tools', 'tool-shape', 'Shape', 'h'),
  edit('Tools', 'tool-sculpt', 'Terrain', 't'),
  edit('Tools', 'tool-road', 'Road', 'r'),
  edit('Tools', 'tool-paint', 'Paint bucket', 'b'),
  edit('Tools', 'tool-pick', 'Eyedropper', 'i'),
  edit('Tools', 'tool-spawn', 'Spawns & markers', 'p'),
  edit('Tools', 'tool-weapon', 'Weapon', 'k'),
  edit('Tools', 'tool-light', 'Light', 'l'),
  edit('Tools', 'tool-erase', 'Eraser', 'x'),
  edit('Tools', 'tool-measure', 'Measure', 'm'),
  { ...edit('Tools', 'quick', 'Quick bar: your nine favourite tools and pieces', '#'), digits: true },
  edit('Tools', 'snap', 'Snap on / off', 'g'),
  edit('Tools', 'back', 'Back to Move, then clear the selection', 'escape'),
  { id: 'turn', what: 'Turn the shape preview (Shape tool)', group: 'Tools', scope: 'shape', keys: ['r'] },
  { id: 'turn-back', what: 'Turn it the other way', group: 'Tools', scope: 'shape', keys: ['shift+r'] },

  edit('Editing', 'undo', 'Undo', 'ctrl+z'),
  edit('Editing', 'redo', 'Redo', 'ctrl+shift+z', 'ctrl+y'),
  edit('Editing', 'duplicate', 'Duplicate', 'ctrl+d'),
  edit('Editing', 'copy', 'Copy', 'ctrl+c'),
  edit('Editing', 'paste', 'Paste (works across maps)', 'ctrl+v'),
  edit('Editing', 'group', 'Group', 'ctrl+g'),
  edit('Editing', 'ungroup', 'Ungroup', 'ctrl+shift+g'),
  edit('Editing', 'all', 'Select everything', 'ctrl+a'),
  edit('Editing', 'delete', 'Delete selection', 'delete', 'backspace'),
  edit('Editing', 'mirror', 'Mirror mode on / off (edits copied across the middle)', 'shift+m'),
  edit('Editing', 'nudge-ahead', 'Move the selection away from you', 'arrowup'),
  edit('Editing', 'nudge-back', 'Move the selection toward you', 'arrowdown'),
  edit('Editing', 'nudge-left', 'Move the selection left', 'arrowleft'),
  edit('Editing', 'nudge-right', 'Move the selection right', 'arrowright'),
  edit('Editing', 'nudge-up', 'Move the selection up', 'pageup'),
  edit('Editing', 'nudge-down', 'Move the selection down', 'pagedown'),

  edit('Map', 'save', 'Save now', 'ctrl+s'),
  edit('Map', 'versions', 'Saved versions', 'ctrl+shift+s'),
  edit('Map', 'palette', 'Find a tool, prefab, setting or action', 'ctrl+k'),
  edit('Map', 'keys', 'Show every key', '?'),

  fly('fly-ahead', 'Fly forward', 'w'),
  fly('fly-back', 'Fly back', 's'),
  fly('fly-left', 'Fly left', 'a'),
  fly('fly-right', 'Fly right', 'd'),
  fly('fly-down', 'Fly down', 'q'),
  fly('fly-up', 'Fly up', 'e'),
  fly('fly-fast', 'Fly faster', 'shift'),
  edit('Camera', 'focus', 'Zoom to selection (click the map first)', 'f'),
  edit('Camera', 'plan', 'Plan view on / off (the map from straight above)', 'o'),
  { ...edit('Camera', 'view', 'Go to a saved view (📍 on the camera buttons)', 'alt+#', 'shift+#'), digits: true },

  { id: 'road-finish', what: 'Finish the road', group: 'Road tool', scope: 'road', keys: ['enter'] },
  { id: 'road-undo', what: 'Take back the last point', group: 'Road tool', scope: 'road', keys: ['backspace'] },

  walk('walk-ahead', 'Run forward', 'w', 'arrowup'),
  walk('walk-back', 'Run back', 's', 'arrowdown'),
  walk('walk-left', 'Run left', 'a', 'arrowleft'),
  walk('walk-right', 'Run right', 'd', 'arrowright'),
  walk('walk-sprint', 'Sprint (3 s, then it refills)', 'shift'),
  walk('walk-jump', 'Jump', 'space'),
  walk('walk-crouch', 'Crouch', 'c'),
  walk('walk-third', 'Third person', 'v'),
  walk('walk-restart', 'Back to the start', 'r'),
  walk('walk-blast', 'Blast props (or right-click)', 'g'),
  walk('walk-kick', 'Kick', 'f'),
  walk('walk-props', 'Put the props back', 't'),
]

const BY_ID = new Map(KEYS.map((d) => [d.id, d]))
export const keyDef = (id: string): KeyDef => { const d = BY_ID.get(id); if (!d) throw new Error('No such key: ' + id); return d }

// ---------------- the names of keys ----------------

const NAMES: Record<string, string> = {
  ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', escape: 'Esc', space: 'Space', plus: '+', '#': '1 … 9', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→',
  pageup: 'Page Up', pagedown: 'Page Down', home: 'Home', end: 'End', insert: 'Insert', delete: 'Delete', backspace: 'Backspace', enter: 'Enter', tab: 'Tab', f1: 'F1',
}
const partName = (p: string) => NAMES[p] ?? p.toUpperCase()
/** 'ctrl+shift+z' as it's shown: "Ctrl+Shift+Z". */
export const comboLabel = (combo: string) => combo.split('+').map(partName).join('+')

// ---------------- which keys can be used, and which are taken ----------------

const base = (combo: string) => combo.slice(combo.lastIndexOf('+') + 1)
const mods = (combo: string) => combo.split('+').slice(0, -1)

/** Keys with a name longer than their letter that can be chosen. */
const NAMED = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'pageup', 'pagedown', 'home', 'end', 'insert', 'delete', 'backspace', 'enter', 'space', 'plus', 'f2', 'f4', 'f8', 'f9'])
// What browsers and Windows do with them comes first, whether or not a page asks them not to: new, closed and other
// tabs, reload, find, print, zoom, the address bar, menus, the developer tools, a private window and so on.
const BROWSER_CTRL = new Set([...'wtnrlpfhjuoeqbim0123456789-=,', 'plus', '#', 'pageup', 'pagedown', 'f4', 'f5'])
const BROWSER_CTRL_SHIFT = new Set([...'abcdehijklmnopqrtuvwy0123456789-=,', 'plus', '#', 'delete', 'pageup', 'pagedown', 'f5'])
const BROWSER_ALT = new Set([...'bdefhstv', 'arrowleft', 'arrowright', 'home', 'f4', 'f8', 'space', 'enter'])

/** Why an action can't have a key, or null when it can. (The keys it came with it always can.) */
export function refusal(id: string, combo: string): string | null {
  const d = keyDef(id), k = base(combo), m = mods(combo), name = comboLabel(combo)
  if (d.keys.includes(combo)) return null
  if (d.digits) return k !== '#' ? 'Hold Shift or Alt and press a number: it sets all nine.' : m.includes('ctrl') ? `Your browser uses ${name} itself.` : null
  if (k === '#') return 'That key can\'t be used here.'
  if (k === 'shift') return d.hold ? null : 'Shift needs another key with it.'
  if (k.length > 1 && !NAMED.has(k)) return `Your browser or PC uses ${name} itself.`
  if (d.hold && m.length) return 'This one is held down, so it needs a single key.'
  // Shift turns a symbol into another one (, into <), which would no longer be this key.
  if (d.hold && (k === 'plus' || (k.length === 1 && !/^[a-z0-9]$/.test(k)))) return 'This one is also used with Shift held, so it needs a letter, a number or a key like Space.'
  if (m.includes('ctrl') && m.includes('alt')) return 'Ctrl and Alt together type letters on many keyboards.'
  if (m.includes('ctrl') ? (m.includes('shift') ? BROWSER_CTRL_SHIFT : BROWSER_CTRL).has(k) : m.includes('alt') && BROWSER_ALT.has(k)) return `Your browser uses ${name} itself.`
  if ((k === 'enter' || k === 'space') && !m.length && d.scope !== 'walk' && d.scope !== 'road') return `${name} presses the button you're on, so it can't be used here.`
  return null
}

/** Two actions that may share a key: they're never both listening, or one comes first on purpose. */
function mayShare(a: KeyDef, b: KeyDef): boolean {
  if ((a.scope === 'walk') !== (b.scope === 'walk')) return true
  const pair = (x: string, y: string) => (a.id === x && b.id === y) || (a.id === y && b.id === x)
  // While placing, turning comes before the Road tool; drawing a road, its last point goes before what's selected.
  return pair('turn', 'tool-road') || pair('road-undo', 'delete') || (a.scope === 'shape' && b.scope === 'road') || (a.scope === 'road' && b.scope === 'shape')
}

const isDigit = (k: string) => /^[1-9]$/.test(k)
function overlaps(a: KeyDef, x: string, b: KeyDef, y: string): boolean {
  if (x === y) return true
  const digitOf = (p: string, q: string) => base(p) === '#' && isDigit(base(q)) && mods(p).join() === mods(q).join()
  if (digitOf(x, y) || digitOf(y, x)) return true
  // A key that's held also counts with Shift (flying faster), so Shift with it is taken too.
  return (!!a.hold && y === 'shift+' + x) || (!!b.hold && x === 'shift+' + y)
}

type KeyMap = Record<string, string[]>
/** The action that has a key already, if another has it. */
function takenBy(map: KeyMap, id: string, combo: string): KeyDef | null {
  const d = keyDef(id)
  return KEYS.find((o) => o.id !== id && !mayShare(d, o) && (map[o.id] ?? []).some((c) => overlaps(d, combo, o, c))) ?? null
}

/** Every action's keys with the player's changes. A change that can't be (from an older version, or a file) is left
 *  out, and where a changed key is one another action came with, the change has it. */
export function keyMap(changes: KeyMap): KeyMap {
  const map: KeyMap = {}
  for (const d of KEYS) {
    const own = changes[d.id]
    if (own?.length && own.every((c) => !refusal(d.id, c) && !takenBy(map, d.id, c))) map[d.id] = own
  }
  const changed = { ...map }
  for (const d of KEYS) map[d.id] ??= d.keys.filter((c) => !takenBy(changed, d.id, c))
  return map
}

// ---------------- the player's keys ----------------

let last: { from: KeyMap; map: KeyMap } | null = null
/** Every action's keys as they are now. */
export function keysNow(): KeyMap {
  const from = prefs().keys
  if (last?.from !== from) last = { from, map: keyMap(from) }
  return last.map
}
/** For a component that shows keys: it's drawn again when they change. */
export const useKeys = () => { usePrefs((s) => s.keys); return keysNow() }

/** An action's keys as they're shown ("Ctrl+Shift+Z / Ctrl+Y"); '' when it has none. */
export const keyLabel = (id: string) => (keysNow()[id] ?? keyDef(id).keys).map(comboLabel).join(' / ')
/** The first of them. */
export const mainKey = (id: string) => keyLabel(id).split(' / ')[0]
/** "Undo (Ctrl+Z)", for a tooltip; without the brackets when it has no key. */
export const withKey = (text: string, id: string) => { const k = mainKey(id); return k ? `${text} (${k})` : text }
/** The key for the nth of nine: "Alt+3". */
export const digitKey = (id: string, n: number) => comboLabel((keysNow()[id][0] ?? '').replace('#', String(n)))
/** Several actions' keys as one: "WASD", "Arrow keys", or with spaces when they aren't all letters. */
export function keyRow(ids: string[], gap = ''): string {
  const keys = ids.map(mainKey).filter(Boolean)
  if (keys.length === 4 && '↑↓←→' === [...keys].sort((a, b) => '↑↓←→'.indexOf(a) - '↑↓←→'.indexOf(b)).join('')) return 'Arrow keys'
  return keys.join(gap.trim() || keys.every((k) => k.length === 1) ? gap : ' ')
}
/** "W run · Shift sprint": a hint line, leaving out what has no key. (Each: the key, what it does, what goes between.) */
export const hints = (...list: [string, string, string?][]) => list.filter(([k]) => k).map(([k, what, gap = ' ']) => k + gap + what).join(' · ')
export const FLY = ['fly-ahead', 'fly-left', 'fly-back', 'fly-right']
export const RUN = ['walk-ahead', 'walk-left', 'walk-back', 'walk-right']
export const NUDGE = ['nudge-ahead', 'nudge-back', 'nudge-left', 'nudge-right']

/** Gives an action a key, unless it can't have it: then why not, and nothing changes. */
export function setKey(id: string, combo: string): string | null {
  const no = refusal(id, combo)
  if (no) return no
  const other = takenBy(keysNow(), id, combo)
  if (other) return `${comboLabel(combo)} is already “${other.what}”.`
  setPrefs({ keys: { ...prefs().keys, [id]: [combo] } })
  return null
}

export const isChanged = (id: string) => keysNow()[id].join() !== keyDef(id).keys.join()

/** Gives an action back the keys it came with, unless another has been given one of them. */
export function resetKey(id: string): string | null {
  const { [id]: _own, ...rest } = prefs().keys
  const map = keyMap(rest)
  for (const c of keyDef(id).keys) {
    const other = takenBy(map, id, c)
    if (other) return `${comboLabel(c)} is “${other.what}” now. Change that one first.`
  }
  setPrefs({ keys: rest })
  return null
}
export const resetKeys = () => setPrefs({ keys: {} })

// ---------------- key presses ----------------

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey'> & { code?: string; altKey?: boolean }
const MAC = typeof navigator !== 'undefined' && /^Mac/.test(navigator.platform ?? '')
const MODIFIERS = new Set(['shift', 'control', 'alt', 'meta', 'altgraph', 'os'])

/** The key itself, without what's held with it. Numbers go by their place on the row, as Shift and Alt change what they type. */
function keyName(e: Press): string {
  const k = (e.key ?? '').toLowerCase(), code = e.code ?? ''
  if (k === ' ' || k === 'spacebar') return 'space'
  if (k === '+') return 'plus'
  // Letters as typed, or by their place where another alphabet, or Alt on a Mac (œ, @), types something else.
  if (/^Key[A-Z]$/.test(code) && !/^[a-z]$/.test(k) && (!/^[ -~]+$/.test(k) || (e.altKey && (MAC || k.length > 1)))) return code[3].toLowerCase()
  return k
}

/** A key press as it's written here; '' for Shift, Ctrl, Alt or the Windows key alone. */
export function comboOf(e: Press): string {
  let k = keyName(e)
  if (!k || MODIFIERS.has(k)) return ''
  const digit = /^Digit([0-9])$/.exec(e.code ?? '')?.[1]
  // Shift is part of a symbol ("?"), and on some keyboards of the numbers themselves.
  let shift = e.shiftKey && !(k.length === 1 && k.toLowerCase() === k.toUpperCase())
  if (digit && !/^[0-9]$/.test(k) && (e.shiftKey || e.altKey)) { k = digit; shift = e.shiftKey }
  else if (digit && e.altKey) shift = e.shiftKey
  return [(e.ctrlKey || e.metaKey) && 'ctrl', e.altKey && 'alt', shift && 'shift', k].filter(Boolean).join('+')
}

/** What a press can mean, the closest first: with Shift still held from picking several, a letter, Delete or Esc is
 *  also the plain one, when nothing has it with Shift. */
export function meanings(e: Press): string[] {
  const c = comboOf(e)
  if (!c) return []
  const out = [c]
  if (/^shift\+([^+]|delete|backspace|escape)$/.test(c) && !isDigit(base(c))) out.push(base(c))
  if (e.shiftKey && e.code === 'Slash' && c !== '?' && !e.ctrlKey && !e.metaKey && !e.altKey) out.push('?')
  return out
}

/** Whether an action has this key ('alt+3' is one of 'alt+#'). */
const hasKey = (id: string, combo: string) => keysNow()[id].some((c) => c === combo || (base(c) === '#' && isDigit(base(combo)) && mods(c).join() === mods(combo).join()))
/**
 * The one action a press is for (held ones apart: heldAction), of those listening now, the first scope first. Every
 * handler asks this, so they agree: Shift with a letter is the plain letter's only when nothing listening has the two
 * together. A press something on the page has used already is for nothing here.
 */
export function pressedAction(e: Press & { defaultPrevented?: boolean }, scopes: Scope[]): string | null {
  if (e.defaultPrevented) return null
  for (const c of meanings(e)) for (const scope of scopes) {
    const d = KEYS.find((x) => !x.hold && x.scope === scope && hasKey(x.id, c))
    if (d) return d.id
  }
  return null
}

/** The key of a press for a held-down action: the same whether or not Shift is down with it (numbers by their place). */
export const heldName = (e: Press) => ((e.key ?? '').toLowerCase() === 'shift' ? 'shift' : /^Digit([0-9])$/.exec(e.code ?? '')?.[1] ?? keyName(e))

/** The held-down action of a press, whatever is held with it. */
export function heldAction(e: Press, scope: 'edit' | 'walk'): string | null {
  const k = heldName(e), map = keysNow()
  return KEYS.find((d) => d.hold && d.scope === scope && map[d.id].includes(k))?.id ?? null
}

/** The actions whose keys are down (a keyboard's, and an on-screen button's through `press`). */
export class HeldKeys {
  private at = new Map<string, string>()
  constructor(private scope: 'edit' | 'walk') {}
  /** Goes by the key's place, since letting go of Shift in between changes what the key types. */
  private place = (e: Press) => e.code || (e.key ?? '').toLowerCase()
  /** Notes a key going down; returns its action. */
  down(e: Press): string | null {
    const id = heldAction(e, this.scope)
    if (id) this.at.set(this.place(e), id)
    return id
  }
  up(e: Press) { this.at.delete(this.place(e)) }
  press(id: string, on: boolean) { if (on) this.at.set('screen ' + id, id); else this.at.delete('screen ' + id) }
  has(id: string) { for (const v of this.at.values()) if (v === id) return true; return false }
  /** Any down, leaving out one. */
  any(but?: string) { for (const v of this.at.values()) if (v !== but) return true; return false }
  clear() { this.at.clear() }
}
