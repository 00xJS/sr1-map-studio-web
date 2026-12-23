// The finished mission as a mod for Whompay's Mod Loader: mod.ini, patch.lua and a readme. patch.lua holds
// everything (our script, our places, our text) and, before the game starts, puts it into the loader's own copy of
// the player's packfiles. The install itself isn't changed, nothing from the game is in the mod, and turning the mod
// off takes the mission away again (a save that remembers it should still load: the game skips missions it doesn't know).
import { strToU8, zip as zipAsync } from 'fflate'
import { statusSentence } from '../featureStatus'
import { missionCts, startCts } from './cts'
import type { Mission } from './model'
import { cityScript, missionScript } from './script'
import { cleanText, missionText } from './text'

/** Lua's long string, with enough = signs that the text can't end it. */
function long(s: string): string {
  let eq = ''
  while (s.includes(']' + eq + ']') || s.endsWith(']' + eq)) eq += '='
  return `[${eq}[\n${s.replace(/\r\n/g, '\n')}]${eq}]`
}
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** First line of everything we put in place of a leftover file: how one mission mod sees another took the slot. */
const MARK = 'Made with SR1 Map Studio.'

/** The mission as it's tried out from one step on: always on the map, always again, and paying nothing. */
const asTest = (m: Mission, from: number): Mission => ({ ...m, name: `TEST from step ${from + 1}: ${m.name}`, cash: 0, respect: 0, opens: 'now', replay: true })

/** `from`: the step a test begins at (0: the whole mission). */
export function patchLua(m: Mission, from = 0): string {
  const text = missionText(m), start = startCts(m)
  const help = `\t<String>\n\t\t<Name>${m.slot.toUpperCase()}</Name>\n\t\t<Texts>\n${text.filter((t) => t.tag).map((t) => `\t\t\t<Text>\n\t\t\t\t<Name>${xmlText(t.tag)}</Name>\n\t\t\t\t<DisplayText>${xmlText(t.key)}</DisplayText>\n\t\t\t\t<Duration>7.0</Duration>\n\t\t\t\t</Text>\n`).join('')}\t\t\t</Texts>\n\t\t</String>\n`
  return `-- Puts the mission "${cleanText(m.name).replace(/[^\x20-\x7e]/g, '?')}" into the game. ${MARK}
-- Runs before the game starts, in the mod loader. It changes the loader's own copy of the game's packfiles, never
-- the installed ones. Everything below is this mission's own script, places and text: no game files are included.
local SLOT = "${m.slot}"
local MARK = "${MARK}"
local PACKS = { "misc.vpp_xbox2", "misc2.vpp_xbox2" }

local SCRIPT = ${long(missionScript(m, from))}

local PLACES = ${long('// ' + MARK + '\n' + missionCts(m, from))}

local CITY = ${long(cityScript(m))}

local START_NAV = ${long(start.nav)}

local START_TRIGGER = ${long(start.trigger)}

local HELP = ${long(help)}

local TEXT = {
${text.map((t) => `  { ${JSON.stringify(t.key)}, ${JSON.stringify(t.text)} },`).join('\n')}
}

local function crlf(s) return (s:gsub("\\r\\n", "\\n"):gsub("\\n", "\\r\\n")) end

-- UTF-16, low byte first: how the game's string files are stored.
local function utf16(s)
  local out = {}
  for _, c in utf8.codes(s) do out[#out + 1] = string.char(c % 256, math.floor(c / 256) % 256) end
  return table.concat(out)
end

-- A string file is "KEY=words" lines and, last, how many there are, right-aligned. The game reads the count first
-- and stops there, so it has to go up with the lines.
local function add_text(file)
  local ends = file:sub(-4) == "\\r\\0\\n\\0" and #file - 4 or #file
  local at = ends
  local digits = ""
  while at > 2 do
    local lo, hi = file:byte(at - 1, at)
    if hi ~= 0 or not (lo == 32 or (lo >= 48 and lo <= 57)) then break end
    digits = string.char(lo) .. digits
    at = at - 2
  end
  local count = tonumber(digits)
  if not count then return nil end
  local lines = {}
  for _, t in ipairs(TEXT) do lines[#lines + 1] = utf16(t[1] .. "=" .. t[2] .. "\\r\\n") end
  return file:sub(1, at) .. table.concat(lines)
    .. utf16(string.format("%" .. #digits .. "d", count + #TEXT)) .. file:sub(ends + 1)
end

-- Puts \`add\` in after the first match of \`pattern\`.
local function after(s, pattern, add)
  local _, last = s:find(pattern)
  return last and s:sub(1, last) .. add .. s:sub(last + 1)
end

local function heading(name) return "\\n#" .. name .. "[ \\t]*\\r?\\n//[^\\n]*\\n" end

-- Everything is worked out first and written only when all of it worked, so a game file that isn't as expected
-- leaves the game as it was.
local writes, problems = {}, {}
local function put(pack, name, data) writes[#writes + 1] = { pack, name, data } end
local function need(ok, what) if not ok then problems[#problems + 1] = what end return ok end

local placed, city, starts, help, strings = 0, 0, 0, 0, 0
for _, pack in ipairs(PACKS) do
  local has = {}
  for _, name in ipairs(wml.packfile_files(pack)) do has[name:lower()] = name end

  local lua, cts = has[SLOT .. ".lua"], has[SLOT .. ".cts"]
  if lua and cts then
    if need(not wml.packfile_read(pack, lua):find(MARK, 1, true), "another Map Studio mission already uses " .. SLOT .. ". Change one of them to another slot in Map Studio") then
      put(pack, lua, crlf(SCRIPT))
      put(pack, cts, crlf(PLACES))
      placed = placed + 1
    end
  end

  if has["sr_city.lua"] then
    put(pack, has["sr_city.lua"], wml.packfile_read(pack, has["sr_city.lua"]) .. "\\r\\n" .. crlf(CITY))
    city = city + 1
  end

  if has["mission_start.cts"] then
    local file = after(wml.packfile_read(pack, has["mission_start.cts"]), heading("Navpoints"), "\\r\\n" .. crlf(START_NAV))
    if file and START_TRIGGER ~= "" then file = after(file, heading("Triggers"), "\\r\\n" .. crlf(START_TRIGGER)) end
    if need(file, pack .. ": mission_start.cts isn't laid out as expected") then put(pack, has["mission_start.cts"], file); starts = starts + 1 end
  end

  if has["mission_help.xtbl"] then
    local file = after(wml.packfile_read(pack, has["mission_help.xtbl"]), "<Table>[ \\t]*\\r?\\n?", HELP)
    if need(file, pack .. ": mission_help.xtbl isn't laid out as expected") then put(pack, has["mission_help.xtbl"], file); help = help + 1 end
  end

  -- One string file per language. Japanese is stored another way, so it has no words for the mission.
  for lower, name in pairs(has) do
    if lower:find("^%a%a_strings%.txt$") and lower ~= "xx_strings.txt" and lower ~= "jp_strings.txt" then
      local file = add_text(wml.packfile_read(pack, name))
      if file then put(pack, name, file); strings = strings + 1
      else need(lower ~= "us_strings.txt", pack .. ": " .. name .. " doesn't end with its line count") end
    end
  end
end
need(placed > 0 or #problems > 0, "the game files have no " .. SLOT .. " to use")
need(city > 0 and starts > 0 and help > 0 and strings > 0, "some of the game's mission files weren't found")

if #problems > 0 then
  for _, p in ipairs(problems) do wml.log("Mission not added: " .. p) end
else
  for _, w in ipairs(writes) do wml.packfile_write(w[1], w[2], w[3]) end
  wml.log("Mission added as " .. SLOT .. " (" .. #writes .. " files changed)")
end
`.replace(/\r\n/g, '\n')
}

