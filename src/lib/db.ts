// Local storage in IndexedDB: projects, content-addressed file blobs and the
// user's data pack. Nothing here leaves the device unless the user signs in
// and syncs (see backend/).
import type { Project } from './project'

const DB_NAME = 'sr1-map-studio'
const DB_VERSION = 1

export interface ProjectRecord {
  id: string
  name: string
  updated_at: string
  project: Project
  thumbnail?: Blob
  /** The thumbnail was drawn while the map showed something from the player's game: it never leaves this device. */
  thumb_game?: boolean
  cloud?: { synced_at: string; remote_updated_at: string }
}
export interface BlobRecord { hash: string; blob: Blob; size: number }
export interface DataPackRecord { path: string; blob: Blob; sha256: string }

let dbPromise: Promise<IDBDatabase> | null = null

export function openDb(name = DB_NAME): Promise<IDBDatabase> {
  if (name === DB_NAME && dbPromise) return dbPromise
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'hash' })
      if (!db.objectStoreNames.contains('datapack')) db.createObjectStore('datapack', { keyPath: 'path' })
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  if (name === DB_NAME) {
    dbPromise = p
    // A failed opening isn't kept: the next ask tries again.
    p.catch(() => { if (dbPromise === p) dbPromise = null })
  }
  return p
}

export function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function store(name: string, mode: IDBTransactionMode = 'readonly') {
  const db = await openDb()
  return db.transaction(name, mode).objectStore(name)
}

export type StoreName = 'projects' | 'blobs' | 'datapack' | 'meta'

/** The browser dropped a write without saying why (one that says so gives its own error, QuotaExceededError when it is full). */
class NotKept extends Error { constructor() { super('The browser did not keep the change. Its storage may be full.') } }
/** Whether something wasn't kept because the browser is full: 'maybe' when it dropped it without saying why. */
export const isFull = (e: unknown): boolean | 'maybe' => (e instanceof NotKept ? 'maybe' : e instanceof DOMException && e.name === 'QuotaExceededError')

/** What the player is told when the browser keeps nothing more. (Not "delete maps": their models and textures stay, as other maps may use the same ones, so it frees next to nothing.) */
export const STORAGE_FULL = "This browser's storage may be full. Free some space on this device and try again, or download a backup before you close this tab."

/**
 * Reads and writes in one go: everything `f` does is kept, or (when it throws, or the browser refuses) nothing is.
 * `f` may wait only for the stores it is handed.
 */
export async function change<T>(names: StoreName[], f: (at: (name: StoreName) => IDBObjectStore) => Promise<T>): Promise<T> {
  const t = (await openDb()).transaction(names, 'readwrite')
  // Full storage may only show when the write is committed, after the puts themselves went well.
  const kept = new Promise<void>((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onabort = () => reject(t.error ?? new NotKept())
  })
  kept.catch(() => {})
  let out: T
  try { out = await f((n) => t.objectStore(n)) } catch (e) { try { t.abort() } catch { /* it already ended */ } throw t.error ?? e }
  await kept
  return out
}

/** One write, done once the browser has kept it: a full one takes the put and then drops it. */
const write = (name: StoreName, f: (s: IDBObjectStore) => IDBRequest) => change([name], async (at) => { await wrap(f(at(name))) })

// ---------------- Recently deleted: where it is kept (lib/myWork.ts does the rest) ----------------
// In the 'meta' store under 'bin:<kind>:<id>:<when>', so the database keeps its version: a tab still running the site
// from before there was a bin goes on working, and so does an older desktop version with the same data.

export type WorkKind = 'map' | 'mission'
const binPrefix = (kind: WorkKind, id: string) => `bin:${kind}:${encodeURIComponent(id)}:`
export const binKey = (kind: WorkKind, id: string, at: string) => binPrefix(kind, id) + at
export const startsWith = (prefix: string) => IDBKeyRange.bound(prefix, prefix + '\uffff')
/** Whether something is in Recently deleted, asked inside a transaction. */
export const inBin = async (meta: IDBObjectStore, kind: WorkKind, id: string) => (await wrap(meta.getKey(startsWith(binPrefix(kind, id))))) !== undefined

