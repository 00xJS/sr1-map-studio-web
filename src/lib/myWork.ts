// My work: the player's maps and missions together, in folders, with a bin (Recently deleted). Everything beyond the maps
// and missions themselves is kept in the 'meta' store beside them: the folders under one key, each deleted thing under
// its own (db.ts binKey). Nothing is stored on the maps, so whatever saves a map (an older tab too) can't drop its folder.
import { binKey, change, db, inBin, openDb, startsWith, wrap, type ProjectRecord, type WorkKind } from './db'
import { uid, type Project } from './project'

export type { WorkKind } from './db'

// ---------------- missions, without what makes and checks them (the first page only lists them) ----------------

/** Where the missions are kept: one list in the 'meta' store (mission/store.ts). */
export const MISSIONS = 'missions'
type RawMission = { format?: unknown; id?: unknown; name?: unknown; updated_at?: unknown; steps?: unknown }
/** One this version can read (mission/model.ts readMission); one saved by a newer version is kept, and left alone. */
const isRead = (m: unknown): m is RawMission => !!m && typeof m === 'object' && (m as RawMission).format === 'sr1-mission-v1'
export const isMission = (m: unknown, id: string) => isRead(m) && m.id === id

export interface MissionCard { id: string; name: string; updated_at: string; steps: number }
/** What a list of missions shows of each, the last changed first. */
export async function missionCards(): Promise<MissionCard[]> {
  return ((await db.getMeta<unknown[]>(MISSIONS)) ?? []).filter(isRead)
    .map((m) => ({ id: String(m.id), name: String(m.name || 'Untitled'), updated_at: String(m.updated_at), steps: Array.isArray(m.steps) ? m.steps.length : 0 }))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
}

// ---------------- folders ----------------

export interface Folder { id: string; name: string }
/** `of`: which folder each thing is in, by thingId. One folder each at most. */
export interface Folders { list: Folder[]; of: Record<string, string> }

const FOLDERS = 'folders'
export const MAX_FOLDER_NAME = 40
export const thingId = (kind: WorkKind, id: string) => `${kind}:${id}`

const readable = (f: Folders | undefined): Folders => ({ list: Array.isArray(f?.list) ? f.list : [], of: { ...f?.of } })
export const readFolders = async (): Promise<Folders> => readable(await db.getMeta<Folders>(FOLDERS))
/** The folders inside a transaction, to change and put back. */
async function editFolders<T>(meta: IDBObjectStore, f: (all: Folders) => T): Promise<T> {
  const all = readable(await wrap(meta.get(FOLDERS)))
  const out = f(all)
  await wrap(meta.put(all, FOLDERS))
  return out
}
const changeFolders = <T>(f: (all: Folders) => T) => change(['meta'], (at) => editFolders(at('meta'), f))

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
function folderName(all: Folders, name: string, but?: string): string {
  const n = name.trim().slice(0, MAX_FOLDER_NAME)
  if (!n) throw new Error('Give the folder a name.')
  if (all.list.some((f) => f.id !== but && sameName(f.name, n))) throw new Error(`You already have a folder called “${n}”.`)
  return n
}
export const addFolder = (name: string) => changeFolders((all) => {
  const f: Folder = { id: uid(), name: folderName(all, name) }
  all.list.push(f)
  return f
})
export const renameFolder = (id: string, name: string) => changeFolders((all) => {
  const n = folderName(all, name, id)
  all.list = all.list.map((f) => (f.id === id ? { ...f, name: n } : f))
})
/** Removes a folder; what was in it stays, in no folder. */
export const removeFolder = (id: string) => changeFolders((all) => {
  all.list = all.list.filter((f) => f.id !== id)
  all.of = Object.fromEntries(Object.entries(all.of).filter(([, f]) => f !== id))
})
/** Puts something in a folder, or in none (null). */
export const setFolder = (kind: WorkKind, id: string, folder: string | null) => changeFolders((all) => {
  if (folder && all.list.some((f) => f.id === folder)) all.of[thingId(kind, id)] = folder
  else delete all.of[thingId(kind, id)]
})
/** The folder with this name inside a transaction, made if there is none (what a backup brings). */
export function folderNamed(all: Folders, name: string): string {
  const n = name.trim().slice(0, MAX_FOLDER_NAME)
  const have = all.list.find((f) => sameName(f.name, n))
  if (have) return have.id
  const f = { id: uid(), name: n }
  all.list.push(f)
  return f.id
}
export { editFolders }

