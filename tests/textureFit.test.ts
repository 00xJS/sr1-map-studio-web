// Maps the site builds stay inside the game's texture memory (src/lib/textureFit.ts).
import { describe, expect, it } from 'vitest'
import { FIT_PEG_MB, READABLE, SMALLEST, fitTextures, fullSize } from '../src/lib/textureFit'
import { TEMPLATE_PEG_BYTES, pictureBytes } from '../src/lib/textureBudget'
import { LAYOUTS, SETTINGS, wizardSample, type WizardLayout, type WizardSetting } from '../src/lib/mapWizard'
import { box, type Part, type Tex } from '../src/lib/sampleKit'

const paint = (seed: number, more: object = {}): Tex => ({ gen: 'paint', tweak: { seed }, ...more })
/** n boxes, each in its own paint, one repeat per `tile` units. */
const boxes = (n: number, tile: number, from = 0): Part[] =>
  Array.from({ length: n }, (_, i) => box('Box', [4, 4, 4], [i * 5, 0, 0], paint(from + i), paint(from + i), 0, tile))

describe('fitting a map into the texture memory', () => {
  it('leaves a map that fits alone', () => {
    const parts = boxes(20, 4)
    const f = fitTextures(parts)
    expect(f.smaller).toBe(0)
    expect(f.mb).toBeCloseTo((TEMPLATE_PEG_BYTES + 20 * pictureBytes(512, 512, false)) / 1e6, 1)
    for (const p of parts) expect(f.sizeOf(p.top)).toBe(fullSize('paint'))
  })

  it('paints the sharpest pictures smaller first, and stops once the map fits', () => {
    const fine = boxes(40, 1), wide = boxes(40, 12, 1000)
    const f = fitTextures([...fine, ...wide])
    expect(f.mb).toBeLessThanOrEqual(FIT_PEG_MB)
    expect(f.mb).toBeGreaterThan(FIT_PEG_MB - 0.2)
    expect(f.smaller).toBeGreaterThan(0)
    for (const p of wide) expect(f.sizeOf(p.top)).toBe(512)
    // Where a picture is also used wide, it is judged there.
    const shared = fitTextures([...fine, ...wide, box('Wall', [40, 8, 1], [0, 0, 9], paint(0), paint(0), 0, 12)])
    expect(shared.sizeOf(paint(0))).toBe(512)
  })

  it('counts what the map\'s other pictures take, and never goes under the smallest size', () => {
    const parts = boxes(20, 4)
    expect(fitTextures(parts, 11e6).smaller).toBeGreaterThan(0)
    const full = fitTextures(parts, 40e6)
    expect(full.mb).toBeGreaterThan(FIT_PEG_MB)
    for (const p of parts) expect(full.sizeOf(p.top)).toBe(SMALLEST)
    const sign: Tex = { gen: 'sign' }
    expect(fitTextures([box('Sign', [1, 1, 1], [0, 0, 0], sign)], 40e6).sizeOf(sign)).toBe(READABLE)
  })

  it('counts a picture again for each surface type, as the exporter stores it', () => {
    const one = fitTextures([box('A', [1, 1, 1], [0, 0, 0], paint(1, { surface: 3 }), paint(1, { surface: 3 }))])
    const two = fitTextures([box('A', [1, 1, 1], [0, 0, 0], paint(1, { surface: 3 }), paint(1, { surface: 4 }))])
    expect(two.mb).toBeGreaterThan(one.mb)
  })

  // Downtown and run-down maps are the ones that came out too big (up to 33 MB).
  it.each(['downtown', 'rundown', 'industrial'] satisfies WizardSetting[])('%s wizard maps fit', (setting) => {
    expect(SETTINGS[setting]).toBeTruthy()
    let shrunk = 0
    for (const layout of ['blocks', 'neighbourhood', 'crossroads'] satisfies WizardLayout[]) {
      expect(LAYOUTS[layout]).toBeTruthy()
      const s = wizardSample({ setting, layout, players: 10, density: 'normal', seed: 1 })
      const f = fitTextures(s.parts)
      expect(f.mb, layout).toBeLessThanOrEqual(FIT_PEG_MB)
      shrunk += f.smaller
      // Shop fronts and house fronts keep their detail: plainer pictures give way first.
      for (const p of s.parts) for (const t of [p.top, p.side]) if ('gen' in t && (t.gen === 'storefront' || t.gen === 'facade')) expect(f.sizeOf(t), t.gen).toBe(1024)
    }
    if (setting === 'downtown') expect(shrunk).toBeGreaterThan(0)
  }, 60_000)
})
