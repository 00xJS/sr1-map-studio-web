// A picture the user picks, as a mission's logo: fitted into a square, kept in the mission itself.
import { LOGO, packLogo } from './marker'

export async function logoFromFile(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(new Error("That file isn't a picture this browser can read.")); img.src = url })
    // A drawing without a size of its own fills the square.
    const w = img.naturalWidth || LOGO, h = img.naturalHeight || LOGO, k = LOGO / Math.max(w, h)
    const c = document.createElement('canvas')
    c.width = c.height = LOGO
    const g = c.getContext('2d')
    if (!g) throw new Error("This browser can't read pictures.")
    g.imageSmoothingQuality = 'high'
    g.drawImage(img, (LOGO - w * k) / 2, (LOGO - h * k) / 2, w * k, h * k)
    const px = g.getImageData(0, 0, LOGO, LOGO).data
    if (!px.some((v, i) => i % 4 === 3 && v > 8)) throw new Error('That picture is empty: every part of it is see-through.')
    return packLogo(new Uint8Array(px))
  } finally { URL.revokeObjectURL(url) }
}
