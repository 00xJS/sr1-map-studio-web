// Export and install, for the Install in game dialog.
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useEditor, saveNow } from './store'
import { confirmDialog } from '../ui'
import { runExport, downloadBlob, type ExportResult } from '../lib/exporter'
import { BuilderStopped, py } from '../lib/py'
import { ExportTimer, exportStages, loadStageTimes, saveStageTimes, type ProgressView } from '../lib/exportProgress'
import { mapsFolder, rememberedMapsFolder, replaceNeedsAsking, writeMap } from '../lib/install'
import { withAutoMinimap } from '../lib/minimap'
import { withLoadingScreen } from '../lib/mapFeatures'
import { getViewer } from './Viewport'

export interface ExportDone { r: ExportResult; zip: () => Promise<Blob>; folder: string; installedTo?: string }

/** What the last build of a map came to (the Ship tab shows it): not saved, gone on reload. */
export const useLastBuild = create<{ projectId: string; summary: Record<string, number> | null }>(() => ({ projectId: '', summary: null }))

export function useExport() {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ExportDone | null>(null)
  const [error, setError] = useState('')
  const [mapsDir, setMapsDir] = useState<string | null>(null)
  const [progress, setProgress] = useState<ProgressView | null>(null)
  /** The map's files are being written to the game: stopping now would leave half a map there. */
  const [writing, setWriting] = useState(false)
  const timer = useRef<ExportTimer | null>(null)
  const build = useRef<{ stopped: boolean } | null>(null)
  useEffect(() => { rememberedMapsFolder().then(setMapsDir) }, [])
  // Python's stages arrive as events; a tick keeps the elapsed time and estimate moving.
  useEffect(() => {
    if (!busy) return
    const show = () => timer.current && setProgress(timer.current.view())
    const off = py.onProgress((p) => { timer.current?.enter(p.stage, p.done, p.total); show() })
    const tick = setInterval(show, 500)
    return () => { off(); clearInterval(tick) }
  }, [busy])
  // Closing the tab now would lose the build, or leave the game with half a map.
  useEffect(() => {
    if (!busy) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [busy])

  /** Stops the build (not while its files are being written to the game). */
  const cancel = () => {
    if (!build.current || writing) return
    build.current.stopped = true
    py.stop()
    useEditor.getState().log('Build cancelled.')
  }

  /** Must be called straight from a click: browsers only show folder pickers then. */
  const run = async (target: 'install' | 'download', chooseFolder = false, before?: () => void) => {
    setError(''); setResult(null)
    const me = build.current = { stopped: false }
    // Asked between the steps: a cancelled build must not start the builder again with its next one.
    const go = () => { if (me.stopped) throw new BuilderStopped() }
    const log = (t: string) => { go(); useEditor.getState().log(t) }
    try {
      // Ask for the folder first, before anything is awaited.
      const maps = target === 'install' ? await mapsFolder(chooseFolder) : null
      if (maps) setMapsDir(maps.name)
      const t = timer.current = new ExportTimer(exportStages({ boot: py.status !== 'ready', install: !!maps }), loadStageTimes())
      setProgress(t.view())
      setBusy(true)
      before?.()
      await py.init()
      go()
      t.enter('prepare')
      await saveNow()
      const viewer = getViewer()
      const withMinimap = await withAutoMinimap(useEditor.getState().project!, viewer ? { rect: (pad) => viewer.minimapRect(pad), capture: (o) => viewer.captureTopDown(o) } : undefined, log)
      const project = await withLoadingScreen(withMinimap, viewer ? (w, h) => viewer.capture(w, h) : undefined, log)
      go()
      const out = await runExport(project, log, (stage) => { go(); t.enter(stage) })
      log(`Export complete: ${out.result.files.length} map files.`)
      useLastBuild.setState({ projectId: project.id, summary: out.result.summary })
      if (maps) {
        t.enter('install')
        if (await replaceNeedsAsking(maps, out.folder, project.id) && !(await t.outside(confirmDialog('Replace installed map?', `maps/${out.folder} already exists. Its files will be replaced with this export.`, { confirm: 'Replace' })))) {
          setResult({ r: out.result, zip: out.zip, folder: out.folder })
          return
        }
        go()
        setWriting(true)
        const n = await writeMap(maps, out.entries)
        saveStageTimes(t.finish())
        log(`Installed ${n} files to maps/${out.folder}.`)
        setResult({ r: out.result, zip: out.zip, folder: out.folder, installedTo: `${maps.name}/${out.folder}` })
      } else {
        const zip = await out.zip()
        go()
        downloadBlob(zip, `${out.folder}.zip`)
        saveStageTimes(t.finish())
        setResult({ r: out.result, zip: out.zip, folder: out.folder })
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return // folder picker cancelled
      if (me.stopped) return
      // The browser's own errors say more by their name than in their text.
      const msg = err instanceof DOMException ? `${err.name}: ${err.message}` : err instanceof Error ? err.message : String(err)
      setError(msg)
      log('Export failed: ' + msg)
    } finally { setBusy(false); setWriting(false); build.current = null; timer.current = null; setProgress(null) }
  }

  return { busy, writing, result, error, mapsDir, progress, run, cancel }
}
