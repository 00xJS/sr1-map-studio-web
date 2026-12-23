// Pictures of the map (thumbnail, loading picture, minimap) leave out everything the editor draws over it. Seen in
// the game: a loading picture with the grid, light circles, markers and the health check's tiles and numbers on it.
import * as THREE from 'three'
import { expect, it } from 'vitest'
import { Viewer } from '../src/editor/Viewer'
import { captureView } from '../src/editor/viewer/capture'

it('no picture shows the grid, markers, lights, tools or the health check', async () => {
  const o = (name: string) => Object.assign(new THREE.Object3D(), { name })
  const parts = { grid: o('grid'), markerRoot: o('markers'), lightRoot: o('lights'), box: o('box'), overlay: o('health'), ghost: o('ghost'), measure: o('measure'), gizmo: o('gizmo'), onItem: o('materials') }
  const { measure, gizmo, onItem, ...own } = parts
  const viewer = { ...own, helpers: [measure], gizmo: { getHelper: () => gizmo }, items: new Map([['a', { overlay: onItem }], ['b', { overlay: null }]]) }
  const hide = Viewer.prototype.drawings.call(viewer as unknown as Viewer)
  expect(new Set(hide)).toEqual(new Set(Object.values(parts)))

  // Hidden while the picture is taken, and back as they were after it.
  parts.grid.visible = false
  let during: boolean[] = []
  const canvas = { getContext: () => ({ drawImage: () => {} }), convertToBlob: async () => new Blob() }
  const was = globalThis.OffscreenCanvas
  globalThis.OffscreenCanvas = function () { return canvas } as unknown as typeof OffscreenCanvas
  try {
    await captureView({ renderer: { domElement: { width: 4, height: 4 }, render: () => { during = hide.map((h) => h.visible) } } as unknown as THREE.WebGLRenderer, scene: new THREE.Scene(), root: o('map'), camera: new THREE.Camera(), requestRender: () => {} }, hide, 4, 4)
  } finally { globalThis.OffscreenCanvas = was }
  expect(during.some(Boolean)).toBe(false)
  expect(hide.filter((h) => !h.visible)).toEqual([parts.grid])
})
