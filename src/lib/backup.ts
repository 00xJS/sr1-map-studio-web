// "Back up everything": one file with all the maps and missions, their files, pictures and folders, that another browser
// or the desktop version loads. Loading only ever adds. By id: what isn't here is added as it was; what is here with
// the same contents is left alone, but for files it has lost, which are put back; what is here but different (or in Recently deleted) stays as it is, and the
// backup's comes in beside it under an id made from its contents, so loading the same file twice adds nothing twice.
// Each map goes in whole or not at all, after its files, so a load that stops halfway can just be run again.
//
// The file is a zip: BACKUP_LIST says what is in it, maps/<n>.json is a map (as in a single map's backup), pictures/<n>.webp
// its picture, and files/<hash> every file once, whichever maps use it. It is written and read a piece at a time:
// everything someone made can be more than fits in memory.
import { inflateSync, strFromU8, strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import { change, db, inBin, isFull, sha256, wrap, type ProjectRecord, type WorkKind } from './db'
import { editFolders, folderNamed, isMission, MISSIONS, readFolders, thingId } from './myWork'
import { readMission } from './mission/model'
import { backupParts, withoutGamePictures } from './projectFiles'
import { normalizeProject, type Project } from './project'

export const BACKUP_LIST = 'map-studio-backup.json'
const FORMAT = 'sr1-map-studio-backup'

interface BackupList {
  format: typeof FORMAT
  version: 1
  made_at: string
  folders: string[]
  /** `sha`: of the map's json, so a damaged one is never loaded. */
  maps: { id: string; name: string; updated_at: string; json: string; sha: string; picture?: string; folder?: string }[]
  missions: { mission: unknown; folder?: string }[]
}

export type OnProgress = (text: string) => void

// ---------------- writing ----------------

/** A zip's end holds its size in 32 bits; one that would pass it can't be made. */
const MAX_BYTES = 4e9
const PACKED = /^(image\/(png|jpeg|webp|gif)|application\/zip)/

/** A zip written straight into a Blob, one entry at a time. */
class ZipOut {
  private zip: Zip
  private chunks: Uint8Array[] = []
  private parts: Blob[] = []
  private held = 0
  size = 0
  private failed: Error | null = null
  constructor() {
    this.zip = new Zip((err, chunk) => {
      if (err) { this.failed = err; return }
      this.chunks.push(chunk)
      this.held += chunk.length
      this.size += chunk.length
      // Into a Blob now and then, which the browser can keep on disk.
      if (this.held > 32e6) this.hold()
    })
  }
  private hold() { this.parts.push(new Blob(this.chunks)); this.chunks = []; this.held = 0 }
  add(name: string, data: Uint8Array, packed = false) {
    if (this.size + data.length > MAX_BYTES) throw new Error('This is too much for one file (over 4 GB). Back up your biggest maps one at a time instead, with Backup on each.')
    const f = packed ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 })
    this.zip.add(f)
    f.push(data, true)
    if (this.failed) throw this.failed
  }
  end(): Blob {
    this.zip.end()
    if (this.failed) throw this.failed
    this.hold()
    return new Blob(this.parts, { type: 'application/zip' })
  }
}

