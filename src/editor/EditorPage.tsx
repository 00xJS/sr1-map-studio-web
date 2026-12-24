import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useEditor, saveNow, saveOnLeave, saveOrThrow, savesDone, unsavedHere, readFlag, writeFlag, whenUnlocked, type SideTab } from './store'
import { SaveNotice } from './SaveNotice'
import { Viewport, getViewer } from './Viewport'
import { choosePreset, setLook, useLook } from './look'
import { PRESETS } from '../lib/gameLight'
import { SelectionInspector } from './Inspector'
import { PlayDialog } from './PlayDialog'
import { Tour } from './Tour'
import { HistoryPanel } from './HistoryPanel'
import { FirstMapCoach } from './FirstMapCoach'
import { ShortcutsOverlay } from './ShortcutsOverlay'
import { VersionsDialog } from './VersionsDialog'
import { CommandPalette, type PaletteActions } from './CommandPalette'
import { toggleOverlay, useOverlays } from './overlays'
import { useMenuKeys } from './menuKeys'
import { useCloudItem } from './cloudItem'
import { TOOL_ENTRIES, ToolStrip } from './Tools'
import { ViewStrip } from './ViewStrip'
import { anyPicked, clampWidth, showPicked, widthFor } from './layout'
import { BuildTab } from './tabs/BuildTab'
import { CheckTab, useIssues } from './tabs/CheckTab'
import { GameTab } from './tabs/GameTab'
import { ShipTab } from './tabs/ShipTab'
import { autoVersion } from '../lib/versions'
import { handleKey } from './shortcuts'
import { FLY, keyRow, mainKey, useKeys, withKey } from '../lib/keys'
import { DEFAULTS, PANEL_WIDTH, prefs, setPrefs, usePrefs } from '../lib/prefs'
import * as act from './actions'
import { db } from '../lib/db'
import { becomeMap, isUntitled, normalizeProject, type Project } from '../lib/project'
import { nameApart } from '../lib/myWork'
import { py } from '../lib/py'
import { accountsEnabled, hubEnabled } from '../lib/backend'
import { AI_AVAILABLE } from '../lib/portable'
import { confirmDialog, modalOpen, toast, toastError } from '../ui'
import { useNarrow } from '../lib/touch'
import { openMapFiles } from '../lib/mapFolder/store'
import { onQueued, queueEdits, takeEdits, type PendingEdits } from '../lib/pendingEdits'
import { runAiActions } from './aiActions'
import { AiApplyingNote } from './AiApplyingNote'
import { runMapChecks } from './mapChecks'
import { InBin } from '../pages/InBin'
import { useChat } from './aiSession'
import './layout.css'

const CloudSync = lazy(() => import('./CloudButton').then((m) => ({ default: m.CloudSync })))
const AiChat = lazy(() => import('./AiChat').then((m) => ({ default: m.AiChat })))
const SamplePicker = lazy(() => import('../pages/SamplePicker').then((m) => ({ default: m.SamplePicker })))
const PublishDialog = lazy(() => import('./PublishDialog').then((m) => ({ default: m.PublishDialog })))
const ShareDialog = lazy(() => import('../play/ShareDialog').then((m) => ({ default: m.ShareDialog })))

const TABS: [SideTab, string, string][] = [
  ['selected', 'Selected', 'What you clicked in the view: its look, size and everything else'],
  ['build', 'Build', 'Add things, layers and everything in the map'],
  ['check', 'Check', 'Map health and everything worth fixing'],
  ['game', 'Game', 'Game modes, weather, sound, sky and the other settings for the game'],
  ['ship', 'Ship', 'Ready to play? Install it, share it, save a version'],
]

