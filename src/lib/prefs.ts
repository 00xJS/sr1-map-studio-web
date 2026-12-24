// What the player chose on the Settings page, for the website and the desktop version alike: the one place these
// choices are read, checked and kept.
//
//   Reading one:   prefs().players                   anywhere on a page (a worker can't read them: it only sees DEFAULTS)
//                  usePrefs((s) => s.players)        in a component, which then follows changes
//   Changing one:  setPrefs({ players: 8 })          applied at once, in every open tab, and remembered
//
// Every choice always has a value (DEFAULTS until the player picks one), so nothing has to handle a missing one.
// They're kept in this browser under one key, only where they differ from DEFAULTS. Whatever is read back goes through
// cleanPrefs first, so choices from a file or an account can come in the same way later.
// The keys are here as the player set them; what a key does and which are taken is keys.ts.
import { create } from 'zustand'

export type ThemeMode = 'auto' | 'light' | 'dark'
export type TextSize = 'small' | 'normal' | 'large' | 'largest'

export interface Prefs {
  /** auto: as the system has it. */
  theme: ThemeMode
  textSize: TextSize
  /** Asked for here; the system can ask for it too (lessMotion() says whether either did). */
  lessMotion: boolean
  /** Changed keys by action id (keys.ts); an action not in here has the keys it came with. */
  keys: Record<string, string[]>
  /** New maps: how many players a generated map is sized for. */
  players: number
  /** New maps: always noon and clear; false: time and weather change each match. */
  clearWeather: boolean
  /** New maps: auto is game pieces once the player's game library is ready. */
  buildWith: 'auto' | 'game' | 'site'
  /** Who made it, on new maps and missions; blank: not said. */
  playerName: string
  /** How far an arrow key moves what's selected, in metres; 0: one snap step. */
  nudge: number
  /** 1 (slow) to 10 (fast); 5 is the speed it came with. */
  cameraSpeed: number
  /** Snap when a map opens; last: as it was left (editor/store.ts remembers that). */
  snap: 'last' | 'on' | 'off'
  /** The editor's side panel: how wide, in pixels, and whether it shows (editor/layout.ts). */
  panelWidth: number
  panelOpen: boolean
  /** The quick bar's nine places, '' for an empty one (editor/quick.ts), and whether it shows. */
  quick: string[]
  quickBar: boolean
}

export const DEFAULTS: Readonly<Prefs> = {
  theme: 'auto', textSize: 'normal', lessMotion: false, keys: {},
  players: 10, clearWeather: true, buildWith: 'auto', playerName: '',
  nudge: 0, cameraSpeed: 5, snap: 'last',
  panelWidth: 360, panelOpen: true,
  quick: ['tool:select', 'tool:rotate', 'tool:scale', 'prefab:bench', 'prefab:cratestack', 'prefab:lamp', 'tool:spawn', 'tool:weapon', ''], quickBar: true,
}

/** What each text size multiplies every size by (styles.css has the same numbers). */
export const TEXT_SCALE: Record<TextSize, number> = { small: 0.93, normal: 1, large: 1.15, largest: 1.3 }
/** The choices the page offers. */
export const PLAYER_COUNTS = [4, 6, 8, 10, 12]
export const NUDGE_STEPS = [0, 0.1, 0.25, 0.5, 1, 2]
export const NAME_MAX = 40
/** How narrow and wide the side panel goes, in pixels. */
export const PANEL_WIDTH = { min: 300, max: 560 }
const QUICK = /^(tool|shape|prefab|mine|game):[^\s].{0,119}$/

const oneOf = <T,>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or)
const flag = (v: unknown, or: boolean) => (typeof v === 'boolean' ? v : or)

