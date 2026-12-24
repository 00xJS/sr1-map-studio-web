// Builds a new map off the page (buildMap.ts): its textures, shapes and collision, stored in this browser's files as
// the page would store them. One worker a map; it is stopped when the player cancels, and as soon as it says "built":
// so it says that only once every file is on the disk.
import { buildProject, type BuildJob } from './buildMapJob'
import { STORAGE_FULL, isFull, openDb } from './db'
import type { Project } from './project'
import { texturesNoted } from './samples'

export type BuildReply =
  | { kind: 'progress'; text: string; done?: number }
  | { kind: 'built'; project: Project }
  | { kind: 'error'; message: string }

const post = (m: BuildReply) => (self as unknown as Worker).postMessage(m)

/**
 * Waits for everything written so far to be on the disk. Stopping a worker throws away what its database hasn't
 * finished writing, even where the write itself was answered; reading the same stores has to wait for those to end.
 */
async function written() {
  await texturesNoted()
  const t = (await openDb()).transaction(['blobs', 'meta'])
  await Promise.all(['blobs', 'meta'].map((s) => new Promise<void>((ok, no) => {
    const q = t.objectStore(s).count()
    q.onsuccess = () => ok()
    q.onerror = () => no(q.error)
  })))
}

self.onmessage = (e: MessageEvent<BuildJob>) => {
  buildProject(e.data, (text, done) => post({ kind: 'progress', text, done }))
    .then(async (project) => { await written(); return project })
    .then((project) => post({ kind: 'built', project }), (err) => post({ kind: 'error', message: isFull(err) ? STORAGE_FULL : err instanceof Error ? err.message : String(err) }))
}
