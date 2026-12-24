import { setPrefs, usePrefs, type ThemeMode } from './lib/prefs'

const ORDER: ThemeMode[] = ['auto', 'light', 'dark']
/** As the button and the Settings page name them. */
export const THEME_NAMES: Record<ThemeMode, string> = { auto: 'Auto', light: 'Light', dark: 'Dark' }

/** The top bar's quick way through the colour themes; the Settings page has the same choice with everything else. */
export function ThemeToggle() {
  const mode = usePrefs((s) => s.theme)
  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length]
  return (
    <button type="button" className="sm theme-toggle" title={`${mode === 'auto' ? 'The colours follow your system. ' : ''}Click for ${THEME_NAMES[next].toLowerCase()}.`} onClick={() => setPrefs({ theme: next })}>
      Theme: {THEME_NAMES[mode].toLowerCase()}
    </button>
  )
}
