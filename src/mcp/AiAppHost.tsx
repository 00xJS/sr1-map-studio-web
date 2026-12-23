// Keeps this window answering AI apps while Map Studio is open, on any page (desktop version only).
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { serveOnce } from './bridge'

export function AiAppHost() {
  const nav = useNavigate(), go = useRef(nav)
  go.current = nav
  // The tools need the whole editor, so they load when an AI app first uses one.
  useEffect(() => {
    const start = () => serveOnce(async (name, args) => (await import('./run')).runTool(name, args, (to) => go.current(to)))
    let stop = start()
    // The question it always has open to the launcher ends with the window: Edge would wait for it before closing.
    const hide = () => stop()
    const show = (e: PageTransitionEvent) => { if (e.persisted) stop = start() }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    return () => { window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', show); stop() }
  }, [])
  return null
}