export const db = {
  async listProjects(): Promise<Omit<ProjectRecord, 'project'>[]> {
    const all: ProjectRecord[] = await wrap((await store('projects')).getAll())
    return all
      .map(({ project: _p, ...rest }) => rest)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  },
  async getProject(id: string): Promise<ProjectRecord | undefined> {
    return wrap((await store('projects')).get(id))
  },
  async putProject(rec: ProjectRecord) {
    await write('projects', (s) => s.put(rec))
  },
  /**
   * Saves a map the editor has open, unless its record on disk is no longer the one saved at `expected` (another tab
   * saved it since): then nothing is written and it returns false. Read and written in one go, so two tabs saving at
   * once can't both pass. `make` gets the record as it is now (undefined: none, and it's written). A map in Recently
   * deleted isn't written either: it comes back when the player puts it back, not because a tab still has it open.
   */
  async putProjectIf(id: string, expected: string | undefined, make: (now: ProjectRecord | undefined) => ProjectRecord): Promise<boolean> {
    const s = await store('projects', 'readwrite')
    const now: ProjectRecord | undefined = await wrap(s.get(id))
    if (now && expected !== undefined && now.updated_at !== expected) return false
    if (!now) {
      return change(['projects', 'meta'], async (at) => {
        const again: ProjectRecord | undefined = await wrap(at('projects').get(id))
        if (again ? expected !== undefined && again.updated_at !== expected : await inBin(at('meta'), 'map', id)) return false
        await wrap(at('projects').put(make(again)))
        return true
      })
    }
    // Full storage may only show when the write is committed, after the put itself went well.
    const kept = new Promise<void>((resolve, reject) => {
      s.transaction.oncomplete = () => resolve()
      s.transaction.onabort = () => reject(s.transaction.error ?? new NotKept())
    })
    await Promise.all([wrap(s.put(make(now))), kept])
    return true
  },
  /** Whether a map or mission is in Recently deleted. */
  async binned(kind: WorkKind, id: string): Promise<boolean> {
    return inBin(await store('meta'), kind, id)
  },
  /**
   * Notes on a map which cloud save it matches (undefined: none any more), wherever it is now: one deleted while it
   * was being sent stays in Recently deleted, and one that is gone stays gone.
   */
  async setCloud(id: string, cloud: ProjectRecord['cloud']) {
    await change(['projects', 'meta'], async (at) => {
      const live: ProjectRecord | undefined = await wrap(at('projects').get(id))
      if (live) { await wrap(at('projects').put({ ...live, cloud })); return }
      for (const key of await wrap(at('meta').getAllKeys(startsWith(binPrefix('map', id))))) {
        const e: { record: ProjectRecord } = await wrap(at('meta').get(key))
        await wrap(at('meta').put({ ...e, record: { ...e.record, cloud } }, key))
      }
    })
  },
  /** Deletes a map for good, past Recently deleted (a player's Delete goes through lib/myWork.ts). */
  async deleteProject(id: string) {
    await change(['projects', 'meta'], async (at) => {
      await wrap(at('projects').delete(id))
      await wrap(at('meta').delete('versions:' + id)) // saved versions (lib/versions.ts)
    })
  },
  async getBlob(hash: string): Promise<Blob | undefined> {
    const r: BlobRecord | undefined = await wrap((await store('blobs')).get(hash))
    return r?.blob
  },
  async hasBlob(hash: string): Promise<boolean> {
    return (await wrap((await store('blobs')).getKey(hash))) !== undefined
  },
  async putBlob(hash: string, blob: Blob) {
    await write('blobs', (s) => s.put({ hash, blob, size: blob.size } satisfies BlobRecord))
  },
  async deleteBlob(hash: string) {
    await write('blobs', (s) => s.delete(hash))
  },
  async getDataPackFile(path: string): Promise<DataPackRecord | undefined> {
    return wrap((await store('datapack')).get(path))
  },
  async listDataPack(): Promise<string[]> {
    return (await wrap((await store('datapack')).getAllKeys())) as string[]
  },
  async putDataPackFiles(files: DataPackRecord[]) {
    await change(['datapack'], (at) => Promise.all(files.map((f) => wrap(at('datapack').put(f)))))
  },
  async clearDataPack() {
    await write('datapack', (s) => s.clear())
  },
  async getMeta<T>(key: string): Promise<T | undefined> {
    return wrap((await store('meta')).get(key))
  },
  async setMeta(key: string, value: unknown) {
    await write('meta', (s) => s.put(value, key))
  },
  /** Changes what is kept under a key, read and written in one go. `binned`: whether `of` is in Recently deleted. */
  async updateMeta<T>(key: string, f: (now: T | undefined, binned: boolean) => T, of?: { kind: WorkKind; id: string }) {
    await change(['meta'], async (at) => {
      const now: T | undefined = await wrap(at('meta').get(key))
      await wrap(at('meta').put(f(now, !!of && await inBin(at('meta'), of.kind, of.id)), key))
    })
  },
}

export async function sha256(data: ArrayBuffer | Blob): Promise<string> {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Ask the browser not to evict our storage under pressure. */
export async function requestPersistence(): Promise<boolean> {
  try { return (await navigator.storage?.persist?.()) ?? false } catch { return false }
}
