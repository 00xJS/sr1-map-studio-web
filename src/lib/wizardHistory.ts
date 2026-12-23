// The wizard's memory of the maps it has shown (MapWizard.tsx), pure: step back and forward through them, and keep
// the ones you like. A map is its choices and its seed, so going back to one makes the same map again; its score comes
// with it, so it isn't judged (or swapped for another seed) a second time. Kept maps stay in this browser.
import type { WizardOptions } from './mapWizard'
import { choicesKey, type Gate } from './wizardGate'

export interface Shown {
  o: WizardOptions
  /** What it was built from: 'site', or the player's game library as it was (wizardGate.ts choicesKey). */
  pieces: string
  health?: number
}
export interface History { list: Shown[]; at: number }

/** Maps remembered at most. */
export const MOST_SHOWN = 40, MOST_KEPT = 24

export const emptyHistory: History = { list: [], at: -1 }

/** Built from the site's pieces, or the player's game. */
export const isGame = (s: Pick<Shown, 'pieces'>) => s.pieces !== 'site'
/** One name for a map: its choices, which kind of pieces it is built from and its seed. */
export const shownKey = (s: Shown) => choicesKey(s.o, isGame(s) ? 'game' : 'site') + '#' + s.o.seed

/** The map on screen now: the one it already stands on (its score filled in), or a new last one. Nothing is ever dropped by going back first. */
export function remember(h: History, s: Shown): History {
  const k = shownKey(s), here = h.list[h.at]
  if (here && shownKey(here) === k) {
    if (s.health === undefined || (here.health === s.health && here.pieces === s.pieces)) return h
    return { ...h, list: h.list.map((x, i) => (i === h.at ? s : x)) }
  }
  const list = [...h.list.filter((x) => shownKey(x) !== k), s].slice(-MOST_SHOWN)
  return { list, at: list.length - 1 }
}

/** The map `by` steps along, or null at either end. */
export function step(h: History, by: number): { history: History; to: Shown } | null {
  const at = h.at + by
  return at < 0 || at >= h.list.length ? null : { history: { ...h, at }, to: h.list[at] }
}

/**
 * The gate for a map gone back to, built from `pieces` as they are now: decided already, whatever it scores, so the map
 * asked for is the map shown. Its score counts when the pieces haven't changed since.
 */
export function gateFor(s: Shown, pieces: string): Gate {
  const seed = s.o.seed
  return { key: choicesKey(s.o, pieces), base: seed, scores: s.health !== undefined && s.pieces === pieces ? [[seed, s.health]] : [], done: true }
}

// ---------------- kept maps ----------------

export interface Kept extends Shown {
  /** Its name when it was kept (what the player typed, or the map's own). */
  name: string
  /** A small picture of it (none for a map with models from the player's game). */
  pic?: string
}

const STORE = 'sr1-wizard-kept'

/** The kept maps, newest first; an unreadable or older list is let go of piece by piece. */
export function readKept(): Kept[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(list) ? list.filter((k): k is Kept => !!k && typeof k.name === 'string' && typeof k.pieces === 'string' && typeof k.o?.setting === 'string' && typeof k.o.layout === 'string' && Number.isFinite(k.o.seed) && Number.isFinite(k.o.players)).slice(0, MOST_KEPT) : []
  } catch { return [] }
}
/** Saves them; full storage drops the pictures before it drops a map. */
export function writeKept(list: Kept[]): void {
  // The library's own key means nothing once the site is closed.
  const out = list.map((k) => (isGame(k) ? { ...k, pieces: 'game' } : k))
  try { localStorage.setItem(STORE, JSON.stringify(out)) } catch {
    try { localStorage.setItem(STORE, JSON.stringify(out.map(({ pic: _, ...k }) => k))) } catch { /* a private window: kept while the site is open */ }
  }
}

export const isKept = (list: readonly Kept[], s: Shown) => list.some((k) => shownKey(k) === shownKey(s))
export const keep = (list: readonly Kept[], k: Kept): Kept[] => [k, ...list.filter((x) => shownKey(x) !== shownKey(k))].slice(0, MOST_KEPT)
export const letGo = (list: readonly Kept[], s: Shown): Kept[] => list.filter((k) => shownKey(k) !== shownKey(s))
