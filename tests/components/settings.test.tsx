// @vitest-environment jsdom
// The Settings page: choices count at once, a key is changed by pressing it, and Put everything back can be undone.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import Settings from '../../src/pages/Settings'
import { ThemeToggle } from '../../src/ThemeToggle'
import { Toasts } from '../../src/ui'
import { DEFAULTS, prefs, resetPrefs } from '../../src/lib/prefs'
import { keyLabel } from '../../src/lib/keys'

beforeEach(() => { localStorage.clear(); resetPrefs() })
afterEach(cleanup)
const page = () => render(<MemoryRouter><ThemeToggle /><Settings /><Toasts /></MemoryRouter>)
const button = (name: string | RegExp) => screen.getByRole('button', { name })

it('changes the look, new maps and editing at once, and the top bar says the theme', () => {
  page()
  expect(button('Theme: auto')).toBeTruthy()
  fireEvent.click(within(screen.getByRole('group', { name: 'Theme' })).getByRole('button', { name: 'Light' }))
  expect(button('Theme: light')).toBeTruthy()
  fireEvent.click(button('Largest'))
  fireEvent.click(screen.getByRole('checkbox', { name: /Less motion/ }))
  fireEvent.change(screen.getByRole('combobox', { name: /Players/ }), { target: { value: '6' } })
  fireEvent.change(screen.getByRole('combobox', { name: /Weather/ }), { target: { value: 'changes' } })
  fireEvent.change(screen.getByRole('combobox', { name: /Build with/ }), { target: { value: 'site' } })
  fireEvent.change(screen.getByRole('textbox', { name: /Your name on maps/ }), { target: { value: 'Player One' } })
  fireEvent.change(screen.getByRole('combobox', { name: /Arrow keys/ }), { target: { value: '0.5' } })
  fireEvent.change(screen.getByRole('slider', { name: /Camera speed/ }), { target: { value: '8' } })
  fireEvent.change(screen.getByRole('combobox', { name: /Snap/ }), { target: { value: 'on' } })
  const all = { ...DEFAULTS, theme: 'light', textSize: 'largest', lessMotion: true, keys: {}, players: 6, clearWeather: false, buildWith: 'site', playerName: 'Player One', nudge: 0.5, cameraSpeed: 8, snap: 'on' }
  expect(prefs()).toEqual(all)

  fireEvent.click(button('Put everything back'))
  expect(prefs()).toEqual(DEFAULTS)
  fireEvent.click(button('Undo'))
  expect(prefs()).toEqual(all)
})

it('takes the next key pressed, says why one is refused, and Esc or leaving keeps the old one', () => {
  page()
  const row = () => within(button(/(Shape: |for: Shape$)/).closest('.key-row') as HTMLElement)
  const key = () => row().getAllByRole('button').at(-1)!
  fireEvent.click(key())
  expect(row().getByRole('status').textContent).toBe('Esc keeps H.')
  fireEvent.keyDown(key(), { key: 'b' })
  expect(row().getByRole('status').textContent).toBe('B is already “Paint bucket”. Press another. Esc keeps H.')
  fireEvent.keyDown(key(), { key: 'p', ctrlKey: true })
  expect(row().getByRole('status').textContent).toMatch(/^Your browser uses Ctrl\+P itself\./)
  fireEvent.keyDown(key(), { key: 'Escape' })
  expect([keyLabel('tool-shape'), row().getByRole('status').textContent]).toEqual(['H', 'Left as it was.'])
  fireEvent.click(key())
  fireEvent.blur(key())
  fireEvent.keyDown(key(), { key: 'j' })
  expect(keyLabel('tool-shape')).toBe('H')

  fireEvent.click(key())
  fireEvent.keyDown(key(), { key: 'j' })
  expect(button('Shape: J. Change')).toBeTruthy()
  fireEvent.click(button('Put back: Shape'))
  expect(button('Shape: H. Change')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Put all keys back' })).toBeNull()
})

it('takes Shift alone for a held key, and any number for the nine saved views', () => {
  page()
  const fast = () => button(/(Fly faster: |for: Fly faster)/), view = () => button(/Go to a saved view/)
  fireEvent.click(fast())
  fireEvent.keyDown(fast(), { key: 'z' })
  expect(keyLabel('fly-fast')).toBe('Z')
  fireEvent.click(fast())
  fireEvent.keyDown(fast(), { key: ';', code: 'Semicolon' })
  expect(keyLabel('fly-fast')).toBe('Z')
  // A French keyboard's top row counts as the number, which the quick bar has.
  fireEvent.keyDown(fast(), { key: '(', code: 'Digit5' })
  expect(screen.getByText(/^5 is already “Quick bar/)).toBeTruthy()
  expect(keyLabel('fly-fast')).toBe('Z')
  fireEvent.keyDown(fast(), { key: 'Shift', shiftKey: true })
  fireEvent.keyUp(fast(), { key: 'Shift' })
  expect(keyLabel('fly-fast')).toBe('Shift')
  fireEvent.click(view())
  fireEvent.keyDown(view(), { key: 'Alt', altKey: true })
  fireEvent.keyDown(view(), { key: '4', code: 'Digit4', altKey: true })
  expect(keyLabel('view')).toBe('Alt+1 … 9')
  fireEvent.click(button('Put all keys back'))
  expect(keyLabel('view')).toBe('Alt+1 … 9 / Shift+1 … 9')
})
