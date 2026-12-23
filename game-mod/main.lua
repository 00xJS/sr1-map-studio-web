-- SR1 Map Studio
--
-- The one mod for everything made with SR1 Map Studio. patch.lua puts the
-- missions in the missions folder into the game before it starts; this file
-- gives them their look and is for testing maps:
--   looks.lua     which gang's marker and title each mission has, or the
--                 marker of its own that marker.lua made for it;
--   surfaces.lua  custom textures get the surface their name asks for
--                 (footsteps and bullet impacts), not concrete;
--   reload.lua    reloads the multiplayer map you're playing, on a key or
--                 by itself when the map is installed again;
--   loadout.lua   gives players the weapons the map says they start with;
--   playtest.lua  records where you went, fell, got stuck or pressed End,
--                 in a text file for each match.
-- Settings are in mod.ini. Written for Lua 5.4 (Windows) and 5.5 (Mac).

local function setting(name, default)
  local v = wml.setting(name, default)
  if type(default) == "string" then
    v = tostring(v)
    if v == '""' then v = "" end
  end
  return v
end

if setting("missions", true) == true then
  -- Without it the missions still work, in the look of the names they have.
  local ok, err = pcall(function() require("looks").install() end)
  if not ok then wml.log("Mission looks off: " .. tostring(err)) end
end

-- The map helpers used to be a mod of their own. With that one still on,
-- everything here would happen twice, so this leaves the maps to it. It is
-- known by the name in its mod.ini, as its folder could be called anything
-- (and modlist.ini can still list a folder that was deleted).
local function old_mod_on()
  local mods = (wml.mod_folder or ""):match("^(.*)[/\\][^/\\]+[/\\]*$")
  local f = mods and io.open(mods .. "/modlist.ini", "r")
  if not f then return nil end
  local on
  for line in f:lines() do
    local id = line:match("^%s*%+%s*(.-)%s*$")
    local ini = id and io.open(mods .. "/" .. id .. "/mod.ini", "r")
    if ini then
      for l in ini:lines() do
        if l:match("^%s*name%s*=%s*SR1 Map Studio Companion%s*$") then on = id end
      end
      ini:close()
    end
  end
  f:close()
  return on
end
local old = old_mod_on()
if old then
  wml.log("SR1 Map Studio: turn off or delete the old mod \"" .. old .. "\", which this one replaces. Until then it looks after your maps.")
  return
end

local debug = setting("debug", false) == true

if setting("surface_fix", true) == true then
  require("surfaces").install(debug)
end

local RELOAD = require("reload")
RELOAD.setup({
  key = setting("reload_key", "F7"),
  auto = setting("auto_reload", true) == true,
  poll_seconds = math.max(0.25, tonumber(setting("poll_seconds", 1.0)) or 1.0),
  watch_folder = setting("watch_folder", ""),
  hud = setting("hud_messages", false) == true,
}, debug)

-- The game update (main thread, about 50 times a second): the only place
-- that calls game functions.
wml.hook(0x82209E30, function(ctx)
  ctx:call_original()
  RELOAD.update(ctx)
end)

if setting("start_weapons", true) == true then
  local ok, err = pcall(function() require("loadout").install(RELOAD, debug) end)
  if not ok then wml.log("Starting weapons off: " .. tostring(err)) end
end

if setting("playtest_log", true) == true then
  -- A missing or broken playtest.lua turns the log off, not the mod.
  local ok, err = pcall(function()
    local PLAYTEST = require("playtest")
    PLAYTEST.setup(RELOAD, debug, { keep = setting("playtest_keep", 20) })
    -- Every frame, like the Minimap Probe (reads only, so not in the update hook).
    wml.on_frame(PLAYTEST.update)
  end)
  if not ok then wml.log("Playtest log off: " .. tostring(err)) end
end

wml.log("SR1 Map Studio loaded" .. (debug and " (debug log on)" or ""))
