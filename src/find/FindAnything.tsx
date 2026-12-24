// Find anything on every page: its key and the button in the site's header. The dialog loads when it is first needed,
// and what only the editor has comes from the editor while a map is open (editor/CommandPalette.tsx), so no other page
// loads the editor for it.
import { lazy, Suspense, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { ErrorBoundary, modalOpen } from '../ui'
import { toggleOverlay, useOverlays } from '../editor/overlays'
import { mainKey, pressedAction, useKeys, withKey } from '../lib/keys'
import { fieldsOwn } from '../lib/typing'
import { useFind } from './store'
import './find.css'

const load = () => import('./FindDialog')
const FindDialog = lazy(load)

/** Mounted once, in App. */
export function FindAnything() {
  const open = useOverlays((s) => s.palette)
  const { pathname } = useLocation()
  // Back or Forward while it's open: what it was opened over is gone.
  useEffect(() => () => toggleOverlay('palette', false), [pathname])
  useEffect(() => {
    // Fetched once the page has settled, so the first Ctrl+K opens at once and what is typed next lands in it.
    const early = setTimeout(() => void load().catch(() => {}), 2500)
    const onKey = (e: KeyboardEvent) => {
      const { editor, playing } = useFind.getState()
      // With a map open the key is the editor's (editor/shortcuts.ts). While a map is played, the keys are the game's.
      if (editor || playing || document.pointerLockElement || modalOpen() || fieldsOwn(e)) return
      if (pressedAction(e, ['edit']) !== 'palette') return
      e.preventDefault()
      if (!e.repeat) toggleOverlay('palette', true)
    }
    window.addEventListener('keydown', onKey)
    return () => { clearTimeout(early); window.removeEventListener('keydown', onKey) }
  }, [])
  return open ? <ErrorBoundary label="Find anything didn't open"><Suspense fallback={null}><FindDialog /></Suspense></ErrorBoundary> : null
}

/** The way in for those who don't know the key, which it shows. */
export function FindButton() {
  useKeys()
  const key = mainKey('palette')
  return (
    <button type="button" className="sm find-button" aria-label="Find anything" title={withKey('Find a page, a map or a setting', 'palette')} onClick={() => toggleOverlay('palette', true)}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></svg>
      <span>Find</span>
      {key && <kbd>{key}</kbd>}
    </button>
  )
}
