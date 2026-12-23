/// <reference types="vite/client" />
// Saving a map: a refused save says so and is tried again, and two tabs with the same map never drop each other's work.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveNow, saveOnLeave, savesDone, unsavedHere, useEditor } from '../src/editor/store'
import { keepThis, putItBack, takeOther } from '../src/editor/SaveNotice'
import { db } from '../src/lib/db'
import { deleteForGood, listBin, moveToBin, putBackById } from '../src/lib/myWork'
import { autoVersion, listVersions } from '../src/lib/versions'
import { newMarker, newProject, type Project } from '../src/lib/project'

const st = () => useEditor.getState()
const rename = (name: string) => st().update('Rename', (d) => { d.name = name })
const onDisk = async (id: string) => (await db.getProject(id))!.project.name

/** A map on disk and open in this tab. */
async function openMap(name = 'Start'): Promise<Project> {
  const p = newProject(name)
  await db.putProject({ id: p.id, name, updated_at: p.updated_at, project: p })
  st().open(p, p.updated_at)
  return p
}
/** What another tab's save leaves on disk. */
async function otherTab(p: Project, name: string) {
  const at = new Date(Date.now() + 5000).toISOString()
  await db.putProject({ ...(await db.getProject(p.id))!, name, updated_at: at, project: { ...p, name, updated_at: at } })
}

beforeEach(() => { vi.restoreAllMocks() })
afterEach(async () => { st().close(); await savesDone() })

describe('saving', () => {
  it('says when the browser refuses, keeps the change as unsaved, and clears once it works', async () => {
    const p = await openMap()
    const put = vi.spyOn(db, 'putProjectIf').mockRejectedValue(new DOMException('full', 'QuotaExceededError'))
    rename('Changed')
    expect(await saveNow()).toBe(false)
    expect([st().saveState, st().saveProblem, unsavedHere()]).toEqual(['error', 'failed', true])
    put.mockRestore()
    expect(await saveNow()).toBe(true)
    expect([st().saveState, st().saveProblem, unsavedHere()]).toEqual(['saved', null, false])
    expect(await onDisk(p.id)).toBe('Changed')
  })

  it('never takes its own saves, a cloud sync or an unchanged save for another tab', async () => {
    const p = await openMap()
    for (const n of ['one', 'two', 'three']) { rename(n); void saveNow() }
    expect(await saveNow()).toBe(true)
    // A cloud sync writes its mark on the same record.
    await db.putProjectIf(p.id, undefined, (now) => ({ ...now!, cloud: { synced_at: 'x', remote_updated_at: 'y' } }))
    const before = (await db.getProject(p.id))!.updated_at
    expect(await saveNow()).toBe(true)
    const rec = (await db.getProject(p.id))!
    // Nothing changed: the time stays, so another tab isn't told there is news. The sync's mark stays too.
    expect(rec.updated_at).toBe(before)
    expect(rec.cloud?.synced_at).toBe('x')
    rename('four')
    expect(await saveNow()).toBe(true)
    expect(st().saveProblem).toBeNull()
    expect(await onDisk(p.id)).toBe('four')
    expect((await listVersions(p.id)).length).toBe(0)
  })

  it('a slow older save never lands on a newer one', async () => {
    const p = await openMap()
    const real = db.getProject.bind(db)
    vi.spyOn(db, 'getProject').mockImplementationOnce(async (id) => { await new Promise((r) => setTimeout(r, 60)); return real(id) })
    rename('older')
    const first = saveNow()
    rename('newer')
    await Promise.all([first, saveNow()])
    expect(await onDisk(p.id)).toBe('newer')
  })
})

