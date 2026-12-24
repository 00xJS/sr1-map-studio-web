// Every keyboard, mouse and touch control in the editor, in one list. The editor's key handler runs the
// rows that have `run`, and the "?" sheet shows all of them, so
// the sheet can't fall behind the keys. Which keys each action has, and the player's changes to them, is
// lib/keys.ts. Keys handled elsewhere (the camera on the canvas, the walk-through, the physics preview, the
// road tool) are listed here with `where` so they show on the sheet; tests/shortcuts checks every action in
// keys.ts is on it.
import { useEditor, saveNow, selectedItems } from './store'
import { toggleOverlay } from './overlays'
import { TOOL_ENTRIES, chooseTool } from './Tools'
import * as act from './actions'
import { goToView, useSavedViews } from './savedViews'
import { getViewer } from './Viewport'
import { hiddenSet, layerHidden } from '../lib/layers'
import { runQuick } from './quick'
import { showPicked } from './layout'
import { NUDGE_KEYS, nudge, nudgeDirection } from './act/nudge'
import { toast, toastError } from '../ui'
import { FLY, NUDGE, RUN, comboOf, keyDef, keyLabel, keyRow, mainKey, pressedAction, type KeyGroup } from '../lib/keys'
import { prefs } from '../lib/prefs'

type St = ReturnType<typeof useEditor.getState>
/** `id`: the action pressed (keys.ts). */
export interface Ctx { e: KeyboardEvent; st: St; id: string }

export interface Shortcut {
  /** The actions this row stands for, whose keys it shows; none for the mouse and touch. */
  ids: string[]
  /** As shown on the sheet: "Ctrl+Z", "W A S D", "Ctrl+C / Ctrl+V"; the player's own when they changed them. */
  readonly keys: string
  readonly what: string
  group: KeyGroup | 'Touch (tablet)'
  /** Handled by the editor's key handler: pressed when this holds, it runs. */
  when?: (c: Ctx) => boolean
  run?: (c: Ctx) => void
  /** Runs even while typing in a field: only with Ctrl, and never on a key that edits text. */
  whileTyping?: boolean
  /** Leaves the browser's own use of the key alone unless `run` says otherwise. */
  shared?: boolean
  /** Handled somewhere else; listed for the sheet. */
  where?: 'canvas' | 'walk' | 'physics' | 'road' | 'touch'
}

/** Duplicates what's selected, saying where the copy went. */
function duplicate(st: St) {
  const items = selectedItems(), sel = st.selection
  if (items.length) act.duplicateItems(items)
  else if (sel && sel.kind !== 'item') act.duplicatePlaced(sel.kind, sel.index)
  else return
  toast(items.length > 1 ? `Copied ${items.length} objects beside the originals.` : 'Copied: the new one is beside it, and selected.', 'ok', 2200)
}

const tryIt = (fn: () => void) => { try { fn() } catch (err) { toastError(err) } }

/** The number pressed, by its place on the row (Shift and Alt change what it types) or on the number pad. */
const digitOf = (e: KeyboardEvent) => Number(e.code.slice(5)) || Number(e.key)

/** A row for one action or several, named and grouped as in keys.ts unless told otherwise. */
const row = (ids: string | string[], o: Partial<Omit<Shortcut, 'ids' | 'keys'>> & { gap?: string } = {}): Shortcut => {
  const all = [ids].flat(), { gap = ' / ', ...rest } = o, d = keyDef(all[0])
  return { ids: all, what: d.what, group: d.group, get keys() { return all.length > 1 ? keyRow(all, gap) : keyLabel(all[0]) }, ...rest } as Shortcut
}
/** The mouse and fingers: fixed. */
const mouse = (keys: string, what: string, group: Shortcut['group'], where: Shortcut['where']): Shortcut => ({ ids: [], keys, what, group, where })

/** Which way each of the six nudges goes, as the keys nudgeDirection knows. */
const NUDGES: Record<string, string> = Object.fromEntries(NUDGE_KEYS.map((k, i) => [[...NUDGE, 'nudge-up', 'nudge-down'][i], k]))

