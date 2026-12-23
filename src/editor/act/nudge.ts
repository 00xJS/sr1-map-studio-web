// The arrow keys: what's selected moves one snap step at a time (or the distance picked on the Settings page), away from the camera, toward it, or to the sides
// (Page Up and Page Down: up and down).
import { currentProject, selectedItems, thingKey, useEditor } from '../store'
import type { Vec3 } from '../../lib/project'
import { prefs } from '../../lib/prefs'
import { update } from './core'

export const NUDGE_KEYS = ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'pageup', 'pagedown']

/** Which way a key moves things, along the map's X or Z: whichever the camera's own directions are nearest to. `look`:
 *  the way the camera looks (straight down in the plan view, where up the screen is -Z). */
export function nudgeDirection(key: string, look: Vec3): Vec3 {
  if (key === 'pageup') return [0, 1, 0]
  if (key === 'pagedown') return [0, -1, 0]
  const flat = Math.hypot(look[0], look[2]) > 0.01
  const ahead: [number, number] = !flat ? [0, -1] : Math.abs(look[0]) > Math.abs(look[2]) ? [Math.sign(look[0]), 0] : [0, Math.sign(look[2])]
  const [x, z] = key === 'arrowup' ? ahead : key === 'arrowdown' ? [-ahead[0], -ahead[1]] : key === 'arrowright' ? [-ahead[1], ahead[0]] : [ahead[1], -ahead[0]]
  return [x || 0, 0, z || 0]
}

let press = 0
/** Moves the selection one step; `held`: the key is still down from the last one, so it's the same undo step. */
export function nudge(dir: Vec3, held: boolean) {
  const { selection, step } = useEditor.getState()
  if (!selection || !currentProject()) return
  if (!held) press++
  const { marker_game_coords, world_scale } = currentProject()!.settings
  // Markers kept in game coordinates are in metres, everything else in editor units.
  const metres = selection.kind === 'marker' && marker_game_coords, chosen = prefs().nudge
  const by = chosen ? (metres ? chosen : chosen / (world_scale || 0.5)) : metres ? step * world_scale : step
  const move = (p: Vec3): Vec3 => [0, 1, 2].map((k) => +(p[k] + dir[k] * by).toFixed(4)) as Vec3
  const key = `nudge-${press}-${selection.kind === 'item' ? 'items' : thingKey(selection.kind, selection.index)}`
  update('Nudge', (d) => {
    if (selection.kind === 'item') for (const i of selectedItems()) { const it = d.scene_items[i]; if (it) it.position = move(it.position) }
    else { const t = (selection.kind === 'marker' ? d.markers : d.lights)[selection.index]; if (t) t.position = move(t.position) }
  }, { merge: key })
}
