-- SR1 Map Studio - a mission's own marker: its colour and logo.
--
-- Used by patch.lua, before the game starts. The marker is made here, on your
-- PC, from your own game files: a gang's emblem or the turning case of the
-- save point, and the column of light round it, copied with other colours. The
-- mission brings only a colour and, if it has one, its logo. The copy takes the
-- name of a marker the finished game never shows (FREE), so nothing of the
-- game's own changes its look.
--
-- Everything is checked first: a file that isn't as expected leaves the mission
-- in the look of its gang, and wml.log says why.

local M = {}

local EFFECTS, SHEETS = "preload_lower.vpp_xbox2", "pegfiles.vpp_xbox2"
local TABLES = { "misc.vpp_xbox2", "misc2.vpp_xbox2" }
-- One for each slot, in the order of SLOTS.
local FREE = { "mission_mechanic", "mission_theft", "icon_paint" }
local EMBLEM = { tss = "mission_saints", lc = "mission_gang_carn", vk = "mission_vk", wr = "mission_rollers" }
local GANG_ICON = { tss = "map_start_mission_3ss", lc = "map_start_mission_lc", vk = "map_start_mission_vk", wr = "map_start_mission_wr" }
local SIGN = "mission_save"  -- a flat turning case with a picture on both sides
local SIGN_PICTURE = "saintsrow_box.tga"
-- The one map icon nothing uses: number 0, a question mark.
local FREE_ICON, ICON_SHEET = "map_other_replaceme", "hud_sheet_03.tga"
local ICON_SIDE = 48

-- A material's setting in a model: the hash of its name, then its kind, then four numbers.
local COLUMN, EMBLEM_COLOUR = "\xE3\xBE\xD9\xD0\x00\x24\x00\x00", "\x03\xE0\xB8\x60\x00\x20\x00\x00"
-- The case is 0.48 wide and 0.70 high; the sign is a square as big as an emblem.
local CASE_X, CASE_Y, SQUARE = 0.2421310991048813, 0.35204046964645386, 0.46

