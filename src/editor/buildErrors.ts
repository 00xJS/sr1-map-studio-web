// What went wrong with a build, in plain words with what to do next, for the errors players really meet. The exact
// message stays below it, and goes along with "Copy details".
import { CRASHED } from '../lib/py'

const KNOWN: [RegExp, string][] = [
  [/not on this device yet/i, 'Some of this map\'s files are only on the computer it was made on. Open it there and take a backup (My maps, Backup), or delete the objects that use the files below.'],
  [/MemoryError|out of memory|fatally failed|memory access out of bounds/i, 'The map needs more memory than this browser tab can have. Close other tabs and reload this page, then try again. If it still fails, use fewer or smaller textures.'],
  [/QuotaExceeded|disk is full|not enough space|no space/i, 'There is no room left to write the map. Free some space on the drive the game is on, then try again.'],
  [/NotAllowedError|permission|not allowed by the user agent/i, 'The browser wasn\'t allowed to write to the game\'s folder. Try again and choose Allow, or pick the folder again with Different folder.'],
  [/NotFoundError|could not be found at the time/i, 'The game\'s maps folder has moved or is gone. Choose it again with Different folder.'],
  [/NoModificationAllowed|InvalidStateError|being used by another process|state had changed/i, 'A file of this map is in use. Close the game (or whatever has the map open), then try again.'],
  [/at least one spawn/i, 'The map has nowhere for players to appear. Place a spawn, then try again.'],
  [/base name must be|map name must/i, 'The map\'s file name is too long for the game. Shorten it in the Ship tab, under File name.'],
]

/** What the player can do about a build error, or null when it isn't one we know. */
export function explainBuildError(message: string): string | null {
  if (message.includes(CRASHED)) return 'Close other tabs and reload this page, then try again. If it still fails, use fewer or smaller textures.'
  return KNOWN.find(([re]) => re.test(message))?.[1] ?? null
}

/** Everything someone helping needs, as text: the error, the browser and the end of the build log. */
export const buildErrorDetails = (map: string, message: string, logs: string[]) =>
  [`SR1 Map Studio: "${map}" didn't build`, `Page: ${location.host} · ${new Date().toISOString()}`, `Browser: ${navigator.userAgent}`, '', message, '', 'Build log:', ...logs.slice(-60)].join('\n')
