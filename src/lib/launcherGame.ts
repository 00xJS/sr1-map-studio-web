// The player's game, found by the desktop version itself (portable/Game.cs): its packfiles, its maps folder and the
// SR1 Map Studio package on this PC. folder.ts, install.ts and AutoSetup.tsx ask here first, so nothing has to be
// chosen by hand. Everywhere but the desktop version there is none, and folders are picked as before.
import { PORTABLE } from './portable'
import { LauncherFile, launcher, launcherGet } from './launcher'
import { SETUP_CHANGED } from './setupEvents'

export interface FoundGame {
  /** The Saints Reborn folder ("C:\Games\SaintsReborn"); absent when it wasn't found. */
  folder?: string
  packs?: Record<string, { size: number; modified: number }>
  /** Its dist\maps. */
  maps?: string
  package?: { name: string; files: { path: string; size: number }[] }
}

let asked: Promise<FoundGame | null> | null = null
/** What was found on this PC, asked once; null outside the desktop version. */
export function foundGame(): Promise<FoundGame | null> {
  if (!PORTABLE) return Promise.resolve(null)
  return (asked ??= launcherGet('game').then((r) => (r.ok ? r.json() as Promise<FoundGame> : null)).catch(() => { asked = null; return null }))
}

/** Lets the player show where the game is. False when they cancelled. */
export async function chooseGame(): Promise<boolean> {
  const r = await launcher('game/choose')
  if (r.status === 204) return false
  if (!r.ok) throw new Error(await r.text())
  const now = await r.json() as FoundGame
  asked = Promise.resolve(now)
  window.dispatchEvent(new Event(SETUP_CHANGED))
  return true
}

const enc = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** Packfiles by lower-case name; null when the game wasn't found. */
export async function foundPacks(names: string[]): Promise<Map<string, File> | null> {
  const g = await foundGame()
  if (!g?.packs) return null
  const out = new Map<string, File>()
  for (const n of names) { const f = g.packs[n]; if (f) out.set(n, new LauncherFile(`/__portable/game/pack/${enc(n)}`, f.size, n, f.modified) as unknown as File) }
  return out
}

/** The SR1 Map Studio package's files, as a folder or zip pick would give them. */
export async function foundPackage(wanted: (path: string) => boolean): Promise<File[]> {
  const files = (await foundGame())?.package?.files ?? []
  const out: File[] = []
  for (const [i, f] of files.entries()) {
    if (files.length > 1 && !wanted(f.path)) continue
    const r = await launcherGet('game/package/' + i)
    if (!r.ok) continue
    const file = new File([await r.blob()], f.path.split('/').pop()!)
    Object.defineProperty(file, 'webkitRelativePath', { value: f.path })
    out.push(file)
  }
  return out
}

// ---------------- the maps folder ----------------

interface Listed { name: string; kind: 'file' | 'directory'; size?: number; modified?: number }
const list = async (path: string): Promise<Listed[] | null> => {
  const r = await launcherGet('game/list' + (path ? '/' + enc(path) : ''))
  return r.ok ? r.json() as Promise<Listed[]> : null
}
const missing = () => new DOMException('Not found', 'NotFoundError')
const done = async (r: Response) => { if (!r.ok) throw new Error(await r.text()) }

function fileHandle(path: string, name: string, info?: Listed) {
  return {
    kind: 'file' as const, name,
    async getFile() {
      const f = info ?? (await list(path))?.find((x) => x.name.toLowerCase() === name.toLowerCase())
      if (!f) throw missing()
      return new LauncherFile('/__portable/game/map/' + enc(path + '/' + name), f.size ?? 0, name, f.modified ?? 0)
    },
    async createWritable() {
      const parts: BlobPart[] = []
      return { write: async (d: BlobPart) => { parts.push(d) }, close: async () => done(await launcher('game/write/' + enc(path + '/' + name), new Blob(parts))) }
    },
  }
}

/** A folder under dist\maps, answering like the handle a browser's folder picker gives (what install.ts uses of one). */
function dirHandle(path: string, name: string): FileSystemDirectoryHandle {
  const at = (n: string) => (path ? path + '/' : '') + n
  return {
    kind: 'directory', name,
    async getDirectoryHandle(n: string, o?: { create?: boolean }) {
      // A folder that isn't there yet is made when a file is written in it.
      if (!o?.create && !(await list(at(n)))) throw missing()
      return dirHandle(at(n), n)
    },
    async getFileHandle(n: string, o?: { create?: boolean }) {
      if (!o?.create && !(await list(path))?.some((x) => x.kind === 'file' && x.name.toLowerCase() === n.toLowerCase())) throw missing()
      return fileHandle(path, n)
    },
    async removeEntry(n: string) { await done(await launcher('game/remove/' + enc(at(n)))) },
    async *values() { for (const x of (await list(path)) ?? []) yield x.kind === 'directory' ? dirHandle(at(x.name), x.name) : fileHandle(path, x.name, x) },
  } as unknown as FileSystemDirectoryHandle
}

/** The game's maps folder, ready to install into; null when the game wasn't found. */
export async function foundMaps(): Promise<FileSystemDirectoryHandle | null> {
  return (await foundGame())?.maps ? dirHandle('', 'maps') : null
}

/** The maps in the game, by folder name. */
export async function installedMaps(): Promise<string[]> {
  if (!(await foundGame())?.maps) return []
  return ((await list('')) ?? []).filter((x) => x.kind === 'directory').map((x) => x.name).sort((a, b) => a.localeCompare(b))
}

/** One installed map's files, by path inside its folder. */
export async function readInstalledMap(name: string): Promise<Map<string, Blob>> {
  const out = new Map<string, Blob>()
  const walk = async (path: string, inside: string): Promise<void> => {
    for (const x of (await list(path)) ?? []) {
      if (x.kind === 'directory') { await walk(path + '/' + x.name, inside + x.name + '/'); continue }
      const r = await launcherGet('game/map/' + enc(path + '/' + x.name))
      if (!r.ok) throw new Error(`Couldn't read ${x.name}.`)
      out.set(inside + x.name, await r.blob())
    }
  }
  await walk(name, '')
  return out
}
