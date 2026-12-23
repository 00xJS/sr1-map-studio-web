// Step two of the Start a map dialog (SamplePicker.tsx): each way to start, with its own choices. Every way that can
// build with the player's game pieces shows the Build with choice first (BuildWith.tsx). Loaded when a way is picked:
// these need every prefab.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Choice } from '../ui'
import { describeEdit } from '../lib/aiReview'
import type { PendingEdits } from '../lib/pendingEdits'
import { SAMPLES, THEMES, THEME_INFO, hasCompact, type Sample, type Theme } from '../lib/samples'
import { BuildWith, useBuildWith, useGameSource } from './BuildWith'
import { MapWizard } from './MapWizard'
import { CityWizard } from './CityWizard'
import { DescribeMap } from './DescribeMap'
import type { WizardOptions } from '../lib/mapWizard'
import { galleryPages, gallerySample } from '../lib/gallery'
import type { PathProps } from './SamplePicker'

/** Build with game pieces: chosen, and the library is there. */
function useGame() {
  const [on, setOn] = useBuildWith()
  const src = useGameSource()
  return { on, setOn, game: on && !!src.entries }
}

/**
 * The pieces of the map on screen, where they aren't the ones the player builds with: an earlier or kept map stepped
 * back to. Only for as long as the site is open and that choice (`under`) stands: looking at a map settles nothing.
 */
let looking: { on: boolean; under: boolean } | null = null

/** `extras`: what Describe it had planned on top, when its map is fine-tuned here. */
export function GeneratePath(p: PathProps & { initial?: WizardOptions; extras?: PendingEdits }) {
  const g = useGame()
  const src = useGameSource()
  const [over, setOver] = useState(p.initial ? null : looking)
  const look = (v: typeof over) => { looking = v; setOver(v) }
  const on = over && over.under === g.on ? over.on : g.on
  const [extras, setExtras] = useState(p.extras)
  return (
    <>
      <BuildWith on={on} setOn={(v) => { look(null); g.setOn(v) }} />
      {extras && <p className="small muted">From your description, once it's built: {extras.actions.map(describeEdit).join('; ')}. <button className="link small" disabled={p.busy} onClick={() => setExtras(undefined)}>Leave these out</button></p>}
      {/* (Once this one is made, the next new map starts from the player's own choice again.) */}
      <MapWizard initial={p.initial} busy={p.busy} progress={p.progress} done={p.done} footer={p.footer} game={on && !!src.entries} onPieces={(v) => look({ on: v, under: g.on })} onCreate={(s) => { looking = null; p.onCreate({ sample: s, edits: extras }) }} />
    </>
  )
}

export function DescribePath(p: PathProps & { onTune: (o: WizardOptions, extras?: PendingEdits) => void }) {
  const g = useGame()
  return (
    <>
      <BuildWith on={g.on} setOn={g.setOn} />
      <DescribeMap busy={p.busy} footer={p.footer} game={g.game} onCreate={(s, edits) => p.onCreate({ sample: s, edits })} onTune={p.onTune} />
    </>
  )
}

export function CityPath(p: PathProps) {
  return (
    <>
      <div className="callout">
        <div className="col grow" style={{ gap: 2 }}>
          <b>Have the game? Start from the real Stilwater</b>
          <span className="small muted">Cut a rectangle of the city from your own game files, with its streets, buildings and props.</span>
        </div>
        <Link to="/city" className="btn sm" onClick={p.onClose}>Open Stilwater</Link>
      </div>
      <CityWizard busy={p.busy} progress={p.progress} done={p.done} footer={p.footer} onCreate={(s) => p.onCreate({ sample: s })} />
    </>
  )
}

/** Card picture: a rendered preview when there is one, else the sample's icon. */
function Pic({ s }: { s: Sample }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className="pic">
      {failed ? s.icon : <img src={`/samples/${s.id}.webp`} alt="" loading="lazy" onError={() => setFailed(true)} />}
    </div>
  )
}

export function CatalogPath(p: PathProps & { onBlank?: () => void }) {
  const g = useGame()
  const [theme, setTheme] = useState<Theme | 'gallery'>('Starter')
  const [small, setSmall] = useState(false)
  const shown = theme === 'gallery' ? [] : SAMPLES.filter((s) => s.theme === theme)
  return (
    <>
      <BuildWith on={g.on} setOn={g.setOn} />
      <div className="row wrap">
        {THEMES.map((t) => (
          <Choice key={t} on={theme === t} onClick={() => setTheme(t)}>
            {t} <span className="faint">{SAMPLES.filter((s) => s.theme === t).length}</span>
          </Choice>
        ))}
        <Choice on={theme === 'gallery'} onClick={() => setTheme('gallery')} title="Every object, a category at a time, to check how each looks">🧪 Object gallery</Choice>
      </div>
      {theme === 'gallery' && <Gallery busy={p.busy} onPick={(s) => p.onCreate({ sample: s })} />}
      {theme === 'gallery' && g.game && <span className="faint small">The gallery shows the site's own objects; your game's are on the <Link to="/game-pieces" onClick={p.onClose}>Check game pieces</Link> page.</span>}
      {theme !== 'gallery' && <>
        <p className="small muted">{THEME_INFO[theme]} {g.game && theme !== 'Cyber'
          ? 'With game pieces, each sample keeps its layout, floors and stairs, and its buildings and props become real ones from your game that fit the same spots.'
          : 'Every sample is built from simple shapes with free textures.'} Each one already has spawns, weapons and lights.</p>
        {shown.some(hasCompact) && (
          <label className="row small"><input type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} /> Small version (half the size, for 2–6 players)</label>
        )}
        <div className="template-grid">
          {p.onBlank && theme === 'Starter' && (
            <button className="template-card" disabled={p.busy} onClick={p.onBlank}>
              <div className="pic" style={{ background: 'var(--bg-input)' }}>＋</div>
              <div className="txt"><b>Blank map</b><span className="small muted">Nothing yet. Draw your own floor and walls, or drop in a 3D model.</span></div>
            </button>
          )}
          {shown.map((s) => (
            <button key={s.id} className="template-card" disabled={p.busy} onClick={() => p.onCreate({ sample: s.id, small: small && hasCompact(s), game: g.game })}>
              <Pic s={s} />
              <div className="txt">
                <b>{s.name}</b>
                <span className="small muted">{s.description}</span>
                <span className="faint small">{s.modes.length === 5 ? 'All 5 modes' : s.modes.join(', ')}</span>
              </div>
            </button>
          ))}
        </div>
      </>}
    </>
  )
}

/** Gallery maps: every prefab of a category in rows, split into pages so no one map gets too big. */
function Gallery({ busy, onPick }: { busy: boolean; onPick: (s: Sample) => void }) {
  const pages = useMemo(galleryPages, [])
  const categories = [...new Set(pages.map((g) => g.category))]
  return (
    <div className="col" style={{ gap: 10 }}>
      <p className="small muted">A plain floor with every object of a category in rows and walkways in front, to walk or fly past and check each one (flicker, gaps, odd sizes) in the editor or in game. Big categories are split into parts.</p>
      {categories.map((c) => (
        <div key={c} className="row wrap" style={{ gap: 6 }}>
          <span className="small" style={{ minWidth: 130 }}>{c}</span>
          {pages.filter((g) => g.category === c).map((g) => (
            <button key={g.page} className="sm" disabled={busy} onClick={() => onPick(gallerySample(g))} title={g.keys.join(', ')}>
              {g.pages > 1 ? `Part ${g.page}` : 'Build'} <span className="faint">{g.keys.length}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
