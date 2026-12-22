// The missions on this device, and the way in: a new one, the example, or one someone sent.
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { newMission, readMission, type Mission } from '../lib/mission/model'
import { proofMission } from '../lib/mission/proof'
import { deleteMission, listMissions, saveMission } from '../lib/mission/store'
import { requestPersistence } from '../lib/db'
import { confirmDialog, FileButton, Status, timeAgo, toastError } from '../ui'

export default function Missions() {
  const nav = useNavigate()
  const [all, setAll] = useState<Mission[] | null>(null)
  const load = () => listMissions().then(setAll).catch((e) => { setAll([]); toastError(e) })
  useEffect(() => { void load() }, [])
  const open = async (m: Mission) => {
    try { await saveMission(m); void requestPersistence(); nav('/missions/' + m.id) } catch (e) { toastError(e) }
  }
  const used = (all ?? []).map((m) => m.slot)
  const fresh = (m: Mission): Mission => ({ ...m, id: crypto.randomUUID(), slot: newMission('', used).slot, updated_at: new Date().toISOString() })
  return (
    <div className="page page-narrow">
      <h1>Missions <Status id="missions" /></h1>
      <p className="muted">Make a story mission for the game's own Stilwater: build it in the 3D city with the game's own people, cars and objects, put the steps in order, write the text, and get a mod to play. No code. Missions happen in the single player city, not on multiplayer maps.</p>
      <div className="row wrap" style={{ gap: 8, margin: '12px 0' }}>
        <button className="primary" disabled={!all} onClick={() => void open(newMission('New mission', used))}>New mission</button>
        <button disabled={!all} onClick={() => void open(fresh({ ...proofMission(), name: 'Example mission' }))}>Open the example</button>
        <FileButton accept=".json" disabled={!all} onFiles={async ([f]) => { try { await open(fresh(readMission(JSON.parse(await f.text())))) } catch (e) { toastError(e instanceof SyntaxError ? new Error("That file isn't a Map Studio mission.") : e) } }}>Open a mission file…</FileButton>
      </div>
      {all && !all.length && <p className="faint">No missions yet.</p>}
      {!!all?.length && (
        <div className="card list">
          {all.map((m) => (
            <div key={m.id} className="list-item">
              <Link to={'/missions/' + m.id} className="grow col" style={{ gap: 0 }}><b>{m.name || 'Untitled'}</b><span className="meta">{m.steps.length} step{m.steps.length === 1 ? '' : 's'} · changed {timeAgo(m.updated_at)}</span></Link>
              <button className="quiet sm" onClick={async () => {
                if (!(await confirmDialog('Delete this mission?', `"${m.name}" is only kept on this device. This can't be undone.`, { confirm: 'Delete', danger: true }))) return
                try { await deleteMission(m.id); await load() } catch (e) { toastError(e) }
              }}>Delete</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
