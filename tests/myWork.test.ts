/// <reference types="vite/client" />
// My work: folders, Recently deleted and the backup of everything, on a database made by the site as it was before
// them (tests/fixtures/before-my-work), and beside a tab that still runs it.
import 'fake-indexeddb/auto'
import { unzipSync } from 'fflate'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const cloud = vi.hoisted(() => ({ backend: null as any }))
vi.mock('../src/lib/backend', async (orig) => ({ ...(await orig<typeof import('../src/lib/backend')>()), getBackend: async () => cloud.backend }))

import { db as old, openDb as openOld } from './fixtures/before-my-work/db'
import { deleteMission as oldDeleteMission, listMissions as oldMissions, saveMission as oldSaveMission } from './fixtures/before-my-work/missionStore'
import { change, db, openDb, sha256, wrap, type ProjectRecord } from '../src/lib/db'
import { isBackup, loadBackup, loadedText, makeBackup } from '../src/lib/backup'
import { newMission } from '../src/lib/mission/model'
import { getMission, listMissions, saveMission } from '../src/lib/mission/store'
import { addFolder, BIN_DAYS, daysLeft, deleteForGood, freeName, listBin, missionCards, moveToBin, nameApart, putBack, putBackById, readFolders, removeFolder, renameFolder, setFolder, sweepBin } from '../src/lib/myWork'
import { exportProjectZip, importProjectZip, isProjectZip } from '../src/lib/projectFiles'
import { newProject, type Project } from '../src/lib/project'
import { pushProject } from '../src/lib/sync'
import { listVersions, saveVersion } from '../src/lib/versions'

const STORES = ['projects', 'blobs', 'datapack', 'meta'] as const
const wipe = () => change([...STORES], async (at) => { for (const s of STORES) await wrap(at(s).clear()) })
/** Everything in the database, blobs as text. */
async function dump() {
  const plain = async (v: unknown): Promise<unknown> => v instanceof Blob ? `blob ${v.type} ${await v.text()}` : Array.isArray(v) ? Promise.all(v.map(plain)) : v && typeof v === 'object' ? Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await plain(x)]))) : v
  const out: Record<string, unknown> = {}
  for (const s of STORES) {
    const [keys, all] = await change([s], async (at) => [await wrap(at(s).getAllKeys()), await wrap(at(s).getAll())])
    for (const [i, k] of keys.entries()) out[`${s} ${String(k)}`] = await plain(all[i])
  }
  return out
}
/** A map with one file and a picture, as a player's (`put`: which code saves it). */
async function makeMap(name: string, put: typeof old | typeof db = db, more: Partial<ProjectRecord> = {}): Promise<Project> {
  const blob = new Blob([`v 0 0 0 # ${name}`], { type: 'model/obj' }), hash = await sha256(blob)
  await put.putBlob(hash, blob)
  const p = newProject(name)
  p.files['/files/' + hash + '.obj'] = { hash, size: blob.size, name: name + '.obj', type: 'model/obj', origin: 'user' }
  p.scene_items = [{ uid: 'a', name: 'Thing', path: '/files/' + hash + '.obj', source_path: '', position: [0, 0, 0], rotation: [0, 0, 0], scale: 1, textures: {}, alpha: {}, surface_ids: {} } as unknown as Project['scene_items'][0]]
  await put.putProject({ id: p.id, name, updated_at: p.updated_at, project: p, thumbnail: new Blob(['picture of ' + name], { type: 'image/webp' }), ...more })
  return p
}
const asFile = (b: Blob, name = 'backup.zip') => new File([b], name)
const names = async () => (await db.listProjects()).map((p) => p.name).sort()

beforeEach(async () => { vi.restoreAllMocks(); cloud.backend = null; await wipe() })

