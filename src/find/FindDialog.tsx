// The Find anything dialog: one search box over what this page and the site have. Enter (or a click) opens or runs
// what is highlighted.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey } from 'react'
import { useNavigate } from 'react-router-dom'
import { Modal } from '../ui'
import { toggleOverlay } from '../editor/overlays'
import { comboOf, pressedAction } from '../lib/keys'
import { fieldsOwn } from '../lib/typing'
import { useFind } from './store'
import { searchEntries, type Entry } from './search'
import { placeEntries, workEntries, type Go } from './siteEntries'
import { revealPart } from './reveal'

const close = () => toggleOverlay('palette', false)

export default function FindDialog() {
  const nav = useNavigate()
  const editor = useFind((s) => s.editor)
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const [work, setWork] = useState<Entry[] | 'failed' | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const go = useMemo<Go>(() => (to, part) => {
    const open = () => { nav(to); if (part) revealPart(to, part) }
    if (editor && to !== location.pathname) editor.leave(open)
    else open()
  }, [nav, editor])
  useEffect(() => {
    let live = true
    workEntries(go).then((w) => { if (live) setWork(w) }, () => { if (live) setWork('failed') })
    return () => { live = false }
  }, [go])
  const all = useMemo(() => [...(editor?.entries() ?? []), ...placeEntries(go), ...(Array.isArray(work) ? work : [])], [editor, go, work])
  const found = useMemo(() => searchEntries(all, query), [all, query])
  const now = Math.min(at, found.length - 1)

  // The key that opened it closes it again, wherever the focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // (Not a key that types or edits in the box, when that is what the player chose.)
      if ((fieldsOwn(e) && !/(^|\+)f\d+$/.test(comboOf(e))) || pressedAction(e, ['edit']) !== 'palette') return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [now, found])

  const runIt = (c: Entry | undefined) => { if (!c) return; close(); c.run() }
  const onKey = (e: ReactKey) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(found.length - 1, now + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, now - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); runIt(found[now]) }
  }
  return (
    <Modal title="Find anything" onClose={close}>
      <div className="palette-box stack">
        <input autoFocus value={query} placeholder={editor ? 'A tool, a prefab, a setting, a map, a page…' : 'A page, a map, a setting…'} aria-label="Search" role="combobox" aria-expanded={!!found.length} aria-controls="palette-list"
          aria-autocomplete="list" autoComplete="off" spellCheck={false} aria-activedescendant={found[now] ? 'pal-' + now : undefined} onChange={(e) => { setQuery(e.target.value); setAt(0) }} onKeyDown={onKey} />
        <div className="list palette-list" id="palette-list" role="listbox" aria-label="Results" ref={list} hidden={!found.length}>
          {found.map((c, i) => {
            const about = [c.hint, c.note].filter(Boolean).join(' · ')
            return (
              // (The keyboard stays in the box. Moving, not entering: the list scrolling under a still mouse picks nothing.)
              <div key={c.id} id={'pal-' + i} role="option" aria-selected={i === now} className={'list-item' + (i === now ? ' selected' : '')}
                onMouseDown={(e) => e.preventDefault()} onMouseMove={() => { if (i !== now) setAt(i) }} onClick={() => runIt(c)}>
                <span className="grow ellipsis">{c.label}{about && <span className="faint"> · {about}</span>}</span>
                {c.keys && <kbd>{c.keys}</kbd>}
                <span className="meta">{c.group}</span>
              </div>
            )
          })}
        </div>
        <div className="small" role="status">
          {!found.length && (work === null ? 'Looking…' : <>Nothing found for “{query.trim()}”.{!editor && ' Tools, prefabs and a map\'s own settings are found here while a map is open.'}</>)}
          {work === 'failed' && <span className="warn"> Your maps and missions couldn't be read, so they aren't listed.</span>}
        </div>
        <span className="faint small">↑ ↓ to choose · Enter to use it · Esc to close</span>
      </div>
    </Modal>
  )
}
