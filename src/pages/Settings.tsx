// Settings, on the website and in the desktop version alike: how Map Studio looks, the player's own keys, what new maps
// start with and how the editor handles. The choices are lib/prefs.ts and the keys lib/keys.ts; this page only shows
// and changes them. The desktop version has its own part below (DesktopSettings.tsx).
import { lazy, Suspense, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Choice, toast } from '../ui'
import { KEPT_IN, PORTABLE } from '../lib/portable'
import { coarsePointer, narrowScreen } from '../lib/touch'
import { checksAtStart, setChecksAtStart } from '../lib/updates'
import { KEYS, comboLabel, comboOf, heldName, isChanged, keyLabel, resetKey, resetKeys, setKey, useKeys, type KeyDef, type KeyGroup } from '../lib/keys'
import { NAME_MAX, NUDGE_STEPS, PLAYER_COUNTS, prefs, resetPrefs, setPrefs, systemLessMotion, usePrefs, type Prefs, type TextSize, type ThemeMode } from '../lib/prefs'
import { THEME_NAMES } from '../ThemeToggle'
import './settings.css'

const DesktopSettings = PORTABLE ? lazy(() => import('./DesktopSettings')) : null

const THEMES: ThemeMode[] = ['auto', 'dark', 'light']
const SIZES: [TextSize, string][] = [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large'], ['largest', 'Largest']]

/** A setting's name (and a word about it) beside its control. Find anything leads to it by that name (find/siteEntries.ts). */
function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="set-row" data-find={label}><span className="set-name">{label}{hint && <span className="set-hint">{hint}</span>}</span>{children}</label>
}

/** The same for a row of buttons, where a click on the name should press none of them. */
function Picks<T extends string>({ label, hint, all, value, onPick }: { label: string; hint?: ReactNode; all: [T, string][]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="set-row" role="group" aria-label={label} data-find={label}>
      <span className="set-name">{label}{hint && <span className="set-hint">{hint}</span>}</span>
      <span className="row wrap set-picks">{all.map(([v, name]) => <Choice key={v} on={v === value} onClick={() => onPick(v)}>{name}</Choice>)}</span>
    </div>
  )
}

export default function Settings() {
  const p = usePrefs()
  // The desktop part keeps its own tick box in step after a reset by starting over.
  const [round, setRound] = useState(0)
  const putBack = () => {
    const before = prefs(), checked = PORTABLE && checksAtStart()
    const redo = (to: Prefs, check: boolean) => { setPrefs(to); if (PORTABLE) setChecksAtStart(check); setRound((n) => n + 1) }
    resetPrefs()
    redo(prefs(), false)
    toast('Everything on this page is back to how it came.', 'ok', 10_000, { label: 'Undo', run: () => redo(before, checked) })
  }
  return (
    <div className="page settings">
      <div className="row between wrap">
        <h1>Settings</h1>
        <button onClick={putBack} title="Resets only what's on this page. Your maps, missions, labels and saved keys to services stay.">Put everything back</button>
      </div>
      <p className="muted small">Changes count right away and stay {KEPT_IN}.</p>

      <div className="settings-cards">
        <section className="card" id="look">
          <h2>Look</h2>
          <Picks label="Theme" all={THEMES.map((t) => [t, THEME_NAMES[t]])} value={p.theme} onPick={(theme) => setPrefs({ theme })} hint="Auto follows your system." />
          <Picks label="Text size" all={SIZES} value={p.textSize} onPick={(textSize) => setPrefs({ textSize })} />
          <Row label="Less motion" hint={systemLessMotion() ? 'Your system asks for this already, so it is on either way.' : 'No sliding, fading or moving pictures.'}>
            <input type="checkbox" checked={p.lessMotion} onChange={(e) => setPrefs({ lessMotion: e.target.checked })} />
          </Row>
        </section>

        <section className="card" id="maps">
          <h2>New maps start with</h2>
          <Row label="Players" hint="What the wizard starts at, and how big a map made from a description is when you don't say.">
            <select value={p.players} onChange={(e) => setPrefs({ players: +e.target.value })}>{PLAYER_COUNTS.map((n) => <option key={n}>{n}</option>)}</select>
          </Row>
          <Row label="Weather">
            <select value={p.clearWeather ? 'clear' : 'changes'} onChange={(e) => setPrefs({ clearWeather: e.target.value === 'clear' })}>
              <option value="clear">Always noon, clear</option><option value="changes">Changes each match</option>
            </select>
          </Row>
          <Row label="Build with" hint="Game pieces are real buildings and props from your own game, once your game library is loaded.">
            <select value={p.buildWith === 'site' ? 'site' : 'auto'} onChange={(e) => setPrefs({ buildWith: e.target.value as Prefs['buildWith'] })}>
              <option value="auto">Game pieces when ready</option><option value="site">Site pieces</option>
            </select>
          </Row>
          <Row label="Your name on maps" hint="Goes on maps and missions you start from now on. Blank leaves it out.">
            <input value={p.playerName} maxLength={NAME_MAX} placeholder="No name" autoComplete="off" onChange={(e) => setPrefs({ playerName: e.target.value })} />
          </Row>
        </section>

        <section className="card" id="editing">
          <h2>Editing</h2>
          <Row label="Arrow keys move by">
            <select value={p.nudge} onChange={(e) => setPrefs({ nudge: +e.target.value })}>{NUDGE_STEPS.map((n) => <option key={n} value={n}>{n ? `${n} m` : 'One snap step'}</option>)}</select>
          </Row>
          <Row label="Camera speed" hint="For flying with the keys.">
            <span className="row"><input type="range" min={1} max={10} value={p.cameraSpeed} aria-valuetext={`${p.cameraSpeed} of 10`} onChange={(e) => setPrefs({ cameraSpeed: +e.target.value })} /><span className="set-value">{p.cameraSpeed}</span></span>
          </Row>
          <Row label="Snap when a map opens">
            <select value={p.snap} onChange={(e) => setPrefs({ snap: e.target.value as Prefs['snap'] })}>
              <option value="last">As I left it</option><option value="on">On</option><option value="off">Off</option>
            </select>
          </Row>
        </section>
      </div>

      <Keys />
      {DesktopSettings && <Suspense fallback={null}><DesktopSettings key={round} /></Suspense>}
    </div>
  )
}