describe('a database from before My work', () => {
  it('opens as it is, with nothing lost or changed, and the code from before still reads all of it afterwards', async () => {
    const a = await makeMap('Docks', old, { cloud: { synced_at: '2026-01-01', remote_updated_at: '2026-01-02' } }), b = await makeMap('Roof', old, { thumb_game: true })
    await old.setMeta('versions:' + a.id, [{ id: 'v', label: 'First', created_at: '2026-01-01', project: a }])
    await old.putDataPackFiles([{ path: 'x/y', blob: new Blob(['pack']), sha256: 's' }])
    await old.setMeta('mapsFolder', { some: 'handle' })
    const m = newMission('Heist')
    await oldSaveMission(m)
    const newer = { format: 'sr1-mission-v9', id: 'later' }
    await old.setMeta('missions', [...(await old.getMeta<unknown[]>('missions'))!, newer])

    const before = await dump()
    expect((await db.listProjects()).map((p) => p.name).sort()).toEqual(['Docks', 'Roof'])
    expect((await missionCards()).map((x) => x.name)).toEqual(['Heist'])
    expect([(await listBin()).length, (await readFolders()).list.length]).toEqual([0, 0])
    expect(await dump()).toEqual(before)
    // The same version, so an older tab or desktop version can open it, and none can hold the other up.
    expect([(await openDb()).version, (await openOld()).version]).toEqual([1, 1])

    // Folders and the bin are used: what they don't touch is the same to the byte, and what comes back is too.
    const f = await addFolder('Clan night')
    await setFolder('map', a.id, f.id)
    await putBack((await moveToBin('map', b.id))!)
    await putBack((await moveToBin('mission', m.id))!)
    const { ['meta folders']: folders, ...rest } = await dump()
    expect(rest).toEqual(before)
    expect(folders).toEqual({ list: [f], of: { ['map:' + a.id]: f.id } })
    expect((await old.listProjects()).length).toBe(2)
    expect((await old.getProject(a.id))!.project).toEqual(a)
    expect((await oldMissions()).map((x) => x.name)).toEqual(['Heist'])
  })

  it('stays readable and whole when moving something is cut short', async () => {
    const a = await makeMap('Docks', old)
    await oldSaveMission(newMission('Heist'))
    const before = await dump()
    // The browser refuses halfway: the copy in Recently deleted is written, taking the map out isn't.
    const real = IDBObjectStore.prototype.delete
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (this: IDBObjectStore, k) { if (this.name === 'projects') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k) })
    await expect(moveToBin('map', a.id)).rejects.toThrow('full')
    vi.restoreAllMocks()
    expect(await dump()).toEqual(before)
    // And when the page goes away in the middle: nothing of it is kept.
    await expect(change(['projects', 'meta'], async (at) => { await wrap(at('projects').delete(a.id)); await wrap(at('meta').delete('missions')); throw new Error('gone') })).rejects.toThrow('gone')
    expect(await dump()).toEqual(before)
    expect((await old.getProject(a.id))!.name).toBe('Docks')
  })
})

