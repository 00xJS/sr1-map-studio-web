// The side panel's tabs and size. What's picked has a tab of its own (Selected), so the other tabs never move; the
// panel's width and whether it shows are the player's choices (lib/prefs.ts). Phones show it as a sheet instead.
import { useEditor, type SideTab } from './store'
import { PANEL_WIDTH, prefs, setPrefs } from '../lib/prefs'

/** Something is picked: a thing, or several objects. */
export const anyPicked = (s: { selection: unknown; multi: number[] }) => !!s.selection || s.multi.length > 1

/** Opens a tab for something the player asked to see, bringing the panel back if it was hidden. */
export function openTab(tab: SideTab) {
  useEditor.getState().set({ tab })
  if (!prefs().panelOpen) setPrefs({ panelOpen: true })
}

/** What was just picked in the view shows in its tab. A hidden panel stays hidden: it was put away to see the map. */
export function showPicked() {
  const st = useEditor.getState()
  if (st.tab !== 'selected' && anyPicked(st)) st.set({ tab: 'selected' })
}

/**
 * Follows what the tools place: the first piece placed with nothing picked before opens the Selected tab; the next
 * ones leave the tab alone, so another one stays open while placing many. Returns the way to stop.
 */
export const followPlaced = () => useEditor.subscribe((s, was) => {
  if ((s.selection !== was.selection || s.multi !== was.multi) && !anyPicked(was) && (s.tool !== 'select' || s.placeMode)) showPicked()
})

export const clampWidth = (w: number) => Math.round(Math.min(PANEL_WIDTH.max, Math.max(PANEL_WIDTH.min, w)))
/** How far one press of an arrow key moves the panel's edge. */
export const WIDTH_STEP = 20
/** The width after a key press on the bar beside the panel (the panel is on the right, so left makes it wider), or null. */
export function widthFor(key: string, width: number): number | null {
  if (key === 'ArrowLeft') return clampWidth(width + WIDTH_STEP)
  if (key === 'ArrowRight') return clampWidth(width - WIDTH_STEP)
  if (key === 'Home') return PANEL_WIDTH.min
  if (key === 'End') return PANEL_WIDTH.max
  return null
}
