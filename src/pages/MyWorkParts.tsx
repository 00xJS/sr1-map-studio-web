// What My work opens on a click: the folders, the backup of everything, and Recently deleted.
import { useState } from 'react'
import { downloadBlob } from '../lib/exporter'
import { fmtBytes } from '../lib/files'
import { addFolder, MAX_FOLDER_NAME, removeFolder, renameFolder, setFolder, type BinItem, type Folder, type Folders, type WorkKind } from '../lib/myWork'
import { confirmDialog, FileButton, infoDialog, Modal, timeAgo, useBusy } from '../ui'
import { Thumb } from './MyWork'

function FolderRow({ folder, count, onChanged }: { folder: Folder; count: number; onChanged: () => Promise<void> }) {
  const [name, setName] = useState(folder.name)
  const [run, busy] = useBusy()
  const changed = name.trim() !== '' && name.trim() !== folder.name
  const rename = () => { if (changed) void run(async () => { await renameFolder(folder.id, name); await onChanged() }) }
  return (
    <li>
      <input aria-label={`Name of the folder ${folder.name}`} value={name} maxLength={MAX_FOLDER_NAME} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') rename() }} />
      <span className="small muted">{count === 1 ? '1 thing in it' : count ? `${count} things in it` : 'Empty'}</span>
      <button className="sm" disabled={!changed || busy} onClick={rename}>Rename</button>
      <button className="sm quiet" disabled={busy} aria-label={`Remove the folder ${folder.name}`} onClick={() => void run(async () => { await removeFolder(folder.id); await onChanged() })}>Remove</button>
    </li>
  )
}

/** `put`: something waiting to go into the folder made here. */
export function FoldersDialog({ folders, count, put, onChanged, onClose }: { folders: Folders; count: (id: string) => number; put?: { kind: WorkKind; id: string; name: string }; onChanged: () => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState('')
  const [run, busy] = useBusy()
  const make = () => void run(async () => {
    const f = await addFolder(name)
    if (put) await setFolder(put.kind, put.id, f.id)
    setName('')
    await onChanged()
    if (put) onClose()
  })
  return (
    <Modal title={put ? `New folder for “${put.name}”` : 'Folders'} onClose={onClose}>
      <form className="folder-new" onSubmit={(e) => { e.preventDefault(); make() }}>
        <input autoFocus aria-label="Name for a new folder" placeholder="Name" value={name} maxLength={MAX_FOLDER_NAME} onChange={(e) => setName(e.target.value)} />
        <button className="primary" disabled={!name.trim() || busy}>Make folder</button>
      </form>
      {!put && !!folders.list.length && <>
        <ul className="folder-rows">{folders.list.map((f) => <FolderRow key={f.id + f.name} folder={f} count={count(f.id)} onChanged={onChanged} />)}</ul>
        <p className="small muted">Removing a folder keeps everything that was in it.</p>
      </>}
    </Modal>
  )
}

/** Loads a backup of everything and says what came of it. */
export async function loadAndTell(file: File, onProgress?: (text: string) => void) {
  const { loadBackup, loadedText } = await import('../lib/backup')
  const r = await loadBackup(file, onProgress)
  void infoDialog('Backup loaded', loadedText(r))
}

export function BackupDialog({ count, onLoaded, onClose }: { count: { maps: number; missions: number }; onLoaded: () => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState('')
  const [made, setMade] = useState('')
  const [run, busy] = useBusy()
  const work = (f: () => Promise<void>) => void run(async () => { setMade(''); try { await f() } finally { setText('') } })
  const make = () => work(async () => {
    const { makeBackup, thingsText } = await import('../lib/backup')
    const b = await makeBackup(setText)
    downloadBlob(b.file, `Map Studio backup ${new Date().toISOString().slice(0, 10)}.zip`)
    setMade(`The backup is in your downloads: ${thingsText(b.maps, b.missions)}, ${fmtBytes(b.file.size)}.`
      + (b.missing.length ? ` Some files aren't on this device, so they aren't in it: ${b.missing.slice(0, 8).join(', ')}${b.missing.length > 8 ? ` and ${b.missing.length - 8} more` : ''}.` : ''))
  })
  const load = (f: File) => work(async () => {
    try { await loadAndTell(f, setText) } finally { await onLoaded() }
    onClose()
  })
  return (
    <Modal title="Back up everything" onClose={busy ? undefined : onClose} footer={<>
      <FileButton accept=".zip" disabled={busy} onFiles={([f]) => load(f)}>Load a backup…</FileButton>
      <button className="primary" disabled={busy || !(count.maps + count.missions)} onClick={make}>Make the backup</button>
    </>}>
      <p>One file with all your maps and missions, their files, pictures and folders. Keep it somewhere safe. To have everything in another browser or the desktop version too, choose <b>Open or import…</b> there, then <b>Backup or project file…</b>, and pick this file.</p>
      <p className="muted">Loading a backup adds what isn't here yet. It never changes or removes anything you have.</p>
      <p className="small muted">Not in the backup: Recently deleted, saved versions, My prefabs and your settings. Objects from your game are read from the game again on the other side.</p>
      {busy && <div className="col" role="status"><div className="progress"><div /></div><span className="small muted">{text || 'Working…'}</span></div>}
      {made && <div className="callout ok" role="status">{made}</div>}
    </Modal>
  )
}

export function Bin({ items, onPutBack, onForGood }: { items: BinItem[]; onPutBack: (key: string) => void; onForGood: (keys: string[]) => void }) {
  const forGood = async (which: BinItem[]) => {
    const cloud = which.some((e) => e.cloud)
    const ok = await confirmDialog(which.length === 1 ? `Delete “${which[0].name}” for good?` : `Delete all ${which.length} for good?`,
      `This can't be undone.${cloud ? ` ${which.length === 1 ? 'Its copy' : 'Copies'} in your cloud stay${which.length === 1 ? 's' : ''}.` : ''}`, { confirm: 'Delete for good', danger: true })
    if (ok) onForGood(which.map((e) => e.key))
  }
  return (
    <details className="work-bin" data-find="bin">
      <summary>Recently deleted: {items.length}, kept for 30 days</summary>
      <ul>
        {items.map((e) => (
          <li key={e.key}>
            <Thumb blob={e.thumbnail} none={e.kind === 'map' ? 'No preview' : 'Mission'} />
            <div className="what">
              <b>{e.name}</b>
              <span className="small muted">{e.kind === 'map' ? 'Map' : 'Mission'}, deleted {timeAgo(e.deleted_at)} · {e.days === 1 ? '1 day' : `${e.days} days`} left{e.cloud ? ' · also in your cloud' : ''}</span>
            </div>
            <div className="row">
              <button className="sm" aria-label={`Put back ${e.name}`} onClick={() => onPutBack(e.key)}>Put back</button>
              <button className="sm quiet" aria-label={`Delete ${e.name} for good`} onClick={() => void forGood([e])}>Delete for good</button>
            </div>
          </li>
        ))}
      </ul>
      {items.length > 1 && <button className="sm" onClick={() => void forGood(items)}>Delete all for good</button>}
    </details>
  )
}
