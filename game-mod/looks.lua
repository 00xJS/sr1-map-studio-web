-- SR1 Map Studio - which gang's look a mission has.
--
-- The game goes by the start of a mission's name (tss, lc, vk, wr) for its map icon, the emblem in its column of light,
-- "Press ... to start ... mission" and the title when it ends. Ours have the names of leftover missions, so that alone
-- would leave no choice. This answers for them with the look chosen in Map Studio (`look` in missions/<slot>.lua),
-- and hands a mission with a marker of its own the one patch.lua made for it (missions/markers.log).

local L = {}

local GANG_OF_NAME = 0x82215AE8  -- (mission name) -> a gang as below, or -1
local GANGS = { tss = 0, lc = 1, vk = 2, wr = 3 }
local SLOTS = { "lc07_scene02b", "lc07_scene02a", "vk09_scene03" }  -- src/lib/mission/model.ts has the same list
local MARKER = 0x82213E28        -- (mission, place, kind, map icon number, effect number, ...) -> puts the marker there
local EFFECT_OF_NAME = 0x8217ABE8  -- (effect name) -> its number, or -1
local FREE_ICON = 0  -- the number of map_other_replaceme in the game's list of map icons
local LONGEST = 31  -- letters in a mission's name

local function name_at(addr)
  local t = {}
  for i = 0, LONGEST - 1 do
    local b = wml.read_u8(addr + i)
    if b == 0 then break end
    t[#t + 1] = string.char(b)
  end
  return table.concat(t):lower()
end

-- Calls a function of the game with one text, and puts everything back as it was.
local function call_with_text(ctx, fn, text)
  local saved = {}
  for i = 1, 10 do if i ~= 2 then saved[i] = ctx:r(i) end end
  local below = saved[1] - 0x6000
  for i = 1, #text do wml.write_u8(below + 0x400 + i - 1, text:byte(i)) end
  wml.write_u8(below + 0x400 + #text, 0)
  ctx:set_r(1, below)
  ctx:set_r(3, below + 0x400)
  ctx:call(fn)
  local out = ctx:r(3) & 0xFFFFFFFF
  for i, v in pairs(saved) do ctx:set_r(i, v) end
  return out
end

-- Missions with a marker of their own: slot -> { effect, icon }.
local function own_markers()
  local out, f = {}, io.open(wml.mod_folder .. "/missions/markers.log", "r")
  if not f then return out end
  for line in f:lines() do
    local slot, effect, icon = line:match("^(%S+) (%S+) (%S+)")
    if slot then out[slot] = { effect = effect, icon = icon ~= "-" } end
  end
  f:close()
  return out
end

local function install_markers()
  local own = own_markers()
  if not next(own) then return end
  wml.hook(MARKER, function(ctx)
    -- A mission's name is the first thing in it after its number.
    local m = own[name_at(ctx:r(3) + 4)]
    if m then
      local effect = call_with_text(ctx, EFFECT_OF_NAME, m.effect)
      if effect ~= 0xFFFFFFFF then
        ctx:set_r(7, effect)
        if m.icon then ctx:set_r(6, FREE_ICON) end
      end
    end
    ctx:call_original()
  end)
end

function L.install()
  -- Without them the missions have their gangs' markers.
  local ok, err = pcall(install_markers)
  if not ok then wml.log("Missions' own markers off: " .. tostring(err)) end
  local looks = {}
  for _, slot in ipairs(SLOTS) do
    -- Only data, as in patch.lua, which says what's wrong with a bad one.
    local chunk = loadfile(wml.mod_folder .. "/missions/" .. slot .. ".lua", "t", {})
    local ok, m = pcall(chunk or error)
    local look = ok and type(m) == "table" and GANGS[m.look]
    if look and look ~= GANGS[slot:match("^%a%a")] then looks[slot] = look end
  end
  if not next(looks) then return end
  wml.hook(GANG_OF_NAME, function(ctx)
    local look = looks[name_at(ctx:r(3))]
    if look then ctx:set_r(3, look) else ctx:call_original() end
  end)
end

return L
