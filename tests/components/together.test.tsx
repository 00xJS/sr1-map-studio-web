// @vitest-environment jsdom
/// <reference types="vite/client" />
// Several objects changed at once: size, look and solid, finding others like one, and the box that picks them.
import * as THREE from 'three'
import { act as step, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => ({ n: 0 }))
vi.mock('../../src/lib/files', async (orig) => ({ ...(await orig<object>()), storeFile: async (_b: Blob, name: string) => ({ vpath: `files/${++stored.n}-${name}`, ref: { sha256: 's' + stored.n, size: 1 } }) }))
vi.mock('../../src/lib/importers', async (orig) => ({ ...(await orig<object>()), importImage: async () => ({ vpath: 'files/new.png', ref: { sha256: 'n', size: 1 } }) }))
vi.mock('../../src/lib/assets', async (orig) => ({ ...(await orig<object>()), loadModel: async () => ({ mats: ['top', 'side'], faces: [], faceMat: [] }), textureUrl: async () => null }))

import { useEditor, type Swatch } from '../../src/editor/store'
import { looksOf, paintItems, resizeItems, setSolid, similarItems, solidOf } from '../../src/editor/act/together'
import { SimilarButtons, TogetherPanel } from '../../src/editor/Together'
import { attachBoxPick, insideRect } from '../../src/editor/viewer/boxPick'
import { newProject, type SceneItem, type Vec3 } from '../../src/lib/project'

const st = () => useEditor.getState()
const now = () => st().project!.scene_items
const item = (uid: string, extra: Partial<SceneItem> = {}) => ({ uid, name: uid, path: 'a.obj', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: { top: 'brick.png', side: 'wood.png' }, ...extra } as unknown as SceneItem)
const box = (uid: string, at: Vec3, extra: Partial<SceneItem> = {}) => item(uid, { name: 'Box 1×1×1 m', path: uid + '.obj', source_path: uid + '.obj', position: at, shape: { kind: 'box', size: [2, 2, 2], tile: 3 }, ...extra })
/** Two units each way, standing on its position. */
const bounds = (i: number): [Vec3, Vec3] => { const [x, y, z] = now()[i].position; return [[x - 1, y, z - 1], [x + 1, y + 2, z + 1]] }
const open = (items: SceneItem[]) => step(() => { const p = newProject('T'); p.scene_items = items; st().open(p) })
const file: Swatch = { key: 'file:new.png', label: 'new', surface: 4, source: { kind: 'file', vpath: 'new.png' } }

beforeEach(() => { stored.n = 0 })
afterEach(() => { cleanup(); step(() => st().close()) })