export default function EditorPage() {
  const { id } = useParams()
  const project = useEditor((s) => s.project)
  const [missing, setMissing] = useState(false)
  const [binned, setBinned] = useState(false)
  const [failed, setFailed] = useState('')

  useEffect(() => {
    let live = true
    // A map just left may still be saving: opened before that ends, it would show without its last changes.
    savesDone().then(() => db.getProject(id!)).then(async (rec) => {
      if (!rec && (await db.binned('map', id!)) && live) setBinned(true)
      if (!live) return
      if (!rec) { setMissing(true); return }
      const opened = normalizeProject(rec.project)
      useEditor.getState().open(opened, rec.updated_at)
      void autoVersion(opened, rec.thumbnail).catch((err) => useEditor.getState().log('Saved version on open failed: ' + String(err)))
      document.title = rec.name + ' · SR1 Map Studio'
    }).catch((err) => { if (live) setFailed(err instanceof Error ? err.message : String(err)) })
    // Warm up the exporter; if it can't start, say so now rather than at export time.
    void py.init().catch((err) => {
      if (err?.quiet) return
      useEditor.getState().log('The exporter could not start: ' + String(err))
      toast("The exporter couldn't start, so maps can't be built for the game yet. Install in game tries it again; if it still won't, reload the page. Details are in the build log.", 'bad', 9000)
    })
    const offLog = py.onLog((t) => useEditor.getState().log(t))
    // A long session gets a saved version of its own now and then, not only the one from when the map was opened.
    const keep = setInterval(() => {
      const { project: p, locked } = useEditor.getState()
      if (p && !locked) void autoVersion(p, undefined, 'While working,').catch((err) => useEditor.getState().log('Saved version failed: ' + String(err)))
    }, 5 * 60_000)
    return () => {
      live = false
      offLog()
      clearInterval(keep)
      saveOnLeave()
      useEditor.getState().close()
      useOverlays.setState({ versions: false, keys: false, palette: false })
      document.title = 'SR1 Map Studio'
    }
  }, [id])

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (useEditor.getState().saveState !== 'saved' || unsavedHere()) { void saveNow(); e.preventDefault() } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  useShortcuts()

  if (missing && binned) return <InBin kind="map" id={id!} />
  if (missing) return <div className="page"><h1>Map not found</h1><p className="muted">It isn't saved in this browser. <Link to="/">Back to my work</Link></p></div>
  if (failed) return <div className="page"><h1>The map didn't open</h1><p className="muted">This browser couldn't read it: {failed}</p><div className="row"><button onClick={() => location.reload()}>Try again</button><Link to="/">Back to my work</Link></div></div>
  if (!project) return <div className="page"><p className="muted">Opening…</p></div>
  return <Editor />
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useEditor.getState()
      if (st.walking || modalOpen()) return
      handleKey(e, st)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}

/** Runs edits the AI queued for this map (the extras for a map it made) once the 3D view has loaded it. */
function usePendingEdits(openChat: () => void) {
  const id = useEditor((s) => s.project?.id)
  useEffect(() => {
    if (!id) return
    let live = true
    const run = async () => {
      const job = takeEdits(id)
      if (!job) return
      // Edits land on surfaces, so wait (up to 20 s) for the objects to load.
      for (let k = 0; k < 100 && live; k++) {
        const v = getViewer(), p = useEditor.getState().project
        if (v && p && p.scene_items.every((_, i) => v.itemBounds(i))) break
        await new Promise((r) => setTimeout(r, 200))
      }
      // Fix all holds the editor: these edits would fold into its undo step, so they wait for it.
      await whenUnlocked()
      if (!live || useEditor.getState().project?.id !== id) { queueEdits(id, job); return }
      // Game models bring their own stairs and slivers: ramps over stairs too tall to run up, the invisible walls,
      // then the health check, summed up with what the wizard found.
      if (job.checks) void runMapChecks(job.summary)
      if (!job.actions.length) return
      const { done, skipped } = await runAiActions(job.actions, job.label, { key: 'extras' })
      const chat = useChat.getState()
      if (chat.turns.length || job.openChat) chat.add({ role: 'assistant', text: done ? `Added the extras: ${done} change${done === 1 ? '' : 's'}.` : 'The extras made no changes.', note: skipped.length ? `Skipped: ${skipped.join('; ')}.` : undefined, undoLabel: done ? job.label : undefined })
      else if (done) toast(`AI extras: ${done} change${done === 1 ? '' : 's'} (undo to remove them).`)
      if (job.openChat) openChat()
    }
    void run()
    const off = onQueued(() => void run())
    return () => { live = false; off() }
  }, [id])
}

