// @vitest-environment jsdom
// The menu over a map in Play: the run waits for it (its clock, the ghost, the bots, weapons coming back, the player),
// goes on from where it was with a time a link's board still takes, and what is typed in the menu stays typed.
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Walker } from '../src/editor/walk'
import type { Viewer } from '../src/editor/Viewer'
import { newMarker, newProject, type Vec3 } from '../src/lib/project'
import type { RaceBots } from '../src/play/bots'
import { elapsed, visible, type GameEvent, type RunMode } from '../src/play/game'
import { checkTime } from '../src/play/ghost'
import { PlaySession } from '../src/play/session'

let now = 0, frame: (() => void) | null = null
beforeEach(() => {
  now = 1000; frame = null
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', (f: () => void) => { frame = f; return 1 })
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null })
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

const RUN = 12 // units a second

/** A session on a stand-in viewer whose player goes where the test puts it. */
function play(mode: RunMode) {
  const project = newProject('Pause')
  project.markers = [newMarker('Shared spawn', [0, 0, 0]), ...[12, 24].map((x) => ({ ...newMarker('Weapon pickup', [x, 0, 0] as Vec3), weapon: 'ak47' }))]
  const walk = { pos: new THREE.Vector3(), heading: 0, hold: vi.fn() }
  const viewer = { scene: new THREE.Scene(), walk: null as typeof walk | null, startWalk() { this.walk = walk }, stopWalk() { this.walk = null }, walkTo() {} }
  const s = new PlaySession(viewer as unknown as Viewer, project, mode, () => {}, () => {})
  const events: GameEvent[] = []
  s.onEvents = (e) => { events.push(...e) }
  /** Runs +X for `ms`, a frame every 20 ms; `moving` false: time passes only. */
  const go = (ms: number, moving = true) => { for (let t = 0; t < ms; t += 20) { now += 20; if (moving) walk.pos.x += RUN * 0.02; frame?.() } }
  return { s, walk, events, go, project }
}

describe('pausing a run', () => {
  it('leaves the pause out of the time and the ghost, and the board takes the time', () => {
    const { s, walk, events, go, project } = play('weapons')
    go(1000)
    s.pause(true)
    expect(walk.hold).toHaveBeenLastCalledWith(true)
    const at = elapsed(s.run, s.now()), samples = s.recorder.samples.length
    go(60_000, false)
    expect(elapsed(s.run, s.now())).toBe(at)
    expect(s.recorder.samples.length).toBe(samples)
    s.pause(false)
    expect(walk.hold).toHaveBeenLastCalledWith(false)
    go(1500)
    const end = events.find((e) => e.type === 'finish')!
    expect(end.type === 'finish' && end.time).toBeLessThan(2500)
    expect(checkTime({ mode: 'weapons', ms: Math.round((end as { time: number }).time), name: 'Me', ghost: s.recorder.samples }, project.markers)).toEqual([])
    s.dispose()
  })

  it('stops the bots of a race', () => {
    const { s, go } = play('race')
    const step = vi.fn()
    s.setBots({ bots: [], step } as unknown as RaceBots)
    go(200)
    const before = step.mock.calls.length
    expect(before).toBeGreaterThan(0)
    s.pause(true)
    go(5000, false)
    expect(step).toHaveBeenCalledTimes(before)
    s.pause(false)
    go(40)
    expect(step.mock.calls.length).toBeGreaterThan(before)
    // The time away isn't made up for in one leap.
    expect(Math.max(...step.mock.calls.map((c) => c[0] as number))).toBeLessThanOrEqual(0.1)
    s.dispose()
  })

  it('keeps a taken weapon away for as long as it would have been, and starts another run at once', () => {
    const { s, go } = play('roam')
    go(1000)
    const gun = s.run.pickups[0]
    expect(gun.taken).toBe(true)
    const left = gun.back! - s.now()
    s.pause(true)
    go(60_000, false)
    expect(visible(gun, s.now())).toBe(false)
    expect(gun.back! - s.now()).toBeCloseTo(left)
    s.restart('weapons')
    go(200)
    expect(s.run.started).not.toBeNull()
    s.dispose()
  })
})

describe('the walker under a menu', () => {
  const walker = (onExit = () => {}) => new Walker({ camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene(), canvas: document.createElement('canvas'), solids: () => [] }, [0, 0, 0], 0, onExit)
  const press = (key: string, on: EventTarget = document.body) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); on.dispatchEvent(e); return e }

  it('lets letters and spaces be typed in a text box', () => {
    const w = walker()
    const box = document.body.appendChild(document.createElement('textarea'))
    for (const k of ['w', 'a', 's', 'd', 'c', ' ']) expect(press(k, box).defaultPrevented, k).toBe(false)
    // Outside one, they are the game's.
    expect(press('w').defaultPrevented).toBe(true)
    w.dispose(); box.remove()
  })

  it('stands still while held and leaves Space to the menu\'s buttons', () => {
    const w = walker()
    press('w')
    w.step(0.02)
    const z = w.pos.z
    expect(z).toBeLessThan(0)
    w.hold(true)
    expect(press(' ').defaultPrevented).toBe(false)
    w.step(0.02)
    expect(w.pos.z).toBe(z)
    // Let go on: the key held before the menu isn't still down.
    w.hold(false)
    w.step(0.02)
    expect(w.pos.z).toBe(z)
    w.dispose()
  })
})
