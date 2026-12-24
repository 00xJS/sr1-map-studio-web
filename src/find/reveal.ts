// Takes the player to one part of a page: opens the page, waits for that part (pages load when they are opened), then
// brings it into view, marks it for a moment and puts the keyboard on it.
import { scrollHow } from '../lib/prefs'

const WAIT = 6000

/** A part of a page by its id, or by the name it gives itself (data-find). */
const part = (name: string) => document.getElementById(name) ?? [...document.querySelectorAll<HTMLElement>('[data-find]')].find((x) => x.dataset.find === name)

function show(el: HTMLElement) {
  if (el instanceof HTMLDetailsElement) el.open = true
  const whole = el.matches('section, details')
  el.classList.add('find-here', 'flash')
  el.scrollIntoView({ behavior: scrollHow(), block: whole ? 'start' : 'center' })
  // A setting's own control (of a row of buttons, the one picked); a whole section itself, so Enter presses nothing by surprise.
  const control = el.matches('button') ? el : el.querySelector<HTMLElement>('[aria-pressed="true"]') ?? el.querySelector<HTMLElement>('input, select, button')
  const to = whole ? el.querySelector<HTMLElement>(':scope > summary') ?? el : control
  if (to === el && whole) el.tabIndex = -1
  to?.focus({ preventScroll: true })
  setTimeout(() => el.classList.remove('flash'), 1400)
}

export function revealPart(path: string, name: string) {
  const until = Date.now() + WAIT
  const look = () => {
    // The player went on to another page meanwhile.
    if (location.pathname !== path) return
    const el = part(name)
    if (el) show(el)
    else if (Date.now() < until) setTimeout(look, 60)
  }
  // (After the dialog has closed and given the keyboard back.)
  setTimeout(look, 60)
}