/** Choices from anywhere, made safe: what isn't one the page could have made falls back to its default. */
export function cleanPrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, d = DEFAULTS
  const keys: Record<string, string[]> = {}
  if (r.keys && typeof r.keys === 'object' && !Array.isArray(r.keys)) {
    for (const [id, v] of Object.entries(r.keys)) if (Array.isArray(v) && v.length && v.length <= 4 && v.every((k) => typeof k === 'string' && !!k && k.length <= 40)) keys[id] = v
  }
  const speed = Math.round(Number(r.cameraSpeed)), wide = Math.round(Number(r.panelWidth))
  const quick = Array.isArray(r.quick) && r.quick.length === d.quick.length ? r.quick.map((x) => (typeof x === 'string' && QUICK.test(x) ? x : '')) : [...d.quick]
  return {
    theme: oneOf(r.theme, ['auto', 'light', 'dark'], d.theme),
    textSize: oneOf(r.textSize, ['small', 'normal', 'large', 'largest'], d.textSize),
    lessMotion: flag(r.lessMotion, d.lessMotion),
    keys,
    players: oneOf(r.players, PLAYER_COUNTS, d.players),
    clearWeather: flag(r.clearWeather, d.clearWeather),
    buildWith: oneOf(r.buildWith, ['auto', 'game', 'site'], d.buildWith),
    playerName: typeof r.playerName === 'string' ? r.playerName.replace(/\s+/g, ' ').trimStart().slice(0, NAME_MAX) : d.playerName,
    nudge: oneOf(r.nudge, NUDGE_STEPS, d.nudge),
    cameraSpeed: speed >= 1 && speed <= 10 ? speed : d.cameraSpeed,
    snap: oneOf(r.snap, ['last', 'on', 'off'], d.snap),
    panelWidth: wide >= PANEL_WIDTH.min && wide <= PANEL_WIDTH.max ? wide : d.panelWidth,
    panelOpen: flag(r.panelOpen, d.panelOpen),
    quick,
    quickBar: flag(r.quickBar, d.quickBar),
  }
}

// ---------------- kept in this browser ----------------

/** (index.html reads this too, before anything is drawn.) */
export const PREFS_KEY = 'sr1-prefs'

const get = (key: string) => { try { return localStorage.getItem(key) } catch { return null } }
const parse = (text: string | null): unknown => { try { return JSON.parse(text ?? 'null') } catch { return null } }

function keep(p: Prefs) {
  const changed = Object.entries(p).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULTS[k as keyof Prefs]))
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ v: 1, ...Object.fromEntries(changed) })) } catch { /* private window: until the page closes */ }
}

/** The choices made before there was a Settings page, each under a key of its own. */
function carriedOver(): Partial<Prefs> | null {
  const theme = get('theme'), build = get('sr1-build-with')
  const out: Partial<Prefs> = {
    ...(theme === 'light' || theme === 'dark' ? { theme } : {}),
    ...(build === 'game' || build === 'site' ? { buildWith: build } : {}),
  }
  return Object.keys(out).length ? out : null
}

/** The kept choices, or the first time the old ones (kept from then on, so a reset doesn't bring them back). */
export function loadPrefs(): Prefs {
  const text = get(PREFS_KEY)
  if (text !== null) return cleanPrefs(parse(text))
  const old = carriedOver(), p = cleanPrefs(old)
  if (old) keep(p)
  return p
}

export const usePrefs = create<Prefs>(loadPrefs)
export const prefs = (): Prefs => usePrefs.getState()

export function setPrefs(patch: Partial<Prefs>) {
  const next = cleanPrefs({ ...prefs(), ...patch })
  usePrefs.setState(next, true)
  keep(next)
}

/** Every choice back to how Map Studio came. Nothing but these choices: maps, labels and keys to services stay. */
export const resetPrefs = () => setPrefs(DEFAULTS)

// ---------------- the look ----------------

const asksLess = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** The system itself asks for less motion. */
export const systemLessMotion = asksLess
/** Less motion: asked for here or by the system. */
export const lessMotion = () => prefs().lessMotion || asksLess()
/** How to bring something into view. */
export const scrollHow = (): ScrollBehavior => (lessMotion() ? 'auto' : 'smooth')

/** The browser's own chrome follows the page background. */
function syncThemeColor() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
}

/** Puts the look on the page (index.html does the same for the first paint; the colours and sizes are styles.css). */
export function applyLook(p = prefs()) {
  const root = document.documentElement
  const mark = (name: string, value: string | null) => { if (value) root.setAttribute(name, value); else root.removeAttribute(name) }
  mark('data-theme', p.theme === 'auto' ? null : p.theme)
  mark('data-text', p.textSize === 'normal' ? null : p.textSize)
  mark('data-motion', p.lessMotion || asksLess() ? 'less' : null)
  syncThemeColor()
}

/** Once, at start-up: the look follows the choices from here on, those made in another tab and the system's too. */
export function watchPrefs() {
  applyLook()
  usePrefs.subscribe((p) => applyLook(p))
  window.addEventListener('storage', (e) => { if (e.key === PREFS_KEY || e.key === null) usePrefs.setState(cleanPrefs(parse(get(PREFS_KEY))), true) })
  if (typeof matchMedia !== 'function') return
  for (const q of ['(prefers-color-scheme: light)', '(prefers-reduced-motion: reduce)']) matchMedia(q).addEventListener?.('change', () => applyLook())
}