describe('an older tab still open', () => {
  it("saves without dropping a map's folder, and its deletes and missions don't disturb the rest", async () => {
    const a = await makeMap('Docks'), b = await makeMap('Roof'), f = await addFolder('Ideas')
    await setFolder('map', a.id, f.id)
    const key = await moveToBin('map', b.id)
    // Its autosave writes the whole record as it knows it.
    expect(await old.putProjectIf(a.id, a.updated_at, (now) => ({ ...now!, name: 'Docks 2', updated_at: 'later' }))).toBe(true)
    await oldSaveMission(newMission('Heist'))
    expect((await readFolders()).of['map:' + a.id]).toBe(f.id)
    await old.deleteProject(a.id)
    await oldDeleteMission((await listMissions())[0].id)
    expect((await listBin()).map((x) => x.name)).toEqual(['Roof'])
    expect((await putBack(key!))!.id).toBe(b.id)
    expect(await names()).toEqual(['Roof'])
  })

  it('that saves a deleted map again leaves two maps, neither written over the other', async () => {
    const a = await makeMap('Docks'), f = await addFolder('Ideas')
    await setFolder('map', a.id, f.id)
    await saveVersion(a, 'First')
    const key = await moveToBin('map', a.id)
    await old.putProjectIf(a.id, a.updated_at, () => ({ id: a.id, name: 'Docks', updated_at: 'later', project: { ...a, description: 'from the old tab' } }))
    const back = (await putBack(key!))!
    expect(back.id).not.toBe(a.id)
    expect(await names()).toEqual(['Docks', 'Docks (put back)'])
    expect((await db.getProject(a.id))!.project.description).toBe('from the old tab')
    const rec = (await db.getProject(back.id))!
    expect([rec.project.id, rec.project.name, rec.project.scene_items.length, await rec.thumbnail!.text()]).toEqual([back.id, 'Docks (put back)', 1, 'picture of Docks'])
    expect((await readFolders()).of['map:' + back.id]).toBe(f.id)
    expect((await listVersions(back.id)).length).toBe(1)
    expect(await listBin()).toEqual([])
  })

  it('hears that its map was deleted, so it holds its saves', async () => {
    const a = await makeMap('Docks'), heard: unknown[] = []
    const tab = new BroadcastChannel('sr1ms.saved')
    tab.onmessage = (e) => heard.push(e.data)
    const key = await moveToBin('map', a.id)
    await putBack(key!)
    await vi.waitFor(() => expect(heard).toEqual([{ id: a.id, at: 'deleted' }, { id: a.id, at: a.updated_at }]))
    tab.close()
  })
})

describe('folders', () => {
  it('hold each thing once, keep their names apart, and leave what was in them when removed', async () => {
    const a = await makeMap('Docks'), ideas = await addFolder(' Ideas '), clan = await addFolder('Clan night')
    await expect(addFolder('ideas')).rejects.toThrow('You already have a folder called “ideas”.')
    await expect(addFolder('  ')).rejects.toThrow('Give the folder a name.')
    await expect(renameFolder(clan.id, 'Ideas')).rejects.toThrow('already have')
    await renameFolder(ideas.id, 'IDEAS')
    await setFolder('map', a.id, ideas.id)
    await setFolder('map', a.id, clan.id)
    expect((await readFolders()).of).toEqual({ ['map:' + a.id]: clan.id })
    await removeFolder(clan.id)
    expect(await readFolders()).toEqual({ list: [{ id: ideas.id, name: 'IDEAS' }], of: {} })
    expect(await names()).toEqual(['Docks'])
  })
})

