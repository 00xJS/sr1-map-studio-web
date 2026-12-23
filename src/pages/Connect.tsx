// "Connect your game": everything this browser can be connected to, a row each, with what it unlocks (lib/setup.ts):
// the data pack, the game folder and the game library read from it, the maps folder to install into, and an AI key.
// Nothing here is uploaded; the site hosts no game files.
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { DATAPACK, GROUP_LABELS, importDataPackFiles, importDataPackZip, type DataPackGroup, type ImportReport } from '../lib/datapack'
import { db, requestPersistence } from '../lib/db'
import { py } from '../lib/py'
import { fmtBytes } from '../lib/files'
import { reloadPropLibrary } from '../lib/propLibrary'
import { FileButton, Kewizzle, confirmDialog, infoDialog, useBusy } from '../ui'
import { UNLOCKS, refreshSetup, useSetup, type SetupItem } from '../lib/setup'
import { folderPickerSupported, forgetGameFolder, pickGameFolder } from '../lib/sr1char/folder'
import { forgetMapsFolder, installSupported, mapsFolder } from '../lib/install'
import { buildIndex, useGameObjects } from '../lib/gameObjects/client'
import { NoFolders, canReadGame } from './NeedsSetup'
import { AI_AVAILABLE, KEPT_IN, PORTABLE, SITE_URL } from '../lib/portable'

// The key form needs the AI's whole vocabulary (every prefab): loaded when opened.
const KeySetup = lazy(() => import('../editor/AiKey').then((m) => ({ default: m.KeySetup })))

const sizeOf = (g: DataPackGroup) => Object.values(DATAPACK).filter((e) => e.group === g).reduce((n, e) => n + e.size, 0)

/** One thing to connect: whether it is, what it unlocks, and how. */
function Row({ id, ok, status, children }: { id: SetupItem; ok: boolean | null; status: ReactNode; children?: ReactNode }) {
  const u = UNLOCKS[id]
  return (
    <section className="card connect-row" id={id}>
      <div className="row between wrap">
        <h3 className="row" style={{ gap: 8 }}><span className={'status-dot ' + (ok ? 'ok' : ok === false ? 'warn' : '')} />{u.label}</h3>
        <span className="small muted">{status}</span>
      </div>
      <p className="small muted"><b>Unlocks:</b> {u.unlocks}</p>
      {children}
    </section>
  )
}

