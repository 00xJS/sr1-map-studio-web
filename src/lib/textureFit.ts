// Keeping a map built by the site (the wizard, the catalogue, Describe it) inside the texture memory the game has for
// it. Its pictures are added up as the exporter will store them (textureBudget.ts), and while they come to more than
// FIT_PEG_MB, a generated picture is painted at half the size: always the one that stays sharpest where the map shows
// it (most pixels per unit of wall, for the detail it has), so paint on a small crate gives way before a shop front. The
// starter library's pictures and the player's own keep their size: they are files, not recipes. Pure.
import { KINDS, defaultParams, type GenParams } from './procedural'
import type { Part, Tex } from './sampleKit'
import { TEMPLATE_PEG_BYTES, pictureBytes } from './textureBudget'

/** What a built map's texture file is kept to, MB: under the biggest map known to load (25.3), with room for a few more pictures. */
export const FIT_PEG_MB = 24
/** No generated picture is painted smaller than this, nor one with something to read on it smaller than READABLE. */
export const SMALLEST = 128, READABLE = 256
const TEXT = new Set(['sign', 'lettering', 'storefront', 'poster', 'banner', 'graffiti', 'picture', 'screen', 'scoreboard'])
const smallest = (kind: string) => (TEXT.has(kind) ? READABLE : SMALLEST)

/** Generated texture size: full detail where it shows (windows, shop fronts, doors), half elsewhere to keep maps light. */
const DETAILED = new Set(['facade', 'storefront', 'garage_door', 'lettering'])
export const fullSize = (kind: string) => (DETAILED.has(kind) ? 1024 : 512)

type Generated = Extract<Tex, { gen: unknown }>
const isGenerated = (t: Tex): t is Generated => 'gen' in t

/** A generated texture's settings at a size. */
export const paramsOf = (t: Generated, size: number): GenParams => ({ ...defaultParams(t.gen, size), ...t.tweak, size })

/** One stored picture: textures that come to the same picture, read the same way, on the same surface are stored once. */
function pictureKey(t: Tex): string {
  if (isGenerated(t)) return JSON.stringify([paramsOf(t, 0), !!t.alpha, t.surface ?? KINDS[t.gen].surface])
  if ('lib' in t) return JSON.stringify(['lib', t.lib, t.surface])
  if ('file' in t) return JSON.stringify(['file', t.file, !!t.alpha, t.surface ?? 0])
  return JSON.stringify(['game', t.game, t.tex])
}

export interface TextureFit {
  /** The size to paint a generated texture at. */
  sizeOf: (t: Tex) => number
  /** The map's texture file as it will come out, MB (with `used`). */
  mb: number
  /** Different pictures its parts bring. */
  pictures: number
  /** Pictures painted smaller than usual. */
  smaller: number
}

/**
 * Sizes for the pictures of `parts` so the map's texture file stays within `limit` MB. `used`: bytes its other
 * pictures take (models from the player's game). A map that fits already keeps every picture at its usual size.
 */
export function fitTextures(parts: readonly Part[], used = 0, limit = FIT_PEG_MB): TextureFit {
  /** `detail`: how much finer its drawing is than a plain surface's; `least`: the smallest it may be painted. */
  interface Pic { size: number; repeat: number; alpha: boolean; generated: boolean; detail: number; least: number }
  const pics = new Map<string, Pic>()
  const see = (t: Tex, repeat: number) => {
    const k = pictureKey(t), had = pics.get(k)
    // Judged where it is stretched the most.
    if (had) { had.repeat = Math.max(had.repeat, repeat); return }
    const alpha = 'alpha' in t && !!t.alpha
    pics.set(k, isGenerated(t)
      ? { size: fullSize(t.gen), repeat, alpha, generated: true, detail: fullSize(t.gen) / 512, least: smallest(t.gen) }
      : { size: 1024, repeat, alpha, generated: false, detail: 1, least: 1024 })
  }
  for (const p of parts) {
    // Units one copy of the picture covers: the whole face when it is stretched over it, else its tile.
    const repeat = p.fit ? Math.max(...p.size) : Math.max(0.05, p.tile ?? 4)
    for (const t of [p.top, p.side, ...(p.kind === 'terrain' ? [p.rock ?? p.side] : [])]) see(t, repeat)
  }
  let bytes = TEMPLATE_PEG_BYTES + used
  for (const p of pics.values()) bytes += pictureBytes(p.size, p.size, p.alpha)
  const left = [...pics.values()].filter((p) => p.generated)
  const shrunk = new Set<Pic>()
  const sharp = (p: Pic) => p.size / p.repeat / p.detail
  while (bytes > limit * 1e6) {
    let best: Pic | null = null
    for (const p of left) if (p.size > p.least && (!best || sharp(p) > sharp(best))) best = p
    if (!best) break
    bytes -= pictureBytes(best.size, best.size, best.alpha) - pictureBytes(best.size / 2, best.size / 2, best.alpha)
    best.size /= 2
    shrunk.add(best)
  }
  return { sizeOf: (t) => pics.get(pictureKey(t))?.size ?? (isGenerated(t) ? fullSize(t.gen) : 1024), mb: +(bytes / 1e6).toFixed(1), pictures: pics.size, smaller: shrunk.size }
}
