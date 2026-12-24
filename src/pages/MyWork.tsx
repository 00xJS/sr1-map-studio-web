// My work: the player's maps and missions in one list, with search, folders and Recently deleted. The home page shows
// it with both (or the maps), /missions with the missions. What only opens on a click loads then (MyWorkParts.tsx).
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { create } from 'zustand'
import { db, isFull, type ProjectRecord } from '../lib/db'
import { downloadBlob } from '../lib/exporter'
import { deleteForGood, deleteNow, freeName, listBin, missionCards, moveToBin, putBack, readFolders, setFolder, sweepBin, thingId, type BinItem, type Folders, type MissionCard, type WorkKind } from '../lib/myWork'
import { normalizeProject, uid } from '../lib/project'
import { sweepWalkFirst } from '../lib/walkFirst'
import { confirmDialog, timeAgo, toast, toastError } from '../ui'
import './myWork.css'

const FoldersDialog = lazy(() => import('./MyWorkParts').then((m) => ({ default: m.FoldersDialog })))
const BackupDialog = lazy(() => import('./MyWorkParts').then((m) => ({ default: m.BackupDialog })))
const Bin = lazy(() => import('./MyWorkParts').then((m) => ({ default: m.Bin })))

export type Show = 'all' | 'maps' | 'missions'
type MapCard = Omit<ProjectRecord, 'project'>
export interface Work { maps: MapCard[]; missions: MissionCard[]; folders: Folders; bin: BinItem[] }

/** Something changed what My work lists from outside it (a backup loaded from the header, Put back on a message). */
const CHANGED = 'sr1ms-work'
export const workChanged = () => { window.dispatchEvent(new Event(CHANGED)) }

export function useWork() {
  const [work, setWork] = useState<Work | null>(null)
  const [failed, setFailed] = useState(false)
  const refresh = useCallback(async () => {
    try {
      const [maps, missions, folders, bin] = await Promise.all([db.listProjects(), missionCards(), readFolders(), listBin()])
      setWork({ maps, missions, folders, bin })
      setFailed(false)
    } catch { setFailed(true) }
  }, [])
  useEffect(() => {
    // Cleared away first: a catalogue map walked but never started (walkFirst.ts), and what was deleted 30 days ago.
    void sweepWalkFirst().then(() => sweepBin()).catch(() => {}).finally(() => void refresh())
    const again = () => void refresh()
    window.addEventListener(CHANGED, again)
    return () => window.removeEventListener(CHANGED, again)
  }, [refresh])
  return { work, failed, refresh }
}

/** What is searched for and which folder is open: kept while the player goes into a map and back. */
const useView = create<{ q: string; folder: string }>(() => ({ q: '', folder: '' }))
const NO_FOLDER = '-'

export function Thumb({ blob, none = 'No preview yet' }: { blob?: Blob; none?: string }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    // A little later: the list can be read again while this picture is still loading.
    return () => { setTimeout(() => URL.revokeObjectURL(u), 5000) }
  }, [blob])
  return <div className="thumb">{url ? <img src={url} alt="" /> : <span>{none}</span>}</div>
}

/** Moves something to Recently deleted, with a way straight back. */
async function remove(kind: WorkKind, t: { id: string; name: string; cloud?: unknown }) {
  try {
    const key = await moveToBin(kind, t.id)
    if (key) toast(`“${t.name}” is in Recently deleted for 30 days.${t.cloud ? ' Its copy in your cloud stays.' : ''}`, 'info', 8000, { label: 'Put back', run: () => void putBack(key).then(workChanged, toastError) })
  } catch (e) {
    // No room even to move it: the player may be deleting to make some.
    if (isFull(e) !== true) throw e
    if (!(await confirmDialog('Delete it for good?', `The browser's storage is full, so there is no room to keep “${t.name}” in Recently deleted. This can't be undone.`, { confirm: 'Delete for good', danger: true }))) return
    await deleteNow(kind, t.id)
  }
}

const KINDS: [Show, string, string][] = [['all', 'All', '/'], ['maps', 'Maps', '/?show=maps'], ['missions', 'Missions', '/missions']]

