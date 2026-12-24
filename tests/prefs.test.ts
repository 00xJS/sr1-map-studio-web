// @vitest-environment jsdom
// The player's choices (lib/prefs.ts): carried over from before there was a Settings page, checked when read, put back,
// and used by new maps.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULTS, PREFS_KEY, TEXT_SCALE, applyLook, cleanPrefs, loadPrefs, prefs, resetPrefs, setPrefs, usePrefs } from '../src/lib/prefs'
import { becomeMap, isUntitled, newProject, startProject } from '../src/lib/project'
import { helpText } from '../src/lib/exporter'
import { heuristicPlan } from '../src/lib/aiReview'
import { newMission } from '../src/lib/mission/model'
import { useEditor } from '../src/editor/store'
import { nudge } from '../src/editor/act/nudge'

const reload = () => usePrefs.setState(loadPrefs(), true)
beforeEach(() => { localStorage.clear(); reload() })

describe('kept choices', () => {
  it('carries over what was chosen before, once: a reset does not bring it back', () => {
    localStorage.setItem('theme', 'light')
    localStorage.setItem('sr1-build-with', 'site')
    reload()
    expect(prefs()).toEqual({ ...DEFAULTS, theme: 'light', buildWith: 'site' })
    resetPrefs()
    reload()
    expect(prefs()).toEqual(DEFAULTS)
  })

  it('comes back after a reload, and keeps only what differs from how it came', () => {
    setPrefs({ textSize: 'large', players: 6, keys: { snap: ['j'] } })
    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ v: 1, textSize: 'large', players: 6, keys: { snap: ['j'] } })
    reload()
    expect([prefs().textSize, prefs().players, prefs().keys]).toEqual(['large', 6, { snap: ['j'] }])
  })

  it('reads anything without breaking: what the page could not have made is the default', () => {
    expect(cleanPrefs({ theme: 'pink', textSize: 9, lessMotion: 'yes', keys: { snap: 'j', undo: [] }, players: 99, nudge: -1, cameraSpeed: 50, snap: true, buildWith: null, playerName: 7 })).toEqual(DEFAULTS)
    expect(cleanPrefs('nonsense')).toEqual(DEFAULTS)
    localStorage.setItem(PREFS_KEY, '{broken')
    expect(loadPrefs()).toEqual(DEFAULTS)
  })

  it('puts back only its own choices', () => {
    const others = { 'sr1ms.tools': '{"snap":true,"step":2}', 'sr1-tour-done': '1', nvidia_key: 'x', 'sr1-labels': '{}' }
    for (const [k, v] of Object.entries(others)) localStorage.setItem(k, v)
    setPrefs({ theme: 'dark' })
    resetPrefs()
    for (const [k, v] of Object.entries(others)) expect(localStorage.getItem(k)).toBe(v)
  })
})

describe('the look', () => {
  const root = document.documentElement
  const marks = () => ['data-theme', 'data-text', 'data-motion'].map((n) => root.getAttribute(n))

  it('is on the page at once, and off again', () => {
    setPrefs({ theme: 'dark', textSize: 'largest', lessMotion: true })
    applyLook()
    expect(marks()).toEqual(['dark', 'largest', 'less'])
    resetPrefs()
    applyLook()
    expect(marks()).toEqual([null, null, null])
  })

  it('is put on by index.html before anything is drawn, from the new choices and the old theme alike', () => {
    const early = /<script>(try\{.*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))![1]
    const first = () => { applyLook(DEFAULTS as never); new Function('matchMedia', early)(() => ({ matches: false })); return marks() }
    expect(first()).toEqual([null, null, null])
    localStorage.setItem('theme', 'light')
    expect(first()).toEqual(['light', null, null])
    setPrefs({ theme: 'dark', textSize: 'small', lessMotion: true })
    expect(first()).toEqual(['dark', 'small', 'less'])
    resetPrefs()
    expect(first()).toEqual([null, null, null])
  })

  it('has the same text sizes in the styles', () => {
    const css = readFileSync('src/styles.css', 'utf8')
    for (const [size, by] of Object.entries(TEXT_SCALE)) if (size !== 'normal') expect(css).toContain(`:root[data-text="${size}"] { --text-scale: ${by}; }`)
  })
})

