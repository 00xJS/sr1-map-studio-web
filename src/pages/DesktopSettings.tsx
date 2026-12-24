// The desktop version's own part of the Settings page, below what both versions have (Settings.tsx): updates, and
// connecting an AI app that builds on the open map (docs/DESKTOP.md).
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, timeAgo, toast, toastError } from '../ui'
import { fmtBytes } from '../lib/files'
import { useAiApp } from '../mcp/bridge'
import { checkForUpdate, checksAtStart, downloadUpdate, readUpdate, restartToUpdate, setChecksAtStart, useUpdate, type UpdateStatus } from '../lib/updates'

export default function DesktopSettings() {
  const status = useUpdate((s) => s.status)
  useEffect(() => { void readUpdate().catch(toastError) }, [])
  return (
    <>
      <Updates s={status} />
      <AiApps program={status?.program ?? ''} />
    </>
  )
}

const does = (f: () => Promise<void>) => () => void f().catch(toastError)

export function Updates({ s }: { s: UpdateStatus | null }) {
  const [auto, setAuto] = useState(checksAtStart)
  const [closing, setClosing] = useState(false)
  const mb = (n = 0) => fmtBytes(n)
  return (
    <section className="card col" id="updates">
      <div className="row between wrap">
        <h3>Updates</h3>
        <span className="small muted">{s ? `Version ${s.version}` : 'Checking…'}</span>
      </div>
      <div className="col" role="status">
        {s?.state === 'current' && <span className="small">You have the newest version.</span>}
        {s?.state === 'none' && <span className="small">No update has been published yet.</span>}
        {s?.state === 'error' && <span className="small warn">{s.error}</span>}
        {s?.state === 'available' && <span><b>Version {s.latest} is out</b> <span className="small muted">({mb(s.size)})</span></span>}
        {s?.state === 'downloading' && <span className="small">Downloading version {s.latest}: {mb(s.got)} of {mb(s.size)}</span>}
        {s?.state === 'ready' && <span className="small"><b>Version {s.latest} is ready.</b> Restart to use it. Your maps stay as they are.</span>}
      </div>
      {(s?.state === 'available' || s?.state === 'ready') && s.notes && <details><summary className="small">What's new</summary><pre className="small" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0' }}>{s.notes}</pre></details>}
      <div className="row wrap">
        {s?.state === 'available' ? <button className="primary sm" onClick={does(downloadUpdate)}>Download update</button>
          : s?.state === 'ready' ? <button className="primary sm" disabled={closing} onClick={does(async () => { setClosing(true); try { await restartToUpdate() } catch (e) { setClosing(false); throw e } })}>{closing ? 'Restarting…' : 'Restart and update'}</button>
            : <button className="primary sm" disabled={!s || s.state === 'checking' || s.state === 'downloading'} onClick={does(checkForUpdate)}>{s?.state === 'checking' ? 'Checking…' : 'Check for updates'}</button>}
      </div>
      {closing && <span className="small">If this window stays open, close any other Map Studio windows.</span>}
      <Check checked={auto} onChange={(on) => { setAuto(on); setChecksAtStart(on) }}>Check when Map Studio opens</Check>
      <p className="small muted" style={{ margin: 0 }}>Updates come from Map Studio's GitHub page. Checking is the only time Map Studio itself goes online, and it sends nothing about you or your maps.</p>
    </section>
  )
}

const copy = (text: string) => () => void navigator.clipboard.writeText(text).then(() => toast('Copied.', 'ok'), toastError)

function Copyable({ text }: { text: string }) {
  return (
    <div className="col" style={{ gap: 6 }}>
      <pre className="small mono" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{text}</pre>
      <div className="row"><button className="sm" onClick={copy(text)}>Copy</button></div>
    </div>
  )
}

/** What the AI app's settings file needs: most of them take this same shape. */
export const appConfig = (program: string) => JSON.stringify({ mcpServers: { 'sr1-map-studio': { command: program, args: ['--mcp'] } } }, null, 2)
export const claudeCodeCommand = (program: string) => `claude mcp add --scope user sr1-map-studio -- "${program}" --mcp`

export function AiApps({ program }: { program: string }) {
  const { calls, last, now } = useAiApp()
  return (
    <section className="card col" id="ai">
      <div className="row between wrap">
        <h3 className="row" style={{ gap: 8 }}><span className={'status-dot ' + (calls ? 'ok' : '')} />Build with an AI app</h3>
        <span className="small muted">{now ? 'Working now' : last ? `Last used ${timeAgo(new Date(last).toISOString())}` : 'Not used since you opened Map Studio'}</span>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Tell an AI app what map you want and watch it get built here. It works with apps that support MCP servers on your PC, like Claude and LM Studio. You can undo its changes like your own.</p>
      {program && <>
        <details open>
          <summary className="small"><b>Claude desktop app, LM Studio and others</b></summary>
          <div className="col" style={{ marginTop: 6 }}>
            <span className="small">Add this to the app's MCP settings, then restart the app. In Claude it's Settings, Developer, Edit Config. If the file already lists servers, add only the <code>sr1-map-studio</code> part.</span>
            <Copyable text={appConfig(program)} />
          </div>
        </details>
        <details>
          <summary className="small"><b>Claude Code</b></summary>
          <div className="col" style={{ marginTop: 6 }}><span className="small">Run this once in a terminal:</span><Copyable text={claudeCodeCommand(program)} /></div>
        </details>
      </>}
      <span className="small">Then try: <i>“Make a run-down docks map for 8 players, with a stairwell each team can fight over.”</i></span>
      <p className="small muted" style={{ margin: 0 }}>The AI app sees your map, pictures of it and the names of your game's models, and may send them to the company that runs it. Real game models need your game library: see <Link to="/connect">Connect</Link>. If you move the Map Studio folder, set this up again.</p>
    </section>
  )
}
