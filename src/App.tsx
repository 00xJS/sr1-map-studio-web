import { useIsAdmin } from './lib/admin'
import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { NavLink, Link, Navigate, Route, Routes, useParams } from 'react-router-dom'
import { Dialogs, ErrorBoundary, Toasts, Avatar, Kewizzle, ZeroXJS } from './ui'
import { accountsEnabled, hubEnabled, useUser } from './lib/backend'
import { useOpenMap } from './lib/mapFolder/store'
import Home from './pages/Home'
import Connect from './pages/Connect'
import { OpenOrImport } from './pages/OpenOrImport'
import About from './pages/About'
import { RouteEffects } from './pages/RouteEffects'
import { ThemeToggle } from './ThemeToggle'
import { PORTABLE, SITE_URL } from './lib/portable'
import { AiAppHost } from './mcp/AiAppHost'
import { UpdateNote } from './pages/UpdateNote'
import { AutoSetup } from './pages/AutoSetup'
import { FindAnything, FindButton } from './find/FindAnything'

const Editor = lazy(() => import('./editor/EditorPage'))
const Hub = lazy(() => import('./pages/Hub'))
const HubMap = lazy(() => import('./pages/HubMap'))
const Account = lazy(() => import('./pages/Account'))
const Catalog = lazy(() => import('./pages/Catalog'))
const Play = lazy(() => import('./play/PlayPage'))
const Gallery = lazy(() => import('./pages/Gallery'))
const City = lazy(() => import('./pages/City'))
const GamePiecesCheck = lazy(() => import('./pages/GamePiecesCheck'))
const AdminLabels = lazy(() => import('./pages/AdminLabels'))
const Missions = lazy(() => import('./pages/Missions'))
const MissionEditor = lazy(() => import('./pages/MissionEditor'))
const OpenMapHost = lazy(() => import('./pages/OpenMapDialog'))
const Proven = lazy(() => import('./pages/Proven'))
const Settings = lazy(() => import('./pages/Settings'))
// Development only: checking the game library's names and roles against pictures.
const GameLabels = import.meta.env.DEV ? lazy(() => import('./pages/GameLabels')) : null

/** The "Open a game map" dialog, loaded when a map folder is first opened. */
function OpenMap() {
  const open = useOpenMap((s) => !!s.sources)
  return open ? <Suspense fallback={null}><OpenMapHost /></Suspense> : null
}

export function Shell({ children }: { children: ReactNode }) {
  const user = useUser()
  const admin = useIsAdmin()
  return (
    <div className="app">
      <header className="topnav">
        <Link to="/" className="brand"><b>SR1 / MAP STUDIO</b><span>SAINTS ROW 1</span></Link>
        <nav>
          <NavLink to="/" end>My work</NavLink>
          <NavLink to="/maps">Map catalog</NavLink>
          <NavLink to="/city" title="The real city from your own game: start a map from it, or scan it for holes">Stilwater</NavLink>
          <NavLink to="/missions" title="Make a mission for the game's own city">Missions</NavLink>
          {hubEnabled ? <NavLink to="/showcase">Showcase</NavLink> : accountsEnabled && <NavLink to="/gallery" title="Maps to play in the browser, built from the site's own pieces">Gallery</NavLink>}
          <NavLink to="/connect" title="Connect your game: the data pack, your game folder and library, the maps folder and an AI key">Connect</NavLink>
          <NavLink to="/about">About</NavLink>
          <NavLink to="/settings" title={'How Map Studio looks, your own keys and what new maps start with' + (PORTABLE ? ', updates, and building maps with an AI app' : '')}>Settings</NavLink>
          {admin && <NavLink to="/admin/labels" title="Your labelling desk (only you see this)">Labels</NavLink>}
        </nav>
        <FindButton />
        <OpenOrImport />
        {accountsEnabled && (user
          ? <Link to="/account" className="row" title="Account"><Avatar name={user.name} url={user.avatar_url} /><span className="muted">{user.name}</span></Link>
          : <Link to="/account" className="btn">Sign in</Link>)}
        <ThemeToggle />
      </header>
      <ErrorBoundary label="This page hit an error">{children}</ErrorBoundary>
      <footer className="site-footer">
        <span>Free and open source. Original SR1 Map Studio by <Kewizzle /> · Rebuilt and expanded for the web by <ZeroXJS /></span>
        {PORTABLE && <span>Desktop version · <Link to="/about#desktop">How it works</Link> · <a href={SITE_URL} target="_blank" rel="noreferrer">Online version</a></span>}
        <a href="https://github.com/00xJS/sr1-map-studio-web" target="_blank" rel="noreferrer">Source on GitHub</a>
      </footer>
    </div>
  )
}

