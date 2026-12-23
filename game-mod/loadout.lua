-- SR1 Map Studio - the weapons a map's players spawn with.
--
-- The game keeps one list of spawn weapons for the match (0x8282FE68), filled
-- from its table of modes when the mode starts. On the host, 0x823D97E8 gives
-- a player who (re)spawns the weapons in it, and tells the other games. This
-- hooks that: on a map whose MAP_STUDIO_EXPORT.txt has a "Starting weapons"
-- line, it puts those in the list first. Every mode fills the list again when
-- it starts, so the next match on another map has the game's own back.
--
-- A reload (reload.lua) leaves the match's mode, so nothing is given after it: then
-- this asks for the map's weapons itself.
--
-- Weapons the host turns on in the lobby are given instead of the list by the
-- same function, so they win. Only the host needs this.

local M = {}

local GIVE      = 0x823D97E8  -- (player): takes everything away, then gives the spawn weapons
local CLEAR     = 0x823DD3A0  -- (list): empties the list
local ADD       = 0x823DD298  -- (list): a new entry, or 0 when all 16 are used
local LIST      = 0x8282FE68
local FIND_ITEM = 0x823F7840  -- (name): the weapon's inventory item, or 0
local ITEM, AMMO, EQUIP = 0, 4, 6  -- in an entry: u32, u16, u8
local MULTIPLAYER, SERVER = 0x8370E9F6, 0x8370E9DF  -- bytes: in a session, and hosting it

local MODE, LOBBY = 0x827D578C, 6  -- the mode being played, and the lobby's
local PLAYER    = 0x8309ABEC  -- pointer to the local player

local MOST = 16

-- "ak47 150, desert eagle 40" -> { { name = "ak47", ammo = 150 }, ... }
function M.parse(note)
  local line = ("\n" .. note):match("\nStarting weapons: *([^\r\n]+)")
  local list = {}
  for part in (line or ""):gmatch("[^,]+") do
    local name, ammo = part:match("^%s*([%w_][%w_ ]-) +(%d+)%s*$")
    if name and #name < 64 and #list < MOST then
      list[#list + 1] = { name = name, ammo = math.min(tonumber(ammo), 65535) }
    end
  end
  return list
end

-- The map's weapons, or nil when it has none.
local function wanted(reload)
  -- The lobby after a match still has that match's map as its level.
  if wml.read_u32(MODE) == LOBBY then return nil end
  local map = reload.map()
  if map == "" or reload.is_lobby(map) then return nil end
  local dir = reload.folder(map)
  local note = dir and reload.read_file(reload.join(dir, "MAP_STUDIO_EXPORT.txt"))
  local list = note and M.parse(note) or {}
  if #list > 0 then return list, map end
end

function M.install(reload, debug)
  local said = {}
  local function once(text)
    if not said[text] then said[text] = true; wml.log(text) end
  end

  -- True when the list is the map's.
  local function fill(ctx)
    if wml.read_u8(MULTIPLAYER) ~= 1 or wml.read_u8(SERVER) ~= 1 then return end
    local list, map = wanted(reload)
    if not list then return end
    -- Find them all first: with none the game knows, its own list stays.
    local found, names = {}, {}
    for _, w in ipairs(list) do
      local buf = ctx:r(1) - 0x1000  -- the gap reload.call leaves below r1
      for i = 1, #w.name do wml.write_u8(buf + i - 1, w.name:byte(i)) end
      wml.write_u8(buf + #w.name, 0)
      local item = reload.call(ctx, FIND_ITEM, { buf })
      if item ~= 0 then
        found[#found + 1] = { item = item, ammo = w.ammo }
        names[#names + 1] = w.name
      else
        once("Starting weapons: the game has no weapon called " .. w.name)
      end
    end
    if #found == 0 then return end
    reload.call(ctx, CLEAR, { LIST })
    for i, w in ipairs(found) do
      local entry = reload.call(ctx, ADD, { LIST })
      if entry == 0 then break end
      wml.write_u32(entry + ITEM, w.item)
      wml.write_u16(entry + AMMO, w.ammo)
      -- The game takes the last one marked, so only the first is.
      wml.write_u8(entry + EQUIP, i == 1 and 1 or 0)
    end
    once("Starting weapons on " .. map .. ": " .. table.concat(names, ", "))
    return true
  end

  wml.hook(GIVE, function(ctx)
    -- Whatever goes wrong here, the player still gets the game's weapons.
    local ok, err = pcall(fill, ctx)
    if not ok then once("Starting weapons: " .. tostring(err)) end
    ctx:call_original()
  end)
  function reload.after_load(ctx)
    local ok, err = pcall(function()
      local player = wml.read_u32(PLAYER)
      if player ~= 0 and fill(ctx) then reload.call(ctx, GIVE, { player }) end
    end)
    if not ok then once("Starting weapons: " .. tostring(err)) end
  end
  if debug then wml.log("starting weapons: hooked the spawn weapons") end
end

return M