// ---------------- names ----------------

/** `name`, or with the first number that makes it none of `taken`. */
export function freeName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()))
  if (!used.has(name.trim().toLowerCase())) return name
  for (let n = 2; ; n++) if (!used.has(`${name.trim()} ${n}`.toLowerCase())) return `${name.trim()} ${n}`
}
/** Gives a map just made a name none of the player's other maps has; the name players see in the game goes along. */
export async function nameApart<T extends Project>(p: T): Promise<T> {
  const name = freeName(p.name, (await db.listProjects()).filter((m) => m.id !== p.id).map((m) => m.name))
  if (name === p.name) return p
  if (p.settings.display_name === p.name) p.settings = { ...p.settings, display_name: name }
  p.name = name
  return p
}

// ---------------- Recently deleted ----------------

export const BIN_DAYS = 30
const DAY = 864e5

/** Something in Recently deleted: a map's whole record (its picture and cloud mark too), or a mission. */
export type BinEntry = { key: string; id: string; name: string; deleted_at: string } & ({ kind: 'map'; record: ProjectRecord } | { kind: 'mission'; mission: unknown })
export interface BinItem { key: string; kind: WorkKind; id: string; name: string; deleted_at: string; days: number; thumbnail?: Blob; cloud?: boolean }

/** Days until something goes for good, rounded up. */
export const daysLeft = (deletedAt: string, now = Date.now()) => Math.min(BIN_DAYS, Math.max(0, Math.ceil(BIN_DAYS - (now - Date.parse(deletedAt)) / DAY)))

/** Tells this site's other tabs that a map or mission was deleted or put back (editor/store.ts and pages/missionSaves.tsx listen; so do tabs from before there was a bin, which then hold their saves until the player chooses). */
function tellTabs(id: string, at: string) {
  if (typeof BroadcastChannel !== 'function') return
  const c = new BroadcastChannel('sr1ms.saved')
  c.postMessage({ id, at })
  c.close()
}
export const DELETED = 'deleted'

/** Moves a map or mission to Recently deleted; its folder, saved versions and files stay for when it is put back. Returns its key there, or null when it was gone already. */
export async function moveToBin(kind: WorkKind, id: string): Promise<string | null> {
  const deleted_at = new Date().toISOString()
  const key = binKey(kind, id, deleted_at)
  const done = await change(['projects', 'meta'], async (at) => {
    if (kind === 'map') {
      const record: ProjectRecord | undefined = await wrap(at('projects').get(id))
      if (!record) return false
      await wrap(at('meta').put({ key, kind, id, name: record.name, deleted_at, record } satisfies BinEntry, key))
      await wrap(at('projects').delete(id))
      return true
    }
    const all: RawMission[] = (await wrap(at('meta').get(MISSIONS))) ?? []
    const mission = all.find((m) => isMission(m, id))
    if (!mission) return false
    await wrap(at('meta').put({ key, kind, id, name: String(mission.name || 'Untitled'), deleted_at, mission } satisfies BinEntry, key))
    await wrap(at('meta').put(all.filter((m) => m !== mission), MISSIONS))
    return true
  })
  if (done) tellTabs(id, DELETED)
  return done ? key : null
}

/** Deletes a map or mission at once, past Recently deleted: for when the browser has no room to move it there. */
export async function deleteNow(kind: WorkKind, id: string) {
  if (kind === 'map') await db.deleteProject(id)
  else await db.updateMeta<unknown[]>(MISSIONS, (all = []) => all.filter((m) => !isMission(m, id)))
  await setFolder(kind, id, null)
}

const entries = async (): Promise<BinEntry[]> => wrap((await openDb()).transaction('meta').objectStore('meta').getAll(startsWith('bin:')))

/** What is in Recently deleted, the newest first. */
export async function listBin(): Promise<BinItem[]> {
  return (await entries()).map((e) => ({
    key: e.key, kind: e.kind, id: e.id, name: e.name, deleted_at: e.deleted_at, days: Math.max(1, daysLeft(e.deleted_at)), // (Past its days, it still has its last one: sweepBin.)
    ...(e.kind === 'map' ? { thumbnail: e.record.thumbnail, cloud: !!e.record.cloud } : {}),
  })).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at))
}

/**
 * Puts something back as it was. If there is one with the same id by now (its cloud copy was opened, or an older tab
 * saved it again), neither is touched by the other: this one comes back beside it, under a new id.
 */