/** `actions`: the page's ways to make or open something. */
export function MyWork({ work, show, actions, intro, refresh }: { work: Work; show: Show; actions: ReactNode; intro?: ReactNode; refresh: () => Promise<void> }) {
  const { q, folder } = useView()
  const [open, setOpen] = useState<null | 'folders' | 'backup' | { kind: WorkKind; id: string; name: string }>(null)
  const { maps, missions, folders, bin } = work
  const run = (f: () => Promise<unknown>) => void f().catch(toastError).finally(() => void refresh())

  const chosen = folder === NO_FOLDER || folders.list.some((f) => f.id === folder) ? folder : ''
  const folderOf = (kind: WorkKind, id: string) => { const f = folders.of[thingId(kind, id)]; return folders.list.some((x) => x.id === f) ? f : '' }
  const find = q.trim().toLowerCase()
  const all = [
    ...(show === 'missions' ? [] : maps.map((m) => ({ kind: 'map' as const, id: m.id, name: m.name, updated_at: m.updated_at, map: m, mission: null }))),
    ...(show === 'maps' ? [] : missions.map((m) => ({ kind: 'mission' as const, id: m.id, name: m.name, updated_at: m.updated_at, map: null, mission: m }))),
  ].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const shown = all.filter((t) => t.name.toLowerCase().includes(find) && (!chosen || folderOf(t.kind, t.id) === (chosen === NO_FOLDER ? '' : chosen)))
  const count = { all: maps.length + missions.length, maps: maps.length, missions: missions.length }

  const duplicate = async (id: string) => {
    const rec = await db.getProject(id)
    if (!rec) return
    const p = normalizeProject(structuredClone(rec.project))
    p.id = uid()
    p.name = freeName(rec.name + ' copy', maps.map((m) => m.name))
    p.updated_at = new Date().toISOString()
    await db.putProject({ id: p.id, name: p.name, updated_at: p.updated_at, project: p, thumbnail: rec.thumbnail, ...(rec.thumb_game ? { thumb_game: true } : {}) })
    const f = folderOf('map', id)
    if (f) await setFolder('map', p.id, f)
  }
  const backup = async (id: string) => {
    const rec = await db.getProject(id)
    if (!rec) return
    const { exportProjectZip } = await import('../lib/projectFiles')
    downloadBlob(await exportProjectZip(rec.project, rec.thumbnail, rec.thumb_game), `${rec.name.replace(/[^\w -]+/g, '') || 'map'}.sr1map.zip`)
  }

  return (
    <>
      <div className="row between wrap">
        <h1>My work</h1>
        <div className="row wrap">{actions}</div>
      </div>
      {intro}
      <div className="work-bar">
        <nav className="work-kinds" aria-label="What to show">
          {KINDS.map(([k, label, to]) => <Link key={k} to={to} aria-current={show === k ? 'page' : undefined}>{label} {count[k]}</Link>)}
        </nav>
        <input type="search" placeholder="Search by name" aria-label="Search my work by name" value={q} onChange={(e) => useView.setState({ q: e.target.value })} />
        {!!folders.list.length && (
          <select aria-label="Folder to show" value={chosen} onChange={(e) => useView.setState({ folder: e.target.value })}>
            <option value="">All folders</option>
            {folders.list.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            <option value={NO_FOLDER}>Not in a folder</option>
          </select>
        )}
        <button onClick={() => setOpen('folders')}>Folders…</button>
        <button data-find="backup" onClick={() => setOpen('backup')}>Back up everything…</button>
      </div>

      {!all.length ? <p className="muted">{show === 'maps' ? 'No maps yet.' : show === 'missions' ? 'No missions yet.' : 'No maps or missions yet.'}</p>
        : !shown.length ? <div className="row wrap"><span className="muted">Nothing matches.</span><button className="sm" onClick={() => useView.setState({ q: '', folder: '' })}>Show everything</button></div> : (
          <div className="grid-cards big">
            {shown.map((t) => {
              const to = (t.kind === 'map' ? '/editor/' : '/missions/') + t.id, name = t.name || 'Untitled'
              return (
                <div key={t.kind + t.id} className="map-card">
                  <Link to={to} aria-label={`Open ${name}`} style={{ color: 'inherit' }}>{t.map ? <Thumb blob={t.map.thumbnail} /> : <div className="thumb mission-face">Mission</div>}</Link>
                  <div className="body">
                    <Link to={to} className="title" title={name} style={{ color: 'inherit' }}>{name}</Link>
                    <span className="faint small">{t.mission ? `Mission, ${t.mission.steps} step${t.mission.steps === 1 ? '' : 's'} · ` : ''}Edited {timeAgo(t.updated_at)}{t.map?.cloud ? ' · in cloud' : ''}</span>
                    <div className="acts">
                      <Link to={to} className="btn sm primary">Open</Link>
                      {t.map && <button className="sm" onClick={() => run(() => duplicate(t.id))}>Duplicate</button>}
                      {t.map && <button className="sm" onClick={() => run(() => backup(t.id))} title="Download a .sr1map.zip backup with all files">Backup</button>}
                      <select aria-label={`Folder for ${name}`} value={folderOf(t.kind, t.id)} onChange={(e) => { const v = e.target.value; if (v === '+') setOpen({ kind: t.kind, id: t.id, name }); else run(() => setFolder(t.kind, t.id, v || null)) }}>
                        <option value="">No folder</option>
                        {folders.list.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        <option value="+">New folder…</option>
                      </select>
                      <button className="sm quiet" onClick={() => run(() => remove(t.kind, { id: t.id, name, cloud: t.map?.cloud }))}>Delete</button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

      <Suspense fallback={null}>
        {!!bin.length && <Bin items={bin} onPutBack={(key) => run(() => putBack(key))} onForGood={(keys) => run(() => deleteForGood(keys))} />}
        {(open === 'folders' || (open && typeof open === 'object')) && <FoldersDialog folders={folders} count={(id) => [...maps.map((m) => folderOf('map', m.id)), ...missions.map((m) => folderOf('mission', m.id))].filter((f) => f === id).length} put={typeof open === 'object' ? open : undefined} onChanged={refresh} onClose={() => setOpen(null)} />}
        {open === 'backup' && <BackupDialog count={count} onLoaded={refresh} onClose={() => setOpen(null)} />}
      </Suspense>
    </>
  )
}
