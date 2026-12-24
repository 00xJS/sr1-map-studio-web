// Building a new map from the page's side: in a worker of its own (buildMap.worker.ts), so the page keeps answering
// however big the map is, and Cancel stops it there and then. A map with models from the player's game is built on the
// page, which alone can read their files; there Cancel takes hold at its next step. So is any map where a worker can't
// start. Either way it begins as the player's Settings page says new maps do (project.ts startedHere).
import { startedHere, type Project } from './project'
import type { OnBuild } from './samples'
import type { BuildReply } from './buildMap.worker'
import type { BuildJob } from './buildMapJob'
import { Cancelled, isCancelled } from './cancelled'

export { isCancelled }

export const buildMap = (job: BuildJob, onProgress?: OnBuild, signal?: AbortSignal): Promise<Project> => build(job, onProgress, signal).then(startedHere)

function build(job: BuildJob, onProgress?: OnBuild, signal?: AbortSignal): Promise<Project> {
  if (signal?.aborted) return Promise.reject(new Cancelled())
  const here = async () => {
    const stop = () => { if (signal?.aborted) throw new Cancelled() }
    const { buildProject } = await import('./buildMapJob')
    const p = await buildProject(job, (text, done) => { stop(); onProgress?.(text, done) })
    stop()
    return p
  }
  if (typeof job.sample !== 'string' && job.sample.parts.some((p) => p.game)) return here()
  let w: Worker
  try { w = new Worker(new URL('./buildMap.worker.ts', import.meta.url), { type: 'module' }) } catch { return here() }
  return new Promise<Project>((resolve, reject) => {
    const end = (then: () => void) => { w.terminate(); w.onmessage = w.onerror = null; signal?.removeEventListener('abort', cancel); then() }
    const cancel = () => end(() => reject(new Cancelled()))
    signal?.addEventListener('abort', cancel)
    w.onmessage = (e: MessageEvent<BuildReply>) => {
      const m = e.data
      if (m.kind === 'progress') onProgress?.(m.text, m.done)
      else if (m.kind === 'built') end(() => resolve(m.project))
      else end(() => reject(new Error(m.message)))
    }
    // It couldn't load, or died: the same build on the page.
    w.onerror = () => end(() => { here().then(resolve, reject) })
    w.postMessage(job)
  })
}