export async function putBack(key: string): Promise<{ kind: WorkKind; id: string; name: string } | null> {
  const back = await change(['projects', 'meta'], async (at) => {
    const meta = at('meta')
    const e: BinEntry | undefined = await wrap(meta.get(key))
    if (!e) return null
    let { id, name } = e
    let taken: boolean
    if (e.kind === 'map') {
      taken = (await wrap(at('projects').getKey(id))) !== undefined
      let record = e.record
      if (taken) {
        id = uid()
        name = `${name} (put back)`
        // (A cloud save belongs to one id: this one is a map of its own now.)
        const { cloud: _, ...rest } = record
        record = { ...rest, id, name, project: { ...rest.project, id, name } }
        const versions = await wrap(meta.get('versions:' + e.id))
        if (versions) await wrap(meta.put(versions, 'versions:' + id))
      }
      await wrap(at('projects').put(record))
    } else {
      const all: unknown[] = (await wrap(meta.get(MISSIONS))) ?? []
      taken = all.some((m) => isMission(m, id))
      if (taken) { id = uid(); name = `${name.slice(0, 48)} (put back)` }
      await wrap(meta.put([taken ? { ...(e.mission as object), id, name } : e.mission, ...all], MISSIONS))
    }
    if (taken) await editFolders(meta, (all) => { const f = all.of[thingId(e.kind, e.id)]; if (f) all.of[thingId(e.kind, id)] = f })
    await wrap(meta.delete(key))
    return { kind: e.kind, id, name, at: e.kind === 'map' ? e.record.updated_at : '' }
  })
  if (!back) return null
  tellTabs(back.id, back.at)
  return { kind: back.kind, id: back.id, name: back.name }
}

/** Puts back the one deleted last with this id, if there is one (the editor's and an old link's "Put it back"). */
export async function putBackById(kind: WorkKind, id: string) {
  const e = (await listBin()).find((x) => x.kind === kind && x.id === id)
  return e ? putBack(e.key) : null
}

/** Keeps changes to a mission that was deleted while it was open with it in Recently deleted, for when it is put back. False when it isn't there. */
export const keepInBin = (m: { id: string; name: string }) => change(['meta'], async (at) => {
  const key = (await wrap(at('meta').getAllKeys(startsWith(binKey('mission', m.id, ''))))).at(-1)
  if (key === undefined) return false
  const e: BinEntry = await wrap(at('meta').get(key))
  await wrap(at('meta').put({ ...e, name: m.name || 'Untitled', mission: m }, key))
  return true
})

/** Deletes things in Recently deleted for good. Their files stay: other maps may use the same ones. */
export async function deleteForGood(keys: string[]) {
  for (const key of keys) {
    await change(['projects', 'meta'], async (at) => {
      const meta = at('meta')
      const e: BinEntry | undefined = await wrap(meta.get(key))
      if (!e) return
      await wrap(meta.delete(key))
      if (await inBin(meta, e.kind, e.id)) return
      // One with the same id that isn't deleted keeps its versions and folder.
      const live = e.kind === 'map' ? (await wrap(at('projects').getKey(e.id))) !== undefined : ((await wrap(meta.get(MISSIONS))) as unknown[] ?? []).some((m) => isMission(m, e.id))
      if (live) return
      if (e.kind === 'map') await wrap(meta.delete('versions:' + e.id))
      await editFolders(meta, (all) => { delete all.of[thingId(e.kind, e.id)] })
    })
  }
}

/** When each thing in Recently deleted was first found past its 30 days, by its key there. */
const PAST = 'bin-past'
/**
 * Clears out what has been in Recently deleted for its 30 days, at the earliest a day after it is first found to be:
 * a clock that is wrong for a while (or was when something was deleted) doesn't empty it on one visit.
 */
export async function sweepBin(now = Date.now()) {
  const past = (await listBin()).filter((e) => daysLeft(e.deleted_at, now) === 0)
  const found = (await db.getMeta<Record<string, number>>(PAST)) ?? {}
  const due = past.filter((e) => now - found[e.key] >= DAY)
  if (due.length) await deleteForGood(due.map((e) => e.key))
  // (One found by a clock that ran ahead starts over; one that isn't past its days after all is forgotten.)
  const next = Object.fromEntries(past.filter((e) => !due.includes(e)).map((e) => [e.key, found[e.key] <= now ? found[e.key] : now]))
  if (JSON.stringify(next) !== JSON.stringify(found)) await db.setMeta(PAST, next)
}
