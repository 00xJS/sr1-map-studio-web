// One score everywhere: a map scores the same in the wizard, before it exists, as in the editor's Check tab once it is
// built and open, because both read the very same solids and markers (lib/finishMap.ts, analysis/builtInput.ts). Maps
// are built for real here, with the browser's file store stood in for.
import { describe, expect, it, vi } from 'vitest'

const { blobs } = vi.hoisted(() => ({ blobs: new Map<string, Blob>() }))
vi.mock('../src/lib/db', async (orig) => ({
  ...(await orig<typeof import('../src/lib/db')>()),
  db: { getMeta: async () => undefined, setMeta: async () => {}, hasBlob: async (h: string) => blobs.has(h), putBlob: async (h: string, b: Blob) => { blobs.set(h, b) }, getBlob: async (h: string) => blobs.get(h) },
}))
vi.mock('../src/lib/texgen', () => ({ generatedPng: async (p: unknown, name: string) => new File([JSON.stringify(p)], name, { type: 'image/png' }) }))
globalThis.fetch = (async (url: string) => new Response(String(url))) as typeof fetch

const { wizardSample } = await import('../src/lib/mapWizard')
const { buildFrom, sampleFor } = await import('../src/lib/samples')
const { analyzeMap } = await import('../src/lib/analysis')
const { finishSample, rampsFor } = await import('../src/lib/finishMap')
const { solidTriangles } = await import('../src/lib/finishProject')
const { buildProject } = await import('../src/lib/buildMapJob')
const { RAMPS_NAME, isRamps, rampModels } = await import('../src/lib/rampModel')
const { recipeProblem } = await import('../src/lib/recipes')
const { grade, moreFindings, scoreWords, spawnCounts, spawnTone, spawnWords, withTextures } = await import('../src/lib/healthWords')
type WizardOptions = import('../src/lib/mapWizard').WizardOptions
type StairRun = import('../src/lib/stairRamps').StairRun

const o = (setting: WizardOptions['setting'], layout: WizardOptions['layout'], seed = 7): WizardOptions => ({ setting, layout, players: 8, density: 'normal', seed })
// Hills, which the wizard's check used to see as flat; stairs too tall to run up; see-through nets; water; pieces nudged apart.
const MAPS: [string, WizardOptions][] = [
  ['a neighbourhood with hills', o('downtown', 'neighbourhood')],
  ['yards with steep stairs', o('suburbs', 'compounds')],
  ['a paintball field', o('paintball', 'heights')],
  ['the docks', o('docks', 'arena')],
  ['the cyber grid', o('cyber', 'blocks')],
]

