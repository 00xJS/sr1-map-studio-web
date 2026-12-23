// The desktop version (npm run desktop): the same site, built to run from a folder on the player's PC with no
// server behind it (portable/README.txt, docs/DESKTOP.md). The build sets VITE_PORTABLE=1 and leaves out the account
// settings, so accounts, the gallery and link hosting are already off (backend/index.ts); this says so in the few
// places that would otherwise promise them, and names where maps are kept.
export const PORTABLE = import.meta.env.VITE_PORTABLE === '1'

/** The online version, for the things only it has. */
export const SITE_URL = 'https://sr1-mapstudio.netlify.app'

/**
 * Ask AI needs the site's relay to NVIDIA (netlify/edge-functions/ai.ts), which the desktop version doesn't have.
 * There, an AI app on the PC works on the map instead (src/mcp, the Settings page).
 */
export const AI_AVAILABLE = !PORTABLE

/** Where maps, the data pack and settings are kept. */
export const KEPT_IN = PORTABLE ? 'on this PC' : 'in this browser'
