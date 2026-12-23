// How deep a single model stands in a flat floor. The library measures how far each model's lowest point is under the
// floor round it in the city (sits.ts sink), looking down from above it: right for a lamp's foot or a boulder, and
// nonsense for what lies on a shelf, in a dumpster or on a wall, whose "floor" is whatever is over it.
import { identify } from './identity'
import type { GameObjectEntry } from './indexer'

/** Share of a model's height that may be under the floor: more, and players see too little of it to tell what it is. */
const DEEPEST = 0.24
/** What the city really sets into the ground. */
const ROOTED = /planter|rock|boulder|rubble|post|pole|bollard|guardrail|barrier|wall|mound|island|lily|anchor|base|stone|foundation/i

/** Metres a model placed by itself goes down into the floor. */
export function sinkOf(e: GameObjectEntry): number {
  // (A whole building's was measured all round it.)
  if (e.sink !== undefined) return e.sink
  const s = e.sits, sink = s?.sink ?? 0
  if (!s || !sink || s.ground < s.n / 2) return 0
  const most = DEEPEST * e.size[2]
  if (sink <= most) return sink
  const id = identify(e)
  return id.role === 'fence' || id.kind === 'nature' || ROOTED.test(id.name) ? most : 0
}