describe('Recently deleted', () => {
  it('gives a map back with its files, folder, picture, cloud mark and saved versions', async () => {
    const a = await makeMap('Docks', db, { cloud: { synced_at: 's', remote_updated_at: 'r' } }), f = await addFolder('Ideas')
    await setFolder('map', a.id, f.id)
    await saveVersion(a, 'First')
    const before = await dump()
    const key = await moveToBin('map', a.id)
    expect([await names(), await db.binned('map', a.id), await db.getProject(a.id)]).toEqual([[], true, undefined])
    expect((await listBin()).map((e) => [e.kind, e.name, e.days, e.cloud])).toEqual([['map', 'Docks', 30, true]])
    expect(await putBack(key!)).toEqual({ kind: 'map', id: a.id, name: 'Docks' })
    expect(await dump()).toEqual(before)
    expect(await (await db.getBlob(Object.values(a.files)[0].hash))!.text()).toContain('Docks')
    expect(await putBack(key!)).toBeNull()
    expect(await moveToBin('map', 'nobody')).toBeNull()
  })

  it('keeps a deleted map or mission from coming back by a save', async () => {
    const a = await makeMap('Docks'), m = newMission('Heist')
    await saveMission(m)
    await moveToBin('map', a.id)
    await moveToBin('mission', m.id)
    expect(await db.putProjectIf(a.id, a.updated_at, () => { throw new Error('not asked') })).toBe(false)
    await expect(saveMission({ ...m, name: 'Changed' })).rejects.toThrow('Recently deleted')
    expect([await names(), await listMissions()]).toEqual([[], []])
    expect((await putBackById('mission', m.id))!.id).toBe(m.id)
    await saveMission({ ...m, name: 'Changed' })
    expect((await getMission(m.id))!.name).toBe('Changed')
  })

  it('lets go after 30 days, or at once when asked, with the versions and the folder', async () => {
    const a = await makeMap('Docks'), b = await makeMap('Roof'), f = await addFolder('Ideas')
    for (const p of [a, b]) { await setFolder('map', p.id, f.id); await saveVersion(p, 'First') }
    const key = (await moveToBin('map', a.id))!, at = Date.parse((await listBin())[0].deleted_at)
    await sweepBin(at + (BIN_DAYS - 0.01) * 864e5)
    expect((await listBin()).length).toBe(1)
    // Found past its days, it has one more: only a sweep a day later takes it.
    const past = at + BIN_DAYS * 864e5
    await sweepBin(past)
    await sweepBin(past + 0.99 * 864e5)
    expect((await listBin()).length).toBe(1)
    await sweepBin(past + 864e5)
    expect([await listBin(), await listVersions(a.id), (await readFolders()).of]).toEqual([[], [], { ['map:' + b.id]: f.id }])
    expect(await putBack(key)).toBeNull()
    expect([daysLeft(new Date(0).toISOString(), 864e5 * 28.5), daysLeft(new Date(0).toISOString(), -5e9)]).toEqual([2, 30])

    // One deleted for good leaves a map with the same id alone.
    const again = (await moveToBin('map', b.id))!
    await db.putProject({ id: b.id, name: 'Roof', updated_at: 'x', project: b })
    await deleteForGood([again])
    expect([await names(), (await listVersions(b.id)).length, (await readFolders()).of['map:' + b.id]]).toEqual([['Roof'], 1, f.id])
  })

  it("isn't emptied on one visit by a clock that is wrong", async () => {
    const a = await makeMap('Docks')
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-01-01') })
    try {
      // Deleted while the clock was a year behind; then it was put right.
      await moveToBin('map', a.id)
      const now = Date.parse('2026-12-23')
      vi.setSystemTime(now)
      await sweepBin()
      expect((await listBin()).map((e) => [e.name, e.days])).toEqual([['Docks', 1]])
      expect((await putBackById('map', a.id))!.id).toBe(a.id)
      // One visit with the clock far ahead: forgotten once it is right again.
      await moveToBin('map', a.id)
      await sweepBin(now + 400 * 864e5)
      await sweepBin(now + 864e5)
      await sweepBin(now + 401 * 864e5)
      expect((await listBin()).length).toBe(1)
      // Or put right, but past its days all the same: the last day counts from now.
      await sweepBin(now + 100 * 864e5)
      await sweepBin(now + 100.5 * 864e5)
      expect((await listBin()).length).toBe(1)
      await sweepBin(now + 101 * 864e5)
      expect(await listBin()).toEqual([])
    } finally { vi.useRealTimers() }
  })

  it('keeps both when the same map is deleted twice', async () => {
    const a = await makeMap('Docks')
    await moveToBin('map', a.id)
    await new Promise((r) => setTimeout(r, 5))
    await db.putProject({ id: a.id, name: 'Docks from the cloud', updated_at: 'x', project: a })
    await moveToBin('map', a.id)
    expect((await listBin()).map((e) => e.name)).toEqual(['Docks from the cloud', 'Docks'])
  })
})