/** Everything in one file. `missing`: names of files some maps use that aren't on this device, so aren't in it. */
export async function makeBackup(onProgress?: OnProgress): Promise<{ file: Blob; maps: number; missions: number; missing: string[] }> {
  const [maps, missions, folders] = [await db.listProjects(), (await db.getMeta<unknown[]>(MISSIONS)) ?? [], await readFolders()]
  const folderOf = (kind: WorkKind, id: string) => { const f = folders.list.find((x) => x.id === folders.of[thingId(kind, id)]); return f ? { folder: f.name } : {} }
  const list: BackupList = { format: FORMAT, version: 1, made_at: new Date().toISOString(), folders: folders.list.map((f) => f.name), maps: [], missions: [] }
  const zip = new ZipOut(), done = new Set<string>(), missing = new Set<string>()
  for (const [i, m] of maps.entries()) {
    onProgress?.(`Map ${i + 1} of ${maps.length}: ${m.name}`)
    const rec = await db.getProject(m.id)
    if (!rec) continue
    const kept = backupParts(rec.project, rec.thumbnail, rec.thumb_game)
    for (const hash of kept.files) {
      if (done.has(hash)) continue
      done.add(hash)
      const blob = await db.getBlob(hash)
      if (blob) zip.add(`files/${hash}`, new Uint8Array(await blob.arrayBuffer()), PACKED.test(blob.type))
      else missing.add(Object.values(kept.project.files).find((f) => f.hash === hash)?.name ?? hash)
    }
    const json = strToU8(JSON.stringify(kept.project)), name = `maps/${i}.json`
    zip.add(name, json)
    const picture = kept.thumbnail ? { picture: `pictures/${i}.webp` } : {}
    if (kept.thumbnail) zip.add(picture.picture!, new Uint8Array(await kept.thumbnail.arrayBuffer()), true)
    list.maps.push({ id: rec.id, name: rec.name, updated_at: rec.updated_at, json: name, sha: await sha256(json.slice().buffer), ...picture, ...folderOf('map', rec.id) })
  }
  list.missions = missions.map((mission) => ({ mission, ...folderOf('mission', String((mission as { id?: unknown } | null)?.id)) }))
  zip.add(BACKUP_LIST, strToU8(JSON.stringify(list, null, 1)))
  return { file: zip.end(), maps: list.maps.length, missions: list.missions.length, missing: [...missing] }
}

// ---------------- reading ----------------

const DAMAGED = 'This backup is damaged or was only partly copied, so nothing was loaded from it. Copy or download it again.'

/** A zip read entry by entry from where its list at the end says each one is. */
async function openZip(file: Blob) {
  const bytes = async (from: number, to: number) => { const b = new Uint8Array(await file.slice(from, to).arrayBuffer()); return { b, v: new DataView(b.buffer) } }
  const tailAt = Math.max(0, file.size - 65557)
  const { b: tail, v } = await bytes(tailAt, file.size)
  let end = tail.length - 22
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error(DAMAGED)
  const at = v.getUint32(end + 16, true)
  const { b: dir, v: d } = await bytes(at, at + v.getUint32(end + 12, true))
  const entries = new Map<string, { at: number; size: number; packed: boolean }>()
  for (let i = 0; i + 46 <= dir.length && d.getUint32(i, true) === 0x02014b50;) {
    const n = d.getUint16(i + 28, true)
    entries.set(strFromU8(dir.subarray(i + 46, i + 46 + n)), { at: d.getUint32(i + 42, true), size: d.getUint32(i + 20, true), packed: d.getUint16(i + 10, true) !== 0 })
    i += 46 + n + d.getUint16(i + 30, true) + d.getUint16(i + 32, true)
  }
  return {
    has: (name: string) => entries.has(name),
    /** An entry's contents; undefined when it isn't there or can't be read. */
    async read(name: string): Promise<Uint8Array | undefined> {
      const e = entries.get(name)
      if (!e) return undefined
      try {
        const { v: h } = await bytes(e.at, e.at + 30)
        const from = e.at + 30 + h.getUint16(26, true) + h.getUint16(28, true)
        const { b } = await bytes(from, from + e.size)
        return e.packed ? inflateSync(b) : b
      } catch { return undefined }
    },
  }
}

/** Whether a file is a backup of everything (not one map's, or a finished map). */
export async function isBackup(file: Blob): Promise<boolean> {
  try { return (await openZip(file)).has(BACKUP_LIST) } catch { return false }
}

export interface Loaded {
  maps: number
  missions: number
  /** Already here with the same contents: left as they are. */
  same: number
  /** Files that had gone missing from maps already here, put back. */
  mended: number
  /** Here but different: the backup's were added beside them, under these names. */
  beside: string[]
  /** Couldn't be read: damaged, or from a newer version of Map Studio. */
  failed: string[]
  /** Files that were damaged in the backup and aren't on this device either. */
  badFiles: number
}

