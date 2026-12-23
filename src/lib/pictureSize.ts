// The width and height of a picture stored in this browser.
import { db } from './db'

const sizes = new Map<string, Promise<[number, number] | null>>()
/** A stored picture's width and height, by its file's hash (read once per tab); null when it can't be read. */
export function pictureSize(hash: string): Promise<[number, number] | null> {
  let p = sizes.get(hash)
  if (!p) {
    p = (async () => {
      const blob = await db.getBlob(hash)
      if (!blob) return null
      const bmp = await createImageBitmap(blob)
      const wh: [number, number] = [bmp.width, bmp.height]
      bmp.close()
      return wh
    })().catch(() => null)
    sizes.set(hash, p)
  }
  return p
}
