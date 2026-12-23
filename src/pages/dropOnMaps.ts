import { dropHasMap } from '../lib/mapFolder/files'
import { openMapDrop, openMapFiles } from '../lib/mapFolder/store'
import { importProject } from './OpenOrImport'

/**
 * What was dropped on My maps: a finished map (its folder or zip) gets the "Open a map" dialog; a Map Studio backup or
 * a desktop project's files are imported, and the new map's id comes back to open.
 */
export async function dropOnMaps(dt: DataTransfer): Promise<string | null> {
  const files = Array.from(dt.files)
  // (Asked before anything is waited for: the drop's folders go away after the event.)
  if (dropHasMap(dt) && !(files.length === 1 && /\.zip$/i.test(files[0].name))) { await openMapDrop(dt); return null }
  if (files.some((f) => /\.json$/i.test(f.name))) return importProject(files)
  if (!files.some((f) => /\.zip$/i.test(f.name))) throw new Error('Drop a map folder, a zip of one or a Map Studio backup here.')
  // A backup is a zip too: what is in it tells.
  const { isProjectZip } = await import('../lib/projectFiles')
  if (await isProjectZip(files[0])) return importProject(files)
  await openMapFiles(files)
  return null
}
