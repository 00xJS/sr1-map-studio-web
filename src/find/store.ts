// Find anything (Ctrl+K): what the page that is open adds to it. Whether it is open is with the other overlays
// (editor/overlays.ts). Small on purpose: every page loads this, the dialog itself (FindDialog.tsx) only when it opens.
import { create } from 'zustand'
import type { Entry } from './search'

/** What the editor adds while a map is open, and how it is left (it may ask first). */
export interface EditorFind { entries: () => Entry[]; leave: (go: () => void) => void }

interface Find {
  editor: EditorFind | null
  /** A map is being played: every key and the mouse are the game's. */
  playing: boolean
}
export const useFind = create<Find>(() => ({ editor: null, playing: false }))