function Editor() {
  const project = useEditor((s) => s.project)!
  const allSettings = useEditor((s) => s.allSettings)
  const hasSelection = useEditor(anyPicked)
  const narrow = useNarrow()
  const navigate = useNavigate()
  const [publishing, setPublishing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [picking, setPicking] = useState(false)
  const [chatting, setChatting] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [touring, setTouring] = useState(false)
  const [sheet, setSheet] = useState<'none' | 'tools' | 'side'>('none')
  const root = useRef<HTMLDivElement>(null)
  // Keys changed in another tab: the tooltips and hints below are drawn again with them.
  useKeys()
  usePendingEdits(() => setChatting(true))
  const overlays = useOverlays()
  const hasItems = project.scene_items.length > 0
  // First visit: show the tour once there's something to look at (not on phones, where the panels are sheets).
  useEffect(() => { if (hasItems && !narrow && !readFlag('sr1-tour-done')) setTouring(true) }, [hasItems, narrow])
  // Phones: picking something opens the panel sheet to show it; a piece just placed stays in view with its arrows.
  const tool = useEditor((s) => s.tool)
  const sheetNow = useRef(sheet)
  sheetNow.current = sheet
  useEffect(() => {
    if (!narrow || !hasSelection || tool !== 'select') return
    // (Picked from a list in the open panel: the list stays.)
    if (sheetNow.current !== 'side') showPicked()
    setSheet('side')
  }, [narrow, hasSelection, tool])
  const panelOpen = usePrefs((s) => s.panelOpen) || narrow
  const [dragged, setDragged] = useState<number | null>(null)
  usePanelWidth(panelOpen && !narrow, dragged)
  // The tour points at the panel.
  useEffect(() => { if (touring && !prefs().panelOpen) setPrefs({ panelOpen: true }) }, [touring])
  const endTour = () => { writeFlag('sr1-tour-done', true); setTouring(false) }
  const importDropped = async (files: File[]) => {
    try {
      const st = useEditor.getState()
      const mode = st.project!.scene_items.length ? 'add' : 'base'
      await act.importModelFiles(files, mode)
    } catch (err) { toastError(err) }
  }
  // The map is empty when the picker is offered, so the sample replaces it (one undo step).
  const useSample = async (p: Project, edits?: PendingEdits) => {
    if (isUntitled(project.name)) await nameApart(p)
    if (useEditor.getState().project?.id !== project.id) return
    if (edits) queueEdits(project.id, edits)
    useEditor.getState().update('Start from ' + p.name, (d) => becomeMap(d, p))
    useEditor.getState().select(null)
  }
  const actions: PaletteActions = {
    walk: () => { setSheet('none'); useEditor.getState().set({ walking: !useEditor.getState().walking, selection: null, multi: [] }) },
    playHere: async () => { try { await saveOrThrow(); navigate(`/play/${project.id}`) } catch (err) { toastError(err) } },
    install: () => setPlaying(true),
    share: () => setSharing(true),
    ai: () => setChatting((v) => !v),
    publish: hubEnabled ? async () => { try { await saveOrThrow(true); setPublishing(true) } catch (err) { toastError(err) } } : undefined,
    tour: () => setTouring(true),
  }
  const samples = () => setPicking(true)
  return (
    <div className={'editor' + (narrow ? ' phone' : '')} ref={root}>
      {narrow && <PhoneBanner onPlay={actions.playHere} />}
      <div className="bar-stack">
        <TopBar actions={actions} compact={narrow} />
        <SaveNotice />
      </div>
      <div className={'editor-main' + (panelOpen ? '' : ' panel-away')}>
        <Viewport onEmptyImport={importDropped} onSamples={samples} />
        {panelOpen && !narrow && <PanelGrip onDrag={setDragged} />}
        <aside id="side" data-tour="panel" className={'side' + (narrow ? ' sheet' + (sheet === 'side' ? ' open' : '') : '')} aria-label="Side panel">
          {narrow && <SheetHead title="Panel" onClose={() => setSheet('none')} />}
          <Sidebar onSamples={samples} onInstall={actions.install} onShare={actions.share} onPublish={() => actions.publish?.()} />
        </aside>
      </div>
      {narrow && <PhoneDock sheet={sheet} setSheet={setSheet} />}
      {narrow && sheet === 'tools' && (
        <div className="sheet tools-sheet open" onClick={(e) => { if ((e.target as HTMLElement).closest('.tool')) setSheet('none') }}>
          <SheetHead title="Tools" onClose={() => setSheet('none')} />
          <ToolStrip />
        </div>
      )}
      {!narrow && <ViewStrip />}
      {allSettings && !narrow && <LogBar />}
      {accountsEnabled && <Suspense fallback={null}><CloudSync projectId={project.id} /></Suspense>}
      {picking && <Suspense fallback={null}><SamplePicker onClose={() => setPicking(false)} onBuilt={useSample} /></Suspense>}
      {chatting && <Suspense fallback={null}><AiChat onClose={() => setChatting(false)} /></Suspense>}
      {!chatting && <AiApplyingNote />}
      {playing && <PlayDialog onClose={() => setPlaying(false)} onSamples={() => { setPlaying(false); setPicking(true) }} />}
      {publishing && <Suspense fallback={null}><PublishDialog projectId={project.id} onClose={() => setPublishing(false)} /></Suspense>}
      {sharing && <Suspense fallback={null}><ShareDialog projectId={project.id} onClose={() => setSharing(false)} /></Suspense>}
      {touring && !picking && !playing && <Tour onDone={endTour} />}
      {overlays.history && <HistoryPanel />}
      {overlays.versions && <VersionsDialog />}
      {overlays.keys && <ShortcutsOverlay />}
      {overlays.palette && <CommandPalette actions={actions} />}
      <FirstMapCoach />
      <BusyLock editor={root} />
    </div>
  )
}

/** While Fix all (a transaction) edits the map, the whole editor waits: nothing else can change it meanwhile. */
export function BusyLock({ editor }: { editor: RefObject<HTMLDivElement> }) {
  const locked = useEditor((s) => s.locked)
  const stop = useRef<HTMLButtonElement>(null)
  const back = useRef<HTMLElement | null>(null)
  // Behind the cover nothing takes a click, Tab or a key: an edit made meanwhile would land in its undo step. Focus
  // goes to Stop, and back where it was once the editor is free (its button may take a moment to be enabled again).
  useEffect(() => {
    const el = editor.current
    if (!el) return
    el.inert = !!locked
    if (locked) {
      const was = document.activeElement
      back.current = was instanceof HTMLElement && was !== document.body ? was : null
      stop.current?.focus()
      return
    }
    const to = back.current
    back.current = null
    let tries = 20, raf = 0
    const put = () => {
      if (!to?.isConnected || document.activeElement === to) return
      to.focus()
      if (document.activeElement !== to && --tries > 0) raf = requestAnimationFrame(put)
    }
    put()
    return () => cancelAnimationFrame(raf)
  }, [editor, locked])
  if (!locked) return null
  return createPortal(
    <div className="busy-lock" role="status" aria-live="polite">
      <div className="busy-lock-card">
        <b>{locked}…</b>
        <span className="small muted">The editor waits until it's done.</span>
        <button ref={stop} className="sm" title="Keeps what's fixed so far: one Undo takes it back." onClick={() => useEditor.getState().stopTransaction()}>Stop</button>
      </div>
    </div>,
    document.body,
  )
}

/** Under Selected while nothing is. */
function NothingPicked() {
  return (
    <div className="section">
      <b>Nothing is selected</b>
      <span className="small muted">Click something in the view to change its look, its size and more. Everything in the map is also listed in the Build tab.</span>
      <div><button className="sm" onClick={() => useEditor.getState().set({ tab: 'build' })}>Show the list</button></div>
    </div>
  )
}

/** The side panel: what's picked, and the four tabs. The tab open before Selected stays as it was behind it (where it
 *  was scrolled to, what was typed in it), as every click in the view opens Selected. */
export function Sidebar({ onSamples, onInstall, onShare, onPublish }: { onSamples: () => void; onInstall: () => void; onShare: () => void; onPublish: () => void }) {
  const tab = useEditor((s) => s.tab)
  const picked = useEditor(anyPicked)
  const thing = useEditor((s) => (s.multi.length > 1 ? s.multi.join() : s.selection ? s.selection.kind + s.selection.index : ''))
  const last = useRef<SideTab>('build')
  if (tab !== 'selected') last.current = tab
  const behind = last.current
  const { issues } = useIssues(onSamples)
  const urgent = issues.filter((x) => x.rank <= 1).length
  const box = useRef<HTMLDivElement>(null)
  const settings = useRef<HTMLDivElement>(null)
  // Another tab starts at its top; the one behind Selected comes back where it was.
  useLayoutEffect(() => { box.current?.scrollTo?.(0, 0) }, [behind])
  useLayoutEffect(() => { settings.current?.scrollTo?.(0, 0) }, [thing])
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Side panel tabs">
        {TABS.map(([k, label, title]) => (
          <button key={k} role="tab" id={'tab-' + k} aria-selected={tab === k} aria-controls={k === 'selected' ? 'selected-panel' : 'side-panel'} className={(tab === k ? 'active' : '') + (k === 'selected' && picked ? ' picked' : '')} title={title} onClick={() => useEditor.getState().set({ tab: k })}>
            {label}{k === 'check' && urgent > 0 && <span className="tab-badge" aria-label={`${urgent} to fix`}>{urgent}</span>}
          </button>
        ))}
      </div>
      {tab === 'selected' && (
        <div className="panel" id="selected-panel" role="tabpanel" aria-labelledby="tab-selected" ref={settings}>
          {picked ? <SelectionInspector /> : <NothingPicked />}
        </div>
      )}
      <div className="panel" id="side-panel" role="tabpanel" aria-labelledby={'tab-' + behind} hidden={tab === 'selected'} ref={box}>
        {behind === 'build' && <BuildTab />}
        {behind === 'check' && <CheckTab onSamples={onSamples} />}
        {behind === 'game' && <GameTab />}
        {behind === 'ship' && <ShipTab onInstall={onInstall} onShare={onShare} onPublish={onPublish} onSamples={onSamples} />}
      </div>
    </>
  )
}

