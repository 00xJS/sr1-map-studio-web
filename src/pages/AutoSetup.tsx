// The desktop version sets itself up (mounted once in App): with the game found on this PC (lib/launcherGame.ts), it
// loads the data pack from the SR1 Map Studio package if that is here too, and reads the game's models in the
// background the first time, or again after a game update. The Connect page shows the same things and does them by hand.
import { useEffect } from 'react'
import { toast } from '../ui'
import { foundGame, foundPackage } from '../lib/launcherGame'
import { refreshSetup, useSetupStore } from '../lib/setup'

let started = false

async function dataPack() {
  if (useSetupStore.getState().datapack?.ready) return
  const { importDataPackFiles, importDataPackZip, packPath } = await import('../lib/datapack')
  const files = await foundPackage((p) => !!packPath(p))
  if (!files.length) return
  const r = await (files.length === 1 && /\.zip$/i.test(files[0].name) ? importDataPackZip(files[0]) : importDataPackFiles(files))
  if (!r.added.length) return
  await refreshSetup()
  const [{ py }, { reloadPropLibrary }] = await Promise.all([import('../lib/py'), import('../lib/propLibrary')])
  await py.remountDataPack().catch(() => {})
  void reloadPropLibrary()
  if (useSetupStore.getState().datapack?.ready) toast('Found your SR1 Map Studio package and loaded the data pack from it.', 'ok', 7000)
}

async function library() {
  const { buildIndex, loadIndex } = await import('../lib/gameObjects/client')
  const had = !!(await loadIndex())
  if (!had) toast('Found your game. Reading its models in the background: a few minutes, just this once. Map Studio may pause for a moment near the end.', 'info', 12000)
  const entries = await buildIndex(false)
  if (!had) toast(`Your game's models are ready: ${entries.length.toLocaleString()} to build with.`, 'ok', 8000)
}

/** Sets up what was found; what fails here can still be done on the Connect page, which says what is missing. */
export async function setUp() {
  const g = await foundGame()
  if (!g) return
  await refreshSetup()
  await dataPack().catch(() => {})
  if (g.folder) await library().catch(() => {})
  await refreshSetup()
}

export function AutoSetup() {
  useEffect(() => { if (!started) { started = true; void setUp() } }, [])
  return null
}
