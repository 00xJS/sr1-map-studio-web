// The desktop version's updates, from the page's side: the launcher does the work (portable/Updater.cs), this asks it
// and shows how far it is. Nothing is asked of the internet until the player presses the button or turns on asking at
// start.
import { create } from 'zustand'
import { launcher } from './launcher'

export interface UpdateStatus {
  /** This copy's version. */
  version: string
  /** Where the program is, for setting up an AI app. */
  program: string
  /** none: nothing has been published yet. ready: downloaded, and goes in when Map Studio next closes. */
  state: 'idle' | 'checking' | 'current' | 'available' | 'none' | 'downloading' | 'ready' | 'error'
  error?: string
  latest?: string
  notes?: string
  page?: string
  size?: number
  got?: number
}

export const useUpdate = create<{ status: UpdateStatus | null }>(() => ({ status: null }))

const AUTO = 'sr1ms.checkUpdates'
export const checksAtStart = () => { try { return localStorage.getItem(AUTO) === '1' } catch { return false } }
export const setChecksAtStart = (on: boolean) => { try { localStorage.setItem(AUTO, on ? '1' : '0') } catch { /* just this time */ } }

let watching: ReturnType<typeof setTimeout> | null = null

async function ask(what: 'status' | 'check' | 'download'): Promise<void> {
  const r = await launcher('update/' + what)
  if (!r.ok) throw new Error('Map Studio\'s program isn\'t answering. Close Map Studio and open it again.')
  const status = await r.json() as UpdateStatus
  useUpdate.setState({ status })
  if (watching) clearTimeout(watching)
  watching = status.state === 'checking' || status.state === 'downloading' ? setTimeout(() => void ask('status').catch(() => {}), 400) : null
}

export const readUpdate = () => ask('status')
export const checkForUpdate = () => ask('check')
export const downloadUpdate = () => ask('download')

/** Saves the open map, then has the launcher close this window, put the update in and open the new version. */
export async function restartToUpdate(): Promise<void> {
  const { saveNow, useEditor } = await import('../editor/store')
  if (useEditor.getState().project) await saveNow()
  const r = await launcher('update/restart')
  if (!r.ok) throw new Error('The update isn\'t ready. Check for updates again.')
  window.close()
}