/** The bar between the view and the panel: drag it, or use the arrow keys, to size the panel; double-click for the usual size. */
function PanelGrip({ onDrag }: { onDrag: (width: number | null) => void }) {
  const width = usePrefs((s) => s.panelWidth)
  const from = useRef<{ x: number; w: number; now: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const end = () => {
    const d = from.current
    from.current = null
    setDragging(false)
    if (d) setPrefs({ panelWidth: d.now })
    onDrag(null)
  }
  return (
    <div className={'side-grip' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical" tabIndex={0} aria-label="Side panel width" aria-controls="side"
      aria-valuenow={width} aria-valuemin={PANEL_WIDTH.min} aria-valuemax={PANEL_WIDTH.max} title="Drag to make the panel wider or narrower. Double-click for the usual width."
      // (A double click would select the text beside it; the focus is given by hand, as that's lost with it.)
      onMouseDown={(e) => { e.preventDefault(); e.currentTarget.focus() }}
      onPointerDown={(e) => {
        if (e.button) return
        e.currentTarget.setPointerCapture(e.pointerId)
        // From what it takes now: a small window can hold it narrower than the width chosen.
        const w = document.getElementById('side')?.offsetWidth ?? width
        from.current = { x: e.clientX, w, now: clampWidth(w) }
        setDragging(true)
      }}
      onPointerMove={(e) => {
        const d = from.current
        if (!d) return
        d.now = clampWidth(d.w + d.x - e.clientX)
        onDrag(d.now)
      }}
      onPointerUp={end} onLostPointerCapture={end}
      onDoubleClick={() => setPrefs({ panelWidth: DEFAULTS.panelWidth })}
      onKeyDown={(e) => {
        const w = widthFor(e.key, width)
        if (w === null || e.ctrlKey || e.altKey || e.metaKey) return
        // (The arrows would move what's selected too.)
        e.preventDefault()
        setPrefs({ panelWidth: w })
      }} />
  )
}

/** Puts the panel's width on the page: the messages and the chat, which sit beside it, are outside the editor. */
function usePanelWidth(shown: boolean, dragged: number | null) {
  const kept = usePrefs((s) => s.panelWidth), width = dragged ?? kept
  useLayoutEffect(() => {
    // Larger text needs more room, and the view always keeps half the window.
    document.documentElement.style.setProperty('--side-w', shown ? `min(max(${width}px, calc(${PANEL_WIDTH.min}px * var(--text-scale))), 50vw)` : '0px')
    return () => { document.documentElement.style.removeProperty('--side-w') }
  }, [shown, width])
}

type MenuItem = { label: ReactNode; on?: boolean; run: () => void; title?: string; disabled?: boolean } | null

/** A small drop-down menu; null items are separators. */
function Menu({ label, items, title, right, plain, name }: { label: ReactNode; items: MenuItem[]; title?: string; right?: boolean; plain?: boolean; name?: string }) {
  const [open, setOpen] = useState(false)
  const { list, onKeyDown } = useMenuKeys(open, () => setOpen(false))
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  return (
    <div className="menu-wrap" onPointerDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
      <button className={'sm' + (open ? ' on' : '')} onClick={() => setOpen(!open)} title={title} aria-label={name} aria-haspopup="menu" aria-expanded={open}>{label}{!plain && ' ▾'}</button>
      {open && (
        <div ref={list} className={'menu' + (right ? ' right' : '')} role="menu">
          {items.map((it, i) => it ? (
            <button key={i} role={it.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={it.on} title={it.title} disabled={it.disabled} className="menu-item" onClick={() => { it.run(); setOpen(false) }}>
              <span className="check">{it.on ? '✓' : ''}</span>{it.label}
            </button>
          ) : <hr key={i} />)}
        </div>
      )}
    </div>
  )
}

/** The window is too narrow for every word in the bar (half a screen, a small tablet, or larger text): the same controls, shorter. */
function useTight(): boolean {
  const size = usePrefs((s) => s.textSize)
  const query = () => (typeof matchMedia === 'function' ? matchMedia(`(max-width: ${{ small: 1150, normal: 1150, large: 1320, largest: 1480 }[size]}px)`) : null)
  const [tight, setTight] = useState(() => !!query()?.matches)
  useEffect(() => {
    const q = query()
    if (!q) return
    const on = () => setTight(q.matches)
    on()
    q.addEventListener('change', on)
    return () => q.removeEventListener('change', on)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size])
  return tight
}

function TopBar({ actions, compact }: { actions: PaletteActions; compact: boolean }) {
  const tight = useTight()
  const navigate = useNavigate()
  const name = useEditor((s) => s.project!.name)
  const remix = useEditor((s) => s.project!.remix_of)
  const saveState = useEditor((s) => s.saveState)
  const notSaving = useEditor((s) => s.saveProblem !== null)
  const canUndo = useEditor((s) => s.past.length > 0)
  const canRedo = useEditor((s) => s.future.length > 0)
  const undoLabel = useEditor((s) => s.past[s.past.length - 1]?.label)
  const wireframe = useEditor((s) => s.wireframe)
  const snap = useEditor((s) => s.snap)
  const freeCam = useEditor((s) => s.freeCam)
  const plan = useEditor((s) => s.plan)
  const layered = useEditor((s) => s.layeredLook)
  const lightReach = useEditor((s) => s.lightReach)
  const collision = useEditor((s) => s.collisionView)
  const walking = useEditor((s) => s.walking)
  const doubleSided = useEditor((s) => s.project!.settings.double_sided)
  const allSettings = useEditor((s) => s.allSettings)
  const update = useEditor((s) => s.update)
  const historyOpen = useOverlays((s) => s.history)
  const cloud = useCloudItem((s) => s.item)
  const look = useLook()
  const panelOpen = usePrefs((s) => s.panelOpen), quickBar = usePrefs((s) => s.quickBar)
  const openMap = useRef<HTMLInputElement>(null)
  const st = useEditor.getState
  const history: MenuItem[] = [
    { label: 'Undo history', on: historyOpen, run: () => toggleOverlay('history'), title: 'Every step since you opened the map; click one to go back to it' },
    { label: withKey('Saved versions…', 'versions'), run: () => toggleOverlay('versions', true), title: 'Keep a copy of the map and restore it later' },
  ]
  const view: MenuItem[] = [
    { label: 'Wireframe', on: wireframe, run: () => st().set({ wireframe: !wireframe }), title: 'Show the triangles' },
    { label: 'Show collision', on: collision === 'faces', run: () => st().set({ collisionView: collision === 'faces' ? 'off' : 'faces' }), title: 'Green = solid, red = players pass through' },
    { label: 'Layered surfaces (preview)', on: layered, run: () => st().set({ layeredLook: !layered }), title: 'Draws your shapes and prefabs the way the game\'s own surfaces avoid repeating: an even base tile with soft grime every 10-15 m and a gentle colour change every 100 m. Only in this view: your textures and the exported map stay as they are.' },
    { label: "Show every light's reach", on: lightReach, run: () => st().set({ lightReach: !lightReach }), title: 'A circle round each light, as far as it shines. Off: only for the light you pick or point at.' },
    { label: 'Show both sides of walls', on: doubleSided, run: () => update('Show both sides', (d) => { d.settings.double_sided = !doubleSided }), title: 'In the game, surfaces normally show from the front only. On also shows their backs.' },
    null,
    { label: withKey('Plan view', 'plan'), on: plan, run: () => st().set({ plan: !plan }), title: 'The map from straight above, flat: drag to slide, scroll to zoom' },
    { label: 'Free camera (like the desktop app)', on: freeCam, run: () => st().set({ freeCam: !freeCam }), title: `Hold the right mouse button to look around, ${keyRow(FLY)} to fly, ${keyRow(['fly-down', 'fly-up'], '/')} down and up, ${mainKey('fly-fast')} faster, mouse wheel sets the speed` },
    { label: withKey('Zoom to selection', 'focus'), run: () => getViewer()?.focusSelection() },
    { label: 'See the whole map', run: () => getViewer()?.frameAll() },
    null,
    ...(compact ? [] : [
      { label: 'Side panel', on: panelOpen, run: () => setPrefs({ panelOpen: !panelOpen }) },
      { label: 'Quick bar', on: quickBar, run: () => setPrefs({ quickBar: !quickBar }), title: 'Nine favourite tools and pieces at the bottom of the view, on keys 1 to 9' },
    ]),
    { label: 'Show guide grid', on: getViewer()?.gridShown ?? true, run: () => { const v = getViewer(); v?.showGrid(!v.gridShown) }, title: 'The guide lines under the map: only a guide, not part of the map' },
  ]
  const lighting: MenuItem[] = [
    { label: 'Game lighting (as in the game)', on: look.mode === 'game', run: () => setLook({ mode: 'game' }), title: "The game's sun, fill light, shadows and fog" },
    { label: 'Bright editor lighting', on: look.mode === 'editor', run: () => setLook({ mode: 'editor' }), title: 'Even, bright light for building: not how the game looks' },
    null,
    ...PRESETS.map((p) => ({ label: p.label, on: look.mode === 'game' && look.preset === p.key, run: () => { void choosePreset(p.key) }, title: p.key === 'noon' ? 'How every map with always-clear weather looks in the game' : 'Read from your own game files' })),
    null,
    { label: 'Shadows', on: look.shadows, run: () => setLook({ shadows: !look.shadows }), title: 'The sun casts shadows, as in the game' },
    { label: 'Fog while editing', on: look.fogWhileEditing, run: () => setLook({ fogWhileEditing: !look.fogWhileEditing }), title: "The game's fog in the editor too (always on when you walk or play)" },
    { label: 'SRMaxDetail look', on: look.maxDetail, run: () => setLook({ maxDetail: !look.maxDetail }), title: 'How the game looks with the SRMaxDetail mod installed (darker shade, brighter sun)' },
  ]
  const more: MenuItem[] = [
    ...(compact ? [
      { label: '🎮 Play in browser', run: actions.playHere },
      { label: '▶ Install in game', run: actions.install },
      null,
    ] : []),
    { label: '🔗 Share…', run: actions.share, title: 'A link anyone can open to play this map in their browser, no game or account needed' },
    ...(AI_AVAILABLE ? [{ label: '✨ Ask AI', run: actions.ai, title: 'Describe a change in your own words' }] : []),
    ...(cloud ? [{ label: <><span className={'status-dot' + (cloud.tone ? ' ' + cloud.tone : '')} />{cloud.label.replace(/^☁ /, '')}</>, run: cloud.run, title: cloud.title, disabled: cloud.busy }] : []),
    ...(actions.publish ? [{ label: 'Publish to the Showcase…', run: actions.publish }] : []),
    null,
    { label: 'Open map…', run: () => openMap.current?.click(), title: 'Open another finished map folder (from SaintsReborn/dist/maps) to edit it or add the game\'s sky; this map stays as it is. You can also drop a map folder or zip on the 3D view.' },
    { label: withKey('Find anything…', 'palette'), run: () => toggleOverlay('palette', true), title: 'Search tools, prefabs, settings and actions' },
    null,
    ...(compact ? [
      { label: withKey('Snap', 'snap'), on: snap, run: () => st().set({ snap: !snap }) },
    ] : []),
    ...(compact || tight ? [...history, null] : []),
    { label: 'Take the tour', run: actions.tour },
    { label: withKey('Keyboard, mouse and touch', 'keys'), run: () => toggleOverlay('keys', true) },
    { label: 'Settings and keys…', run: () => leaveFor('/settings'), title: 'Text size, your own keys, camera speed and what new maps start with' },
    null,
    { label: 'Show all settings', on: allSettings, run: () => st().set({ allSettings: !allSettings }), title: 'Opens every "More settings" in the side panel and shows the build log' },
  ]
  // The browser refuses to save: leaving would drop what only this tab has, so it asks first.
  const leave = (e: ReactMouseEvent) => {
    if (useEditor.getState().saveProblem !== 'failed') return
    e.preventDefault()
    leaveFor('/')
  }
  const leaveFor = (to: string) => {
    if (useEditor.getState().saveProblem !== 'failed') { navigate(to); return }
    void confirmDialog('Leave without saving?', "Your last changes to this map couldn't be saved. Download a backup first (the note under the top bar), or they may be lost.", { confirm: 'Leave anyway', danger: true }).then((yes) => { if (yes) navigate(to) })
  }
  return (
    <div className="editor-bar">
      <div className="bar-group">
        <Link to="/" className="btn quiet icon" title="My work" aria-label="Back to my work" onClick={leave}>←</Link>
        <input className="name" value={name} onChange={(e) => update('Rename map', (d) => { d.name = e.target.value }, { merge: 'project-name' })} aria-label="Map name" />
        {!compact && <span className={'save-state' + (notSaving ? ' bad' : '')} aria-live="polite">{notSaving ? 'Not saved' : ({ saved: 'Saved', saving: 'Saving…', unsaved: 'Edited', error: 'Not saved' } as const)[saveState]}</span>}
        {remix && !compact && <span className="chip" title={`Remix of ${remix.title} by ${remix.author}`}>remix</span>}
        <div className="btn-group">
          <button className="sm" disabled={!canUndo} onClick={() => st().undo()} title={withKey(undoLabel ? `Undo ${undoLabel}` : 'Undo', 'undo')} aria-label="Undo">↶{compact || tight ? '' : ' Undo'}</button>
          <button className="sm" disabled={!canRedo} onClick={() => st().redo()} title={withKey('Redo', 'redo')} aria-label="Redo">↷</button>
        </div>
        {!compact && !tight && <Menu label="History" title="Undo history and saved versions" items={history} />}
      </div>
      {!compact && (
        <div className="bar-group">
          <button className={'sm' + (snap ? ' on' : '')} aria-pressed={snap} onClick={() => st().set({ snap: !snap })} title={withKey('Line things up on a grid and turn in 15° steps', 'snap')}>Snap</button>
          <Menu label="View" items={view} />
          <Menu label={tight ? '☀' : look.mode === 'game' ? '☀ Lighting' : 'Lighting'} name="Lighting" title="Light the view as the game does, at the time of day and weather you pick" items={lighting} />
        </div>
      )}
      <span className="spacer" />
      <div className="bar-group">
        {compact
          ? <button className={'sm' + (walking ? ' on' : '')} onClick={actions.walk} title="Walk the map at player height" aria-label="Walk">🚶</button>
          : (
            <div className="try-it" role="group" aria-label="Try it">
              {!tight && <span className="try-label">Try it</span>}
              <button className={'sm' + (walking ? ' on' : '')} onClick={actions.walk} title="Walk the map at player height, like in the game">🚶 Walk</button>
              <button className="sm" onClick={actions.playHere} aria-label="Play in browser" title="Play this map in the browser: weapons to pick up, timed runs, works on phones">🎮 {tight ? 'Play' : 'Play in browser'}</button>
            </div>
          )}
        {!compact && <button className="primary" data-tour="play" onClick={actions.install} title="Build the map and put it in your game">▶ Install in game</button>}
        <Menu label="⋯" name="More" plain right title="More: share, Ask AI, sync, publish, help, Show all settings" items={more} />
      </div>
      <input ref={openMap} type="file" hidden {...({ webkitdirectory: '', directory: '' } as object)}
        onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) openMapFiles(f).catch(toastError) }} />
    </div>
  )
}

