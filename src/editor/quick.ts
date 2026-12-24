// The quick bar: nine favourite tools and pieces on the number keys. Which ones is the player's choice (lib/prefs.ts,
// `quick`), each written as "tool:<id>" (Tools.tsx), "shape:<preset>", or what the Shape tool places: "prefab:<key>",
// "mine:<id>" (saved pieces, in this browser) and "game:<id>" (the player's own game objects). '' is an empty place.
import { useEditor } from './store'
import { TOOL_ENTRIES, chooseTool } from './Tools'
import { markPrefabUsed } from './prefabLists'
import { readMyPrefab } from './myPrefabs'
import { entryById, useGameObjects } from '../lib/gameObjects/client'
import { displayName } from '../lib/gameObjects/tags'
import { prefabEntries } from '../lib/prefabIndex'
import { SHAPE_PRESETS } from '../lib/shapes'
import type { SceneItem } from '../lib/project'
import { DEFAULTS, prefs, setPrefs } from '../lib/prefs'
import { digitKey, keysNow, mainKey } from '../lib/keys'
import { toast } from '../ui'

const rest = (id: string) => id.slice(id.indexOf(':') + 1)

const pieceName = (id: string): string | null => { const e = entryById(id); return e ? displayName(e) : null }

/** What a place holds, in words; null when it isn't there any more (a saved piece that was deleted). */
export function quickLabel(id: string): string | null {
  const key = rest(id)
  if (id.startsWith('tool:')) return TOOL_ENTRIES.find((t) => t.id === key)?.short ?? null
  if (id.startsWith('shape:')) return SHAPE_PRESETS[key]?.label ?? null
  if (id.startsWith('mine:')) return readMyPrefab(key)?.name ?? null
  // The player's game library loads after the editor: until then it's there, without its name.
  if (id.startsWith('game:')) return useGameObjects.getState().entries ? pieceName(key) : 'Game piece'
  return prefabEntries().find((e) => e.shape === id)?.label ?? null
}

/** The key for a place (from 0); '' when the quick bar has no keys. */
export const quickKey = (i: number) => (keysNow().quick.length ? digitKey('quick', i + 1) : '')
/** A tool's key: its own, or its place on the quick bar. */
export function toolKey(id: string) {
  const i = prefs().quick.indexOf('tool:' + id)
  return mainKey('tool-' + id) || (i < 0 ? '' : quickKey(i))
}

type Using = { tool: string; gizmo: string; toolShape: string; placeMode: unknown }
/** The tool or piece in use now, as a place would hold it. */
export function quickNow(s: Using): string {
  if (s.tool === 'shape') return /^(prefab|mine|game):/.test(s.toolShape) ? s.toolShape : 'shape:' + s.toolShape
  return 'tool:' + (TOOL_ENTRIES.find((t) => (t.gizmo ? s.tool === 'select' && t.gizmo === s.gizmo : t.tool === s.tool))?.id ?? 'select')
}
/** Whether a place is what's in use: a piece by itself, the Shape tool with any piece. */
export const quickOn = (id: string, s: Using) => !!id && !s.placeMode && (id === quickNow(s) || (id === 'tool:shape' && s.tool === 'shape'))

/** Uses the nth place (from 0): its tool, or its piece ready to place with a click. */
export function runQuick(i: number) {
  const id = prefs().quick[i], key = quickKey(i)
  if (id === undefined) return
  if (!id) { toast(`Nothing on ${key || 'this place'} yet: ✎ on the quick bar puts something there.`, 'info', 2500); return }
  const label = quickLabel(id)
  if (label === null) { toast('That piece is gone: ✎ on the quick bar puts something else there.', 'info', 3000); return }
  if (id.startsWith('tool:')) { chooseTool(rest(id)); return }
  const piece = !id.startsWith('shape:')
  useEditor.getState().set({ tool: 'shape', placeMode: null, toolShape: piece ? id : rest(id) })
  if (piece) markPrefabUsed(id)
}

const change = (fn: (list: string[]) => void) => { const list = [...prefs().quick]; fn(list); setPrefs({ quick: list }) }
export const setQuick = (i: number, id: string) => change((l) => { l[i] = id })
export const swapQuick = (a: number, b: number) => change((l) => { [l[a], l[b]] = [l[b], l[a]] })
export const resetQuick = () => setPrefs({ quick: [...DEFAULTS.quick] })

/** Puts something on the first empty place (or finds it there already), and says where it went. */
export function addQuick(id: string) {
  const list = prefs().quick, there = list.indexOf(id), i = there < 0 ? list.indexOf('') : there
  const what = quickLabel(id) ?? 'That'
  if (i < 0) { toast('The quick bar is full: ✎ on it makes room.', 'info', 3000); return }
  if (there < 0) setQuick(i, id)
  // It may have been put away (the View menu): adding to it shows it.
  if (!prefs().quickBar) setPrefs({ quickBar: true })
  const key = quickKey(i)
  toast(there < 0 ? `${what} is on the quick bar${key ? `: press ${key}, then click the map` : ''}.` : `${what} is on the quick bar already${key ? `, on ${key}` : ''}.`, there < 0 ? 'ok' : 'info', 3000)
}

/** What placing another of an object would be, or null when the quick bar can't hold it (a model of the map's own). */
export function quickFor(it: SceneItem): string | null {
  if (it.prefab) { const id = 'prefab:' + it.prefab.key; return prefabEntries().some((e) => e.shape === id) ? id : null }
  if (it.game_object?.id) return 'game:' + it.game_object.id
  const kind = it.shape?.kind, presets = Object.entries(SHAPE_PRESETS)
  // By the name it was given ("Wall 6×3×0.5 m"); renamed, the plainest of its kind.
  const key = kind && (presets.find(([, p]) => p.shape.kind === kind && new RegExp(`^${p.label} \\d`).test(it.name)) ?? presets.find(([k]) => k === kind) ?? presets.find(([, p]) => p.shape.kind === kind))?.[0]
  return key ? 'shape:' + key : null
}