describe('the same map in two tabs', () => {
  it("writes nothing over the other tab's save until the player chooses", async () => {
    const p = await openMap()
    await otherTab(p, 'Theirs')
    rename('Mine')
    expect(await saveNow()).toBe(false)
    expect(st().saveProblem).toBe('elsewhere')
    rename('Mine again')
    expect(await saveNow(true)).toBe(false)
    expect(await onDisk(p.id)).toBe('Theirs')
    expect(st().project!.name).toBe('Mine again')
  })

  it('hears the other tab save, before anything is changed here', async () => {
    vi.stubGlobal('window', globalThis)
    const p = await openMap()
    const other = new BroadcastChannel('sr1ms.saved')
    const tell = async (id: string, at: string) => { other.postMessage({ id, at }); await new Promise((r) => setTimeout(r, 30)) }
    await tell(p.id, p.updated_at)
    await tell('another map', 'later')
    expect(st().saveProblem).toBeNull()
    await tell(p.id, 'later')
    expect(st().saveProblem).toBe('elsewhere')
    other.close()
    vi.unstubAllGlobals()
  })

  it("Keep this one saves this tab's and keeps the other's as a version", async () => {
    const p = await openMap()
    await otherTab(p, 'Theirs')
    rename('Mine')
    await saveNow()
    await keepThis()
    expect([await onDisk(p.id), st().saveProblem, st().saveState]).toEqual(['Mine', null, 'saved'])
    expect((await listVersions(p.id)).map((v) => v.project.name)).toEqual(['Theirs'])
  })

  it("Use the other tab's opens it and keeps this tab's changes as a version", async () => {
    const p = await openMap()
    await otherTab(p, 'Theirs')
    rename('Mine')
    await saveNow()
    await takeOther()
    expect([st().project!.name, st().saveProblem]).toEqual(['Theirs', null])
    expect((await listVersions(p.id)).map((v) => v.project.name)).toEqual(['Mine'])
    // And it goes on saving from there.
    rename('On from theirs')
    expect(await saveNow()).toBe(true)
  })

  it('leaving without choosing keeps the changes as a version', async () => {
    const p = await openMap()
    await otherTab(p, 'Theirs')
    rename('Mine')
    saveOnLeave()
    st().close()
    await savesDone()
    expect(await onDisk(p.id)).toBe('Theirs')
    expect((await listVersions(p.id)).map((v) => v.project.name)).toEqual(['Mine'])
  })

  it('leaving normally saves, and opening it again sees that save', async () => {
    const p = await openMap()
    rename('Last change')
    saveOnLeave()
    st().close()
    await savesDone()
    const rec = (await db.getProject(p.id))!
    expect(rec.project.name).toBe('Last change')
    st().open(rec.project, rec.updated_at)
    rename('More')
    expect(await saveNow()).toBe(true)
  })
})

describe('a map deleted while it is open', () => {
  it("isn't saved again until it is put back, and then with what was changed here", async () => {
    const p = await openMap()
    await moveToBin('map', p.id)
    rename('Mine')
    expect(await saveNow()).toBe(false)
    expect([st().saveProblem, unsavedHere(), await db.getProject(p.id)]).toEqual(['deleted', true, undefined])
    expect(await saveNow(true)).toBe(false)
    await putItBack()
    expect([await onDisk(p.id), st().saveProblem, st().saveState, await listBin()]).toEqual(['Mine', null, 'saved', []])
  })

  it('says so at once, and carries on when it is put back in the other tab', async () => {
    vi.stubGlobal('window', globalThis)
    const p = await openMap()
    await moveToBin('map', p.id)
    await vi.waitFor(() => expect(st().saveProblem).toBe('deleted'))
    rename('Mine')
    await putBackById('map', p.id)
    await vi.waitFor(async () => expect([st().saveProblem, await onDisk(p.id)]).toEqual([null, 'Mine']))
    vi.unstubAllGlobals()
  })

  it('left while it is in Recently deleted keeps the changes as a version', async () => {
    const p = await openMap()
    await moveToBin('map', p.id)
    rename('Mine')
    await saveNow()
    saveOnLeave()
    st().close()
    await savesDone()
    expect((await listBin()).map((e) => e.name)).toEqual(['Start'])
    expect((await listVersions(p.id)).map((v) => v.project.name)).toEqual(['Mine'])
  })

  it('deleted for good meanwhile, it can still be kept from here', async () => {
    const p = await openMap()
    await deleteForGood([(await moveToBin('map', p.id))!])
    rename('Mine')
    st().set({ saveProblem: 'deleted' })
    await putItBack()
    expect(await onDisk(p.id)).toBe('Mine')
  })
})

describe('automatic versions', () => {
  it('are kept when anything changed, a moved spawn too, and at most once an hour', async () => {
    const p = newProject('Auto')
    p.scene_items = [{ uid: 'a' }] as unknown as Project['scene_items']
    p.markers = [newMarker('Shared spawn')]
    await autoVersion(p)
    await autoVersion({ ...p, markers: [newMarker('Shared spawn', [5, 0, 0])] })
    expect(await listVersions(p.id)).toHaveLength(1)
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600_000)
    await autoVersion(p)
    expect(await listVersions(p.id)).toHaveLength(1)
    await autoVersion({ ...p, markers: [newMarker('Shared spawn', [5, 0, 0])] }, undefined, 'While working,')
    const list = await listVersions(p.id)
    expect(list).toHaveLength(2)
    expect(list.some((v) => v.label.startsWith('While working,'))).toBe(true)
  })
})
