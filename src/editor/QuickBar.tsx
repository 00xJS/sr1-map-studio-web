// The quick bar over the bottom of the 3D view: nine favourite tools and pieces, on keys 1 to 9 (quick.ts). A piece
// dragged from the prefab browser goes on the place it's dropped on; ✎ changes, moves and empties places.
import { useEffect, useState, type DragEvent } from 'react'
import { useEditor } from './store'
import { ICONS, TOOL_ENTRIES } from './Tools'
import { PrefabThumb } from './PrefabThumb'
import { readMyPrefab, useMyPrefabs } from './myPrefabs'
import { quickKey, quickLabel, quickNow, quickOn, resetQuick, runQuick, setQuick, swapQuick } from './quick'
import { loadIndex, useGameObjects } from '../lib/gameObjects/client'
import { useKeys } from '../lib/keys'
import { usePrefs } from '../lib/prefs'
import './layout.css'

const PIECE = 'application/x-sr1-asset', PLACE = 'application/x-sr1-quick'

function QuickIcon({ id }: { id: string }) {
  if (id.startsWith('tool:')) return ICONS[id.slice(5) as keyof typeof ICONS] ?? null
  if (id.startsWith('shape:')) return ICONS.shape
  const mine = id.startsWith('mine:') ? readMyPrefab(id.slice(5)) : undefined
  return <PrefabThumb shape={id} size={24} saved={mine && { sig: `${mine.saved}:${mine.bundle.items.length}`, bundle: mine.bundle }} />
}

export function QuickBar() {
  const list = usePrefs((s) => s.quick)
  const tool = useEditor((s) => s.tool), gizmo = useEditor((s) => s.gizmo), toolShape = useEditor((s) => s.toolShape), placeMode = useEditor((s) => s.placeMode)
  const [editing, setEditing] = useState(false)
  const [over, setOver] = useState(-1)
  // Drawn again when a saved piece is renamed or deleted, a key changes, or the game library is in.
  useMyPrefabs()
  useKeys()
  useGameObjects((s) => s.entries)
  const game = list.some((id) => id.startsWith('game:'))
  useEffect(() => { if (game) void loadIndex() }, [game])
  const using = { tool, gizmo, toolShape, placeMode }, now = quickNow(using), nowLabel = quickLabel(now) ?? 'it'

  const drop = (e: DragEvent, i: number) => {
    setOver(-1)
    const from = e.dataTransfer.getData(PLACE), piece = e.dataTransfer.getData(PIECE)
    if (!from && !piece) return
    e.preventDefault()
    e.stopPropagation()
    if (from) swapQuick(+from, i)
    // (The map's own models are dragged by their number in its list: they don't exist in other maps.)
    else if (/^(prefab|mine|game):/.test(piece)) setQuick(i, piece)
  }
  return (
    <div className="quickbar" role="toolbar" aria-label="Quick bar">
      {editing && (
        <div className="quick-edit">
          <span className="small">Click a place to put <b>{nowLabel}</b> there, or drag a piece onto it. ✕ empties it.</span>
          <button className="sm quiet" onClick={resetQuick} title="Back to the nine it came with">Put back</button>
          <button className="sm" onClick={() => setEditing(false)}>Done</button>
        </div>
      )}
      <div className="quick-places">
        {list.map((id, i) => {
          const label = id ? quickLabel(id) ?? 'Gone' : 'Empty', key = quickKey(i), on = quickOn(id, using)
          const full = id.startsWith('tool:') ? TOOL_ENTRIES.find((t) => t.id === id.slice(5))?.label ?? label : label
          return (
            <div key={i} className={'quick-place' + (over === i ? ' over' : '')} onDrop={(e) => drop(e, i)}
              onDragOver={(e) => { if (e.dataTransfer.types.includes(PIECE) || e.dataTransfer.types.includes(PLACE)) { e.preventDefault(); if (over !== i) setOver(i) } }}
              onDragLeave={() => setOver(-1)}>
              <button className={'quick-use' + (on ? ' on' : '') + (id ? '' : ' empty')} aria-pressed={editing ? undefined : on} draggable={!!id}
                onDragStart={(e) => { e.dataTransfer.setData(PLACE, String(i)); e.dataTransfer.effectAllowed = 'copyMove' }}
                aria-label={editing ? `Place ${i + 1}, ${full}: put ${nowLabel} here` : `Quick bar ${i + 1}: ${full}`} title={editing ? `Put ${nowLabel} here` : key ? `${full} (${key})` : full}
                onClick={() => (editing ? setQuick(i, now) : runQuick(i))}>
                {key && <span className="quick-key" aria-hidden>{key}</span>}
                {id && <QuickIcon id={id} />}
                <span className="quick-label ellipsis">{label}</span>
              </button>
              {editing && id && <button className="quick-clear" aria-label={`Empty place ${i + 1}: ${full}`} title="Empty this place" onClick={() => setQuick(i, '')}>✕</button>}
            </div>
          )
        })}
        <button className={'quick-change' + (editing ? ' on' : '')} aria-pressed={editing} aria-label="Change the quick bar" title="Change the quick bar" onClick={() => setEditing(!editing)}>✎</button>
      </div>
    </div>
  )
}
