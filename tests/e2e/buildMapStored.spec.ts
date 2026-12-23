// Every file of a map made in the worker (src/lib/buildMap.ts) is really on the disk when the map is handed over: the
// worker is stopped right after, and what it hadn't finished writing would be gone. Only a browser with its profile on
// disk shows it (Playwright's usual contexts keep the database in memory, where a write is done at once), so each test
// opens one of its own. Needs the dev server: it makes the maps with the site's own modules.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'

let dir: string, browser: BrowserContext, page: Page
test.beforeEach(async ({ baseURL }, info) => {
  const { channel, launchOptions } = info.project.use
  dir = mkdtempSync(join(tmpdir(), 'sr1-build-'))
  // (An installed browser has only the new headless mode.)
  browser = await chromium.launchPersistentContext(dir, { ...launchOptions, baseURL, ...(channel ? { channel, headless: false, args: ['--headless=new'] } : {}) })
  page = browser.pages()[0] ?? await browser.newPage()
})
test.afterEach(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) })

/** Makes one map after another in the worker; for each, the files it names and those that aren't stored, and the painted textures nothing remembers. */
const make = (jobs: { name: string; sample?: string; small?: boolean; wizard?: object; finished?: boolean; city?: object }[]) => page.evaluate(async (jobs) => {
  const lib = (f: string) => import(/* @vite-ignore */ '/src/lib/' + f)
  const [{ buildMap }, { wizardSample }, { citySample }, { finishSample }] = await Promise.all([lib('buildMap.ts'), lib('mapWizard.ts'), lib('cityGen.ts'), lib('finishMap.ts')])
  const real = Worker
  let workers = 0
  window.Worker = class extends real { constructor(url: string | URL, o?: WorkerOptions) { super(url, o); if (String(url).includes('buildMap.worker')) workers++ } }
  /** Asked on a connection of its own, as the next page would. */
  const keys = async (store: string) => {
    const d = await new Promise<IDBDatabase>((ok, no) => { const q = indexedDB.open('sr1-map-studio'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error) })
    const k = await new Promise<IDBValidKey[]>((ok, no) => { const q = d.transaction(store).objectStore(store).getAllKeys(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error) })
    d.close()
    return new Set(k.map(String))
  }
  /** Settings in one order, however they were written down. */
  const plain = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))
  const out = []
  for (const j of jobs) {
    const raw = j.wizard ? wizardSample(j.wizard) : j.city ? citySample(j.city) : j.sample
    const p = await buildMap({ sample: j.finished ? finishSample(raw).sample : raw, small: j.small })
    const files = Object.values(p.files) as { hash: string; name: string; recipe?: { kind: string; params?: unknown } }[]
    const blobs = await keys('blobs')
    const memos = new Set([...await keys('meta')].filter((m) => m.startsWith('texgen:')).map((m) => plain(JSON.parse(m.slice(7)))))
    out.push({
      name: j.name, files: files.length, ramps: files.some((f) => f.name === 'stair_ramps.obj'),
      lost: files.filter((f) => !blobs.has(f.hash)).map((f) => f.name),
      forgotten: files.filter((f) => f.recipe?.kind === 'generated' && !memos.has(plain(f.recipe.params as object))).map((f) => f.name),
    })
  }
  return { out, workers }
}, jobs)

const small = { setting: 'downtown', layout: 'blocks', players: 4, density: 'normal', seed: 5 }

test('keeps every file of the maps made in the worker', async () => {
  await page.goto('/samples/arena.webp')
  const jobs = [
    { name: 'wizard, finished', wizard: small, finished: true },
    { name: 'wizard, unfinished', wizard: small },
    { name: 'yards', wizard: { ...small, setting: 'suburbs', layout: 'compounds', seed: 7 }, finished: true },
    { name: 'docks', wizard: { ...small, setting: 'docks', layout: 'arena', seed: 7 }, finished: true },
    { name: 'cyber', wizard: { ...small, setting: 'cyber', seed: 9 }, finished: true },
    { name: 'Street', sample: 'street' },
    { name: 'Warehouse', sample: 'warehouse' },
    { name: 'Arena, small', sample: 'arena', small: true },
    { name: 'town', city: { size: 'town', seed: 3 } },
  ]
  const { out, workers } = await make(jobs)
  expect(workers, 'each made in a worker').toBe(jobs.length)
  for (const m of out) expect(m.files, m.name).toBeGreaterThan(5)
  expect(out.some((m) => m.ramps), 'some have stair ramps').toBe(true)
  expect(out.filter((m) => m.lost.length || m.forgotten.length).map(({ name, lost, forgotten }) => ({ name, lost, forgotten }))).toEqual([])
})

// The last file is the one at risk, and only the first time it is stored: a new browser each time.
for (const [n, job] of [{ name: 'wizard', wizard: small, finished: true }, { name: 'wizard, unfinished', wizard: small }, { name: 'Street', sample: 'street' }].entries()) {
  test(`keeps the last file of a browser's first map: ${job.name} (${n + 1})`, async () => {
    await page.goto('/samples/arena.webp')
    const { out: [m] } = await make([job])
    expect({ lost: m.lost, forgotten: m.forgotten }).toEqual({ lost: [], forgotten: [] })
  })
}
