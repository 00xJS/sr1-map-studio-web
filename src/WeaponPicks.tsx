// A short list of weapons to start with: a button to take each one out, and a menu to add another (a mission's and a map's).
import { START_WEAPONS } from './lib/mission/model'

export function WeaponPicks({ value, more, none = 'None. Add one…', onChange }: {
  value: readonly string[]
  /** What the menu offers; empty hides it. */
  more: typeof START_WEAPONS
  none?: string
  onChange: (ids: string[]) => void
}) {
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {value.map((id) => {
        const label = START_WEAPONS.find((w) => w.id === id)?.label ?? id
        return <button key={id} type="button" className="sm" aria-label={`Remove ${label}`} onClick={() => onChange(value.filter((w) => w !== id))}>{label} ✕</button>
      })}
      {more.length > 0 && (
        <select aria-label="Add a starting weapon" value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
          <option value="">{value.length ? 'Add another…' : none}</option>
          {more.map((w) => <option key={w.id} value={w.id}>{w.label}</option>)}
        </select>
      )}
    </div>
  )
}
