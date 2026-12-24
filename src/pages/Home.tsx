import { lazy, Suspense, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { db, requestPersistence } from '../lib/db'
import { nameApart } from '../lib/myWork'
import { newProject, type Project } from '../lib/project'
import { queueEdits, type PendingEdits } from '../lib/pendingEdits'
import { KEPT_IN, PORTABLE } from '../lib/portable'
import { accountsEnabled, hubEnabled, useBackend, type HubMapMeta } from '../lib/backend'
import { SAMPLE_CARDS as SAMPLES, type SampleCard as Sample } from '../lib/sampleCatalog'
import { ErrorBoundary, LoadFailed, Modal, toastError } from '../ui'
import { dropOnMaps } from './dropOnMaps'
import { useOpenWhenDone } from './useOpenWhenDone'
import { MyWork, useWork } from './MyWork'
import { OpenOrImport } from './OpenOrImport'
import { NeedsSetup, useHasSetup } from './NeedsSetup'
// The Start a map dialog is light, so it opens at once; each way's choices (which need every prefab) load when picked.
import { SamplePicker } from './SamplePicker'
import './home.css'

const CloudSection = lazy(() => import('./CloudSection').then((m) => ({ default: m.CloudSection })))
const HeroReel = lazy(() => import('./HeroReel'))
const SampleNote = lazy(() => import('./BuildWith').then((m) => ({ default: m.SampleNote })))
const LANDING = 'sr1-home-landing'

/** Maps the hero circles, one a day: ones that build in a second or two. */
const REEL = ['pb_speedball', 'cy_grid', 'rooftops', 'arena'].filter((id) => SAMPLES.some((s) => s.id === id))
const reelSample = () => SAMPLES.find((s) => s.id === REEL[Math.floor(Date.now() / 864e5) % REEL.length]) ?? SAMPLES[0]

/** Catalog picks for the home page: the newest first, then one of each theme. */
function catalogPicks(n: number): Sample[] {
  const byNew = [...SAMPLES].filter((s) => s.added).sort((a, b) => (b.added ?? '').localeCompare(a.added ?? ''))
  const out: Sample[] = []
  const add = (s?: Sample) => { if (s && !out.includes(s) && out.length < n) out.push(s) }
  byNew.slice(0, 2).forEach(add)
  for (const theme of ['Urban', 'Urban paintball', 'Cyber', 'Starter']) add(SAMPLES.find((s) => s.theme === theme && !out.includes(s)))
  SAMPLES.forEach(add)
  return out
}

/** This week's Showcase pick, when the site has a Showcase. */
function ShowcaseTeaser() {
  const b = useBackend()
  const [m, setM] = useState<HubMapMeta | null>(null)
  useEffect(() => { b?.mapOfWeek().then(setM, () => {}) }, [b])
  if (!m) return null
  return (
    <Link to={`/showcase/${m.id}`} className="teaser card">
      <div className="pic">{m.thumbnail_url && <img src={m.thumbnail_url} alt="" />}</div>
      <div className="col" style={{ gap: 4 }}>
        <span className="section-title">Showcase · map of the week</span>
        <b>{m.title}</b>
        <span className="small muted">by {m.author.name}{m.ratings ? ` · ★ ${m.rating.toFixed(1)}` : ''}</span>
      </div>
    </Link>
  )
}

export default function Home() {
  const nav = useNavigate()
  const openWhenDone = useOpenWhenDone()
  const { work, failed, refresh } = useWork()
  const [params] = useSearchParams()
  const hasPack = useHasSetup('datapack')
  const [picking, setPicking] = useState<null | 'first' | 'any'>(null)
  const [progress, setProgress] = useState<string | null>(null)
  const [reel] = useState(reelSample)
  const [live, setLive] = useState(false)
  // People with maps land on them; the welcome and the samples fold away (and stay as they left them).
  const [landing, setLanding] = useState(() => { try { return localStorage.getItem(LANDING) === 'open' } catch { return false } })
  const showLanding = (v: boolean) => { setLanding(v); try { localStorage.setItem(LANDING, v ? 'open' : 'closed') } catch { /* this visit only */ } }

  const open = async (p: Project, edits?: PendingEdits, first = false) => {
    await nameApart(p)
    await db.putProject({ id: p.id, name: p.name, updated_at: p.updated_at, project: p })
    if (edits) queueEdits(p.id, edits)
    void requestPersistence()
    openWhenDone('/editor/' + p.id + (first ? '?first=1' : ''), p.name)
  }

  const start = async (s: Sample) => {
    setProgress(`Building ${s.name}…`)
    try { const { startFromSample } = await import('./sampleStart'); openWhenDone('/editor/' + (await startFromSample(s.id, false, (t) => setProgress(`${s.name}: ${t}`))), s.name) }
    catch (e) { toastError(e); setProgress(null) }
  }

  const newMission = async () => {
    try { const { blankMission } = await import('./missionStart'); nav('/missions/' + (await blankMission())) } catch (e) { toastError(e) }
  }

  const returning = !!work && !!(work.maps.length || work.missions.length || work.bin.length)
  const myWork = (
    <section className="col work" style={{ gap: 12 }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); dropOnMaps(e.dataTransfer).then((id) => { if (id) nav('/editor/' + id) }).catch(toastError) }}>
      {returning ? (
        <MyWork work={work} show={params.get('show') === 'maps' ? 'maps' : 'all'} refresh={refresh} actions={<>
          <button className="primary" onClick={() => setPicking('any')}>+ New map</button>
          <button onClick={() => void newMission()}>+ New mission</button>
          <OpenOrImport className="" />
        </>} />
      ) : <>
        <div className="row between wrap">
          <h2>My work</h2>
          <div className="row wrap">
            <button className="sm" onClick={() => setPicking('any')}>+ New map</button>
            <OpenOrImport />
          </div>
        </div>
        <p className="small faint">Made a map a while ago? <b>Open or import…</b> opens its folder in <code>SaintsReborn/dist/maps</code> (or drop the folder or its zip here) to edit it, or to add the game's own sky without rebuilding it. It also loads a backup: of one map, or of everything.</p>
        <div className="card"><p className="muted">No maps or missions yet. Make one above, or import a desktop SR1 Map Studio project. Your work is saved {KEPT_IN}; to pass a map to someone{PORTABLE ? ' or move it to the online version' : ''}, use <b>Backup</b> and they open it with <b>Open or import…</b>.</p></div>
      </>}
    </section>
  )
  const welcome = <>
      <section className="home-hero">
        <div className="home-hero-text">
          <span className="section-title">Saints Row 1 multiplayer map editor</span>
          <h1>Build <b>Saints Row 1</b> maps {PORTABLE ? 'on your PC' : 'in your browser'}</h1>
          <p>Generate a map in seconds, walk it at player height, then press Install in game to drop it into your game. Free and open source. The editor runs right here {PORTABLE ? 'on your PC' : 'in your browser'}, with nothing to install.</p>
          <div className="row wrap">
            <button className="primary big" onClick={() => setPicking('first')}>Make your first map</button>
            <Link to="/maps" className="btn big">Browse {SAMPLES.length} sample maps</Link>
          </div>
          <span className="small faint">Your maps save {KEPT_IN}{accountsEnabled ? ', and you can sync them to your account' : ''}.{PORTABLE && <> No internet needed. <Link to="/about#desktop">How the desktop version works</Link></>}</span>
        </div>
        <div className={'home-reel' + (live ? ' live' : '')}>
          <img src={`/samples/${reel.id}.webp`} alt={`${reel.name}, a sample map`} />
          <ErrorBoundary quiet><Suspense fallback={null}><HeroReel sampleId={reel.id} onReady={() => setLive(true)} /></Suspense></ErrorBoundary>
          <span className="reel-label">{live ? '● Live' : 'Sample map'} · {reel.name}</span>
        </div>
      </section>

      <section className="first-map" aria-labelledby="first-map-title">
        <div className="row between wrap">
          <h2 id="first-map-title">Your first map in 60 seconds</h2>
          <button className="primary" onClick={() => setPicking('first')}>Start now</button>
        </div>
        <ol className="path">
          <li>
            <span className="step-num">1</span>
            <div className="col"><b>Generate <span className="faint small">· 15 s</span></b><span className="small muted">The map wizard: pick a setting, a layout and how many players, reroll until you like it.</span></div>
          </li>
          <li>
            <span className="step-num">2</span>
            <div className="col"><b>Walk it <span className="faint small">· 30 s</span></b><span className="small muted">Press <b>🚶 Walk</b> and run, jump and crouch through it at player height, spawn to spawn.</span></div>
          </li>
          <li>
            <span className="step-num">3</span>
            <div className="col"><b>Install in game <span className="faint small">· 15 s</span></b><span className="small muted">Press <b>▶ Install in game</b>: the map is built in your browser and installed into Saints Reborn.</span>{!hasPack && <span className="small">First time? <Link to="/connect">See what you need.</Link></span>}</div>
          </li>
        </ol>
      </section>

      <section className="col">
        <div className="row between wrap"><h2>Start from a sample map</h2><Link to="/maps" className="small">All {SAMPLES.length} maps in the catalog →</Link></div>
        {(landing || !returning) && <ErrorBoundary quiet><Suspense fallback={null}><SampleNote /></Suspense></ErrorBoundary>}
        <div className="home-catalog">
          {catalogPicks(6).map((s) => (
            <button key={s.id} className="catalog-tile" disabled={!!progress} onClick={() => start(s)} title={s.description}>
              <div className="pic"><img src={`/samples/${s.id}.webp`} alt="" loading="lazy" /><span className="chip">{s.theme}</span></div>
              <div className="txt"><b>{s.name}</b><span className="small muted">{s.description}</span></div>
            </button>
          ))}
        </div>
      </section>

      {hubEnabled && <ShowcaseTeaser />}

  </>
  const more = <>
      <section className="col">
        <h2>Bring your own models</h2>
        <div className="steps">
          <div className="card"><div className="row"><span className="step-num">1</span><h3>Import</h3></div><p className="muted small">Your own 3D models as OBJ (with its MTL and textures), GLB, glTF or FBX, exported from Blender or another 3D app. Or start from a map installed in <code>SaintsReborn/dist/maps</code>.</p></div>
          <div className="card"><div className="row"><span className="step-num">2</span><h3>Build</h3></div><p className="muted small">Move, rotate and scale objects; set textures and surfaces; place spawns, weapons, vehicles, glass, props and lights.</p></div>
          <div className="card"><div className="row"><span className="step-num">3</span><h3>Export</h3></div><p className="muted small">The original SR1 Map Studio exporter runs in your browser and gives you a folder to drop into <code>SaintsReborn/dist/maps</code>.</p></div>
        </div>
      </section>

  </>
  return (
    <div className="page home">
      {!work && failed ? <LoadFailed what="your maps and missions" onRetry={() => void refresh()} /> : !work ? <p className="muted">Loading…</p> : returning ? <>
      {myWork}

      <NeedsSetup what="datapack">One-time setup before you put maps in your game: load your data pack</NeedsSetup>
      {accountsEnabled && <ErrorBoundary><Suspense fallback={null}><CloudSection bin={work.bin.length} /></Suspense></ErrorBoundary>}

        <details className="home-landing" open={landing} onToggle={(e) => showLanding((e.currentTarget as HTMLDetailsElement).open)}>
          <summary>Getting started, sample maps and your own models</summary>
          <div className="col" style={{ gap: 28, marginTop: 16 }}>{welcome}{more}</div>
        </details>
      </> : <>
        {welcome}
      <NeedsSetup what="datapack">One-time setup before you put maps in your game: load your data pack</NeedsSetup>
      {myWork}

      {accountsEnabled && <ErrorBoundary><Suspense fallback={null}><CloudSection bin={work.bin.length} /></Suspense></ErrorBoundary>}

        {more}
      </>}
      {picking && <SamplePicker onClose={() => setPicking(null)} onBuilt={(p, edits) => open(p, edits, picking === 'first')} onBlank={() => open(newProject()).catch(toastError)} initial={picking === 'first' ? 'generate' : undefined} />}
      {progress && <Modal title="Building map"><div className="col"><div className="progress"><div /></div><span className="small muted">{progress}</span></div></Modal>}
    </div>
  )
}
