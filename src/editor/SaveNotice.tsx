// The note under the top bar while the map isn't being saved: the browser refused it (try again, or take a backup),
// or another tab saved this map since it was opened here (choose which one to keep; the other goes to Saved versions,
// so neither choice loses work), or moved it to Recently deleted (put it back to go on).
import { saveNow, saveOver, unsavedHere, useEditor } from './store'
import { db } from '../lib/db'
import { normalizeProject } from '../lib/project'
import { putBackById } from '../lib/myWork'
import { saveVersion } from '../lib/versions'
import { toast, useBusy } from '../ui'

const now = () => new Date().toLocaleString()

/** Keeps this tab's map: the other tab's goes to Saved versions, then this one is saved over it. */
export async function keepThis() {
  const { project } = useEditor.getState()
  if (!project) return
  const other = await db.getProject(project.id)
  if (other) await saveVersion(other.project, 'From the other tab, ' + now(), { thumbnail: other.thumbnail })
  if (useEditor.getState().project?.id !== project.id) return
  if (await saveOver(other?.updated_at)) toast("Saved. The other tab's map is in Saved versions.", 'ok', 8000)
}

/** Opens the other tab's map here: changes made in this tab go to Saved versions. */
export async function takeOther() {
  const { project } = useEditor.getState()
  if (!project) return
  const mine = unsavedHere()
  if (mine) await saveVersion(project, 'From this tab, ' + now())
  const other = await db.getProject(project.id)
  // Edited while that was read: those changes are only here, so nothing is swapped.
  if (useEditor.getState().project !== project) return
  if (!other) { await saveOver(undefined); return }
  useEditor.getState().open(normalizeProject(other.project), other.updated_at)
  toast(mine ? 'This is the other tab\'s map now. Your changes from here are in Saved versions.' : 'This is the latest map now.', 'ok', 8000)
}

/** Takes the map out of Recently deleted and saves this tab's changes to it. */
export async function putItBack() {
  const { project } = useEditor.getState()
  if (!project) return
  await putBackById('map', project.id)
  if (useEditor.getState().project?.id !== project.id) return
  // (Saved the usual way: had it changed before it was deleted, the player is asked which one to keep.)
  useEditor.setState({ saveProblem: null })
  if (await saveNow()) toast('The map is back on My work, and saved.', 'ok')
}

/** A backup of the map as it is on screen, saved or not. */
async function backup() {
  const { project } = useEditor.getState()
  if (!project) return
  const [{ exportProjectZip }, { downloadBlob }] = await Promise.all([import('../lib/projectFiles'), import('../lib/exporter')])
  downloadBlob(await exportProjectZip(project), `${project.name.replace(/[^\w -]+/g, '').trim() || 'map'}.sr1map.zip`)
}

export function SaveNotice() {
  const problem = useEditor((s) => s.saveProblem)
  const [run, busy] = useBusy()
  if (!problem) return null
  return (
    <div className="save-notice" role="alert">
      {problem === 'failed' ? <>
        <span className="grow"><b>Your changes aren't being saved.</b> This browser's storage may be full: delete maps you don't need for good (in Recently deleted on My work), or download a backup before you close this tab.</span>
        <button className="sm" disabled={busy} onClick={() => run(async () => { if (await saveNow()) toast('Saved in this browser', 'ok', 1800) })}>Try again</button>
        <button className="sm primary" disabled={busy} onClick={() => run(backup)}>Download a backup</button>
      </> : problem === 'deleted' ? <>
        <span className="grow"><b>This map is in Recently deleted.</b> Nothing here is saved until you put it back.</span>
        <button className="sm primary" disabled={busy} onClick={() => run(putItBack)}>Put it back</button>
      </> : <>
        <span className="grow"><b>This map was changed in another tab.</b> Nothing here is saved until you choose which one to keep. The other one goes to Saved versions.</span>
        <button className="sm" disabled={busy} onClick={() => run(takeOther)}>Use the other tab's</button>
        <button className="sm primary" disabled={busy} onClick={() => run(keepThis)}>Keep this one</button>
      </>}
    </div>
  )
}
