// @vitest-environment jsdom
// The Connect page says what a new player needs before a map can go in their game, until the data pack is loaded.
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import Connect from '../../src/pages/Connect'
import { useSetupStore } from '../../src/lib/setup'
import type { DataPackStatus } from '../../src/lib/datapack'

afterEach(cleanup)

const show = (loaded: boolean, ready: boolean) => {
  useSetupStore.setState({ loaded, datapack: { ready, groups: {} } as unknown as DataPackStatus })
  render(<MemoryRouter><Connect /></MemoryRouter>)
}
const NEED = 'What you need to put a map in your game'

it('names what is needed, and whose program it comes from, until the data pack is loaded', () => {
  show(true, false)
  expect(screen.getByText(NEED)).toBeTruthy()
  expect(screen.getByText("Don't have it?")).toBeTruthy()
  expect(document.querySelector('#datapack a.kewizzle')?.getAttribute('href')).toBe('https://www.youtube.com/@kewizzle')
  expect(document.body.textContent).toContain('version 1.13 or 1.15')
})

it('goes away once it is loaded', () => {
  show(true, true)
  expect(screen.queryByText(NEED)).toBeNull()
  expect(screen.queryByText("Don't have it?")).toBeNull()
})
