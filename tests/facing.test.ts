// Which way markers face when an older save is opened (project.ts normalizeProject): maps opened from a finished map
// folder were read front to back until December 2026, and are turned once.
import { describe, expect, it } from 'vitest'
import { newMarker, newProject, normalizeProject, type Project, type SceneItem } from '../src/lib/project'
import { yawToEditor } from '../src/lib/mapFolder/cts'

const saved = (opened: boolean, patch: Partial<Project> = {}) => {
  const p = newProject('Old map')
  delete p.facing
  p.markers = [0, 180, 90, -90, 45, -170.5].map((yaw) => Object.assign(newMarker('Shared spawn'), { yaw }))
  p.scene_items = [{ uid: 'a', name: 'floor', path: '', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {}, ...(opened ? { source_record: 'floor' } : {}) } as unknown as SceneItem]
  return JSON.parse(JSON.stringify({ ...p, ...patch }))
}
const yaws = (p: Project) => p.markers.map((m) => m.yaw)

describe('markers of older saves', () => {
  it('turns those of an opened map front to back, once', () => {
    const p = normalizeProject(saved(true))
    expect(yaws(p)).toEqual([180, 0, 90, -90, 135, -9.5])
    expect(yaws(normalizeProject(JSON.parse(JSON.stringify(p))))).toEqual(yaws(p))
  })
  it('gives what opening the map again would give', () => {
    for (const heading of [0, 1, -2.4, 3]) {
      const old = saved(true)
      old.markers[0].yaw = -(heading * 180) / Math.PI // as it was read then
      expect(normalizeProject(old).markers[0].yaw).toBeCloseTo(yawToEditor(heading), 1)
    }
  })
  it('leaves maps made here alone, and markers given in game coordinates', () => {
    expect(yaws(normalizeProject(saved(false)))).toEqual([0, 180, 90, -90, 45, -170.5])
    const g = saved(true); g.settings.marker_game_coords = true
    expect(yaws(normalizeProject(g))).toEqual([0, 180, 90, -90, 45, -170.5])
  })
  it('does not touch a map opened now', () => { expect(newProject().facing).toBe(1) })
})
