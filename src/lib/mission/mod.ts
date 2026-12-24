// The finished mission as a mod for Whompay's Mod Loader. There is one mod for everything Map Studio adds to the game
// (game-mod/): its patch.lua puts in whatever missions are in its missions folder, one file per slot. So a download is
// the whole mod with this mission's file in it, and unpacking another mission's over it adds that one. The mission's
// file holds only our own script, places and text, and the colour and logo its maker chose; nothing from the game is in the mod, the install itself isn't
// changed, and taking the file out takes the mission away again (a save that remembers it should still load: the game
// skips missions it doesn't know).
import { strToU8, zip as zipAsync } from 'fflate'
import { statusSentence } from '../featureStatus'
import { missionCts, startCts } from './cts'
import { markerLua } from './marker'
import type { Mission } from './model'
import { cityScript, missionScript } from './script'
import { cleanText, missionText } from './text'

/** The mod itself, by path in its folder. */
const MOD: Record<string, string> = Object.fromEntries(Object.entries(
  import.meta.glob<string>(['../../../game-mod/*.{lua,ini,md}', '../../../game-mod/playtest/README.md'], { query: '?raw', import: 'default', eager: true }),
).map(([path, text]) => [path.split('/game-mod/')[1], text]))

/** The mod's folder in dist/mods. */
export const MOD_FOLDER = 'SR1MapStudio'

/** Lua's long string, with enough = signs that the text can't end it. */
function long(s: string): string {
  let eq = ''
  while (s.includes(']' + eq + ']') || s.endsWith(']' + eq)) eq += '='
  return `[${eq}[\n${s.replace(/\r\n/g, '\n')}]${eq}]`
}
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** First line of everything we put in place of a leftover file: how one mission sees another took the slot (patch.lua has it too). */
const MARK = 'Made with SR1 Map Studio.'

/** The mission as it's tried out from one step on: always on the map, always again, and paying nothing. */
const asTest = (m: Mission, from: number): Mission => ({ ...m, name: `TEST from step ${from + 1}: ${m.name}`, cash: 0, respect: 0, opens: 'now', replay: true })

const ascii = (s: string) => cleanText(s).replace(/[^\x20-\x7e]/g, '?')

/** missions/<slot>.lua: the mission as patch.lua reads it. `from`: the step a test begins at (0: the whole mission). */
export function missionLua(m: Mission, from = 0): string {
  const text = missionText(m), start = startCts(m)
  const help = `\t<String>\n\t\t<Name>${m.slot.toUpperCase()}</Name>\n\t\t<Texts>\n${text.filter((t) => t.tag).map((t) => `\t\t\t<Text>\n\t\t\t\t<Name>${xmlText(t.tag)}</Name>\n\t\t\t\t<DisplayText>${xmlText(t.key)}</DisplayText>\n\t\t\t\t<Duration>7.0</Duration>\n\t\t\t\t</Text>\n`).join('')}\t\t\t</Texts>\n\t\t</String>\n`
  return `-- The mission "${ascii(m.name)}". ${MARK}
-- Everything below is this mission's own script, places, text and marker: no game files are included.
return {
name = ${JSON.stringify(ascii(m.name))},
look = "${m.look}",${m.marker ? `\nmarker = ${markerLua(m.marker)},` : ''}
script = ${long(missionScript(m, from))},
places = ${long('// ' + MARK + '\n' + missionCts(m, from))},
city = ${long(cityScript(m))},
start_nav = ${long(start.nav)},
start_trigger = ${long(start.trigger)},
help = ${long(help)},
text = {
${text.map((t) => `  { ${JSON.stringify(t.key)}, ${JSON.stringify(t.text)} },`).join('\n')}
},
}
`.replace(/\r\n/g, '\n')
}

/** The download's name, without .zip. */
export const zipName = (m: Mission) => 'SR1 Map Studio mod - ' + (cleanText(m.name).replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim() || 'Untitled')

/** The mod with this mission in it, by path. */
export function missionMod(whole: Mission, from = 0): Record<string, Uint8Array> {
  // A test takes the mission's own place: unpacked over the last one, it replaces it.
  const m = from ? asTest(whole, from) : whole, name = cleanText(m.name) || 'Mission', at = 'missions/' + m.slot
  const readme = `${name}\n${'='.repeat(name.length)}\nA mission for Saints Reborn, made with SR1 Map Studio${cleanText(m.author) ? ' by ' + cleanText(m.author) : ''}.\n${from ? `This copy is for trying it out: it begins at step ${from + 1} and pays nothing. Don't pass it on.\n` : ''}\nTo play it: put the ${MOD_FOLDER} folder in SaintsReborn/dist/mods, turn on SR1 Map Studio in the mod loader and load a game. If you have the mod already, let this one replace its files: your other missions stay. ${m.opens === 'intro' ? 'Its marker shows on the map once the first story mission is done.' : 'Its marker shows on the map from the start.'}${m.replay ? ' After you have won it, the same spot plays it again.' : ''}\n\nGood to know\n- Keep a copy of your save before trying a mission someone made.\n- The game counts as modded while the mod is on: single player and private co-op only. In co-op everyone needs the same missions, and with Saints Reborn 1.3 the host has to do the picking up, meeting, bringing along and driving; anyone can fight.\n- To take the mission away, delete the files called ${m.slot} in the mod's missions folder. Your saves should still load: the game skips missions it doesn't know.${statusSentence('missions')}\n- It uses slot "${m.slot}". A mission in the same slot takes its place.\n- If it doesn't show up, look for "Mission" in dist/mods/wml.log: "not added" says why. ("Mission added" is only there the first time you start the game after a change.)\n`
  return inFolder({ ...MOD, [at + '.lua']: missionLua(m, from), [at + '.txt']: readme, [at + '.sr1mission.json']: JSON.stringify(whole, null, 1) + '\n' })
}

const inFolder = (files: Record<string, string>) => Object.fromEntries(Object.entries(files)
  .map(([f, t]) => [`${MOD_FOLDER}/${f}`, strToU8(t.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'))]))
const zipped = (files: Record<string, Uint8Array>): Promise<Blob> => new Promise((resolve, reject) => {
  zipAsync(files, (err, data) => (err ? reject(err) : resolve(new Blob([data], { type: 'application/zip' }))))
})

export const missionZip = (m: Mission, from = 0) => zipped(missionMod(m, from))

/** The mod by itself, for maps (starting weapons, surface sounds, reloading): unpacked over an older copy, its missions stay. */
export const plainMod = () => inFolder(MOD)
export const modZip = () => zipped(plainMod())
