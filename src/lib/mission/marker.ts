// A mission marker in the player's own colour, with their own logo: what is kept in the mission, and the pictures the
// mod puts into the game. Only the player's own colour and picture leave Map Studio: the emblem, the sign and the
// column of light are copied from their own game files, on their own PC, by game-mod/marker.lua.
import { unzlibSync, zlibSync } from 'fflate'
import { encodeChain, encodeDxt, resize } from './dxt'

export interface OwnMarker {
  /** "#rrggbb": the column of light, and the emblem or what shows behind the logo. */
  color: string
  /** The logo: LOGO x LOGO pixels RGBA, packed (packLogo). Without one the gang's emblem turns there in the colour. */
  logo?: string
}

/** Side of a logo, and of the sign's picture in the game (pixels). */
export const LOGO = 128
/** Side of the free icon on the game's map sheet, and of what is drawn on it: as big as the other start icons. */
export const ICON = 48
const DRAWN = 40
/** Letters a packed logo may have: well over any real one. */
const LONGEST = 120000

const toText = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s) }
const fromText = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export const packLogo = (rgba: Uint8Array): string => toText(zlibSync(rgba, { level: 9 }))
/** The logo's pixels, or null when the text isn't one (from a file someone sent). */
export function unpackLogo(text: string): Uint8Array | null {
  if (text.length > LONGEST || !/^[A-Za-z0-9+/]+=*$/.test(text)) return null
  try {
    // One byte more than there should be: a longer one shows, and nothing grows past it.
    const out = unzlibSync(fromText(text), { out: new Uint8Array(LOGO * LOGO * 4 + 1) })
    return out.length === LOGO * LOGO * 4 ? out : null
  } catch { return null }
}

export const rgbOf = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [number, number, number]

/** Reads a marker from a saved or shared mission; undefined when there is none. */
export function readMarker(v: any): OwnMarker | undefined {
  if (!v || typeof v !== 'object' || typeof v.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(v.color)) return undefined
  return { color: v.color.toLowerCase(), ...(typeof v.logo === 'string' && unpackLogo(v.logo) ? { logo: v.logo } : {}) }
}

/** A picture fitted into the middle of a square without stretching it. */
export function fit(rgba: Uint8Array, w: number, h: number, side: number, drawn = side): Uint8Array {
  const k = drawn / Math.max(w, h), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k)), small = W === w && H === h ? rgba : resize(rgba, w, h, W, H)
  const out = new Uint8Array(side * side * 4), x0 = (side - W) >> 1, y0 = (side - H) >> 1
  for (let y = 0; y < H; y++) out.set(small.subarray(4 * y * W, 4 * (y + 1) * W), 4 * ((y + y0) * side + x0))
  return out
}

/** The turning sign's picture: the logo with the colour behind it. */
export function signPixels(m: OwnMarker): Uint8Array | null {
  const logo = m.logo ? unpackLogo(m.logo) : null
  if (!logo) return null
  const out = logo.slice(), back = rgbOf(m.color)
  for (let i = 0; i < out.length; i += 4) { const a = logo[i + 3] / 255; for (let c = 0; c < 3; c++) out[i + c] = Math.round(logo[i + c] * a + back[c] * (1 - a)); out[i + 3] = 255 }
  return out
}

/** A star in a disc of the colour: the map icon of a marker without a logo. Drawn four times too big, then made small. */
function badge(color: string): Uint8Array {
  const S = DRAWN * 4, big = new Uint8Array(S * S * 4), rgb = rgbOf(color), light = 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2] > 150, ink = light ? 20 : 255
  const spikes = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 0.23 : 0.56, a = (i * Math.PI) / 5; return [Math.sin(a) * r, -Math.cos(a) * r] })
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = ((x + 0.5) / S) * 2 - 1, py = ((y + 0.5) / S) * 2 - 1, d = Math.hypot(px, py)
    if (d > 0.98) continue
    let star = false
    for (let i = 0, j = 9; i < 10; j = i++) { const [ax, ay] = spikes[i], [bx, by] = spikes[j]; if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) star = !star }
    big.set(d > 0.86 ? [12, 12, 14, 255] : star ? [ink, ink, ink, 255] : [...rgb, 255], 4 * (y * S + x))
  }
  return fit(big, S, S, ICON, DRAWN)
}
/** The icon on the map: the logo, or the badge. */
export function iconPixels(m: OwnMarker): Uint8Array {
  const logo = m.logo ? unpackLogo(m.logo) : null
  return logo ? fit(logo, LOGO, LOGO, ICON, DRAWN) : badge(m.color)
}

/** The marker as marker.lua reads it: the colour as the game's own files have theirs (0 to 1), the pictures as blocks. */
export function markerLua(m: OwnMarker): string {
  const sign = signPixels(m), [r, g, b] = rgbOf(m.color).map((v) => (v / 255).toFixed(4))
  return `{ r = ${r}, g = ${g}, b = ${b}, icon = "${toText(encodeDxt(iconPixels(m), ICON, ICON, 3))}"${sign ? `, sign = "${toText(encodeChain(sign, LOGO))}"` : ''} }`
}