describe('the cloud', () => {
  const backend = (put: () => Promise<void>) => ({
    getUser: async () => ({ id: 'u' }), listCloudProjects: async () => [], hasBlobs: async (h: string[]) => new Set(h),
    putCloudProject: async () => { await put(); return { updated_at: 'remote' } }, deleteCloudProject: vi.fn(),
  })
  it('a map deleted while it is being sent stays deleted, marked as sent; nothing is deleted from the cloud', async () => {
    const a = await makeMap('Docks')
    cloud.backend = backend(async () => { await moveToBin('map', a.id) })
    await pushProject(a.id)
    expect([await names(), (await listBin())[0].cloud]).toEqual([[], true])
    await putBackById('map', a.id)
    expect((await db.getProject(a.id))!.cloud!.remote_updated_at).toBe('remote')
    // Its cloud save deleted on the account page while it was in Recently deleted: it comes back without the mark.
    await moveToBin('map', a.id)
    await db.setCloud(a.id, undefined)
    await putBackById('map', a.id)
    expect((await db.getProject(a.id))!.cloud).toBeUndefined()
    expect(cloud.backend.deleteCloudProject).not.toHaveBeenCalled()
  })
  it('a map gone for good while it is being sent stays gone', async () => {
    const a = await makeMap('Docks')
    cloud.backend = backend(async () => { await deleteForGood([(await moveToBin('map', a.id))!]) })
    await pushProject(a.id)
    expect([await names(), await listBin()]).toEqual([[], []])
  })
})

