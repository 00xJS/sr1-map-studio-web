-- SR1 Map Studio - missions.
--
-- Puts the missions in this mod's missions folder into the game: one file for
-- each of the leftover missions the game has room for (SLOTS), written by SR1
-- Map Studio's Missions page. With no mission there, or with missions = false
-- in mod.ini, it changes nothing.
--
-- Runs before the game starts, in the mod loader. It changes the loader's own
-- copy of the game's packfiles, never the installed ones, and holds no game
-- files.

local SLOTS = { "lc07_scene02b", "lc07_scene02a", "vk09_scene03" }  -- src/lib/mission/model.ts has the same list
local MARK = "Made with SR1 Map Studio."
local PACKS = { "misc.vpp_xbox2", "misc2.vpp_xbox2" }

local function crlf(s) return (s:gsub("\r\n", "\n"):gsub("\n", "\r\n")) end

-- UTF-16, low byte first: how the game's string files are stored.
local function utf16(s)
  local out = {}
  for _, c in utf8.codes(s) do out[#out + 1] = string.char(c % 256, math.floor(c / 256) % 256) end
  return table.concat(out)
end

-- A string file is "KEY=words" lines and, last, how many there are, right-aligned. The game reads the count first
-- and stops there, so it has to go up with the lines.
local function add_text(file, text)
  local ends = file:sub(-4) == "\r\0\n\0" and #file - 4 or #file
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
  for _, t in ipairs(text) do lines[#lines + 1] = utf16(t[1] .. "=" .. t[2] .. "\r\n") end
  return file:sub(1, at) .. table.concat(lines)
    .. utf16(string.format("%" .. #digits .. "d", count + #text)) .. file:sub(ends + 1)
end

-- Puts `add` in after the first match of `pattern`.
local function after(s, pattern, add)
  local _, last = s:find(pattern)
  return last and s:sub(1, last) .. add .. s:sub(last + 1)
end

local function heading(name) return "\n#" .. name .. "[ \t]*\r?\n//[^\n]*\n" end

-- The game splits the city into pieces it loads as the player gets near. A marker or trigger only comes on when its
-- place names a piece that is loaded: without one there is no glow, no "press to start" and no step that's reached.
-- So each of a mission's places gets the piece of the nearest place the game's own files name one for. Only pieces of
-- the street count: the ones for indoors aren't loaded outside.
local known
local function city_places()
  if known then return known end
  known = {}
  for _, name in ipairs(wml.packfile_files(PACKS[1])) do
    if name:lower():find("%.cts$") then
      for x, y, z, piece in wml.packfile_read(PACKS[1], name):gmatch(
        '%$Pos:%s*<([-%d.]+)[ ,]+([-%d.]+)[ ,]+([-%d.]+)>%s*%$Orient:[^\n]*\n%+Chunk:%s*"(sr_chunk%d+b?)"') do
        known[#known + 1] = { tonumber(x), tonumber(y), tonumber(z), piece }
      end
    end
  end
  return known
end

local function with_pieces(text)
  return (text:gsub("(%$Pos:%s*<([-%d.]+) ([-%d.]+) ([-%d.]+)>\n%$Orient:[^\n]*\n)(%+?)", function(place, x, y, z, more)
    if more ~= "" then return nil end
    x, y, z = tonumber(x), tonumber(y), tonumber(z)
    local best, piece = math.huge, nil
    for _, k in ipairs(city_places()) do
      local d = (k[1] - x) ^ 2 + (k[2] - y) ^ 2 + (k[3] - z) ^ 2
      if d < best then best, piece = d, k[4] end
    end
    return piece and place .. '+Chunk:\t\t"' .. piece .. '"\n'
  end))
end

local refused = 0
local function refuse(slot, why)
  refused = refused + 1
  wml.log("Mission not added (" .. slot .. "): " .. why)
end

-- What each mission's marker became, for looks.lua to go by when the game runs: "<slot> <effect> <icon or ->". A .log
-- file, since the loader runs this script again whenever any other file here changes.
local MARKERS = wml.mod_folder .. "/missions/markers.log"
local function note_markers(made)
  local lines = {}
  for slot, m in pairs(made) do lines[#lines + 1] = slot .. " " .. m.effect .. " " .. (m.icon or "-") end
  table.sort(lines)
  if #lines == 0 then
    -- Nothing to say, and nothing to take back.
    local f = io.open(MARKERS, "r")
    if not f then return end
    f:close()
  end
  local f = assert(io.open(MARKERS, "w"))
  f:write(table.concat(lines, "\n"), "\n")
  f:close()
end

-- The markers in a colour of their own. A mission whose marker can't be made keeps its gang's.
local function own_markers(missions)
  local with = {}
  for i, slot in ipairs(SLOTS) do
    local m = missions[slot]
    local o = m and m.marker
    if type(o) == "table" and tonumber(o.r) and tonumber(o.g) and tonumber(o.b) and type(o.icon) == "string"
      and (o.sign == nil or type(o.sign) == "string") then
      with[#with + 1] = { number = i, slot = slot, look = m.look, marker = o }
    end
  end
  local made = {}
  local ok, err = pcall(function()
    if #with > 0 then made = assert(loadfile(wml.mod_folder .. "/marker.lua"))().make(with, wml.log) end
    note_markers(made)
  end)
  if not ok then
    wml.log("Missions have their gangs' markers: " .. tostring(err))
    return
  end
  for slot, new in pairs(made) do
    for _, s in ipairs(new.swaps) do
      local city, from, to = missions[slot].city, '"' .. s[1] .. '"', '"' .. s[2] .. '"'
      missions[slot].city = city:gsub(from:gsub("%p", "%%%0"), to)
    end
  end
end

-- The mission in missions/<slot>.lua, or nil. The file is only data: it runs with nothing to call.
local function read_mission(slot)
  local chunk, err = loadfile(wml.mod_folder .. "/missions/" .. slot .. ".lua", "t", {})
  if not chunk then
    if not tostring(err):find("cannot open", 1, true) then refuse(slot, tostring(err)) end
    return nil
  end
  local ok, m = pcall(chunk)
  local whole = ok and type(m) == "table" and type(m.text) == "table"
  for _, k in ipairs({ "name", "script", "places", "city", "start_nav", "start_trigger", "help" }) do
    whole = whole and type(m[k]) == "string"
  end
  if whole then return m end
  refuse(slot, "missions/" .. slot .. ".lua isn't a mission from SR1 Map Studio")
  return nil
end

-- Everything is worked out first and written only when all of it worked, so a game file that isn't as expected
-- leaves the game as it was.
local function add(slot, m)
  local writes, problems = {}, {}
  local function put(pack, name, data) writes[#writes + 1] = { pack, name, data } end
  local function need(ok, what) if not ok then problems[#problems + 1] = what end return ok end

  need(#city_places() > 0, "the game files name no pieces of the city")
  local places, start_nav = with_pieces(m.places), with_pieces(m.start_nav)

  local placed, city, starts, help, strings = 0, 0, 0, 0, 0
  for _, pack in ipairs(PACKS) do
    local has = {}
    for _, name in ipairs(wml.packfile_files(pack)) do has[name:lower()] = name end

    local lua, cts = has[slot .. ".lua"], has[slot .. ".cts"]
    if lua and cts then
      if need(not wml.packfile_read(pack, lua):find(MARK, 1, true), "another Map Studio mod already uses it") then
        put(pack, lua, crlf(m.script))
        put(pack, cts, crlf(places))
        placed = placed + 1
      end
    end

    if has["sr_city.lua"] then
      put(pack, has["sr_city.lua"], wml.packfile_read(pack, has["sr_city.lua"]) .. "\r\n" .. crlf(m.city))
      city = city + 1
    end

    if has["mission_start.cts"] then
      local file = after(wml.packfile_read(pack, has["mission_start.cts"]), heading("Navpoints"), "\r\n" .. crlf(start_nav))
      if file and m.start_trigger ~= "" then file = after(file, heading("Triggers"), "\r\n" .. crlf(m.start_trigger)) end
      if need(file, pack .. ": mission_start.cts isn't laid out as expected") then put(pack, has["mission_start.cts"], file); starts = starts + 1 end
    end

    if has["mission_help.xtbl"] then
      local file = after(wml.packfile_read(pack, has["mission_help.xtbl"]), "<Table>[ \t]*\r?\n?", m.help)
      if need(file, pack .. ": mission_help.xtbl isn't laid out as expected") then put(pack, has["mission_help.xtbl"], file); help = help + 1 end
    end

    -- One string file per language. Japanese is stored another way, so it has no words for the mission.
    for lower, name in pairs(has) do
      if lower:find("^%a%a_strings%.txt$") and lower ~= "xx_strings.txt" and lower ~= "jp_strings.txt" then
        local file = add_text(wml.packfile_read(pack, name), m.text)
        if file then put(pack, name, file); strings = strings + 1
        else need(lower ~= "us_strings.txt", pack .. ": " .. name .. " doesn't end with its line count") end
      end
    end
  end
  need(placed > 0 or #problems > 0, "the game files have no " .. slot .. " to use")
  need(city > 0 and starts > 0 and help > 0 and strings > 0, "some of the game's mission files weren't found")

  if #problems > 0 then
    refuse(slot, table.concat(problems, "; "))
  else
    for _, w in ipairs(writes) do wml.packfile_write(w[1], w[2], w[3]) end
    wml.log("Mission added as " .. slot .. ": " .. m.name .. " (" .. #writes .. " files changed)")
  end
end

if wml.setting("missions", true) ~= true then return end

local missions = {}
for _, slot in ipairs(SLOTS) do missions[slot] = read_mission(slot) end
own_markers(missions)

for _, slot in ipairs(SLOTS) do
  local m = missions[slot]
  if m then
    -- One mission that goes wrong doesn't keep the others out.
    local ok, err = pcall(add, slot, m)
    if not ok then refuse(slot, tostring(err)) end
  end
end

-- The loader skips every patch.lua when nothing changed since the last start, and empties its log each time. Ending
-- in an error makes it run them again, so the reason a mission is missing is in the log until it's put right. What
-- was written stays.
if refused > 0 then error(refused .. (refused == 1 and " mission wasn't" or " missions weren't") .. " added, see above", 0) end