/** A thing's contents without what a copy of it changes: two with the same are the same map (or mission). */
const contents = (x: object) => JSON.stringify({ ...x, id: '', name: '', updated_at: '', slot: '' })
const idFrom = async (text: string) => (await sha256(strToU8(text).slice().buffer)).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')

/** What tells whether something here is the same: its contents as saved, or as this version reads them. */
function sameAs(raw: object, read: (raw: object) => object): { text: string; is: (other: object) => boolean } {
  const both = (x: object) => [contents(x), (() => { try { return contents(read(structuredClone(x))) } catch { return '' } })()]
  const [text, asRead] = both(raw)
  return { text, is: (other) => { const [t, r] = both(other); return t === text || (r !== '' && r === asRead) } }
}

/** Where something from a backup goes: its own id, one of its own beside what is here, or nowhere (it is here already). */
async function placeFor(kind: WorkKind, id: string, mine: ReturnType<typeof sameAs>, here: (id: string) => Promise<object | undefined>): Promise<{ id: string; beside: boolean } | null> {
  let beside = false
  for (let n = 0, to = id; ; n++, to = await idFrom(`${kind} ${id} ${n} ${mine.text}`)) {
    const other = await here(to)
    if (other && mine.is(other)) return null
    if (!other && !(await db.binned(kind, to))) return { id: to, beside }
    beside ||= !!other
  }
}

const besideName = (name: string, max = 200) => `${name.slice(0, max - 14)} (from backup)`
const taken = () => new Error('Another tab changed your maps while the backup was loading. Load it again: what is already in is skipped.')

