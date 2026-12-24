// The "?" sheet: every keyboard, mouse and touch control in the editor, read from shortcuts.ts, with the player's own
// keys where they changed them (the Settings page).
import { useNavigate } from 'react-router-dom'
import { Modal } from '../ui'
import { toggleOverlay } from './overlays'
import { shortcutGroups } from './shortcuts'
import { useEditor } from './store'
import { FLY, keyRow, useKeys } from '../lib/keys'

const Keys = ({ k }: { k: string }) => <span className="keys">{k ? k.split(' / ').map((part, i) => <span key={i}>{i > 0 && ' / '}<kbd>{part}</kbd></span>) : <span className="faint">No key</span>}</span>

export function ShortcutsOverlay() {
  useKeys()
  const navigate = useNavigate()
  // (Not while saving fails: leaving would drop what only this tab has. The top bar's menu asks first.)
  const canLeave = useEditor((s) => s.saveProblem !== 'failed')
  const close = () => toggleOverlay('keys', false)
  return (
    <Modal title="Keyboard, mouse & touch" wide onClose={close} footer={<>
      {canLeave && <button className="quiet" onClick={() => { close(); navigate('/settings#keys') }}>Change keys…</button>}
      <button className="primary" onClick={close} autoFocus>Got it</button>
    </>}>
      <div className="shortcut-grid">
        {shortcutGroups().map(([title, rows]) => (
          <section key={title}>
            <span className="section-title">{title}</span>
            <dl>{rows.map((s) => <div key={s.ids.join() + s.what}><dt><Keys k={s.keys} /></dt><dd>{s.what}</dd></div>)}</dl>
          </section>
        ))}
      </div>
      <p className="faint small">Free camera (View menu): hold the right mouse button to look around, {keyRow(FLY)} to fly, mouse wheel sets the speed.</p>
    </Modal>
  )
}
