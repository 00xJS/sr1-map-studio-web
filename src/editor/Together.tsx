// Several objects picked: their size, look and solidity changed together. And the way to more like the ones picked.
import { useEffect, useRef, useState } from 'react'
import { selectedItems, useEditor } from './store'
import * as act from './actions'
import { getViewer } from './Viewport'
import { Palette } from './Tools'
import { niceName, swatchFile } from './paint'
import { TexThumb } from './TexThumb'
import { Choice, Field, NumberInput, useBusy } from '../ui'
import './together.css'

/** Looks shown before "more" is pressed. */
const FEW = 6

export function TogetherPanel({ indices }: { indices: number[] }) {
  const project = useEditor((s) => s.project)!
  const [run, busy] = useBusy()
  const [apart, setApart] = useState(false)
  const [percent, setPercent] = useState(100)
  const [picking, setPicking] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const solid = act.solidOf(project, indices)
  const looks = act.looksOf(project, indices)
  const many = act.changeable(project, indices)
  useEffect(() => {
    if (picking === null) return
    const close = () => setPicking(null)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [picking])
  const resize = (by: number) => run(async () => { await act.resizeItems(selectedItems(), by, apart, (i) => getViewer()?.itemBounds(i) ?? null); setPercent(100) })
  /** '' stands for every surface. */
  const change = (key: string, label: string) => (
    <button className={'sm' + (picking === key ? ' on' : '')} aria-expanded={picking === key} aria-label={label} disabled={busy} onMouseDown={(e) => e.stopPropagation()} onClick={() => setPicking(picking === key ? null : key)}>Change ▾</button>
  )
  const palette = (key: string) => picking === key && <Palette onClose={() => setPicking(null)} current={key ? 'file:' + key : undefined} onPick={(s) => run(() => act.paintItems(selectedItems(), s, swatchFile, key || undefined))} />
  return (
    <>
      {many > 0 && <div className="section">
        <span className="section-title">Size</span>
        <div className="row wrap">
          <button className="sm" disabled={busy} onClick={() => resize(0.5)}>Half</button>
          <button className="sm" disabled={busy} onClick={() => resize(0.9)}>Smaller</button>
          <button className="sm" disabled={busy} onClick={() => resize(1.1)}>Bigger</button>
          <button className="sm" disabled={busy} onClick={() => resize(2)}>Double</button>
        </div>
        <div className="row together-size">
          <Field label="Percent of its size now"><NumberInput value={percent} step={10} digits={0} min={1} max={1000} onChange={setPercent} /></Field>
          <button className="sm" disabled={busy || percent === 100} onClick={() => resize(percent / 100)}>Resize</button>
        </div>
        <div className="btn-group" role="group" aria-label="How they grow">
          <Choice on={!apart} className="sm" onClick={() => setApart(false)} title="They grow about their shared middle, so what touches still does">As one piece</Choice>
          <Choice on={apart} className="sm" onClick={() => setApart(true)} title="Each one stays where it stands">Each in its place</Choice>
        </div>
      </div>}
      {many > 0 && <div className="section">
        <span className="section-title">Look</span>
        {(more ? looks : looks.slice(0, FEW)).map(({ path, count }) => (
          <div key={path} className="stack tight">
            <div className="row look-row">
              <TexThumb path={path} />
              <div className="stack tight grow">
                <span className="ellipsis">{niceName(path)}</span>
                <span className="small faint">on {count} of {indices.length}</span>
              </div>
              {change(path, `Change ${niceName(path)}`)}
            </div>
            {palette(path)}
          </div>
        ))}
        {looks.length > FEW && <button className="sm quiet start" onClick={() => setMore(!more)}>{more ? 'Show fewer' : `Show ${looks.length - FEW} more`}</button>}
        <div className="row look-row">
          <span className="grow">Every surface at once</span>
          {change('', 'Change every surface')}
        </div>
        {palette('')}
      </div>}
      {solid !== null && <div className="section">
        <SolidCheck solid={solid} onChange={(v) => act.setSolid(selectedItems(), v)} />
      </div>}
    </>
  )
}

function SolidCheck({ solid, onChange }: { solid: boolean | 'some'; onChange: (v: boolean) => void }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { if (box.current) box.current.indeterminate = solid === 'some' }, [solid])
  return (
    <label className="check">
      <input ref={box} type="checkbox" checked={solid === true} onChange={() => onChange(solid !== true)} />
      <span className="stack tight"><span>Solid</span><span className="faint small">{solid === 'some' ? 'Some of them are. Tick it to make them all solid.' : "Players and cars can't pass through them."}</span></span>
    </label>
  )
}

/** Picks the others like what's picked; each button only while there are others. */
export function SimilarButtons({ indices }: { indices: number[] }) {
  const project = useEditor((s) => s.project)!
  const button = (by: 'kind' | 'look', label: string, title: string) => {
    const all = act.similarItems(project, indices, by)
    return all.length > indices.length && <button className="sm quiet start" title={title} onClick={() => useEditor.getState().selectItems(all)}>{label} ({all.length})</button>
  }
  // With several picked, "the same look" soon means the whole map.
  const one = indices.length === 1
  return <>
    {button('kind', one ? 'Select all like this' : 'Select all like these', 'Every one of the same thing in the map: the same prefab, the same shape and size, or the same model')}
    {one && button('look', 'Select all with this look', 'Every object that wears one of the same textures')}
  </>
}
