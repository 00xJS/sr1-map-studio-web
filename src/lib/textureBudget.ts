// How big a map's texture file (its PEG) will come out, before it is exported. The game reads a level's textures into
// its chunk's fixed memory pool; a map whose textures don't fit loads none of them, and players spawn into a black,
// empty map they can still stand on (a 136 MB cut of the city did). The biggest map known to load has about 25 MB.
// Each picture counts once however many materials use it, and once more for each other surface type it is used on (its
// name carries the surface, so the exporter stores it again: py/shared_textures.py), sized as
// the exporter sizes it: each side to a power of two (at most 1024), DXT1 (half a byte a pixel) or DXT5 with alpha
// (a byte), and its smaller copies in the Xbox 360's padded layout (py/peg_mips.py layout, the same sums).
import type { Project, SceneItem } from './project'

/** The template's own textures every exported map starts with (sky, clouds, minimap), bytes. */
export const TEMPLATE_PEG_BYTES = 10_358_784
/** Above this (MB) the map may not load in game. */
export const SAFE_PEG_MB = 28

const pow2 = (n: number) => Math.min(1024, 1 << Math.max(2, Math.ceil(Math.log2(Math.max(4, n)))))

/** 4×4 pixel blocks along a side, padded to the 32 the console stores them in. */
const blocks = (n: number) => Math.max(32, (Math.max(1, Math.ceil(n / 4)) + 31) & ~31)

/** Bytes one picture takes in the PEG: peg_mips.layout's total, checked against real exports. */
export function pictureBytes(width: number, height: number, alpha: boolean): number {
  const w = pow2(width), h = pow2(height), pitch = alpha ? 16 : 8
  const surface = (level: number) => blocks(w >> level) * blocks(h >> level) * pitch
  // Levels down to 4 pixels; from `tail` on (the shorter side 16 or less) they share one surface.
  const levels = Math.max(1, Math.log2(Math.max(w, h)) - 1), tail = Math.max(0, Math.log2(Math.min(w, h)) - 4)
  let bytes = surface(0)
  if (tail < 1 || levels < 2) return bytes
  for (let l = 1; l < Math.min(tail, levels); l++) bytes += surface(l)
  if (levels > tail) bytes += surface(tail)
  return bytes + (alpha ? 0x2000 : 0)
}

export interface TextureBudget {
  /** Pictures stored (each once per surface type), and the materials using them. */
  pictures: number
  materials: number
  mb: number
  over: boolean
}

type SizeOf = (hash: string) => Promise<[number, number] | null>

/** Bytes the objects' pictures take in the PEG, each stored once (textureBudget without the template's own). */
export async function itemPictures(items: readonly SceneItem[], files: Project['files'], size: SizeOf): Promise<{ bytes: number; pictures: number; materials: number }> {
  const pictures = new Map<string, { hash: string; alpha: boolean }>()
  let materials = 0
  for (const it of items) for (const [mat, path] of Object.entries(it.textures ?? {})) {
    const ref = files[path]
    if (!ref) continue
    materials++
    const alpha = !!it.alpha?.[mat]
    pictures.set([ref.hash, alpha, it.surface_ids?.[mat] ?? 0].join(':'), { hash: ref.hash, alpha })
  }
  let bytes = 0
  await Promise.all([...pictures.values()].map(async ({ hash, alpha }) => {
    const wh = await size(hash).catch(() => null)
    bytes += pictureBytes(wh?.[0] ?? 512, wh?.[1] ?? 512, alpha)
  }))
  return { bytes, pictures: pictures.size, materials }
}

/**
 * The map's textures as the exporter will store them. `size` gives a stored picture's width and height (by file
 * hash); pictures it can't read count as 512 × 512.
 */
export async function textureBudget(project: Project, size: SizeOf): Promise<TextureBudget> {
  const { bytes, pictures, materials } = await itemPictures(project.scene_items, project.files, size)
  const mb = (TEMPLATE_PEG_BYTES + bytes) / 1e6
  return { pictures, materials, mb: +mb.toFixed(1), over: mb > SAFE_PEG_MB }
}