export const modFolder = (m: Mission) => 'Mission - ' + (cleanText(m.name).replace(/[^A-Za-z0-9 _-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40).trim() || 'Untitled')

/** The mod's files by path, under its own folder. */
export function missionMod(whole: Mission, from = 0): Record<string, Uint8Array> {
  // A test goes into the mission's own folder: unpacked over the last one, it takes its place.
  const dir = modFolder(whole), m = from ? asTest(whole, from) : whole, name = cleanText(m.name) || 'Mission'
  const ini = `[mod]\nname = Mission: ${name.replace(/[^\x20-\x7e]/g, '')}\nauthor = ${cleanText(m.author).replace(/[^\x20-\x7e]/g, '') || 'SR1 Map Studio'}\nversion = 1.0\ndescription = A story mission in Stilwater, made with SR1 Map Studio. Look for its marker on the map. Private play only.\n`
  const readme = `${name}\n${'='.repeat(name.length)}\nA mission for Saints Reborn, made with SR1 Map Studio.\n${from ? `This copy is for trying it out: it begins at step ${from + 1} and pays nothing. Don't pass it on.\n` : ''}\nTo play it: put this folder in SaintsReborn/dist/mods, turn it on in the mod loader and load a game. ${m.opens === 'intro' ? 'Its marker shows on the map once the first story mission is done.' : 'Its marker shows on the map from the start.'}${m.replay ? ' After you have won it, the same spot plays it again.' : ''}\n\nGood to know\n- Keep a copy of your save before trying a mission someone made.\n- The game counts as modded while this is on: single player and private co-op only. In co-op everyone needs this mod.\n- Turn the mod off to take the mission away. Your saves should still load: the game skips missions it doesn't know.${statusSentence('missions')}\n- It uses the leftover file name "${m.slot}". Two missions that use the same one can't be on together.\n- If it doesn't show up, look for "Mission" in dist/mods/wml.log.\n`
  return Object.fromEntries(Object.entries({ 'mod.ini': ini, 'patch.lua': patchLua(m, from), 'README.txt': readme, 'mission.sr1mission.json': JSON.stringify(whole, null, 1) + '\n' })
    .map(([f, t]) => [`${dir}/${f}`, strToU8(t.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'))]))
}

export const missionZip = (m: Mission, from = 0): Promise<Blob> => new Promise((resolve, reject) => {
  zipAsync(missionMod(m, from), (err, data) => (err ? reject(err) : resolve(new Blob([data], { type: 'application/zip' }))))
})
