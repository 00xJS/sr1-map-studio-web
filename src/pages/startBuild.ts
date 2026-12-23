// Building what the Start a map dialog chose (SamplePicker.tsx): a catalogue sample by id, or a finished sample from
// the wizard, Describe it or City, with game pieces when the player builds with them. It is built in a worker and
// finished before it opens (buildMap.ts): stair ramps in, spawns and weapons where players can use them. The catalogue
// and the home page do the same (sampleStart.ts).
import type { OnBuild, Sample } from '../lib/samples'
import { buildMap } from '../lib/buildMap'
import { gameSampleOf, gameSourceNow } from './BuildWith'
import { NeedGameFolder, connect } from '../lib/gameObjects/client'
import type { Project } from '../lib/project'
import type { PendingEdits } from '../lib/pendingEdits'

export interface StartChoice {
  /** A catalogue sample's id, or a finished sample. */
  sample: string | Sample
  /** The catalogue's small version. */
  small?: boolean
  /** Build with the player's game pieces (a catalogue sample is remade from them). */
  game?: boolean
  /** Edits to make once it is open (Describe it). */
  edits?: PendingEdits
}

/** `signal`: stops it (buildMap.ts isCancelled). */
export async function buildChoice(c: StartChoice, onProgress: OnBuild, signal?: AbortSignal): Promise<{ project: Project; job?: PendingEdits }> {
  let id = c.sample
  // A catalogue sample with game pieces: remade from the player's game models.
  if (typeof id === 'string' && c.game) id = gameSampleOf(id, !!c.small, await gameSourceNow()) ?? id
  const game = typeof id !== 'string' && id.parts.some((p) => p.game)
  // Placing game models needs the game files open (the browser may ask for the folder once).
  if (game) {
    try { await connect(true) } catch (e) { throw e instanceof NeedGameFolder ? new Error('Choose your Saints Reborn folder so the models can come in from your game.') : e }
  }
  // A map built from game models gets the map's checks once it is open (its stairs are the game's).
  const job = game && typeof id !== 'string' ? { ...(c.edits ?? { actions: [], label: 'Game pieces' }), checks: true, ...(id.problems?.length ? { summary: id.problems } : {}) } : c.edits
  return { project: await buildMap({ sample: id, small: c.small }, onProgress, signal), job }
}
