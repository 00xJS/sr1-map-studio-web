// The keyboard in a drop-down menu: arrows, Home and End move between its items, Esc closes it (and nothing else: the
// editor's own Esc would also drop the selection), Tab leaves it.
import { useEffect, useRef, type KeyboardEvent } from 'react'

/** `list` goes on the menu, `onKeyDown` on what holds the menu and its button. */
export function useMenuKeys(open: boolean, close: () => void) {
  const list = useRef<HTMLDivElement>(null)
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])]
  useEffect(() => { if (open) items()[0]?.focus() }, [open])
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (!open) return
    if (e.key === 'Tab') { close(); return }
    const all = items(), at = all.indexOf(document.activeElement as HTMLElement)
    const to = e.key === 'ArrowDown' ? (at + 1) % all.length : e.key === 'ArrowUp' ? (at <= 0 ? all.length : at) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null
    if (e.key !== 'Escape' && to === null) return
    e.preventDefault()
    e.stopPropagation()
    if (to !== null) { all[to]?.focus(); return }
    close()
    e.currentTarget.querySelector<HTMLElement>('[aria-expanded]')?.focus()
  }
  return { list, onKeyDown }
}
