// What thousands of the game's models were seen to be: each was drawn alone and in its place in the city, named by
// someone who saw only the pictures, and settled by a second look where that disagreed with the rules. It covers the
// models maps are made from (docs/LABELS.md); the rules (identity.ts, placement.ts) answer for the rest. The player's
// own corrections (labels.ts) still come on top.
//
// checked.json holds the library's own numbers for the models (a hash of their shape and pictures, indexer.ts keyId)
// and plain words of ours: nothing from the game.
import data from './checked.json'

/** alone: whole. needs: part of a bigger thing. run: a length of something that carries on. */
export type CheckedFit = 'alone' | 'needs' | 'run' | 'building' | 'ground' | 'nothing'
/** on: sits on another object (a table, a pole). inplace: built in, with no place of its own. */
export type CheckedStands = 'floor' | 'wall' | 'roof' | 'hangs' | 'on' | 'inplace'
export interface Checked { name: string; category: string; fit: CheckedFit; stands: CheckedStands }

const FITS: Record<string, CheckedFit> = { a: 'alone', n: 'needs', r: 'run', b: 'building', g: 'ground', x: 'nothing' }
const STANDS: Record<string, CheckedStands> = { f: 'floor', w: 'wall', r: 'roof', h: 'hangs', o: 'on', i: 'inplace' }
const { names, models } = data as unknown as { names: [name: string, category: string][]; models: Record<string, string> }

/** What a model was seen to be, or null for one nobody has looked at (or couldn't tell). */
export function checkedOf(id: string): Checked | null {
  const c = Object.hasOwn(models, id) ? models[id] : undefined
  if (!c) return null
  const [name, category] = names[parseInt(c.slice(2), 36)]
  return { name, category, fit: FITS[c[0]], stands: STANDS[c[1]] }
}

/** How many models are covered. */
export const CHECKED_COUNT = Object.keys(models).length
