// Pictures packed the way the Xbox 360 game keeps them: blocks of 4 x 4 pixels, their 16-bit words high byte first.
// DXT1 for textures without see-through parts, DXT3 (four bits of alpha a pixel) for the sheets of map icons. The
// blocks come out in reading order; game-mod/marker.lua puts them where the game's memory layout has them.

type Rgb = [number, number, number]
const to565 = ([r, g, b]: Rgb) => (Math.round((r / 255) * 31) << 11) | (Math.round((g / 255) * 63) << 5) | Math.round((b / 255) * 31)
const from565 = (v: number): Rgb => [(((v >> 11) & 31) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31]
const mix = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
const apart = (a: Rgb, b: Rgb) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/** The two end colours and each pixel's place between them, for the pixels of a block that can be seen. */
function colours(px: Rgb[], seen: boolean[]): number[] {
  const some = px.filter((_, i) => seen[i])
  let a: Rgb = some[0] ?? [0, 0, 0], b: Rgb = a, far = 0
  for (const p of some) for (const q of some) { const d = apart(p, q); if (d > far) { far = d; a = p; b = q } }
  let best = { error: Infinity, c0: 0, c1: 0, index: 0 }
  for (let round = 0; round < 3; round++) {
    let c0 = to565(a), c1 = to565(b)
    if (c0 < c1) [c0, c1] = [c1, c0]
    const p0 = from565(c0), p1 = from565(c1)
    // The first above the second means four colours; equal ones leave only the first to use.
    const pal = c0 === c1 ? [p0] : [p0, p1, mix(p0, p1, 1 / 3), mix(p0, p1, 2 / 3)]
    let error = 0, index = 0
    const near = px.map((p, i) => {
      let k = 0
      for (let j = 1; j < pal.length; j++) if (apart(p, pal[j]) < apart(p, pal[k])) k = j
      if (seen[i]) error += apart(p, pal[k])
      index |= k << (2 * i)
      return k
    })
    if (error < best.error) best = { error, c0, c1, index }
    if (c0 === c1 || !error) break
    // Better ends for the same places: least squares over the pixels.
    const at = [0, 1, 1 / 3, 2 / 3]
    let aa = 0, ab = 0, bb = 0
    const ax: Rgb = [0, 0, 0], bx: Rgb = [0, 0, 0]
    px.forEach((p, i) => {
      if (!seen[i]) return
      const t = at[near[i]], s = 1 - t
      aa += s * s; ab += s * t; bb += t * t
      for (let c = 0; c < 3; c++) { ax[c] += s * p[c]; bx[c] += t * p[c] }
    })
    const det = aa * bb - ab * ab
    if (Math.abs(det) < 1e-6) break
    const fit = (u: number, v: number) => Math.min(255, Math.max(0, (u - v) / det))
    a = [0, 1, 2].map((c) => fit(bb * ax[c], ab * bx[c])) as Rgb
    b = [0, 1, 2].map((c) => fit(aa * bx[c], ab * ax[c])) as Rgb
  }
  const { c0, c1, index } = best
  return [c0 & 255, c0 >> 8, c1 & 255, c1 >> 8, index & 255, (index >>> 8) & 255, (index >>> 16) & 255, index >>> 24]
}

/** An RGBA picture (sides a multiple of 4, or under 4 for the smallest copies) as blocks. */
export function encodeDxt(rgba: Uint8Array, w: number, h: number, kind: 1 | 3): Uint8Array {
  const out: number[] = []
  for (let by = 0; by < h; by += 4) for (let bx = 0; bx < w; bx += 4) {
    const px: Rgb[] = [], alpha: number[] = []
    for (let i = 0; i < 16; i++) {
      const o = 4 * (Math.min(h - 1, by + (i >> 2)) * w + Math.min(w - 1, bx + (i & 3)))
      px.push([rgba[o], rgba[o + 1], rgba[o + 2]]); alpha.push(rgba[o + 3])
    }
    if (kind === 3) for (let i = 0; i < 16; i += 2) out.push(Math.round(alpha[i] / 17) | (Math.round(alpha[i + 1] / 17) << 4))
    out.push(...colours(px, alpha.map((a) => kind === 1 || a > 8)))
  }
  for (let i = 0; i < out.length; i += 2) [out[i], out[i + 1]] = [out[i + 1], out[i]]
  return Uint8Array.from(out)
}

/** The picture at another size, each pixel the average of what it covers; see-through pixels don't colour their neighbours. */
export function resize(rgba: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  const out = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = (x * w) / W, x1 = ((x + 1) * w) / W, y0 = (y * h) / H, y1 = ((y + 1) * h) / H
    let r = 0, g = 0, b = 0, a = 0, all = 0
    for (let j = Math.floor(y0); j < Math.min(h, Math.ceil(y1)); j++) for (let i = Math.floor(x0); i < Math.min(w, Math.ceil(x1)); i++) {
      const area = (Math.min(x1, i + 1) - Math.max(x0, i)) * (Math.min(y1, j + 1) - Math.max(y0, j)), o = 4 * (j * w + i), k = area * rgba[o + 3]
      r += rgba[o] * k; g += rgba[o + 1] * k; b += rgba[o + 2] * k; a += k; all += area
    }
    const o = 4 * (y * W + x)
    if (a > 0) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); out[o + 3] = Math.round(a / all) }
  }
  return out
}

/** A picture with its smaller copies down to 4 pixels, one after the other: what the game keeps for a texture. */
export function encodeChain(rgba: Uint8Array, side: number): Uint8Array {
  const parts: Uint8Array[] = []
  for (let s = side; s >= 4; s /= 2) parts.push(encodeDxt(s === side ? rgba : resize(rgba, side, side, s, s), s, s, 1))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