const HubOff = () => (
  <div className="page page-narrow">
    <h1>Showcase</h1>
    <p className="muted">The public Showcase is turned off on this site. To share a map, use <b>Backup</b> on <Link to="/">My maps</Link> and send the <code>.sr1map.zip</code>; the other person opens it with <b>Open or import…</b>.</p>
  </div>
)

/** A page for one map or mission. Find anything goes from one straight to another, which starts over: nothing of the last one, its undo steps above all, may stay. */
const PerId = ({ page: Page }: { page: ComponentType }) => <Page key={useParams().id} />

/** Old /hub links. */
const ToShowcase = () => { const { id } = useParams(); return <Navigate to={id ? `/showcase/${id}` : '/showcase'} replace /> }

const Loading = () => <div className="page"><p className="muted">Loading…</p></div>

export default function App() {
  return (
    <>
      {PORTABLE && <><AiAppHost /><UpdateNote /><AutoSetup /></>}
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/editor/:id" element={<ErrorBoundary label="The editor hit an error"><PerId page={Editor} /></ErrorBoundary>} />
          <Route path="/play" element={<ErrorBoundary label="Play mode hit an error"><Play /></ErrorBoundary>} />
          <Route path="/play/s/:token" element={<ErrorBoundary label="Play mode hit an error"><Play /></ErrorBoundary>} />
          <Route path="/play/:id" element={<ErrorBoundary label="Play mode hit an error"><Play /></ErrorBoundary>} />
          <Route path="/" element={<Shell><Home /></Shell>} />
          <Route path="/maps" element={<Shell><Catalog /></Shell>} />
          <Route path="/city" element={<Shell><ErrorBoundary label="The city page hit an error"><Suspense fallback={null}><City /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/missions" element={<Shell><ErrorBoundary label="The missions page hit an error"><Suspense fallback={null}><Missions /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/missions/:id" element={<Shell><ErrorBoundary label="The mission creator hit an error"><Suspense fallback={null}><PerId page={MissionEditor} /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/game-pieces" element={<Shell><ErrorBoundary label="The game pieces page hit an error"><Suspense fallback={null}><GamePiecesCheck /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/admin/labels" element={<Shell><ErrorBoundary label="The labelling desk hit an error"><Suspense fallback={null}><AdminLabels /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/connect" element={<Shell><Connect /></Shell>} />
          <Route path="/settings" element={<Shell><ErrorBoundary label="The settings page hit an error"><Suspense fallback={null}><Settings /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/setup" element={<Navigate to="/connect" replace />} />
          <Route path="/about" element={<Shell><About /></Shell>} />
          <Route path="/proven" element={<Shell><ErrorBoundary label="The tried-in-game page hit an error"><Suspense fallback={null}><Proven /></Suspense></ErrorBoundary></Shell>} />
          <Route path="/showcase" element={<Shell>{hubEnabled ? <Hub /> : <HubOff />}</Shell>} />
          <Route path="/showcase/:id" element={<Shell>{hubEnabled ? <HubMap /> : <HubOff />}</Shell>} />
          <Route path="/gallery" element={<Shell><ErrorBoundary label="The gallery hit an error"><Gallery /></ErrorBoundary></Shell>} />
          <Route path="/hub" element={<ToShowcase />} />
          <Route path="/hub/:id" element={<ToShowcase />} />
          {GameLabels && <Route path="/dev/game-labels" element={<GameLabels />} />}
          <Route path="/account" element={<Shell><Account /></Shell>} />
          <Route path="*" element={<Shell><div className="page"><h1>Page not found</h1><Link to="/">Back to my maps</Link></div></Shell>} />
        </Routes>
      </Suspense>
      <RouteEffects />
      <OpenMap />
      <FindAnything />
      <Dialogs />
      <Toasts />
    </>
  )
}
