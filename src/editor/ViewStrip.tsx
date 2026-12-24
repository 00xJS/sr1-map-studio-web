// The strip along the bottom of the editor: how to look around, the camera buttons, and the side panel's Hide button.
// It sits under the 3D view rather than over it, so nothing covers the map. Phones have the camera buttons on the view.
import { useEditor } from './store'
import { getViewer } from './Viewport'
import { ViewsMenu } from './ViewsMenu'
import { openTab } from './layout'
import { coarsePointer } from '../lib/touch'
import { FLY, hints, keyRow, mainKey, useKeys, withKey } from '../lib/keys'
import { setPrefs, usePrefs } from '../lib/prefs'
import './layout.css'

/** Touch screen without a mouse (tablets, phones). */
const coarse = coarsePointer()

const PAD: [string, string, () => void][] = [
  ['⟲', 'Circle left', () => getViewer()?.orbitBy(-45)],
  ['⟳', 'Circle right', () => getViewer()?.orbitBy(45)],
  ['+', 'Zoom in', () => getViewer()?.zoomBy(0.7)],
  ['−', 'Zoom out', () => getViewer()?.zoomBy(1.4)],
]

/** Camera buttons for people who don't use mouse-drag controls; `words`: the main ones are named (the strip). */
export function CameraPad({ words }: { words?: boolean }) {
  const freeCam = useEditor((s) => s.freeCam)
  const plan = useEditor((s) => s.plan)
  const word = (text: string) => words && <span className="strip-label">{text}</span>
  return (
    <div className="camera-pad" role="group" aria-label="Camera" data-tour="camera">
      {PAD.filter(([, label]) => !plan || !label.startsWith('Circle')).map(([icon, label, fn]) => <button key={label} className="sm" title={label} aria-label={label} onClick={fn}>{icon}</button>)}
      {!plan && <button className={'sm' + (freeCam ? ' on' : '')} title={freeCam ? `Free camera on: hold right mouse to look, ${keyRow(FLY)} to fly. Click for the orbit camera.` : 'Free camera, like the desktop app'} aria-label="Free camera" aria-pressed={freeCam}
        onClick={() => useEditor.getState().set({ freeCam: !freeCam })}>🎥</button>}
      <button className={'sm' + (plan ? ' on' : '')} title={plan ? withKey('Plan view on: the map from straight above. Click for the 3D view', 'plan') + '.' : withKey('Plan view: the map from straight above, flat', 'plan')} aria-label="Plan view" aria-pressed={plan}
        onClick={() => useEditor.getState().set({ plan: !plan })}><span aria-hidden>▦</span>{word('Plan view')}</button>
      <button className="sm" title="See the whole map" aria-label="See the whole map" onClick={() => getViewer()?.frameAll()}><span aria-hidden>⤢</span>{word('Whole map')}</button>
      <ViewsMenu label={words ? 'Saved views' : undefined} />
    </div>
  )
}

function Hint() {
  const freeCam = useEditor((s) => s.freeCam)
  const plan = useEditor((s) => s.plan)
  const text = plan
    ? (coarse ? 'Plan view · One finger: slide · Pinch: zoom · Tap: select' : `Plan view · Drag: slide · Scroll: zoom · ${hints([keyRow(FLY), 'slide'], [mainKey('plan'), 'back to 3D', ': '])}`)
    : freeCam
      ? `Free camera: hold right mouse to look · ${hints([keyRow(FLY), 'fly'], [keyRow(['fly-down', 'fly-up'], '/'), 'down/up'], [mainKey('fly-fast'), 'faster'])} · Wheel: speed`
      : coarse ? 'One finger: spin · Pinch: zoom · Two fingers: slide · Tap: select'
        : `Left-drag: spin · Right-drag: slide · Scroll: zoom · ${hints([keyRow(FLY), 'fly'], [mainKey('back'), 'back to Move', ': '], [mainKey('keys'), 'all shortcuts', ': '])}`
  return <span className="view-hint ellipsis" title={text}>{text}</span>
}

export function ViewStrip() {
  useKeys()
  const walking = useEditor((s) => s.walking)
  const open = usePrefs((s) => s.panelOpen)
  // Walking, the view has its own controls.
  return (
    <div className="view-strip">
      {walking ? <span className="view-hint" /> : <><Hint /><CameraPad words /></>}
      <button className="sm" aria-expanded={open} aria-controls="side" title={open ? 'Put the side panel away, for more room to see the map' : 'Bring the side panel back'}
        onClick={() => (open ? setPrefs({ panelOpen: false }) : openTab(useEditor.getState().tab))}>{open ? 'Hide panel' : 'Show panel'}</button>
    </div>
  )
}