export default function Connect() {
  const s = useSetup((x) => x)
  const lib = useGameObjects()
  const [progress, setProgress] = useState('')
  const [report, setReport] = useState<ImportReport | null>(null)
  const [keyOpen, setKeyOpen] = useState(false)
  const [run, busy] = useBusy()
  const { hash } = useLocation()
  // A prompt elsewhere links straight to its row.
  useEffect(() => { if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }) }, [hash, s.loaded])

  const load = (fn: () => Promise<ImportReport>) => run(async () => {
    setReport(null)
    const r = await fn().finally(() => setProgress(''))
    setReport(r)
    await refreshSetup()
    void requestPersistence()
    await py.remountDataPack().catch(() => {})
    void reloadPropLibrary()
  })

  const selfTest = () => run(async () => {
    setProgress('Running exporter self-test…')
    try {
      const out = await py.call<string>('run_self_test')
      await infoDialog('Self-test passed', <pre>{out}</pre>)
    } finally { setProgress('') }
  })

  const status = s.datapack
  // The desktop version found the game (its full path, where a picked folder only has a name): nothing to choose or forget.
  const found = PORTABLE && !!s.gameFolder?.name.includes('\\')
  return (
    <div className="page page-narrow">
      <div className="col">
        <h1>Connect your game</h1>
        <p className="muted">Map Studio {PORTABLE ? 'runs on your PC and comes with' : 'works in your browser and hosts'} no game files. Connect what you have on this device to put maps in your game and to build with real game pieces. Everything stays {KEPT_IN}; nothing is uploaded.</p>
      </div>

      {s.loaded && !status?.ready && (
        <div className="callout">
          <div className="col small">
            <b>What you need to put a map in your game</b>
            <ol style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4 }}>
              <li><b>Saints Reborn</b> on a Windows PC. Maps go in its <code>dist\maps</code> folder.</li>
              <li><b>Kewizzle's original SR1 Map Studio</b>, version 1.13 or 1.15. You don't have to install or open it: Map Studio takes a few files from it, once. That's the data pack below.</li>
              {!PORTABLE && <li><b>Chrome or Edge</b>, if you want maps installed for you. Other browsers download a zip to unpack.</li>}
            </ol>
            <span>Building, walking and saving maps works without any of this.</span>
          </div>
        </div>
      )}

      <Row id="datapack" ok={s.loaded ? !!status?.ready : null} status={!s.loaded ? 'Checking…' : status?.ready ? 'Loaded' : 'Not loaded'}>
        <p className="small muted">The files every map is built from, such as an empty map, glass and skies. Choose the zip of Kewizzle's original <b>SR1 Map Studio</b> (1.13 or 1.15; 1.15 also has more objects), or the folder you unpacked it to. Map Studio takes what it needs and checks that each file is the right one.{PORTABLE && ' If it finds that zip or folder on this PC when it starts, it does this for you.'}</p>
        {s.loaded && !status?.ready && <p className="small muted"><b>Don't have it?</b> It contains Saints Row files, so Map Studio can't include it or offer it as a download. It was made by <Kewizzle />: their channel is the place to look or ask.</p>}
        <div className="row wrap">
          <FileButton className="primary sm" accept=".zip" disabled={busy} onFiles={([f]) => load(() => importDataPackZip(f, setProgress))}>Choose zip…</FileButton>
          <FileButton className="sm" directory disabled={busy} onFiles={(f) => load(() => importDataPackFiles(f, setProgress))}>Choose folder…</FileButton>
          {progress && <span className="small muted">{progress}</span>}
        </div>
        {report && (
          <div className={'callout ' + (report.mismatched.length ? 'warn' : 'ok')}>
            <div className="col">
              <span>Loaded {report.added.length} files.</span>
              {report.mismatched.length > 0 && <span className="small">{report.mismatched.length} files weren't the original files and were skipped: {report.mismatched.join(', ')}</span>}
            </div>
          </div>
        )}
        {status && (
          <details>
            <summary className="small">What's loaded</summary>
            {(Object.keys(GROUP_LABELS) as DataPackGroup[]).map((g) => {
              const st = status.groups[g]
              const done = st && st.have === st.total
              return (
                <div key={g} className="row">
                  <span className={'status-dot ' + (done ? 'ok' : st?.have ? 'warn' : g === 'required' ? 'bad' : '')} />
                  <span className="grow small">{GROUP_LABELS[g]}</span>
                  <span className="small faint">{st?.have ?? 0}/{st?.total ?? 0} files · {fmtBytes(sizeOf(g))}</span>
                </div>
              )
            })}
            <div className="row wrap" style={{ marginTop: 6 }}>
              <button className="sm" disabled={busy || !status.ready} onClick={selfTest}>Run exporter self-test</button>
              <button className="sm quiet" disabled={busy} onClick={async () => {
                if (!(await confirmDialog('Remove data pack?', 'This deletes the loaded reference files from Map Studio. Your maps are not affected.', { confirm: 'Remove', danger: true }))) return
                await db.clearDataPack(); await refreshSetup(); void reloadPropLibrary()
              }}>Remove{PORTABLE ? '' : ' from this browser'}</button>
            </div>
          </details>
        )}
      </Row>

      <Row id="gameFolder" ok={s.loaded ? !!s.gameFolder : null} status={s.gameFolder ? <>“{s.gameFolder.name}”{s.gameFolder.ready ? '' : ' · the browser asks again next time'}</> : s.loaded ? 'Not chosen' : 'Checking…'}>
        <p className="small muted">{found ? 'Found on this PC. If you play from another copy of Saints Reborn, choose that one.' : <>Your Saints Reborn folder (or <code>dist\game\packfiles</code> inside it). {PORTABLE ? 'Map Studio looked in the usual places and didn\'t find it.' : 'The browser reads the packfiles it needs by byte range and remembers the folder, never the files.'}</>}</p>
        <div className="row wrap">
          {folderPickerSupported()
            ? <button className="sm primary" disabled={busy} onClick={() => run(async () => { await pickGameFolder(); await refreshSetup() })}>{s.gameFolder ? 'Choose another folder…' : 'Choose folder…'}</button>
            : <span className="small faint">This browser can't remember folders (Chrome and Edge can). Pick the files where each feature asks for them.</span>}
          {s.gameFolder && !found && <button className="sm quiet" disabled={busy} onClick={() => run(async () => { await forgetGameFolder(); await refreshSetup() })}>Forget</button>}
        </div>
      </Row>

      <Row id="library" ok={lib.status === 'ready' && !!lib.entries?.length} status={lib.entries ? `${lib.entries.length.toLocaleString()} models` : lib.status === 'indexing' ? 'Reading…' : 'Not read'}>
        <p className="small muted">An index of the models in your game, read once from the game folder and kept {KEPT_IN}. Only its index is stored; the models are read from your files when a map needs them.</p>
        <div className="row wrap">
          {lib.status === 'indexing'
            ? <span className="small"><b>Reading your game ({lib.progress ? `${lib.progress.done}/${lib.progress.total || '…'}` : '…'})</b></span>
            : !canReadGame() ? <NoFolders /> : <button className="sm primary" disabled={busy} onClick={() => run(async () => { await buildIndex(true); await refreshSetup() })}>{lib.entries ? 'Read it again' : 'Read my game library'}</button>}
          {lib.entries && <Link to="/game-pieces" className="small">Check which models it picks →</Link>}
          {lib.error && <span className="small warn">{lib.error}</span>}
        </div>
      </Row>

      <Row id="mapsFolder" ok={s.loaded ? !!s.mapsFolder : null} status={s.mapsFolder ? `“${s.mapsFolder}”` : s.loaded ? 'Not chosen' : 'Checking…'}>
        {found ? <p className="small muted" style={{ margin: 0 }}>Found with your game.</p> : <div className="row wrap">
          {installSupported()
            ? <button className="sm primary" disabled={busy} onClick={() => run(async () => { await mapsFolder(true); await refreshSetup() })}>{s.mapsFolder ? 'Choose another folder…' : 'Choose SaintsReborn/dist/maps…'}</button>
            : <span className="small faint">This browser can't write to folders (Chrome and Edge can): Install in game downloads a zip to unpack there instead.</span>}
          {s.mapsFolder && <button className="sm quiet" disabled={busy} onClick={() => run(async () => { await forgetMapsFolder(); await refreshSetup() })}>Forget</button>}
        </div>}
      </Row>

      {!AI_AVAILABLE ? <div className="callout"><span className="small">Build maps by talking to an AI app on this PC, like Claude: set it up in <Link to="/settings">Settings</Link>. The built-in assistant (<b>Ask AI</b>) needs the <a href={SITE_URL} target="_blank" rel="noreferrer">online version</a>.</span></div> : <Row id="aiKey" ok={s.loaded ? s.aiKey : null} status={s.aiKey ? 'Saved in this browser' : s.loaded ? 'None' : 'Checking…'}>
        {keyOpen
          ? <Suspense fallback={<span className="small muted">Loading…</span>}><KeySetup onSaved={() => { setKeyOpen(false); void refreshSetup() }} onCancel={() => { setKeyOpen(false); void refreshSetup() }} /></Suspense>
          : <div className="row wrap"><button className="sm primary" onClick={() => setKeyOpen(true)}>{s.aiKey ? 'Change key or model' : 'Add your free NVIDIA key'}</button></div>}
      </Row>}

      <div className="callout">
        <div className="col small">
          <b>Why it works this way</b>
          <span>Exported Saints Row maps contain game data, so the hub only shares <i>projects</i>: your own models, textures, spawns and settings. Anyone who opens a shared map exports it with their own data pack. Files from your game install (like a CTS template or a map you import from the game) stay on your device too.</span>
        </div>
      </div>
    </div>
  )
}
