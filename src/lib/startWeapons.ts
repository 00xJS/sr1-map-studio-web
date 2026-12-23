// What players spawn with on a multiplayer map (settings.start_weapons). A map's own files can't say it: the game takes
// it from its table of modes. So the export writes it in MAP_STUDIO_EXPORT.txt and the SR1 Map Studio mod
// (game-mod/loadout.lua) gives it out in the host's game.
import { START_WEAPONS } from './mission/model'
import type { ProjectSettings } from './project'

/** Weapons that share a place in the player's hands: one of each at most, like the game's own pickups. */
const KINDS = [
  ['baseball_bat', 'knife'], ['beretta', 'glock', 'desert eagle', 'magnum'], ['tec9', 'mac10'], ['pump_action_shotgun', 'twelve_gauge', 'spas12'],
  ['ak47', 'm16', 'sniper_rifle'], ['rpg_launcher'], ['grenade', 'pipe_bomb', 'molotov'],
]
const kindOf = (id: string) => KINDS.findIndex((k) => k.includes(id))

/** The map's starting weapons, the first one in hand. Empty: the game's own for the mode. */
export function startWeapons(s: Pick<ProjectSettings, 'start_weapons'>): typeof START_WEAPONS {
  const kinds = new Set<number>()
  return (Array.isArray(s.start_weapons) ? s.start_weapons : []).flatMap((id) => {
    const w = START_WEAPONS.find((x) => x.id === id), kind = kindOf(id)
    if (!w || kinds.has(kind)) return []
    kinds.add(kind)
    return [w]
  })
}

/** The weapons that can still be added: none of a kind that's there already. */
export function moreStartWeapons(s: Pick<ProjectSettings, 'start_weapons'>): typeof START_WEAPONS {
  const kinds = new Set(startWeapons(s).map((w) => kindOf(w.id)))
  return START_WEAPONS.filter((w) => !kinds.has(kindOf(w.id)))
}

/** The export note's line the mod reads: "Starting weapons: ak47 150, desert eagle 40" (the game's names, with rounds). */
export const startWeaponLines = (s: Pick<ProjectSettings, 'start_weapons'>): string[] => {
  const w = startWeapons(s)
  return w.length ? [`Starting weapons: ${w.map((x) => `${x.id} ${x.rounds}`).join(', ')}`] : []
}

/** The starting weapons in an export note, for opening a finished map again. */
export const readStartWeapons = (note: string): string[] =>
  (note.match(/^Starting weapons: *(.+?) *$/m)?.[1] ?? '').split(',').map((x) => x.trim().replace(/ +\d+$/, '')).filter((id) => kindOf(id) >= 0)
