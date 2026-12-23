// @vitest-environment jsdom
/// <reference types="vite/client" />
// The score reads the same on the Check tab and in Install in game, in the wizard's words, and Install in game checks
// a map that hasn't been.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

const check = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('../../src/lib/analysis/client', () => ({ analyzeProject: check.run, cancelAnalysis: () => {} }))
vi.mock('../../src/lib/assets', async (orig) => ({ ...(await orig<typeof import('../../src/lib/assets')>()), loadModel: async () => { throw new Error('none here') } }))

const { Headline, HealthLine } = await import('../../src/editor/HealthPanel')
const { useHealth, healthKey } = await import('../../src/editor/health')
const { useEditor } = await import('../../src/editor/store')
const { newProject } = await import('../../src/lib/project')
type HealthReport = import('../../src/lib/analysis/types').HealthReport

const report = { score: 86, findings: [], fairness: { basis: 'teams', score: 100 }, spawns: [...Array(10).fill({ risk: 'ok' }), ...Array(22).fill({ risk: 'watch' })] } as unknown as HealthReport
const open = () => {
  const p = newProject('One score')
  p.scene_items = [{ uid: 'a', name: 'Ground', path: 'g.obj', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {} } as never]
  useEditor.getState().open(p)
  return p
}
afterEach(() => { cleanup(); useEditor.getState().close(); check.run.mockReset() })

it('shows the last check, in the same words as the Check tab', () => {
  const p = open()
  useHealth.setState({ report, key: healthKey(p), projectId: p.id })
  render(<HealthLine />)
  expect(screen.getByRole('status').textContent).toBe('Grade B · 86/10032 spawns: 10 safe, 22 need cover, none easy to camp.')
  expect(check.run).not.toHaveBeenCalled()
  cleanup()
  render(<Headline r={report} />)
  expect(screen.getByText('Grade B')).toBeTruthy()
  expect(screen.getByText('32 spawns: 10 safe, 22 need cover, none easy to camp.')).toBeTruthy()
  // Ten of 32 safe and none easy to camp is yellow, as the spawns are on the map: red is for easy to camp.
  expect(screen.getByText('Safe spawns').previousElementSibling!.className).toBe('warn')
})

it('checks a map that has no score yet, or changed since', async () => {
  open()
  let finish = (_: HealthReport) => {}
  check.run.mockImplementation(() => new Promise((r) => { finish = r }))
  render(<HealthLine />)
  expect(screen.getByRole('status').textContent).toBe('Checking your map…')
  await act(async () => { finish(report); await new Promise((r) => setTimeout(r, 50)) })
  expect(screen.getByRole('status').textContent).toContain('Grade B · 86/100')
  expect(useHealth.getState().overlay).toBe('off')
  act(() => useEditor.getState().update('Move', (d) => { d.scene_items[0].position = [5, 0, 0] }))
  expect(screen.getByRole('status').textContent).toContain('The map changed since this check.')
})
