// Settings that are lengths are shown in metres (Inspector.tsx): every one is found by its name, and nothing else is.
import { expect, it } from 'vitest'
import { ALL_PREFABS } from '../src/lib/prefabRegistry'
import { isLength } from '../src/lib/prefabs'

const all = Object.entries(ALL_PREFABS).flatMap(([key, d]) => (d.params ?? []).filter((p) => p.kind === 'number').map((p) => ({ key, p })))
const find = (key: string, param: string) => isLength(all.find((x) => x.key === key && x.p.key === param)!.p)

it('lengths are told from counts, multiples and what is in metres already', () => {
  expect([find('shop', 'w'), find('shop', 'h'), find('road', 'width'), find('road', 'lamps'), find('boxingring', 'size'), find('carlift', 'lift'), find('gravelpile', 'd')]).not.toContain(false)
  expect([find('tree', 'size'), find('jersey', 'n'), find('pond', 'shape'), find('bleachers', 'rows'), find('palmtall', 'lean')]).not.toContain(true)
  for (const { key, p } of all) {
    if (p.label.includes('(m)')) expect(isLength(p), key + '.' + p.key).toBe(false)
    // One that a player would read as a length has to be one.
    if (['w', 'd', 'h', 'len'].includes(p.key) && !p.label.includes('(m)')) expect(isLength(p), `${key}.${p.key} “${p.label}”`).toBe(true)
  }
})