/** Adds everything in a backup that isn't here yet. Nothing that is here is changed. */
export async function loadBackup(file: Blob, onProgress?: OnProgress): Promise<Loaded> {
  onProgress?.('Reading the backup…')
  const zip = await openZip(file)
  const bytes = await zip.read(BACKUP_LIST)
  if (!bytes) throw new Error(zip.has(BACKUP_LIST) ? DAMAGED : 'This file isn\'t a backup of everything from Map Studio.')
  let list: BackupList
  try { list = JSON.parse(strFromU8(bytes)) } catch { throw new Error(DAMAGED) }
  if (list?.format !== FORMAT || !Array.isArray(list.maps) || !Array.isArray(list.missions)) throw new Error(DAMAGED)
  if (list.version !== 1) throw new Error('This backup was made by a newer version of Map Studio. Update this one, then load it.')

  const out: Loaded = { maps: 0, missions: 0, same: 0, mended: 0, beside: [], failed: [], badFiles: 0 }
  const folder = (v: unknown) => (typeof v === 'string' && v.trim() ? v : '')
  const file1 = (all: Parameters<Parameters<typeof editFolders>[1]>[0], kind: WorkKind, id: string, name: string) => { if (name) all.of[thingId(kind, id)] = folderNamed(all, name) }
  const bad = new Set<string>()
  /** Stores a map's files that aren't on this device, and says how many. */
  const bringFiles = async (read: Project) => {
    let n = 0
    for (const hash of backupParts(read).files) {
      if (bad.has(hash) || (await db.hasBlob(hash))) continue
      const data = zip.has(`files/${hash}`) ? await zip.read(`files/${hash}`) : null
      if (data === null) continue // it was missing where the backup was made too
      const blob = data && new Blob([data], { type: Object.values(read.files).find((f) => f.hash === hash)?.type ?? '' })
      if (blob && (await sha256(blob)) === hash) { await db.putBlob(hash, blob); n++ } else bad.add(hash)
    }
    out.badFiles = bad.size
    return n
  }
  try {
    for (const [i, m] of list.maps.entries()) {
      const label = String(m?.name || 'Untitled map')
      onProgress?.(`Map ${i + 1} of ${list.maps.length}: ${label}`)
      const json = await zip.read(String(m?.json))
      let project: Project, read: Project, mine: ReturnType<typeof sameAs>
      try {
        if (!json || (await sha256(json.slice().buffer)) !== m.sha) throw new Error('damaged')
        // Kept as it was saved (the editor reads older ones as it opens them): loading it again finds it the same.
        project = JSON.parse(strFromU8(json))
        project.files ||= {}
        read = normalizeProject(structuredClone(project))
        mine = sameAs(project, normalizeProject)
      } catch { out.failed.push(label); continue }
      const id = String(m.id || project.id)
      const to = await placeFor('map', id, mine, async (x) => { const r = await db.getProject(x); return r && withoutGamePictures(r.project) })
      if (!to) { out.mended += await bringFiles(read); out.same++; continue }
      const name = to.beside ? besideName(label) : label
      // The files first: the map is only added once they are in.
      await bringFiles(read)
      const picture = m.picture ? await zip.read(String(m.picture)) : undefined
      const record: ProjectRecord = {
        id: to.id, name, updated_at: String(m.updated_at || project.updated_at), project: { ...project, id: to.id, name },
        ...(picture ? { thumbnail: new Blob([picture], { type: 'image/webp' }) } : {}),
      }
      await change(['projects', 'meta'], async (at) => {
        if ((await wrap(at('projects').getKey(to.id))) !== undefined || (await inBin(at('meta'), 'map', to.id))) throw taken()
        await wrap(at('projects').put(record))
        await editFolders(at('meta'), (all) => file1(all, 'map', to.id, folder(m.folder)))
      })
      out.maps++
      if (to.beside) out.beside.push(name)
    }
    for (const m of list.missions) {
      let id: string, label: string
      try { const read = readMission(m?.mission); id = read.id; label = read.name || 'Untitled' } catch { out.failed.push(String((m?.mission as { name?: unknown } | null)?.name || 'A mission')); continue }
      const to = await placeFor('mission', id, sameAs(m.mission as object, readMission), async (x) => ((await db.getMeta<object[]>(MISSIONS)) ?? []).find((o) => isMission(o, x)))
      if (!to) { out.same++; continue }
      const name = to.beside ? besideName(label, 60) : label
      await change(['meta'], async (at) => {
        const all: unknown[] = (await wrap(at('meta').get(MISSIONS))) ?? []
        if (all.some((o) => isMission(o, to.id)) || (await inBin(at('meta'), 'mission', to.id))) throw taken()
        await wrap(at('meta').put([...all, { ...(m.mission as object), id: to.id, name }], MISSIONS))
        await editFolders(at('meta'), (f) => file1(f, 'mission', to.id, folder(m.folder)))
      })
      out.missions++
      if (to.beside) out.beside.push(name)
    }
    const empty = (Array.isArray(list.folders) ? list.folders : []).map(folder).filter(Boolean)
    if (empty.length) await change(['meta'], (at) => editFolders(at('meta'), (all) => { for (const n of empty) folderNamed(all, n) }))
  } catch (e) {
    const full = isFull(e)
    if (!full) throw e
    throw new Error(`${full === 'maybe' ? 'The browser stopped keeping what was loaded. Its storage may be full.' : "The browser's storage is full."} ${out.maps + out.missions} of the ${list.maps.length + list.missions.length} maps and missions in the backup were added, and nothing that was here changed. Free some space on this device, then load it again: what is already in is skipped.`)
  }
  return out
}

const some = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const thingsText = (maps: number, missions: number) => [maps && some(maps, 'map'), missions && some(missions, 'mission')].filter(Boolean).join(' and ') || 'nothing'
/** What a load did, for the player. */
export const loadedText = (r: Loaded) => [
  r.maps + r.missions ? `Added ${thingsText(r.maps, r.missions)}.` : !r.mended && 'Nothing new was added.',
  r.same && `${r.same} ${r.same === 1 ? 'was' : 'were'} already here${r.mended ? '' : ', and left alone'}.`,
  r.mended && `${some(r.mended, 'file')} missing from maps already here ${r.mended === 1 ? 'was' : 'were'} put back.`,
  r.beside.length && `Different from the one here, so both are kept: ${r.beside.join(', ')}.`,
  r.failed.length && `Couldn't be read, so not added: ${r.failed.join(', ')}.`,
  r.badFiles && `${some(r.badFiles, 'file')} in the backup ${r.badFiles === 1 ? 'was' : 'were'} damaged and left out. The map checks show what is missing.`,
].filter(Boolean).join('\n\n')
