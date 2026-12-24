// What Find anything has on every page: the pages, the player's maps and missions, and the settings. A new setting on
// the Settings page needs a line here; tests/components/findAnything.test.tsx checks that every line leads somewhere.
import { db } from '../lib/db'
import { listBin, missionCards } from '../lib/myWork'
import { isWalkFirst } from '../lib/walkFirst'
import { accountsEnabled, hubEnabled } from '../lib/backend'
import { AI_AVAILABLE, PORTABLE } from '../lib/portable'
import { timeAgo } from '../ui'
import type { Entry } from './search'

/** Opens a page, at one of its parts when there is one (reveal.ts). */
export type Go = (to: string, part?: string) => void

interface Place { label: string; to: string; part?: string; words: string; hint?: string }

export const PAGES: Place[] = [
  { label: 'My work', to: '/', words: 'my maps my missions home start new map create make open import folders' },
  { label: 'Map catalog', to: '/maps', words: 'sample maps templates examples browse new map catalogue' },
  { label: 'Stilwater', to: '/city', words: 'city real game map cut scan holes' },
  { label: 'Missions', to: '/missions', words: 'my missions mission creator story new mission single player' },
  ...(hubEnabled ? [{ label: 'Showcase', to: '/showcase', words: 'share published community maps hub' }] : accountsEnabled ? [{ label: 'Gallery', to: '/gallery', words: 'share published community maps play' }] : []),
  { label: 'Play a shared map', to: '/play', words: 'open share file sr1play friend' },
  { label: 'Connect', to: '/connect', words: 'set up setup game files install' },
  { label: 'Settings', to: '/settings', words: 'preferences options choices' },
  { label: 'About', to: '/about', words: 'help credits version who made' },
  { label: "What's been tried in game", to: '/proven', words: 'proven tested works status' },
  ...(accountsEnabled ? [{ label: 'Account', to: '/account', words: 'sign in log in out login profile cloud sync' }] : []),
]

const connect = { to: '/connect', hint: 'Connect page' }
export const CONNECT: Place[] = [
  { ...connect, label: 'Data pack', part: 'datapack', words: 'install export build setup files' },
  { ...connect, label: 'Your game folder', part: 'gameFolder', words: 'saints reborn saints row path directory' },
  { ...connect, label: 'Your game library', part: 'library', words: 'game pieces models buildings objects' },
  { ...connect, label: 'Maps folder', part: 'mapsFolder', words: 'install export where maps go' },
  ...(AI_AVAILABLE ? [{ ...connect, label: 'AI key', part: 'aiKey', words: 'ask ai assistant nvidia chat' }] : []),
]

const settings = { to: '/settings', hint: 'Settings page' }
export const SETTINGS: Place[] = [
  { ...settings, label: 'Theme', part: 'Theme', words: 'dark light mode colours colors look appearance' },
  { ...settings, label: 'Text size', part: 'Text size', words: 'font bigger larger smaller zoom scale accessibility' },
  { ...settings, label: 'Less motion', part: 'Less motion', words: 'animation reduce reduced accessibility' },
  { ...settings, label: 'Change your keys', part: 'keys', words: 'keyboard shortcuts hotkeys controls bindings undo redo' },
  { ...settings, label: 'New maps: players', part: 'Players', words: 'how many size default' },
  { ...settings, label: 'New maps: weather', part: 'Weather', words: 'fog sky rain time of day noon night default' },
  { ...settings, label: 'New maps: build with', part: 'Build with', words: 'game pieces site pieces default' },
  { ...settings, label: 'New maps: your name', part: 'Your name on maps', words: 'author made by credit' },
  { ...settings, label: 'Arrow keys move by', part: 'Arrow keys move by', words: 'nudge step distance' },
  { ...settings, label: 'Camera speed', part: 'Camera speed', words: 'fly faster slower' },
  { ...settings, label: 'Snap when a map opens', part: 'Snap when a map opens', words: 'grid' },
  ...(PORTABLE ? [
    { ...settings, label: 'Updates', part: 'updates', words: 'new version download' },
    { ...settings, label: 'Build with an AI app', part: 'ai', words: 'claude mcp assistant' },
  ] : []),
]

const entry = (group: Entry['group'], go: Go) => (p: Place): Entry => ({ id: `${group} ${p.label}`, label: p.label, group, words: p.words, hint: p.hint, run: () => go(p.to, p.part) })

export const placeEntries = (go: Go): Entry[] => [...PAGES.map(entry('Pages', go)), ...[...SETTINGS, ...CONNECT].map(entry('Settings', go))]

/** The player's own maps and missions, the last changed first; what is in Recently deleted isn't among them. */
export async function workEntries(go: Go): Promise<Entry[]> {
  const [maps, missions, bin] = await Promise.all([db.listProjects(), missionCards(), listBin()])
  const work = [
    // (One only being walked from the catalog isn't theirs yet.)
    ...maps.filter((m) => !isWalkFirst(m.id)).map((m) => ({ ...m, group: 'My maps' as const, to: '/editor/' + m.id })),
    ...missions.map((m) => ({ ...m, group: 'My missions' as const, to: '/missions/' + m.id })),
  ].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const here = entry('Actions', go), hint = 'My work'
  return [
    ...work.map((m): Entry => ({ id: m.to, label: m.name || 'Untitled', group: m.group, note: `edited ${timeAgo(m.updated_at)}`, run: () => go(m.to) })),
    ...(work.length ? [here({ label: 'Back up everything', to: '/', part: 'backup', words: 'backup export download save zip', hint })] : []),
    ...(bin.length ? [here({ label: 'Recently deleted', to: '/', part: 'bin', words: 'bin trash restore undelete put back removed', hint })] : []),
  ]
}
