-- SR1 Map Studio - which gang's look a mission has.
--
-- The game goes by the start of a mission's name (tss, lc, vk, wr) for its map icon, the emblem in its column of light,
-- "Press ... to start ... mission" and the title when it ends. Ours have the names of leftover missions, so that alone
-- would leave no choice. This answers for them with the look chosen in Map Studio (`look` in missions/<slot>.lua).

local L = {}

local GANG_OF_NAME = 0x82215AE8  -- (mission name) -> a gang as below, or -1
local GANGS = { tss = 0, lc = 1, vk = 2, wr = 3 }
local SLOTS = { "lc07_scene02b", "lc07_scene02a", "vk09_scene03" }  -- src/lib/mission/model.ts has the same list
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

function L.install()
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
