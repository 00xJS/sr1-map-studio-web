// The AI app tools (src/mcp/tools.ts) as an AI is told about them: the choices they list are the app's own, every
// edit the editor knows is explained, and the list the launcher answers from is complete.
import { describe, expect, it } from 'vitest'
import { CITY_KEYS, DENSITY_KEYS, INSTRUCTIONS, LAYOUT_KEYS, SETTING_KEYS, TOOLS } from '../src/mcp/tools'
import { DENSITY, LAYOUTS, SETTINGS } from '../src/lib/mapWizard'
import { CITY_SIZES } from '../src/lib/cityGen'
import { KNOWN_EDITS, systemPrompt } from '../src/lib/aiChat'
import { overlaps } from '../src/mcp/run'
import { aiAppManifest } from '../scripts/build-portable.mjs'

describe('the AI app tools', () => {
  it('list the generator\'s own choices', () => {
    expect(SETTING_KEYS).toEqual(Object.keys(SETTINGS))
    expect(LAYOUT_KEYS).toEqual(Object.keys(LAYOUTS))
    expect(DENSITY_KEYS).toEqual(Object.keys(DENSITY))
    expect(CITY_KEYS).toEqual(Object.keys(CITY_SIZES))
  })
  it('explain every edit but the new map one, which has its own tool', () => {
    const doc = TOOLS.find((t) => t.name === 'edit_map')!.description
    for (const e of KNOWN_EDITS) (e === 'generate_map' ? expect(doc, e).not : expect(doc, e)).toContain(`{"do":"${e}"`)
  })
  it('say that changing the map can take things out of it', () => {
    expect(TOOLS.filter((t) => t.annotations.destructiveHint).map((t) => t.name)).toEqual(['edit_map'])
  })
  it('leave the chat\'s prompt as it was', () => {
    const p = systemPrompt('the map')
    expect(p).toContain('{"do":"generate_map"')
    expect(p).not.toContain('add_assembly')
  })
  it('only name tools that exist in the instructions', () => {
    const names = TOOLS.map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
    for (const w of INSTRUCTIONS.match(/\b[a-z]+_[a-z_]+\b/g)!) expect(names).toContain(w)
  })
  it('are what the build writes for the launcher', async () => {
    const m = JSON.parse(await aiAppManifest('2.0.5'))
    expect(m.serverInfo).toEqual({ name: 'sr1-map-studio', title: 'SR1 Map Studio', version: '2.0.5' })
    expect(m.tools).toEqual(JSON.parse(JSON.stringify(TOOLS)))
  }, 30_000)
})

describe('what the AI is told after an edit', () => {
  type B = [[number, number, number], [number, number, number]]
  const at = (x: number, y: number, w: number, h: number): B => [[x, y, 0], [x + w, y + h, w]]
  it('says when a new object stands in another, not when it stands on or beside one', () => {
    const items = [{ name: 'Ground' }, { name: 'Spool' }, { name: 'Crate' }, { name: 'Lamp', group: 'g' }, { name: 'Base', group: 'g' }]
    const boxes: B[] = [at(-50, 0, 100, 1), at(0, 1, 4, 4), at(1, 1, 4, 4), at(20, 1, 2, 8), at(20, 1, 2, 2)]
    const box = (i: number) => boxes[i]
    expect(overlaps([2, 3, 4], items, box)).toEqual(['2 Crate is inside 1 Spool'])
    boxes[2] = at(0, 5, 4, 4) // on top of it
    expect(overlaps([2], items, box)).toEqual([])
    boxes[2] = at(4.1, 1, 4, 4) // beside it
    expect(overlaps([2], items, box)).toEqual([])
  })
})

describe('a new map', () => {
  it('says how it scored, and to try another seed when it is weak', async () => {
    const { scoreNote } = await import('../src/mcp/run')
    expect(scoreNote()).toBe('')
    expect(scoreNote(91)).toBe(' Its health score is 91 of 100.')
    expect(scoreNote(69)).toContain('another seed')
  })
})