describe('faint text', () => {
  const light = (h: string) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
  const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

  it('has a contrast of at least 4.5 on everything it is drawn on, in both themes', () => {
    const css = readFileSync('src/styles.css', 'utf8')
    const blocks = [css.slice(0, css.indexOf('@media (prefers-color-scheme: light)')), css.slice(css.indexOf('@media (prefers-color-scheme: light)'))]
    for (const b of blocks) {
      const of = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6})`).exec(b)![1]
      for (const bg of ['bg', 'bg-raised', 'bg-panel', 'bg-input', 'bg-hover', 'bg-deep', 'bg-chip', 'tile', 'row-hover', 'btn-bg', 'head-bg', 'callout-bg', 'tab-bg', 'toast-bg']) expect(contrast(of('text-faint'), of(bg)), bg).toBeGreaterThanOrEqual(4.5)
      for (const bg of ['row-selected', 'accent-soft', 'table-selected']) expect(contrast(of('text-on-picked'), of(bg)), bg).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('new maps', () => {
  it('start with the chosen weather and name; a map opened or imported does not', () => {
    setPrefs({ clearWeather: false, playerName: '  Some  Player ' })
    for (const p of [startProject('Docks'), newProject()]) expect([p.settings.always_clear_weather, p.author]).toEqual([false, 'Some Player'])
    const opened = newProject('Someone else\'s')
    expect([opened.settings.always_clear_weather, opened.author]).toEqual([true, undefined])
    expect(newMission().author).toBe('Some Player')
  })

  it('say who made them in the game, when the description is blank', () => {
    expect(helpText('Docks', '', 'Ace')).toBe('Docks: a custom map by Ace, made with SR1 Map Studio.')
    expect(helpText('Docks', '')).toBe('Docks: a custom map made with SR1 Map Studio.')
    expect(helpText('Docks', 'Fight here', 'Ace')).toBe('Fight here')
  })

  it('begun in an open empty map get the same: weather, name, sky and sound', () => {
    const open = newProject('Untitled map 2')
    setPrefs({ clearWeather: false, playerName: 'Some Player' })
    const sample = startProject('Docks')
    Object.assign(sample.settings, { sky_texture: '/work/f/x/sky.png', ambience: 'amb_mp_arena', display_name: 'Docks' })
    sample.files = { '/work/f/x/sky.png': {} as never }
    becomeMap(open, sample)
    expect([open.name, open.author, open.settings.always_clear_weather, open.settings.sky_texture, open.settings.ambience, open.settings.display_name]).toEqual(['Docks', 'Some Player', false, '/work/f/x/sky.png', 'amb_mp_arena', 'Docks'])
    expect(open.files['/work/f/x/sky.png']).toBeTruthy()
    // What was typed for this map stays.
    const mine = { ...newProject('My yard'), author: 'Someone' }
    becomeMap(mine, sample)
    expect([mine.name, mine.author]).toEqual(['My yard', 'Someone'])
    expect([isUntitled('Untitled map'), isUntitled('Untitled map 12'), isUntitled('Untitled maple'), isUntitled('Docks 2')]).toEqual([true, true, false, false])
  })

  it('from a description are for as many players as chosen, unless it says', () => {
    setPrefs({ players: 6 })
    expect(heuristicPlan('a neon arena').options.players).toBe(6)
    expect(heuristicPlan('a neon arena for 4 players').options.players).toBe(4)
  })
})

describe('editing', () => {
  const st = () => useEditor.getState()

  it('opens maps with snap as chosen, or as it was left', () => {
    st().set({ snap: true })
    st().open(newProject('A'))
    expect(st().snap).toBe(true)
    setPrefs({ snap: 'off' })
    st().open(newProject('B'))
    expect(st().snap).toBe(false)
    st().set({ snap: true })
    setPrefs({ snap: 'last' })
    st().open(newProject('C'))
    expect(st().snap).toBe(true)
    st().close()
  })

  it('moves by the chosen metres with the arrow keys, or by one snap step', () => {
    const p = newProject('Nudge')
    p.scene_items = [{ uid: 'a', name: 'a', path: '', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } as never]
    st().open(p)
    st().set({ step: 3 })
    st().select({ kind: 'item', index: 0 })
    nudge([1, 0, 0], false)
    expect(st().project!.scene_items[0].position[0]).toBe(3)
    setPrefs({ nudge: 0.25 })
    nudge([1, 0, 0], false)
    // Two editor units to a metre.
    expect(st().project!.scene_items[0].position[0]).toBe(3.5)
    st().close()
  })
})