function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  return <div className="sheet-head"><b className="grow">{title}</b><button className="sm quiet icon" onClick={onClose} aria-label={'Close ' + title.toLowerCase()}>✕</button></div>
}

/** Phones: the bar along the bottom that opens the tools and the panel as sheets. */
function PhoneDock({ sheet, setSheet }: { sheet: 'none' | 'tools' | 'side'; setSheet: (s: 'none' | 'tools' | 'side') => void }) {
  const tool = useEditor((s) => s.tool)
  const gizmo = useEditor((s) => s.gizmo)
  const current = TOOL_ENTRIES.find((e) => (e.tool === 'select' ? tool === 'select' && e.gizmo === gizmo : tool === e.tool))
  return (
    <div className="phone-dock">
      <button className={sheet === 'tools' ? 'on' : ''} onClick={() => setSheet(sheet === 'tools' ? 'none' : 'tools')} aria-expanded={sheet === 'tools'}>🧰 Tools{current ? `: ${current.short}` : ''}</button>
      <button className={sheet === 'side' ? 'on' : ''} onClick={() => setSheet(sheet === 'side' ? 'none' : 'side')} aria-expanded={sheet === 'side'}>☰ Panel</button>
    </div>
  )
}

function PhoneBanner({ onPlay }: { onPlay: () => void }) {
  const [shown, setShown] = useState(() => { try { return sessionStorage.getItem('sr1-phone-banner') !== '0' } catch { return true } })
  if (!shown) return null
  const hide = () => { try { sessionStorage.setItem('sr1-phone-banner', '0') } catch { /* private window */ } setShown(false) }
  return (
    <div className="phone-banner" role="note">
      <span className="grow">Best on a computer · <button className="link" onClick={onPlay}>Play this map</button></span>
      <button className="sm quiet icon" onClick={hide} aria-label="Hide this note">✕</button>
    </div>
  )
}

