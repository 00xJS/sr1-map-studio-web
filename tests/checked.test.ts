// What the game's models and sets were seen to be (gameObjects/checked.ts, checkedSets.ts): the files are whole, hold
// nothing of the game's, and what they say goes over the rules.
import { describe, expect, it } from 'vitest'
import models from '../src/lib/gameObjects/checked.json'
import sets from '../src/lib/gameObjects/checkedSets.json'
import { CHECKED_COUNT, checkedOf } from '../src/lib/gameObjects/checked'
import { CATEGORIES, identify } from '../src/lib/gameObjects/identity'
import { placementRule } from '../src/lib/gameObjects/placement'
import { wizardWhole } from '../src/lib/gameObjects/wizardPieces'
import { catalogEntry } from '../src/lib/gameObjects/catalog'
import type { GameObjectEntry } from '../src/lib/gameObjects/indexer'

const entry = (id: string, more: Partial<GameObjectEntry> = {}) => ({ id, name: 'crate01', names: [], raw: ['crate01'], tex: ['crate_wo.tga'], cat: 'Other', size: [1, 1, 1], long: 'x', seen: 3, tris: 10, profile: '', pack: 'p', chunk: 'c', record: 0, ...more }) as unknown as GameObjectEntry
const M = models as unknown as { names: [string, string][]; models: Record<string, string> }
const one = (code: RegExp, ok: (name: string, cat: string) => boolean = () => true) => Object.entries(M.models).find(([, c]) => code.test(c) && ok(...M.names[parseInt(c.slice(2), 36)]))![0]

describe('the models looked at', () => {
  it('are all readable, in the library\'s own categories', () => {
    expect(CHECKED_COUNT).toBeGreaterThan(7000)
    for (const id of Object.keys(M.models)) { const c = checkedOf(id)!; expect(c.fit && c.stands && c.name, id).toBeTruthy(); expect(CATEGORIES).toContain(c.category) }
  })
  it('hold plain words, not the game\'s file names', () => {
    for (const n of [...M.names.map(([n]) => n), ...(sets as { names: string[] }).names]) expect(n).not.toMatch(/_|\.(tga|tgn|peg|vpp|bbchunk)/i)
  })
  it('go over what the rules make of a name', () => {
    const rules = identify(entry('nobody-looked'))
    expect(rules.role).toBe('prop')
    const part = entry(one(/^n/))
    expect(identify(part).role).toBe('piece')
    expect(wizardWhole(catalogEntry(part, identify(part)), part)).toBe(false)
    const whole = entry(one(/^af/, (_, c) => c === 'Furniture'), { partOf: 'x', kitOf: 'y', belongsTo: ['z'] })
    expect(identify(whole)).toMatchObject({ role: 'prop', category: 'Furniture', kind: 'furniture' })
    expect(placementRule(whole)).toMatchObject({ attach: 'ground' })
    expect(placementRule(whole).needs ?? placementRule(whole).onlyOn).toBeUndefined()
    expect(identify(entry(one(/^x/))).role).toBe('skip')
    expect(placementRule(entry(one(/^ao/, (_, c) => c !== 'Buildings')))).toMatchObject({ attach: 'ground', onTop: true })
  })
})

describe('what the wizard makes of them', () => {
  it('a guard booth as big as a room stays a building, a small one stands in the street', () => {
    const id = one(/^af/, (n) => n === 'Guard booth')
    const booth = (size: [number, number, number]) => identify(entry(id, { name: 'gsap1a', raw: undefined, names: undefined, tex: ['wall_me.tga'], parts: [1, 2, 3, 4], cat: 'Buildings', size, tris: 1056 }))
    expect(booth([8.6, 7.6, 5.7])).toMatchObject({ role: 'building', name: 'Guard booth' })
    expect(booth([1.2, 1.2, 2.4]).role).toBe('prop')
  })
  it('a wreck goes in with its wheels and doors, never the bare body', () => {
    const id = one(/^n/, (n) => n === 'Car body'), wheel = { id: 'w', at: [1, 0, 1] as [number, number, number], yaw: 0, share: 1 }
    const van = entry(id, { assembly: [wheel, wheel, wheel, wheel] }), bare = entry(id)
    expect(identify(van)).toMatchObject({ role: 'prop', kind: 'vehicle', name: 'Wrecked car' })
    expect(wizardWhole(catalogEntry(van, identify(van)), van)).toBe(true)
    expect(identify(bare).role).toBe('piece')
    expect(wizardWhole(catalogEntry(bare, identify(bare)), bare)).toBe(false)
  })
})

describe('the sets looked at', () => {
  const S = sets as unknown as { names: string[]; sets: Record<string, string>; without: Record<string, string[]> }
  it('are all readable, and say nothing of where the city has them', () => {
    expect(Object.keys(S.sets).length).toBeGreaterThan(3000)
    for (const [k, v] of Object.entries(S.sets)) { expect(k).toMatch(/^[mgs][0-9a-z]+$/); expect(v === 'x' || !!S.names[parseInt(v, 36)], k).toBe(true) }
    for (const k of Object.keys(S.without)) expect(S.sets[k], k).toBeTruthy()
  })
})
