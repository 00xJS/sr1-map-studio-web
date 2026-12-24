// What Find anything lists, and how a search picks from it.
import { normalize, stem } from '../lib/words'

export type Group = 'Actions' | 'Tools' | 'Settings' | 'Keys' | 'Prefabs' | 'Pages' | 'My maps' | 'My missions'

export interface Entry {
  id: string
  label: string
  group: Group
  /** Other words people look for it by. */
  words?: string
  hint?: string
  /** Shown like the hint, but not searched ("edited 2 h ago"). */
  note?: string
  keys?: string
  /** The action whose keys those are (lib/keys.ts). */
  act?: string
  run: () => void
}

const SHOWN = 60
/** How many of the player's maps and missions show before anything is typed. */
const RECENT = 5
const mine = (e: Entry) => e.group === 'My maps' || e.group === 'My missions'

/** With nothing typed: what can be done, the pages and the maps changed last. */
function atFirst(list: Entry[]): Entry[] {
  let n = 0
  return list.filter((e) => e.group === 'Actions' || e.group === 'Tools' || e.group === 'Pages' || (mine(e) && n++ < RECENT))
}

/**
 * The entries that have every word typed. First those whose name starts with it (or that go by just that phrase), then with the words in the name, then
 * those known by other words, then any other match. Within each, prefabs come last: there are hundreds.
 */
export function searchEntries(list: Entry[], query: string): Entry[] {
  const q = normalize(query).trim()
  if (!q) return atFirst(list)
  const words = q.split(' ').map(stem)
  const scored: [Entry, number][] = []
  for (const e of list) {
    const label = normalize(e.label), more = normalize(e.words ?? ''), rest = normalize(`${e.group} ${e.hint ?? ''} ${e.keys ?? ''}`)
    const inLabel = (w: string) => label.includes(' ' + w), known = (w: string) => inLabel(w) || more.includes(' ' + w)
    if (!words.every((w) => known(w) || label.includes(w) || rest.includes(w))) continue
    const rank = label.startsWith(' ' + q) || (words.length > 1 && more.includes(' ' + q)) ? 0 : words.every(inLabel) ? 1 : words.every(known) ? 2 : 3
    scored.push([e, rank * 2 + (e.group === 'Prefabs' ? 1 : 0)])
  }
  return scored.sort((a, b) => a[1] - b[1]).map(([e]) => e).slice(0, SHOWN)
}