describe('the backup of everything', () => {
  /** Two maps (sharing a file), a mission, and a folder with one of each in it. */
  async function fill() {
    const a = await makeMap('Docks', db, { cloud: { synced_at: 's', remote_updated_at: 'r' } }), b = await makeMap('Roof'), m = newMission('Heist')
    const shared = structuredClone((await db.getProject(b.id))!)
    shared.project.files = { ...shared.project.files, ...a.files }
    shared.project.scene_items.push({ ...a.scene_items[0], uid: 'b' })
    await db.putProject(shared)
    await saveMission(m)
    const f = await addFolder('Clan night')
    await addFolder('Empty one')
    await setFolder('map', a.id, f.id)
    await setFolder('mission', m.id, f.id)
    return { a, b, m }
  }

  it('brings everything to an empty browser as it was', async () => {
    const { a, m } = await fill()
    const before = await dump(), { file, maps, missions, missing } = await makeBackup()
    expect([maps, missions, missing]).toEqual([2, 1, []])
    expect([await isBackup(file), await isProjectZip(file), await isBackup(await exportProjectZip(a)), await isBackup(new Blob(['no']))]).toEqual([true, false, false, false])
    // An ordinary zip, each file once.
    const inside = Object.keys(unzipSync(new Uint8Array(await file.arrayBuffer())))
    expect(inside.filter((n) => n.startsWith('files/')).length).toBe(2)
    await wipe()
    const r = await loadBackup(asFile(file))
    expect(r).toEqual({ maps: 2, missions: 1, same: 0, mended: 0, beside: [], failed: [], badFiles: 0 })
    expect(loadedText(r)).toBe('Added 2 maps and 1 mission.')
    const after = await dump()
    // The same but for the cloud mark (it belongs to the browser that synced it) and the folders' own ids.
    const { ['meta folders']: f0, ...x } = before as Record<string, any>, { ['meta folders']: f1, ...y } = after as Record<string, any>
    delete x['projects ' + a.id].cloud
    expect(y).toEqual(x)
    const byName = (f: any) => [f.list.map((e: any) => e.name).sort(), Object.fromEntries(Object.entries(f.of).map(([k, v]) => [k, f.list.find((e: any) => e.id === v).name]))]
    expect(byName(f1)).toEqual(byName(f0))
    expect(byName(f1)[1]).toEqual({ ['map:' + a.id]: 'Clan night', ['mission:' + m.id]: 'Clan night' })
  })

  it('adds nothing twice, and never changes what is here', async () => {
    const { a, b, m } = await fill()
    const { file } = await makeBackup()
    let before = await dump()
    const again = await loadBackup(asFile(file))
    expect(again).toMatchObject({ maps: 0, missions: 0, same: 3 })
    expect(loadedText(again)).toBe('Nothing new was added.\n\n3 were already here, and left alone.')
    expect(await dump()).toEqual(before)

    // Both changed here since, one deleted, and a folder renamed.
    await db.putProject({ ...(await db.getProject(a.id))!, name: 'Docks', updated_at: '2030', project: { ...a, description: 'newer work' } })
    await saveMission({ ...m, cash: 999 })
    await moveToBin('map', b.id)
    before = await dump()
    const r = await loadBackup(asFile(file))
    expect(r).toMatchObject({ maps: 2, missions: 1, same: 0, beside: ['Docks (from backup)', 'Heist (from backup)'] })
    const after = await dump()
    for (const k of Object.keys(before)) if (!['meta missions', 'meta folders'].includes(k)) expect(after[k]).toEqual(before[k])
    expect((await getMission(m.id))!.cash).toBe(999)
    expect(await names()).toEqual(['Docks', 'Docks (from backup)', 'Roof'])
    expect((await db.listProjects()).some((p) => p.id === b.id)).toBe(false)
    expect((await listBin()).map((e) => e.name)).toEqual(['Roof'])
    // Loaded once more: what it added the last time is found.
    expect(await loadBackup(asFile(file))).toMatchObject({ maps: 0, missions: 0, same: 3 })
    expect((await db.listProjects()).length).toBe(3)
  })

  it('finds a map the same after the editor has filled in what an older save lacked', async () => {
    const p = await makeMap('Old one'), raw = structuredClone((await db.getProject(p.id))!)
    delete (raw.project.settings as unknown as Record<string, unknown>).loading_mode
    await db.putProject(raw)
    const { file } = await makeBackup()
    await db.putProject({ ...raw, project: p })
    expect(await loadBackup(asFile(file))).toMatchObject({ maps: 0, same: 1 })
  })

  it('loads nothing from a file that was cut off, and says which map is damaged in one that was not', async () => {
    const { a } = await fill()
    const { file } = await makeBackup()
    await wipe()
    await expect(loadBackup(asFile(file.slice(0, file.size - 400)))).rejects.toThrow('damaged or was only partly copied')
    await expect(loadBackup(asFile(await exportProjectZip(a)))).rejects.toThrow("isn't a backup of everything")
    expect(await dump()).toEqual({})
    // One byte wrong inside the first map listed.
    const bytes = new Uint8Array(await file.arrayBuffer()), at = Buffer.from(bytes).indexOf('maps/0.json')
    bytes[at + 60] ^= 0xff
    const r = await loadBackup(asFile(new Blob([bytes])))
    expect([r.maps, r.failed.length, (await names()).length]).toEqual([1, 1, 1])
    expect(loadedText(r)).toContain("Couldn't be read, so not added: ")
  })

  it('stops with what is in when the browser is full, and goes on from there the next time', async () => {
    await fill()
    const { file } = await makeBackup()
    await wipe()
    const real = IDBObjectStore.prototype.put
    let maps = 0
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a) { if (this.name === 'projects' && ++maps > 1) throw new DOMException('full', 'QuotaExceededError'); return real.apply(this, a) })
    await expect(loadBackup(asFile(file))).rejects.toThrow('1 of the 3 maps and missions in the backup were added')
    vi.restoreAllMocks()
    expect((await db.listProjects()).length).toBe(1)
    expect(await loadBackup(asFile(file))).toMatchObject({ maps: 1, missions: 1, same: 1 })
  })

  /** The browser takes a file and then drops it as it commits: `why` is what it gives as the reason. */
  const dropFiles = (why: DOMException | null) => {
    const real = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a) {
      const q = real.apply(this, a), t = this.transaction
      if (this.name === 'blobs') q.addEventListener('success', () => { if (why) Object.defineProperty(t, 'error', { get: () => why }); t.abort() })
      return q
    })
  }
  it('adds no map whose files the browser dropped after taking them, and says so', async () => {
    const a = await makeMap('Docks'), hash = Object.values(a.files)[0].hash
    const { file } = await makeBackup()
    for (const [why, says] of [[new DOMException('full', 'QuotaExceededError'), "The browser's storage is full. 0 of the 1"], [null, 'The browser stopped keeping what was loaded. Its storage may be full. 0 of the 1']] as const) {
      await wipe()
      dropFiles(why)
      await expect(db.putBlob(hash, new Blob(['x']))).rejects.toThrow()
      await expect(loadBackup(asFile(file))).rejects.toThrow(says)
      vi.restoreAllMocks()
      expect(await dump()).toEqual({})
    }
    expect(await loadBackup(asFile(file))).toMatchObject({ maps: 1, badFiles: 0 })
    expect(await db.hasBlob(hash)).toBe(true)
  })

  it('a map the browser drops as it commits is not taken for saved', async () => {
    const p = newProject('Docks'), real = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a) { const q = real.apply(this, a); q.addEventListener('success', () => this.transaction.abort()); return q })
    await expect(db.putProject({ id: p.id, name: p.name, updated_at: '', project: p })).rejects.toThrow('did not keep')
    await expect(db.setMeta('x', 1)).rejects.toThrow('did not keep')
    vi.restoreAllMocks()
    expect(await dump()).toEqual({})
  })

  it('puts back files that a map already here has lost, and changes nothing else', async () => {
    const { a } = await fill(), hash = Object.values(a.files)[0].hash
    const { file } = await makeBackup()
    await wipe()
    // Loaded once with that file damaged: the maps are in, without it.
    const bytes = new Uint8Array(await file.arrayBuffer()), at = Buffer.from(bytes).indexOf('files/' + hash)
    bytes[at + 6 + 64 + 4] ^= 0xff
    const damaged = asFile(new Blob([bytes]))
    expect(await loadBackup(damaged)).toMatchObject({ maps: 2, mended: 0, badFiles: 1 })
    expect(await db.hasBlob(hash)).toBe(false)
    const before = await dump()
    // The damaged one again puts nothing back, and says why; a good one does.
    expect(await loadBackup(damaged)).toMatchObject({ maps: 0, same: 3, mended: 0, badFiles: 1 })
    const put = vi.spyOn(db, 'putBlob'), r = await loadBackup(asFile(file))
    expect(r).toMatchObject({ maps: 0, same: 3, mended: 1, badFiles: 0 })
    expect(put.mock.calls.map(([h]) => h)).toEqual([hash])
    expect(loadedText(r)).toBe('3 were already here.\n\n1 file missing from maps already here was put back.')
    const { ['blobs ' + hash]: back, ...rest } = await dump() as Record<string, any>
    expect(rest).toEqual(before)
    expect(back.blob).toContain('v 0 0 0 # Docks')
  })

  it("says which files weren't there to back up", async () => {
    const a = await makeMap('Docks')
    await db.deleteBlob(Object.values(a.files)[0].hash)
    const { file, missing } = await makeBackup()
    expect(missing).toEqual(['Docks.obj'])
    await wipe()
    expect(await loadBackup(asFile(file))).toMatchObject({ maps: 1, badFiles: 0 })
  })
})

