// My work with only the missions (My work itself: MyWork.tsx), and the ways in: a new one, the example, or one someone sent.
import { useNavigate } from 'react-router-dom'
import { FileButton, LoadFailed, Status, toastError } from '../ui'
import { MyWork, useWork } from './MyWork'
import { blankMission, exampleMission, missionFromFile } from './missionStart'

export default function Missions() {
  const nav = useNavigate()
  const { work, failed, refresh } = useWork()
  const open = (make: () => Promise<string>) => void make().then((id) => nav('/missions/' + id), toastError)
  if (!work) return <div className="page">{failed ? <LoadFailed what="your missions" onRetry={() => void refresh()} /> : <p className="muted">Loading…</p>}</div>
  return (
    <div className="page">
      <section className="col work" style={{ gap: 12 }}>
        <MyWork work={work} show="missions" refresh={refresh} actions={<>
          <button className="primary" onClick={() => open(blankMission)}>+ New mission</button>
          <button onClick={() => open(exampleMission)}>Open the example</button>
          <FileButton accept=".json" onFiles={([f]) => open(() => missionFromFile(f))}>Open a mission file…</FileButton>
        </>} intro={<p className="muted">Make a story mission for the game's own Stilwater: build it in the 3D city with the game's own people, cars and objects, put the steps in order, write the text, and get a mod to play. No code. Missions happen in the single player city, not on multiplayer maps. <Status id="missions" /></p>} />
      </section>
    </div>
  )
}
