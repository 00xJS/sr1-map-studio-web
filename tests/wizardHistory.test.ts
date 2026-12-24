// @vitest-environment jsdom
// The wizard's memory (lib/wizardHistory.ts): stepping back through the maps shown, and keeping the ones you like.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MOST_KEPT, MOST_SHOWN, emptyHistory, gateFor, isKept, keep, letGo, readKept, remember, step, writeKept, type History, type Shown } from '../src/lib/wizardHistory'
import { gateScore, scoreGate } from '../src/lib/wizardGate'
import type { WizardOptions } from '../src/lib/mapWizard'

const o = (seed: number, more: Partial<WizardOptions> = {}): WizardOptions => ({ setting: 'downtown', layout: 'blocks', players: 10, density: 'normal', seed, ...more })
const map = (seed: number, health?: number, pieces = 'site'): Shown => ({ o: o(seed), pieces, health })
const seeds = (h: History) => h.list.map((s) => s.o.seed)

describe('stepping through the maps shown', () => {
  it('goes back and forward, and rerolling after going back loses nothing', () => {
    let h = [map(1, 81), map(2, 90), map(3, 85)].reduce(remember, emptyHistory)
    expect(step(h, 1)).toBeNull()
    const back = step(h, -1)!
    expect(back.to.o.seed).toBe(2)
    h = step(back.history, -1)!.history
    expect(step(h, -1)).toBeNull()
    // On the first of them, then a reroll: the others stay.
    h = remember(h, map(4, 88))
    expect(seeds(h)).toEqual([1, 2, 3, 4])
    expect(h.at).toBe(3)
  })

  it('fills in a map\'s score in place, and never lists a map twice', () => {
    let h = remember(remember(emptyHistory, map(1)), map(2, 90))
    h = step(h, -1)!.history
    h = remember(h, map(1, 77))
    expect(h).toEqual({ list: [map(1, 77), map(2, 90)], at: 0 })
    expect(remember(h, map(1))).toBe(h)
    // One gone to from the kept list moves to the end.
    expect(seeds(remember(step(h, 1)!.history, map(1, 77)))).toEqual([2, 1])
    for (let i = 10; i < 80; i++) h = remember(h, map(i))
    expect(h.list).toHaveLength(MOST_SHOWN)
    expect(h.at).toBe(MOST_SHOWN - 1)
  })

  it('shows the very map asked for: a low score doesn\'t send it looking for another seed', () => {
    const g = gateFor(map(5, 61), 'site')
    expect(gateScore(g, g.key, 5)).toBe(61)
    expect(scoreGate(g, g.key, 5, 61).next).toBeNull()
    // The player's library changed since: scored afresh, but still that map.
    const again = gateFor(map(5, 61, '1:0:0'), '1:1:0')
    expect(gateScore(again, again.key, 5)).toBeUndefined()
    expect(scoreGate(again, again.key, 5, 40).next).toBeNull()
  })
})

describe('kept maps', () => {
  beforeEach(() => localStorage.clear())

  it('stay in this browser until let go of', () => {
    writeKept(keep(keep([], { ...map(1, 91), name: 'Harbor Nights', pic: 'data:image/webp;base64,AA' }), { ...map(2, 84, '3:2:1'), name: 'Real one' }))
    const list = readKept()
    expect(list.map((k) => [k.name, k.pieces, k.health])).toEqual([['Real one', 'game', 84], ['Harbor Nights', 'site', 91]])
    // The same choices from other pieces, or another seed, are other maps.
    expect(isKept(list, map(1))).toBe(true)
    expect(isKept(list, map(1, undefined, '9:9:9'))).toBe(false)
    expect(isKept(list, map(2, undefined, '9:9:9'))).toBe(true)
    expect(letGo(list, map(2, undefined, '5:0:0')).map((k) => k.name)).toEqual(['Harbor Nights'])
  })

  it('keeps the newest, survives a broken list, and full storage costs the pictures first', () => {
    let list = readKept()
    for (let i = 0; i < 40; i++) list = keep(list, { ...map(i), name: 'm' + i })
    expect(list).toHaveLength(MOST_KEPT)
    expect(list[0].name).toBe('m39')
    localStorage.setItem('sr1-wizard-kept', '[null, {"name": 3}, {"name":"ok","pieces":"site","o":{"setting":"docks","layout":"maze","players":8,"seed":4,"density":"normal"}}]')
    expect(readKept().map((k) => k.name)).toEqual(['ok'])
    localStorage.setItem('sr1-wizard-kept', '{')
    expect(readKept()).toEqual([])
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('full') })
    writeKept([{ ...map(1), name: 'a', pic: 'data:x' }])
    set.mockRestore()
    expect(readKept()).toEqual([{ ...JSON.parse(JSON.stringify(map(1))), name: 'a' }])
  })
})
