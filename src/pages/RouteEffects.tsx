// What every change of page does, whichever page it is (mounted once in App): the tab's title, starting at the top or
// at the part linked to, and a catalog map being walked first counting as started once the editor has it.
import { useEffect } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { keepWalkFirst } from '../lib/walkFirst'

const SITE = 'SR1 Map Studio'
/** By the first part of the address; the ones not here keep the site's name (Play sets its own: PlayPage.tsx). */
const TITLES: Record<string, string> = {
  editor: 'Editor', maps: 'Map catalog', city: 'Stilwater', missions: 'Missions', 'game-pieces': 'Check game pieces', connect: 'Connect',
  settings: 'Settings', about: 'About', proven: "What's been tried in game", showcase: 'Showcase', gallery: 'Gallery', account: 'Account',
}

export function RouteEffects() {
  const { pathname, hash } = useLocation()
  const how = useNavigationType()
  const [page, id] = pathname.slice(1).split('/')
  useEffect(() => { if (page !== 'play') document.title = TITLES[page] ? `${TITLES[page]} · ${SITE}` : SITE }, [page])
  // (Left unchanged it would be cleared away as only walked: lib/walkFirst.ts.)
  useEffect(() => { if (page === 'editor' && id) keepWalkFirst(id) }, [page, id])
  useEffect(() => {
    // Back and Forward: the browser puts the page where it was.
    if (how === 'POP') return
    const to = hash && document.getElementById(hash.slice(1))
    if (to) to.scrollIntoView({ block: 'start' })
    else window.scrollTo(0, 0)
  }, [pathname, hash])
  return null
}
