// @vitest-environment jsdom
// The window's open question to the launcher (src/mcp/AiAppHost.tsx) ends as the window closes, or Edge keeps the
// program running until it does; a window brought back asks again.
import { cleanup, render, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { AiAppHost } from '../../src/mcp/AiAppHost'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('lets go of the launcher when the window closes, and asks again when it comes back', async () => {
  const open: AbortSignal[] = []
  vi.stubGlobal('fetch', (_: string, o: RequestInit) => new Promise((_ok, no) => { open.push(o.signal!); o.signal!.addEventListener('abort', () => no(new DOMException('', 'AbortError'))) }))
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_n: string, _o: unknown, f: () => Promise<void>) => f() } })
  render(<MemoryRouter><AiAppHost /></MemoryRouter>)
  await waitFor(() => expect(open).toHaveLength(1))
  window.dispatchEvent(new Event('pagehide'))
  expect(open[0].aborted).toBe(true)
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  await waitFor(() => expect(open).toHaveLength(2))
  expect(open[1].aborted).toBe(false)
})