describe('resizing', () => {
  it('as one piece keeps what touches touching; each in its place keeps their spots; one undo takes it back', async () => {
    open([box('a', [0, 0, 0]), box('b', [2, 0, 0]), item('c', { position: [4, 2, 0] }), item('left alone')])
    expect(await resizeItems([0, 1, 2], 2, false, bounds)).toBe(3)
    // The three span -1 to 5 on X: about 2.
    expect(now().map((x) => x.position)).toEqual([[-2, 0, 0], [2, 0, 0], [6, 4, 0], [0, 0, 0]])
    expect(now()[0].shape).toEqual({ kind: 'box', size: [4, 4, 4], tile: 3 })
    expect([now()[0].scale, now()[2].scale, now()[3].scale]).toEqual([1, 2, 1])
    // The same shape is made once, and its name follows.
    expect(stored.n).toBe(1)
    expect(now()[0].name).toBe('Box 2×2×2 m')
    st().undo()
    expect(now().map((x) => x.position[0])).toEqual([0, 2, 4, 0])
    await resizeItems([0, 1], 0.5, true, bounds)
    expect(now().slice(0, 2).map((x) => [x.position, x.shape!.size[0]])).toEqual([[[0, 0, 0], 1], [[2, 0, 0], 1]])
  })

  it('changes nothing when one would get too small', async () => {
    open([box('a', [0, 0, 0]), box('b', [9, 0, 0], { shape: { kind: 'box', size: [2, 0.15, 2], tile: 3 } })])
    await expect(resizeItems([0, 1], 0.5, true, bounds)).rejects.toThrow(/can't go smaller/)
    expect(now()[0].shape!.size[0]).toBe(2)
  })
})

describe('look and solid', () => {
  it('swaps one texture wherever it is, or paints every surface', async () => {
    open([item('a'), item('b', { textures: { top: 'brick.png', side: 'brick.png' } }), item('c', { textures: {} })])
    expect(looksOf(st().project!, [0, 1, 2])).toEqual([{ path: 'brick.png', count: 2 }, { path: 'wood.png', count: 1 }])
    await paintItems([0, 1, 2], file, vi.fn(), 'brick.png')
    expect(now().map((x) => x.textures)).toEqual([{ top: 'new.png', side: 'wood.png' }, { top: 'new.png', side: 'new.png' }, {}])
    expect(now()[0].surface_ids).toEqual({ top: 4 })
    const made = vi.fn(async () => new File([], 'x.png'))
    await paintItems([0, 2], { key: 'lib:x', label: 'x', surface: 1, source: { kind: 'library', id: 'x' } }, made)
    expect(made).toHaveBeenCalledTimes(1)
    expect(now()[2].textures).toEqual({ top: 'files/new.png', side: 'files/new.png' })
    expect(st().project!.files['files/new.png']).toBeTruthy()
    st().undo(); st().undo()
    expect(now()[0].textures.top).toBe('brick.png')
  })

  it('leaves the invisible stair ramps invisible and solid', async () => {
    open([item('a'), item('r', { name: 'Invisible stair ramps', textures: { ramp: 'invisible.png' } })])
    await paintItems([0, 1], file, vi.fn())
    step(() => setSolid([0, 1], false))
    expect([now()[1].textures, now()[1].collision_disabled]).toEqual([{ ramp: 'invisible.png' }, undefined])
    expect([solidOf(st().project!, [0, 1]), looksOf(st().project!, [1])]).toEqual([false, []])
  })

  it('says when only some are solid, and sets them all', () => {
    open([item('a'), item('b', { collision_disabled: true })])
    expect(solidOf(st().project!, [0, 1])).toBe('some')
    step(() => st().selectItems([0, 1]))
    render(<TogetherPanel indices={[0, 1]} />)
    const tick = screen.getByRole('checkbox', { name: /^Solid/ }) as HTMLInputElement
    expect(tick.indeterminate).toBe(true)
    fireEvent.click(tick)
    expect(solidOf(st().project!, [0, 1])).toBe(true)
    fireEvent.click(tick)
    expect(solidOf(st().project!, [0, 1])).toBe(false)
    step(() => setSolid([0], true))
    expect(solidOf(st().project!, [0, 1])).toBe('some')
  })
})

describe('others like it', () => {
  it('finds the same thing or the same look, but nothing in a hidden layer', () => {
    open([box('a', [0, 0, 0]), box('b', [5, 0, 0], { textures: { top: 'x.png' } }), box('c', [9, 0, 0], { layer: 'Off' }), box('tall', [0, 0, 9], { shape: { kind: 'box', size: [2, 9, 2], tile: 3 } }), item('m')])
    step(() => st().update('hide', (d) => { d.layers = [{ name: 'Off', hidden: true }] }))
    const p = st().project!
    expect(similarItems(p, [0], 'kind')).toEqual([0, 1])
    expect(similarItems(p, [0], 'look')).toEqual([0, 3, 4])
    render(<SimilarButtons indices={[0]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Select all like this (2)' }))
    expect(st().multi).toEqual([0, 1])
  })
})

describe('the box', () => {
  it('holds only what is wholly inside, and nothing behind the camera', () => {
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100)
    cam.position.set(0, 0, 10); cam.lookAt(0, 0, 0); cam.updateMatrixWorld()
    const at = (x: number, z = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)); m.position.set(x, 0, z); m.updateMatrixWorld(); return m }
    const rect = { left: -0.2, right: 0.2, top: 0.2, bottom: -0.2 }
    expect([at(0), at(1), at(4), at(0, 20)].map((m) => insideRect(m, cam, rect))).toEqual([true, false, false, false])
  })

  it('is drawn by a drag, given up with Escape, and a press without a drag is a click', () => {
    const host = document.createElement('div'), canvas = document.createElement('canvas')
    host.append(canvas); document.body.append(host)
    const drawn = vi.fn(), clicked = vi.fn(), under = vi.fn()
    canvas.addEventListener('pointerdown', under)
    const off = attachBoxPick({ host, canvas, starts: (e) => e.shiftKey, drawn, clicked })
    const send = (type: string, x: number, on: EventTarget = window) => on.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: x, shiftKey: true }), { pointerId: 1 }))
    send('pointerdown', 10, canvas); send('pointermove', 60)
    expect(host.querySelector('.pick-box')).toBeTruthy()
    send('pointerup', 60)
    expect(drawn).toHaveBeenCalledWith({ x: 10, y: 10, id: 1 }, { x: 60, y: 60 }, true)
    expect(host.querySelector('.pick-box')).toBeNull()
    send('pointerdown', 10, canvas); send('pointerup', 11)
    expect(clicked).toHaveBeenCalledTimes(1)
    send('pointerdown', 10, canvas); send('pointermove', 60)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    send('pointerup', 60)
    expect(drawn).toHaveBeenCalledTimes(1)
    expect(under).not.toHaveBeenCalled()
    off(); host.remove()
  })
})
