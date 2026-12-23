-- Runs game-mod/loadout.lua and reload.lua against a stand-in for the game's spawn weapons, for
-- tests/startWeapons.test.ts (in fengari). In: LOADOUT_SRC, RELOAD_SRC, NOTE (the map's MAP_STUDIO_EXPORT.txt, or
-- nil), XTBL (its level list), MAP (the level being played), MODE (6: the lobby), MP and SERVER (0 or 1), SPAWNS, RELOADED (the map is
-- reloaded after them; GAVE is then what that gave).
-- Out: GAVE, what the player was given at each spawn; LEFT, free entries at the end; LOG.

local U8, U16, U32 = {}, {}, {}
local LIST, NODES = 0x8282FE68, 0x50000000
local ITEMS = { beretta = 0x1000, ak47 = 0x1100, ["desert eagle"] = 0x1200, rpg_launcher = 0x1300, baseball_bat = 0x1400 }
local names = {}
for n, a in pairs(ITEMS) do names[a] = n end

local logs, hooks = {}, {}
wml = { mod_folder = "/dist/mods/SR1MapStudio" }
function wml.read_u8(a) return U8[a] or 0 end
function wml.read_u16(a) return U16[a] or 0 end
function wml.read_u32(a) return U32[a] or 0 end
function wml.write_u8(a, v) U8[a] = v end
function wml.write_u16(a, v) U16[a] = v end
function wml.write_u32(a, v) U32[a] = v end
function wml.log(s) logs[#logs + 1] = s end
function wml.hook(a, f) hooks[a] = f end
local function put(a, s) for i = 1, #s do U8[a + i - 1] = s:byte(i) end U8[a + #s] = 0 end
local function text(a) local t = {} while U8[a] ~= 0 do t[#t + 1] = string.char(U8[a]); a = a + 1 end return table.concat(t) end
put(0x830784F0 + 192, MAP)
U8[0x8370E9F6], U8[0x8370E9DF] = MP, SERVER
U32[0x827D578C] = MODE

io.open = function(path)
  local data = path:match("MAP_STUDIO_EXPORT%.txt$") and NOTE or path:match("multiplayer_levels_extra%.xtbl$") and XTBL or nil
  if not data then return nil end
  return { read = function() return data end, close = function() end, seek = function() return #data end }
end

-- The game: 16 entries, filled from its own table when the mode starts.
local used, free = {}, {}
for i = 15, 0, -1 do free[#free + 1] = NODES + i * 16 end
local game = {}
game[0x823DD3A0] = function(list) assert(list == LIST); for i = #used, 1, -1 do free[#free + 1] = table.remove(used) end return 0 end
game[0x823DD298] = function(list)
  assert(list == LIST)
  local n = table.remove(free)
  if n then used[#used + 1] = n end
  return n or 0
end
game[0x823F7840] = function(name) return ITEMS[text(name)] or 0 end
local function default(name, ammo, equip) local n = game[0x823DD298](LIST); U32[n], U16[n + 4], U8[n + 6] = ITEMS[name], ammo, equip end
default("baseball_bat", 0, 0)
default("beretta", 80, 1)

local out = {}
local regs, stack = nil, 0x70010000
local ctx = { r = function(_, i) return regs[i] end, set_r = function(_, i, v) regs[i] = v end, f = function() return 0 end, set_f = function() end }
function ctx.call(_, fn) regs[3] = assert(game[fn])(regs[3]); for i = 4, 10 do regs[i] = 0xBAD end end
function ctx.call_original()
  assert(regs[3] == 0x1234 and regs[1] == stack, "the player or the stack was lost")
  local t = {}
  for _, n in ipairs(used) do t[#t + 1] = names[U32[n]] .. " " .. U16[n + 4] .. (U8[n + 6] ~= 0 and "*" or "") end
  out[#out + 1] = table.concat(t, ", ")
end

local R = assert(load(RELOAD_SRC, "=reload.lua"))()
R.setup({ key = "", auto = false, watch_folder = "/dist/maps/Arena" }, false)
assert(load(LOADOUT_SRC, "=loadout.lua"))().install(R, false)
for i = 1, SPAWNS do
  regs = { [1] = 0x70010000 }
  for r = 3, 10 do regs[r] = r == 3 and 0x1234 or 0 end
  hooks[0x823D97E8](ctx)
end
if RELOADED then
  -- A reload leaves the match with its list emptied and nobody given anything.
  game[0x823DD3A0](LIST)
  out = {}
  U32[0x8309ABEC] = 0x1234
  game[0x823D97E8] = function() stack = 0x70010000 - 0x6000 ctx.call_original() return 0 end
  regs = { [1] = 0x70010000 }
  for r = 3, 10 do regs[r] = 0 end
  R.after_load(ctx)
end
GAVE, LEFT, LOG = table.concat(out, "\n"), tostring(#free), table.concat(logs, "\n")
