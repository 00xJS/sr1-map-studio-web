// What the city's ready-made sets (cityModules.ts: modules, groups, structures) were seen to be when each was drawn as
// a map would place it: finished, usable once a few parts are left out, or broken (a building whose walls were not cut
// out with it, a flight of stairs to nowhere). Broken ones are never given out, and the rest go by a name that says
// what a player sees. docs/LABELS.md says how they were looked at.
//
// Sets are known by what they are made of, not by their ids: those can go to another set when the library is rebuilt.
import data from './checkedSets.json'
import { keyId } from './indexer'
import type { CityGroup, CityModule, CityStructure } from './cityModules'

interface File { names: string[]; sets: Record<string, string>; without: Record<string, string[]> }
const { names, sets, without } = data as unknown as File

/** A code for a set: a module's from its building and where that stands in the city, the others' from the models in them and where they go. */
export function setKey(s: CityModule | CityGroup | CityStructure): string {
  if ('edges' in s) {
    // (Its frame's middle moves with how far it reaches; where its building stands in the city doesn't.)
    const [x0, z0, x1, z1] = s.source.rect, shell = s.parts.find((p) => p.layer === 'shell') ?? s.parts[0]
    return 'm' + keyId(`${shell.id}@${Math.round((x0 + x1) / 2 + shell.at[0])},${Math.round((z0 + z1) / 2 + shell.at[2])}`)
  }
  return ('anchor' in s ? 'g' : 's') + keyId(s.parts.map((p) => `${p.id}:${Math.round(p.at[0] * 2)},${Math.round(p.at[2] * 2)}`).sort().join('|'))
}

/** What a player's correction (labels.ts CityLabel) says of a set, as far as it matters here. */
interface Correction { ok?: boolean; seen?: boolean; drop?: boolean; name?: string; kind?: string; settings?: unknown[] }
/** The player's corrections to some of a list of sets, by the sets' ids (labels.ts correctionsTo). */
export type Corrected = (sets: (CityModule | CityGroup)[]) => ReadonlyMap<string, Correction>

/** They want it, or have marked it wrong themselves (labels.ts leaves those out, and its page can show it). A note alone may only say what is wrong with it. */
const theirs = (l?: Correction) => !!l && !!(l.ok || l.drop || l.name || l.kind || l.settings)

/** Each set as it was seen, once worked out: the same one every time, so nothing is drawn again that hasn't changed. Null: broken. */
const shown = new WeakMap<CityModule | CityGroup | CityStructure, (CityModule | CityGroup | CityStructure)[] | null>()

/**
 * The sets worth giving out, by the names they were seen to have; one nobody has looked at stays as it is. The
 * player's word comes first (`mine`): a broken one they corrected is given out, and one they called right before
 * these were looked at stays as the city has it.
 */
export function asSeen<T extends CityModule | CityGroup | CityStructure>(list: T[], nameOf: (id: string) => string | undefined, mine?: ReadonlyMap<string, Correction>): T[] {
  return list.flatMap((s) => {
    const own = mine?.get(s.id)
    if (own?.ok && !own.seen) return [s]
    let as = shown.get(s)
    if (as === undefined) shown.set(s, as = seenAs(s, nameOf))
    return as ? (as as T[]) : theirs(own) ? [s] : []
  })
}

/** One set by what it was seen to be: itself or what is left of it, nothing when that is no set any more, null for a broken one. */
function seenAs<T extends CityModule | CityGroup | CityStructure>(s: T, nameOf: (id: string) => string | undefined): T[] | null {
  const key = setKey(s), seen = Object.hasOwn(sets, key) ? sets[key] : undefined
  if (!seen) return [s]
  if (seen === 'x') return null
  const drop = without[key]
  const parts = drop ? s.parts.filter((p) => p.layer === 'shell' || !drop.includes(nameOf(p.id) ?? '')) : s.parts
  // One thing left is no set any more.
  if (parts.length < 2 && s.parts.length >= 2 && !('edges' in s)) return []
  return [{ ...s, name: names[parseInt(seen, 36)], ...(parts.length && parts.length < s.parts.length ? { parts } : {}) }]
}
