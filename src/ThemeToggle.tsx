import { useEffect, useState } from 'react'

/** The colour theme: follow the system, or the visitor's own choice (kept under `theme`, read early by index.html). */
export type ThemeMode = 'auto' | 'light' | 'dark'

const KEY = 'theme'
const ORDER: ThemeMode[] = ['auto', 'light', 'dark']

export function readTheme(): ThemeMode {
  try {
    const t = localStorage.getItem(KEY)
    return t === 'light' || t === 'dark' ? t : 'auto'
  } catch { return 'auto' }
}

/** The browser's own chrome follows the page background. */
export function syncThemeColor(): void {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
  if (bg) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg)
}

export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement
  if (mode === 'auto') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', mode)
  try {
    if (mode === 'auto') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, mode)
  } catch { /* private mode: the choice lasts for this page only */ }
  syncThemeColor()
}

/** Once, at start-up: match the browser chrome now and whenever the system setting changes. */
export function watchSystemTheme(): void {
  syncThemeColor()
  if (typeof matchMedia !== 'function') return
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', syncThemeColor)
}

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(readTheme)
  // Another tab changed it.
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return
      const next = readTheme()
      applyTheme(next)
      setMode(next)
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  }, [])
  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length]
    applyTheme(next)
    setMode(next)
  }
  return (
    <button type="button" className="sm theme-toggle" aria-label={`Colour theme: ${mode}. Click to change`} title="Colour theme" onClick={cycle}>{mode}</button>
  )
}
