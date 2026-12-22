// A map built for real comes out inside the texture memory, measured on the pictures it stored (lib/samples.ts
// buildFrom, lib/textureFit.ts), the way the editor's health check measures it.
import { expect, it, vi } from 'vitest'
import { fileVPath, type FileRef } from '../src/lib/project'
import type { GenParams } from '../src/lib/procedural'

// Files keep their content's text as the hash, so equal pictures are one file, as in the real store.
const sizes = new Map<string, number>()
vi.mock('../src/lib/db', async (orig) => ({ ...(await orig<typeof import('../src/lib/db')>()), db: { getMeta: async () => undefined, hasBlob: async () => false, setMeta: async () => {} } }))
vi.mock('../src/lib/files', async (orig) => ({
  ...(await orig<typeof import('../src/lib/files')>()),
  storeFile: async (data: Blob, name: string, origin: FileRef['origin'] = 'user') => {
    const text = await data.text()
    const { createHash } = await import('node:crypto')
    const hash = createHash('sha256').update(text).digest('hex')
    if (text.startsWith('{"kind"')) sizes.set(hash, JSON.parse(text).size)
    return { vpath: fileVPath(hash, name), ref: { hash, size: data.size, name, type: data.type, origin } }
  },
}))
vi.mock('../src/lib/texgen', () => ({ generatedPng: async (p: GenParams, name: string) => new File([JSON.stringify(p)], name, { type: 'image/png' }) }))
globalThis.fetch = (async (url: string) => new Response(new Blob([String(url)], { type: 'image/jpeg' }))) as typeof fetch

const { buildFrom, sampleFor } = await import('../src/lib/samples')
const { textureBudget } = await import('../src/lib/textureBudget')
const { FIT_PEG_MB, fitTextures } = await import('../src/lib/textureFit')
const { wizardSample } = await import('../src/lib/mapWizard')

const measured = (p: Awaited<ReturnType<typeof buildFrom>>) => textureBudget(p, async (h) => { const s = sizes.get(h) ?? 1024; return [s, s] })

it('a downtown wizard map', async () => {
  const s = wizardSample({ setting: 'downtown', layout: 'blocks', players: 10, density: 'normal', seed: 1 })
  expect(fitTextures(s.parts, 0, Infinity).mb).toBeGreaterThan(FIT_PEG_MB)
  const t = await measured(await buildFrom(s))
  expect(t.mb).toBeLessThanOrEqual(FIT_PEG_MB)
  // The plan counted what was really stored.
  expect(t.mb).toBeCloseTo(fitTextures(s.parts).mb, 0)
}, 60_000)

it('the heaviest catalogue map', async () => {
  const s = sampleFor('u_downtown')
  expect(fitTextures(s.parts, 0, Infinity).mb).toBeGreaterThan(28)
  const t = await measured(await buildFrom(s))
  expect(t.mb).toBeLessThanOrEqual(FIT_PEG_MB)
}, 60_000)