export const SHORTCUTS: Shortcut[] = [
  // Camera (the canvas listens for these itself)
  mouse('Left-drag', 'Spin around', 'Camera', 'canvas'),
  mouse('Right-drag', 'Slide', 'Camera', 'canvas'),
  mouse('Scroll', 'Zoom', 'Camera', 'canvas'),
  // (Only from the map itself: elsewhere the browser's own use of the letter, like picking in a list, goes on.)
  row('focus', { when: ({ e }) => (e.target as HTMLElement).tagName === 'CANVAS', run: () => getViewer()?.focusSelection() }),
  row(FLY, { what: 'Fly', gap: ' ', where: 'canvas' }),
  row(['fly-down', 'fly-up'], { what: 'Down / up', where: 'canvas' }),
  row('fly-fast', { where: 'canvas' }),
  row('plan', { run: ({ st }) => st.set({ plan: !st.plan }) }),
  row('view', {
    // Shift+number too, for browsers that keep Alt+number for their tabs (Linux). While flying, Shift means faster.
    when: ({ e }) => !e.shiftKey || e.altKey || !getViewer()?.view.flying,
    run: ({ e }) => {
      const n = digitOf(e)
      if (!goToView(n - 1)) toast(useSavedViews.getState().views.length ? `No saved view ${n}.` : 'No saved views yet: 📍 on the camera buttons saves one.', 'info', 2000)
    },
  }),

  row('undo', { run: ({ st }) => st.undo() }),
  row('redo', { run: ({ st }) => st.redo() }),
  row('versions', { whileTyping: true, run: () => toggleOverlay('versions', true) }),
  row('palette', { whileTyping: true, run: () => toggleOverlay('palette') }),
  row('save', { whileTyping: true, run: () => { void saveNow(true).then((ok) => { if (ok) toast('Saved in this browser', 'ok', 1800); else toastError(new Error('Not saved: see the note at the top.')) }) } }),
  row('duplicate', { run: ({ st, e }) => { if (!e.repeat) tryIt(() => duplicate(st)) } }),
  row('keys', { what: 'This sheet', run: () => toggleOverlay('keys') }),
  row(['copy', 'paste'], {
    what: 'Copy / paste (works across maps)',
    // Copying leaves a text selection to the browser.
    shared: true,
    run: ({ id, e }) => {
      if (id === 'copy') {
        if (!selectedItems().length || window.getSelection()?.toString()) return
        e.preventDefault()
        tryIt(() => { const n = act.copyItems(selectedItems()); toast(`Copied ${n} object${n === 1 ? '' : 's'}. ${mainKey('paste')} pastes, in this map or another.`, 'ok', 2200) })
      } else {
        e.preventDefault()
        tryIt(() => { if (act.pasteItems()) showPicked(); else toast(`Nothing copied yet: pick objects and press ${mainKey('copy')}.`, 'info', 2200) })
      }
    },
  }),
  row(['group', 'ungroup'], { what: 'Group / ungroup', run: ({ id }) => tryIt(() => (id === 'ungroup' ? act.ungroupItems(selectedItems()) : act.groupItems(selectedItems()))) }),
  row('all', { run: ({ st }) => {
    // Not what a hidden layer holds: Delete would then take things nobody can see.
    const hidden = st.project ? hiddenSet(st.project) : new Set<string>()
    st.selectItems(st.project?.scene_items.flatMap((it, i) => (layerHidden(hidden, it) ? [] : [i])) ?? [])
    showPicked()
  } }),
  row('delete', {
    when: ({ st }) => st.multi.length > 1 || !!st.selection,
    // Held down, it deletes once.
    run: ({ st, e }) => { if (e.repeat) return; if (st.multi.length > 1) act.removeItems(st.multi); else act.removeSelected() },
  }),
  Object.defineProperty(row([...NUDGE], {
    gap: ' ',
    when: ({ st }) => !!st.selection,
    run: ({ e, id }) => {
      const v = getViewer()
      // In the plan view up the screen is always -Z.
      const look = v && !useEditor.getState().plan ? v.lookDirection() : [0, -1, 0] as [number, number, number]
      nudge(nudgeDirection(NUDGES[id], look), e.repeat)
    },
  }), 'what', { enumerable: true, get: () => `Move the selection${prefs().nudge ? ` ${prefs().nudge} m` : ' one snap step'} (${mainKey('nudge-up')} / ${mainKey('nudge-down')}: up and down)` }),
  mouse('Shift+click', 'Add to selection', 'Editing', 'canvas'),
  row('back', {
    run: ({ st }) => {
      if (st.tool !== 'select' || st.placeMode) chooseTool('select')
      else if (st.selection || st.multi.length) st.select(null)
    },
  }),
  // While placing shapes and prefabs, R turns the preview instead of picking the Road tool.
  row(['turn', 'turn-back'], {
    run: ({ st, id }) => st.set({ placeRot: (((st.placeRot + (id === 'turn-back' ? -15 : 15)) % 360) + 360) % 360 }),
  }),
  row('mirror', { run: ({ st }) => { st.set({ mirror: !st.mirror }); toast(st.mirror ? 'Mirror mode off' : 'Mirror mode on: edits are copied across the middle', 'info', 1800) } }),
  ...TOOL_ENTRIES.map((t) => row('tool-' + t.id, { run: () => chooseTool(t.id) })),
  row('quick', { run: ({ e }) => { if (!e.repeat) runQuick(digitOf(e) - 1) } }),
  row('snap', { run: ({ st }) => st.set({ snap: !st.snap }) }),

  // The road tool (groundTools.ts)
  row('road-finish', { where: 'road' }),
  row('road-undo', { where: 'road' }),

  // Walking (walk.ts, physicsPreview.ts)
  row(RUN, { what: 'Run', gap: ' ', where: 'walk' }),
  row('walk-sprint', { where: 'walk' }),
  row('walk-jump', { where: 'walk' }),
  row('walk-crouch', { where: 'walk' }),
  row('walk-third', { where: 'walk' }),
  row('walk-restart', { where: 'walk' }),
  mouse('Click', 'Shoot a physics prop', 'Walking', 'physics'),
  row('walk-blast', { where: 'physics' }),
  row('walk-kick', { where: 'physics' }),
  row('walk-props', { where: 'physics' }),
  mouse('Esc', 'Free the mouse, then stop walking', 'Walking', 'walk'),

  // Touch
  mouse('Tap', 'Select, or use the current tool', 'Touch (tablet)', 'touch'),
  mouse('One-finger drag', 'Spin around', 'Touch (tablet)', 'touch'),
  mouse('Pinch', 'Zoom', 'Touch (tablet)', 'touch'),
  mouse('Two-finger drag', 'Slide', 'Touch (tablet)', 'touch'),
  mouse('Camera buttons', 'Circle, zoom, see the whole map', 'Touch (tablet)', 'touch'),
]
/** The editor's own actions, by id: what each key press runs. (Up and down go with the arrows' row.) */
const RUNS = new Map(SHORTCUTS.filter((s) => s.run).flatMap((s) => (s.ids.includes('nudge-ahead') ? [...s.ids, 'nudge-up', 'nudge-down'] : s.ids).map((id): [string, Shortcut] => [id, s])))
/** The actions the editor's key handler runs. */
export const RUN_HERE = [...RUNS.keys()]

