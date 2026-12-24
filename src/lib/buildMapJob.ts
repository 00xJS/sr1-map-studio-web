// A new map from a sample, ready to open: built (samples.ts) and, unless the wizard finished it already, given its
// stair ramps and usable spawns (finishProject.ts). Run in a worker where it can be (buildMap.ts); the same build on
// the page for maps with game models, whose files only the page can read.
import type { Project } from './project'
import { buildFrom, buildSample, type OnBuild } from './samples'
import type { Sample } from './sampleKit'
import { isFinished } from './finishMap'
import { finishProject } from './finishProject'
import { isCancelled } from './cancelled'

export interface BuildJob {
  /** A catalogue sample's id, or a finished sample. */
  sample: string | Sample
  /** The catalogue's small version. */
  small?: boolean
}

/** Share of the work that is building it, when it has to be finished too (its floor takes longest on a big map). */
const BUILDING = 0.45

export async function buildProject({ sample, small }: BuildJob, onProgress?: OnBuild): Promise<Project> {
  const done = typeof sample !== 'string' && isFinished(sample)
  const part = done ? 0.98 : BUILDING
  const building: OnBuild = (text, at) => onProgress?.(text, at === undefined ? undefined : at * part)
  const project = await (typeof sample === 'string' ? buildSample(sample, building, { compact: small }) : buildFrom(sample, building))
  if (!done) try {
    await finishProject(project, (text, at) => onProgress?.(text, part + (1 - part) * at))
  } catch (e) {
    if (isCancelled(e)) throw e
    // It opens as built; the editor's Check tab has the same fixes.
  }
  return project
}