describe('the wizard and the editor', () => {
  for (const [what, options] of MAPS) {
    it(`check the same map: ${what}`, async () => {
      const plain = wizardSample(options)
      const { sample, input } = finishSample(plain)
      // Finishing adds ramps and moves markers; the map itself is the seed's own.
      expect(sample.parts).toBe(plain.parts)
      const project = await buildFrom(sample)
      const open = await solidTriangles(project)
      expect(open.tris).toEqual(input.tris)
      expect(open.flags).toEqual(input.flags)
      expect(open.markers.map(({ uid: _, ...m }) => m)).toEqual(input.markers.map(({ uid: _, ...m }) => m))
      expect(open.ledges).toEqual(input.ledges)
      // Every tall staircase has its ramp already.
      const ramps = project.scene_items.filter(isRamps)
      expect(ramps.length).toBe(sample.ramps.length ? 1 : 0)
      expect(sample.ramps.length).toBe(rampsFor(await solidTriangles(project, (it) => !isRamps(it))).length)
    }, 60_000)
  }

  it('say the same number and the same words', async () => {
    const opts = { rayBudget: 200_000, trips: 40 }
    const { sample, input } = finishSample(wizardSample(o('suburbs', 'compounds')))
    expect(sample.ramps.length).toBeGreaterThan(0)
    const wizard = analyzeMap(input, opts), editor = analyzeMap(await solidTriangles(await buildFrom(sample)), opts)
    expect([editor.score, editor.findings, spawnCounts(editor)]).toEqual([wizard.score, wizard.findings, spawnCounts(wizard)])
  }, 60_000)

  it('a map finished after it is built comes out as one the wizard finished', async () => {
    const plain = wizardSample(o('suburbs', 'compounds'))
    const { sample } = finishSample(plain)
    const [late, early] = [await buildProject({ sample: plain }), await buildProject({ sample })]
    const look = (p: typeof late) => p.markers.map(({ type, position, yaw, weapon, label }) => ({ type, position: position.map((v) => +v.toFixed(3)), yaw, weapon, label }))
    expect(look(late)).toEqual(look(early))
    const ramps = (p: typeof late) => p.scene_items.filter(isRamps).map((it) => [it.position, p.files[it.path].hash])
    expect(ramps(late)).toEqual(ramps(early))
  }, 60_000)

  it('catalogue maps come with their ramps too', async () => {
    const steep = finishSample(sampleFor('u_ruins')).sample.ramps.length
    const p = await buildProject({ sample: 'u_ruins' })
    expect(p.scene_items.filter((it) => it.name === RAMPS_NAME).length).toBe(steep ? 1 : 0)
  }, 60_000)
})

describe('stair ramps as objects', () => {
  it('splits a city\'s ramps so each object can still be shared', () => {
    const run = (i: number): StairRun => ({ up: [0, -1], steps: 1, rise: 1, tread: 0, from: [i, 0, 0], to: [i, 1, -2], width: 3, slopeDeg: 26 })
    const models = rampModels(Array.from({ length: 900 }, (_, i) => run(i)))
    expect(models.map((m) => m.pieces.length)).toEqual([400, 400, 100])
    for (const m of models) expect(recipeProblem({ kind: 'compound', pieces: m.pieces })).toBeNull()
    expect(rampModels([])).toEqual([])
  })
})

describe('the score in words', () => {
  const report = (...risks: ('ok' | 'watch' | 'campable')[]) => ({ spawns: risks.map((risk) => ({ risk })) }) as never
  it('counts every spawn, so "none easy to camp" can\'t hide the ones that need cover', () => {
    const n = spawnCounts(report(...Array(10).fill('ok'), ...Array(22).fill('watch')))
    expect(spawnWords(n)).toBe('32 spawns: 10 safe, 22 need cover, none easy to camp.')
    expect(spawnTone(n)).toBe('warn')
    expect(spawnTone(spawnCounts(report('ok', 'campable')))).toBe('bad')
    expect(spawnTone(spawnCounts(report('ok')))).toBe('ok')
    expect(spawnTone(spawnCounts(report()))).toBe('bad')
    expect(spawnWords(spawnCounts(report('watch')))).toBe('1 spawn: none safe, 1 needs cover, none easy to camp.')
    expect(spawnWords(spawnCounts(report()))).toBe('No spawns yet.')
  })
  it('grades it, and leaves out findings that only count the spawns again', () => {
    expect(scoreWords(86)).toBe('Grade B · 86/100')
    expect([95, 80, 79, 55, 54].map(grade)).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(moreFindings(['No spawn is easy to camp; 21 could use a bit more cover.', 'Spawn 14 faces a wall.'])).toEqual(['Spawn 14 faces a wall.'])
  })
  it('puts textures that won\'t fit first, and caps the score', () => {
    const r = { score: 90, findings: ['Fine.'] }
    expect(withTextures(r, { pictures: 9, mb: 20, over: false })).toBe(r)
    const over = withTextures(r, { pictures: 9, mb: 40, over: true })
    expect(over.score).toBe(20)
    expect(over.findings[0]).toMatch(/^Textures come to about 40 MB \(9 different pictures\)/)
  })
})