-- `data` with other bytes at some places: edits are { place (from 0), bytes }.
local function edited(data, edits)
  table.sort(edits, function(a, b) return a[1] < b[1] end)
  local out, from = {}, 0
  for _, e in ipairs(edits) do
    assert(e[1] >= from and e[1] + #e[2] <= #data, "an edit is out of place")
    out[#out + 1] = data:sub(from + 1, e[1])
    out[#out + 1] = e[2]
    from = e[1] + #e[2]
  end
  out[#out + 1] = data:sub(from + 1)
  return table.concat(out)
end

local function places_of(data, what)
  local out, at = {}, 1
  while true do
    local s = data:find(what, at, true)
    if not s then return out end
    out[#out + 1] = s - 1
    at = s + 1
  end
end

local LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
local function from_base64(s)
  local value = {}
  for i = 1, 64 do value[LETTERS:byte(i)] = i - 1 end
  local out, bits, n = {}, 0, 0
  for i = 1, #s do
    local v = value[s:byte(i)]
    if v then
      bits, n = bits << 6 | v, n + 6
      if n >= 8 then
        n = n - 8
        out[#out + 1] = string.char(bits >> n & 255)
        bits = bits & (1 << n) - 1
      end
    end
  end
  return table.concat(out)
end

-- Where a block of a texture is in the Xbox 360's memory order (in blocks). `size`: bytes in a block.
local function tiled(x, y, across, size)
  local wide = (across + 31) & ~31
  local log = size == 16 and 4 or 3
  local macro = ((x >> 5) + (y >> 5) * (wide >> 5)) << (log + 7)
  local micro = ((x & 7) + ((y & 6) << 2)) << log
  local off = macro + ((micro & ~15) << 1) + (micro & 15) + ((y & 8) << (3 + log)) + ((y & 1) << 4)
  return (((off & ~511) << 3) + ((off & 448) << 2) + (off & 63) + ((y & 16) << 7)
    + ((((y & 8) >> 2) + (x >> 3) & 3) << 6)) >> log
end

-- The textures in a .peg file: name, place, size.
local function textures(peg)
  assert(peg:sub(1, 4) == "VKEG", "not a texture file")
  local out = {}
  for i = 0, string.unpack(">I2", peg, 17) - 1 do
    local e = 0x18 + 0x48 * i
    local at, w, h, kind = string.unpack(">I4I2I2I2", peg, e + 1)
    out[#out + 1] = { entry = e, at = at, w = w, h = h, kind = kind, levels = peg:byte(e + 23),
      name = peg:sub(e + 24, e + 71):match("^[^%z]*"), size = (string.unpack(">I4", peg, e + 0x35)) }
  end
  return out
end

-- Edits that put `blocks` (reading order, `wide` by `high`) into a surface at `at`, from block ox, oy on.
local function put_blocks(edits, blocks, from, at, wide, high, ox, oy, across, size)
  for y = 0, high - 1 do
    for x = 0, wide - 1 do
      local s = from + (y * wide + x) * size
      edits[#edits + 1] = { at + tiled(x + ox, y + oy, across, size) * size, blocks:sub(s + 1, s + size) }
    end
  end
  return from + wide * high * size
end

-- The light in the colour, and with it every part of an emblem that isn't grey.
local function in_colour(effect, c, emblem)
  local edits, colour = {}, string.pack(">fff", c.r, c.g, c.b)
  for _, at in ipairs(places_of(effect, COLUMN)) do edits[#edits + 1] = { at + 8, colour } end
  assert(#edits == 1, "the column of light isn't where it was")
  if emblem then
    for _, at in ipairs(places_of(effect, EMBLEM_COLOUR)) do
      local r, g, b = string.unpack(">fff", effect, at + 9)
      if math.max(r, g, b) - math.min(r, g, b) > 0.1 then edits[#edits + 1] = { at + 8, colour } end
    end
    assert(#edits > 1, "the emblem's colour isn't where it was")
  end
  return edits
end

local function emblem(read, look, c)
  local name = EMBLEM[look]
  local effect = read(EFFECTS, name .. ".effect_xbox2")
  return edited(effect, in_colour(effect, c, true)), read(EFFECTS, name .. ".peg_xbox2")
end

local function sign(read, number, c, blocks)
  local effect, peg = read(EFFECTS, SIGN .. ".effect_xbox2"), read(EFFECTS, SIGN .. ".peg_xbox2")
  local edits = in_colour(effect, c, false)
  -- Its picture under another name of the same length, or the save points would show it too.
  local picture = ("mapstudio_m%02d.tga"):format(number)
  assert(#picture == #SIGN_PICTURE)
  local named = places_of(effect, SIGN_PICTURE .. "\0")
  assert(#named == 1, "the sign's picture has another name")
  edits[#edits + 1] = { named[1], picture }
  -- The case made square: its corners, and how far it reaches.
  local corners = 0
  for _, sx in ipairs({ 1, -1 }) do
    for _, sy in ipairs({ 1, -1 }) do
      local new = string.pack(">ff", sx * SQUARE, sy * SQUARE)
      for _, at in ipairs(places_of(effect, string.pack(">ff", sx * CASE_X, sy * CASE_Y))) do
        edits[#edits + 1] = { at, new }
        corners = corners + 1
      end
    end
  end
  assert(corners >= 24, "the sign has another shape")
  local mesh = assert(effect:find("\x42\x4B\xD0\x0D", 1, true), "the sign has no model") - 1
  edits[#edits + 1] = { mesh + 0x20, string.pack(">f", SQUARE * 1.5) }

  local t = textures(peg)
  assert(#t == 1 and t[1].name == SIGN_PICTURE and t[1].w == 128 and t[1].h == 128 and t[1].kind == 400
    and t[1].levels == 6 and t[1].size == 32768 and #blocks == 10920, "the sign's picture isn't as expected")
  local at = t[1].at
  local put = { { t[1].entry + 23, picture } }
  -- The picture and its smaller copies: three surfaces of 8 KB, then the three smallest in one.
  local from = 0
  for _, l in ipairs({ { 0, 32, 0 }, { 8192, 16, 0 }, { 16384, 8, 0 }, { 24576, 4, 4 }, { 24576, 2, 2 }, { 24576, 1, 1 } }) do
    from = put_blocks(put, blocks, from, at + l[1], l[2], l[2], l[3], 0, 32, 8)
  end
  return edited(effect, edits), edited(peg, put)
end

-- The icon put over the unused one on the map's sheet.
local function icon_sheet(read, blocks)
  local x, y, w, h = read(TABLES[1], "bitmap_sheets.xtbl"):match("<Name>" .. FREE_ICON
    .. "</Name>%s*<StartX>(%d+)</StartX>%s*<StartY>(%d+)</StartY>%s*<ImageWidth>(%d+)</ImageWidth>%s*<ImageHeight>(%d+)</ImageHeight>")
  x, y = tonumber(x), tonumber(y)
  assert(x and tonumber(w) == ICON_SIDE and tonumber(h) == ICON_SIDE and x % 4 == 0 and y % 4 == 0, "the free map icon isn't as expected")
  local peg, name = read(SHEETS, "interface-backend.peg_xbox2")
  for _, t in ipairs(textures(peg)) do
    if t.name == ICON_SHEET then
      local n = ICON_SIDE // 4
      assert(t.kind == 401 and x + ICON_SIDE <= t.w and y + ICON_SIDE <= t.h and #blocks == n * n * 16, "the map's sheet isn't as expected")
      local put = {}
      put_blocks(put, blocks, 0, t.at, n, n, x // 4, y // 4, t.w // 4, 16)
      return edited(peg, put), name
    end
  end
  error("the map's sheet isn't there")
end

-- The third free name is known to the game as something small to show nearby: give it the reach of a start marker.
local function reach(text, name)
  local s, e = text:find("<Name>" .. name .. "</Name>.-</Effect>")
  assert(s, name .. " isn't in the game's list of effects")
  local entry = text:sub(s, e):gsub("<Fade_Distance>[^<]*<", "<Fade_Distance>100<"):gsub("<Radius>[^<]*<", "<Radius>5<")
    :gsub("%s*<Level_Instance>[^<]*</Level_Instance>", "")
  return text:sub(1, s - 1) .. entry .. text:sub(e + 1)
end

--[[ Makes the markers. `missions`: { number (of its slot), slot, look, marker } for each mission with one. Returns what
each slot has now: { effect, icon (or nil), swaps = { { old, new }, ... } for the names in its script }, and says in
`log` which one couldn't be made. Only one mission's icon fits on the map: the first one's. ]]
function M.make(missions, log)
  local made, icon_taken = {}, false
  -- Every file by its name in small letters; `read` gives its contents and its real name.
  local names = {}
  local function read(pack, name)
    if not names[pack] then
      names[pack] = {}
      for _, n in ipairs(wml.packfile_files(pack)) do names[pack][n:lower()] = n end
    end
    local real = names[pack][name:lower()]
    local data = real and wml.packfile_read(pack, real)
    assert(data, name .. " isn't in " .. pack)
    return data, real
  end
  for _, m in ipairs(missions) do
    local own, free = m.marker, FREE[m.number]
    local ok, err = pcall(function()
      local writes = {}
      local function put(pack, name, data) writes[#writes + 1] = { pack, select(2, read(pack, name)), data } end
      local effect, peg
      if own.sign then effect, peg = sign(read, m.number, own, from_base64(own.sign)) else effect, peg = emblem(read, m.look, own) end
      put(EFFECTS, free .. ".effect_xbox2", effect)
      put(EFFECTS, free .. ".peg_xbox2", peg)
      if free:find("^icon") then
        for _, pack in ipairs(TABLES) do put(pack, "effects.xtbl", reach(read(pack, "effects.xtbl"), free)) end
      end
      for _, w in ipairs(writes) do wml.packfile_write(w[1], w[2], w[3]) end
      made[m.slot] = { effect = free, swaps = { { EMBLEM[m.look], free } } }
    end)
    if not ok then log("Mission " .. m.slot .. " has its gang's marker, not its own: " .. tostring(err)) end
    if made[m.slot] and not icon_taken then
      ok, err = pcall(function()
        local sheet, name = icon_sheet(read, from_base64(own.icon))
        wml.packfile_write(SHEETS, name, sheet)
      end)
      if ok then
        icon_taken = true
        made[m.slot].icon = FREE_ICON
        table.insert(made[m.slot].swaps, { GANG_ICON[m.look], FREE_ICON })
      else
        log("Mission " .. m.slot .. " has its gang's icon on the map, not its own: " .. tostring(err))
      end
    end
  end
  return made
end

return M
