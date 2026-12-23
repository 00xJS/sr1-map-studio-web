// Which way markers face when an older save is opened (project.ts normalizeProject): maps opened from a finished map
// folder were read front to back until December 2026, and are turned once.
import { describe, expect, it } from 'vitest'
import { markerYaw, newMarker, newProject, normalizeProject, type Project, type SceneItem } from '../src/lib/project'
import { yawToEditor } from '../src/lib/mapFolder/cts'

const item = (path: string, triangles: number, more: object = {}) => ({ uid: path, name: 'piece', path, position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {}, triangles, ...more }) as unknown as SceneItem
const saved = (opened: boolean, patch: Partial<Project> = {}) => {
  const p = newProject('Old map')
  delete p.facing
  p.markers = [0, 180, 90, -90, 45, -170.5].map((yaw) => Object.assign(newMarker('Shared spawn'), { yaw }))
  // (Most pieces of an opened map have no record name: they are only known by their file, which came from the game.)
  p.scene_items = [item('/work/f/a/part_1.obj', 400), item('/work/f/b/box.obj', 12, { shape: { kind: 'box' } })]
  p.files = { '/work/f/a/part_1.obj': { name: 'part_1.obj', size: 1, mime: 'model/obj', origin: opened ? 'game' : 'user' } } as unknown as Project['files']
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
  it('leaves a map made here alone though it holds pieces of an opened one, models from the library, or is a cut of Stilwater', () => {
    const same = [0, 180, 90, -90, 45, -170.5]
    const pasted = saved(true); pasted.scene_items.push(item('/work/f/c/house.obj', 5000))
    expect(yaws(normalizeProject(pasted))).toEqual(same)
    const library = saved(true); library.scene_items[0].game_object = { source: 'game', id: 'x' }
    expect(yaws(normalizeProject(library))).toEqual(same)
    const cut = saved(true); cut.scene_items.push(item('/work/f/d/box.obj', 12, { name: 'Safety floor' }))
    expect(yaws(normalizeProject(cut))).toEqual(same)
  })
  it('leaves rain blockers and rooms as they are drawn', () => {
    const old = saved(true)
    old.markers = [Object.assign(newMarker('Rain blocker'), { yaw: 30 }), Object.assign(newMarker('Shared spawn'), { yaw: 30 })]
    expect(yaws(normalizeProject(old))).toEqual([30, 150])
  })
  it('gives a marker the way an object faces', () => { expect([0, 90, 180, 270, -90].map(markerYaw)).toEqual([180, 90, 0, -90, -90]) })
  it('does not touch a map opened now', () => { expect(newProject().facing).toBe(1) })
})
