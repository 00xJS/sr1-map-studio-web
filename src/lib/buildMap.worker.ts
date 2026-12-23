// Builds a new map off the page (buildMap.ts): its textures, shapes and collision, stored in this browser's files as
// the page would store them. One worker a map; it is stopped when the player cancels.
import { buildProject, type BuildJob } from './buildMapJob'
import type { Project } from './project'

export type BuildReply =
  | { kind: 'progress'; text: string; done?: number }
  | { kind: 'built'; project: Project }
  | { kind: 'error'; message: string }

const post = (m: BuildReply) => (self as unknown as Worker).postMessage(m)

self.onmessage = (e: MessageEvent<BuildJob>) => {
  buildProject(e.data, (text, done) => post({ kind: 'progress', text, done }))
    .then((project) => post({ kind: 'built', project }), (err) => post({ kind: 'error', message: err instanceof Error ? err.message : String(err) }))
}