/** Inputs with no text in them: a tick box just clicked mustn't swallow Ctrl+Z. */
const NO_TEXT = new Set(['checkbox', 'radio', 'color', 'button', 'file', 'range'])

/** Ctrl keys that edit the text being typed. */
const TEXT_KEYS = /^ctrl\+(shift\+)?([acvxzy]|arrow\w+|home|end|backspace|delete|enter)$/

/** The editor's key handler: runs the action the press is for (keys.ts pressedAction). */
export function handleKey(e: KeyboardEvent, st: St) {
  const t = e.target as HTMLElement
  const input = t.tagName === 'INPUT', kind = (t as HTMLInputElement).type
  const typing = t.tagName === 'TEXTAREA' || t.isContentEditable === true || (input && !NO_TEXT.has(kind))
  // A list picks by letter and arrow, a slider and radio buttons move by arrow: only Ctrl keys are the editor's there.
  const field = t.tagName === 'SELECT' || (input && (kind === 'range' || kind === 'radio'))
  const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey
  if ((typing || field) && !ctrl) return false
  if (typing && TEXT_KEYS.test(comboOf(e))) return false
  // While placing shapes, the keys that turn the preview come first.
  const id = pressedAction(e, st.tool === 'shape' ? ['shape', 'edit'] : ['edit']), s = id && RUNS.get(id)
  if (!s) return false
  const c: Ctx = { e, st, id }
  if ((typing && !s.whileTyping) || (s.when && !s.when(c))) return false
  if (!s.shared) e.preventDefault()
  // A job like Fix all is editing the map: the editor's own keys (Ctrl+Z included) wait; the browser's still work.
  if (!st.locked) s.run!(c)
  return true
}

/** The sheet's groups, in the order they first appear. */
export function shortcutGroups(): [Shortcut['group'], Shortcut[]][] {
  const out = new Map<Shortcut['group'], Shortcut[]>()
  for (const s of SHORTCUTS) {
    const rows = out.get(s.group) ?? []
    if (!rows.some((r) => r.keys === s.keys && r.what === s.what)) rows.push(s)
    out.set(s.group, rows)
  }
  return [...out]
}
