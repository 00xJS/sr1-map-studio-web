// What players spawn with on a multiplayer map (settings.start_weapons). A map's own files can't say it: the game takes
// it from its table of modes. So the export writes it in MAP_STUDIO_EXPORT.txt and the SR1 Map Studio mod
// (game-mod/loadout.lua) gives it out in the host's game.
import { START_WEAPONS, moreWeapons, startWeaponsIn } from './mission/model'
import type { ProjectSettings } from './project'

/** The map's starting weapons, the first one in hand. Empty: the game's own for the mode. */
export const startWeapons = (s: Pick<ProjectSettings, 'start_weapons'>) => startWeaponsIn(s.start_weapons)
/** The weapons that can still be added. */
export const moreStartWeapons = (s: Pick<ProjectSettings, 'start_weapons'>) => moreWeapons(s.start_weapons)

/** The export note's line the mod reads: "Starting weapons: ak47 150, desert eagle 40" (the game's names, with rounds). */
export const startWeaponLines = (s: Pick<ProjectSettings, 'start_weapons'>): string[] => {
  const w = startWeapons(s)
  return w.length ? [`Starting weapons: ${w.map((x) => `${x.id} ${x.rounds}`).join(', ')}`] : []
}

/** The starting weapons in an export note, for opening a finished map again. */
export const readStartWeapons = (note: string): string[] =>
  (note.match(/^Starting weapons: *(.+?) *$/m)?.[1] ?? '').split(',').map((x) => x.trim().replace(/ +\d+$/, '')).filter((id) => START_WEAPONS.some((w) => w.id === id))
