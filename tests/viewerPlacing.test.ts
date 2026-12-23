// Putting a piece down where there is no map yet, and which lights show their reach. The Viewer needs WebGL, so its
// methods run here on a stand-in with the few parts they use.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { Viewer } from '../src/editor/Viewer'
import { Picker } from '../src/editor/viewer/picking'
import { newLight } from '../src/lib/project'

function stand(place: string) {
  const cam = new THREE.PerspectiveCamera(55, 1, 0.05, 50000)
  cam.position.set(0, 20, 20)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld()
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }) } as HTMLCanvasElement
  const events = { onSurface: vi.fn(), onPick: vi.fn(), onNothing: vi.fn() }
  const v = Object.assign(Object.create(Viewer.prototype), {
    opts: {}, host: { dataset: { place } }, events, floorY: 0, view: { plan: false, orbit: { getDistance: () => 28 } },
    picker: new Picker({ canvas, camera: () => cam, meshes: () => [], indexOf: () => -1, handles: () => [], groundY: () => -0.05 }),
  })
  return { v, events }
}

describe('placing where there is no map', () => {
  it('puts a shape on the ground of an empty map', () => {
    const { v, events } = stand('shape')
    v.click(100, 100)
    const [point] = events.onSurface.mock.calls[0]
    expect(point.map((n: number) => +n.toFixed(3) + 0)).toEqual([0, 0, 0])
  })

  it('says so when a spawn has nothing to stand on, and places none', () => {
    const { v, events } = stand('spawn')
    v.click(100, 100)
    expect(events.onSurface).not.toHaveBeenCalled()
    expect(events.onNothing).toHaveBeenCalledWith('spawn')
  })

  it('places nothing miles away near the horizon', () => {
    const { v, events } = stand('shape')
    v.click(100, -85)
    expect(events.onSurface).not.toHaveBeenCalled()
    expect(events.onNothing).toHaveBeenCalledWith('shape')
  })
})

describe("a light's reach", () => {
  it('shows for the picked light and the one pointed at only, or for all with the switch on', () => {
    const lightRoot = new THREE.Group()
    const v = Object.assign(Object.create(Viewer.prototype), { opts: { selection: null }, hoverLight: -1, lightRoot, requestRender() {} })
    const lights = [0, 1, 2].map((x) => newLight([x, 2, 0]))
    const shown = () => lightRoot.children.map((g) => g.children[1].visible)
    v.syncLights(lights)
    expect(shown()).toEqual([false, false, false])
    // The bulbs stay, and stay clickable.
    expect(lightRoot.children.every((g) => g.visible && g.children[0].visible)).toBe(true)
    v.setHoverLight(1)
    expect(shown()).toEqual([false, true, false])
    v.setHoverLight(-1)
    v.opts = { selection: { kind: 'light', index: 2 } }
    v.syncLights(lights)
    expect(shown()).toEqual([false, false, true])
    v.opts = { selection: null, lightReach: true }
    v.syncLights(lights)
    expect(shown()).toEqual([true, true, true])
  })
})
