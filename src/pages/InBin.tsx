// A link to a map or mission that is in Recently deleted.
import { Link } from 'react-router-dom'
import { putBackById, type WorkKind } from '../lib/myWork'
import { useBusy } from '../ui'

export function InBin({ kind, id }: { kind: WorkKind; id: string }) {
  const [run, busy] = useBusy()
  // (The page is read again: whichever it is, it opens the thing as from any link.)
  const back = () => run(async () => { await putBackById(kind, id); location.reload() })
  return (
    <div className="page">
      <h1>This {kind} is in Recently deleted</h1>
      <p className="muted">It is kept for 30 days after you delete it. Put it back to open it.</p>
      <div className="row wrap"><button className="primary" disabled={busy} onClick={back}>Put it back</button><Link to="/">Back to my work</Link></div>
    </div>
  )
}