describe("one map's backup", () => {
  it('still goes out and comes in, and never lands on one in Recently deleted', async () => {
    const a = await makeMap('Docks')
    const zip = asFile(await exportProjectZip(a, new Blob(['pic'])), 'Docks.sr1map.zip')
    await moveToBin('map', a.id)
    const id = await importProjectZip(zip)
    expect(id).not.toBe(a.id)
    expect((await putBackById('map', a.id))!.id).toBe(a.id)
    expect((await db.listProjects()).length).toBe(2)
    await wipe()
    expect(await importProjectZip(zip)).toBe(a.id)
    expect((await db.getProject(a.id))!.project.scene_items).toEqual(a.scene_items)
  })
})

describe('names', () => {
  it('two maps made alike get different ones', async () => {
    expect([freeName('Docks', []), freeName('Docks', ['docks ']), freeName('Docks', ['Docks', 'Docks 2'])]).toEqual(['Docks', 'Docks 2', 'Docks 3'])
    await makeMap('Downtown City blocks')
    const p = newProject('Downtown City blocks')
    p.settings.display_name = p.name
    await nameApart(p)
    expect([p.name, p.settings.display_name]).toEqual(['Downtown City blocks 2', 'Downtown City blocks 2'])
    const q = newProject('Downtown City blocks')
    q.settings.display_name = 'My own'
    expect((await nameApart(q)).settings.display_name).toBe('My own')
  })
})
