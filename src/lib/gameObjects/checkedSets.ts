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

/** A module by its building and where that stands in the city; the others by the models in them and where they go. */
export function setKey(s: CityModule | CityGroup | CityStructure): string {
  if ('edges' in s) {
    // (Its frame's middle moves with how far it reaches; where its building stands in the city doesn't.)
    const [x0, z0, x1, z1] = s.source.rect, shell = s.parts.find((p) => p.layer === 'shell') ?? s.parts[0]
    return `m${shell.id}@${Math.round((x0 + x1) / 2 + shell.at[0])},${Math.round((z0 + z1) / 2 + shell.at[2])}`
  }
  return ('anchor' in s ? 'g' : 's') + keyId(s.parts.map((p) => `${p.id}:${Math.round(p.at[0] * 2)},${Math.round(p.at[2] * 2)}`).sort().join('|'))
}

/** The sets worth giving out, by the names they were seen to have; one nobody has looked at stays as it is. */
export function asSeen<T extends CityModule | CityGroup | CityStructure>(list: T[], nameOf: (id: string) => string | undefined): T[] {
  return list.flatMap((s) => {
    const key = setKey(s), seen = Object.hasOwn(sets, key) ? sets[key] : undefined
    if (!seen) return [s]
    if (seen === 'x') return []
    const drop = without[key]
    const parts = drop ? s.parts.filter((p) => p.layer === 'shell' || !drop.includes(nameOf(p.id) ?? '')) : s.parts
    // One thing left is no set any more.
    if (parts.length < 2 && s.parts.length >= 2 && !('edges' in s)) return []
    return [{ ...s, name: names[parseInt(seen, 36)], ...(parts.length && parts.length < s.parts.length ? { parts } : {}) }]
  })
}