const GROUPS: KeyGroup[] = ['Tools', 'Editing', 'Map', 'Camera', 'Road tool', 'Walking']

/** Every key, to change one at a time: the row pressed waits for its new key and says why one can't be used. */
function Keys() {
  useKeys()
  const [now, setNow] = useState<{ id: string; waiting: boolean; say: string } | null>(null)
  const [open] = useState(() => !narrowScreen())
  const some = KEYS.some((d) => isChanged(d.id))
  return (
    <section className="card" id="keys">
      <div className="row between wrap">
        <h2>Keys</h2>
        {some && <button className="sm" onClick={() => { resetKeys(); setNow(null) }}>Put all keys back</button>}
      </div>
      <p className="muted small">{coarsePointer() ? 'You need a keyboard to change these. ' : ''}Press a key's button, then the new key. Esc leaves it as it was.</p>
      <div className="key-groups">
        {GROUPS.map((g) => (
          <details key={g} open={open || g === 'Tools'}>
            <summary>{g}</summary>
            {KEYS.filter((d) => d.group === g).map((d) => <KeyRow key={d.id} d={d} now={now?.id === d.id ? now : null} say={(waiting, say) => setNow({ id: d.id, waiting, say })} />)}
          </details>
        ))}
      </div>
    </section>
  )
}

function KeyRow({ d, now, say }: { d: KeyDef; now: { waiting: boolean; say: string } | null; say: (waiting: boolean, text: string) => void }) {
  const waiting = !!now?.waiting, label = keyLabel(d.id)
  const button = useRef<HTMLButtonElement>(null)
  // Shift went down with nothing after it yet: for what's held down, it can be the key itself.
  const shift = useRef(false)
  const keep = label ? `Esc keeps ${label}.` : 'Esc leaves it without one.'
  const take = (combo: string) => {
    const no = setKey(d.id, combo)
    say(!!no, no ? `${no} Press another. ${keep}` : `Now ${keyLabel(d.id)}.`)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (!waiting) return
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { say(false, ''); return }
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (e.key === 'Escape') { say(false, 'Left as it was.'); return }
    let combo = comboOf(e.nativeEvent)
    shift.current = !combo && e.key === 'Shift'
    if (!combo) return
    // (With Shift, Ctrl or Alt it's refused as it is.)
    if (d.hold && !/^(ctrl|alt|shift)\+/.test(combo)) combo = heldName(e.nativeEvent)
    if (d.digits) combo = combo.replace(/[1-9]$/, '#')
    take(combo)
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (!waiting) return
    // (Space would press the button again.)
    e.preventDefault()
    if (e.key === 'Shift' && shift.current && d.hold) take('shift')
    shift.current = false
  }
  return (
    <div className={'key-row' + (waiting ? ' waiting' : '')}>
      <span className="key-what">{d.what}</span>
      {isChanged(d.id) && <button className="sm quiet" onClick={() => { const no = resetKey(d.id); say(false, no ?? 'Back to how it came.') }}
        aria-label={`Put back: ${d.what}`} title={`Back to ${d.keys.map(comboLabel).join(' / ')}`}>↺</button>}
      <button ref={button} className="sm key-now" aria-label={waiting ? `Press a key for: ${d.what}` : `${d.what}: ${label || 'no key'}. Change`}
        onClick={() => { button.current?.focus(); shift.current = false; if (!waiting) say(true, d.digits ? `Hold Shift or Alt and press a number: it sets all nine. ${keep}` : keep) }}
        onBlur={() => { if (waiting) say(false, '') }} onKeyDown={onKeyDown} onKeyUp={onKeyUp}>{waiting ? 'Press a key…' : label || 'No key'}</button>
      <span className="key-say" role="status">{now?.say}</span>
    </div>
  )
}