function LogBar() {
  const logs = useEditor((s) => s.logs)
  const [open, setOpen] = useState(false)
  const [pyStatus, setPyStatus] = useState(py.status)
  const pre = useRef<HTMLPreElement>(null)
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight }, [logs, open])
  useEffect(() => py.onStatus(setPyStatus), [])
  useEffect(() => { if (logs.length && /fail|error/i.test(logs[logs.length - 1])) setOpen(true) }, [logs])
  const busy = pyStatus !== 'ready' && pyStatus !== 'idle' && !pyStatus.startsWith('error')
  return (
    <div className="logbar">
      {busy && <div className="progress"><div /></div>}
      <header>
        <span className="section-title">Build log</span>
        <span className="grow faint ellipsis">{logs[logs.length - 1] || 'Ready'}</span>
        <span className="row small faint" title="Map builder (Python) status">
          <span className={'status-dot ' + (pyStatus === 'ready' ? 'ok' : pyStatus.startsWith('error') ? 'bad' : 'warn')} />
          {pyStatus === 'ready' ? 'Builder ready' : pyStatus === 'idle' ? 'Builder idle' : pyStatus}
        </span>
        <button className="sm quiet" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>
      </header>
      {open && <pre ref={pre}>{logs.join('\n') || 'Nothing logged yet.'}</pre>}
    </div>
  )
}
