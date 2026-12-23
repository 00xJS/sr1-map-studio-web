import { db, requestPersistence } from '../lib/db'
import { nameApart } from '../lib/myWork'
import { buildMap } from '../lib/buildMap'
import { queueEdits } from '../lib/pendingEdits'
import { NeedGameFolder, connect } from '../lib/gameObjects/client'

/**
 * Builds a sample map into a new project saved in this browser; returns its id. With game pieces chosen (the Start
 * a map dialog's Build with, remembered in this browser) and the game library read, it is built from the player's
 * own game models, and the map's checks run once it is open.
 */
export async function startFromSample(id: string, compact: boolean, onProgress?: (t: string) => void): Promise<string> {
  const { buildsWithGame, gameSourceNow, gameSampleOf } = await import('./BuildWith')
  // (The library is read first: until the player chooses, a ready library means game pieces.)
  const src = await gameSourceNow()
  const game = buildsWithGame() ? gameSampleOf(id, compact, src) : null
  if (game) {
    try { await connect(true) } catch (e) { throw e instanceof NeedGameFolder ? new Error('Choose your Saints Reborn folder so the models can come in from your game.') : e }
  }
  const p = await buildMap({ sample: game ?? id, small: compact }, onProgress)
  await nameApart(p)
  await db.putProject({ id: p.id, name: p.name, updated_at: p.updated_at, project: p })
  if (game) queueEdits(p.id, { actions: [], label: 'Game pieces', checks: true })
  void requestPersistence()
  return p.id
}
