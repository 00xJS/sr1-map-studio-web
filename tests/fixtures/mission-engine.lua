-- A stand-in for the parts of the game a generated mission talks to (tests/mission.test.ts), written from the
-- research notes, not copied from the game: script threads, groups that take a moment to appear, triggers, deaths,
-- timers, and the guard that stops a script reading a global nobody set. It is stricter than the game: using a
-- group, trigger or person the places file doesn't have is an error.
W = { player = { x = 0, z = 0 }, log = {}, missions = {}, active = nil, result = nil, markers = {}, route = nil, clock = nil, time = 0, fade = 0, objective = "", city = {} }
local threads, dt = {}, 0.05
local function say(s) W.log[#W.log + 1] = s end
local function known(t, n, what) if not W.places[t][n] then error(what .. " '" .. tostring(n) .. "' isn't in the places file", 3) end return W.places[t][n] end
local function thread(name, ...)
  local f = rawget(_G, name)
  if type(f) ~= "function" then error("no function '" .. tostring(name) .. "'", 2) end
  local args = { ... }
  local t = { co = coroutine.create(function() f(table.unpack(args)) end), name = name, mission = W.active }
  threads[#threads + 1] = t
  return t
end
W.thread = thread
function thread_yield() coroutine.yield() end
function thread_new(name) return thread(name) end
function delay(s) local t = 0 repeat thread_yield() t = t + dt until t >= s end

function mission_add(name, unlock, cleanup, nav, start, icon, cash, respect, need, success)
  if not (W.city.navs[nav]) then error("start '" .. nav .. "' isn't in the city's places") end
  local p = name:sub(1, 3):lower()
  if not (p == "tss" or p:sub(1, 2) == "lc" or p:sub(1, 2) == "vk" or p:sub(1, 2) == "wr") then error("a mission called " .. name .. " never ends in the game") end
  W.missions[name] = { unlock = unlock, cleanup = cleanup, start = start, success = success, cash = cash, respect = respect, unlocked = false, complete = false }
end
function mission_unlock(n) W.missions[n].unlocked = true end
function is_mission_complete(n) return W.missions[n] ~= nil and W.missions[n].complete end
function is_mission_active(n) if n == "" then return W.active ~= nil end return W.active == n end
function mission_start(n) if W.missions[n].unlocked and not W.active then W.begin(n) end end
local function finish(n, how, tag)
  if W.active ~= n then return end
  say(how .. " " .. (tag or ""))
  W.result = how; W.reason = tag
  local m = W.missions[n]
  if how == "won" then m.complete = true thread(m.success) end
  -- As the game: the mission's threads, and any whose name begins with the mission's.
  for _, t in ipairs(threads) do if t.mission == n or t.name:sub(1, #n) == n then t.dead = true end end
  W.active = nil
  thread(m.cleanup)
end
function mission_end_success(n) finish(n, "won") end
function mission_end_failure(n, tag) if tag and not W.help[tag] then error("no text for " .. tag) end finish(n, "failed", tag) end
function mission_help_table(tag) if not W.help[tag] then error("no text for " .. tag) end say("text " .. W.help[tag]) end
function objective_text(tag, n) if not W.help[tag] then error("no text for " .. tag) end W.objective = W.help[tag]:gsub("%%s", tostring(n)) end
function objective_text_clear() W.objective = "" end

function is_player_in_vehicle() return false end
W.guns, W.hand = {}, nil
function inv_item_add(n, rounds) W.guns[n] = (W.guns[n] or 0) + rounds end
function inv_item_equip(n) if not W.guns[n] then error("no " .. n .. " to hold") end W.hand = n end

function fade_get_percent() return W.fade end
function fade_in() W.fade = 0 end
function teleport(who, nav) local p = W.city.navs[nav] or known("navs", nav, "place") W.player.x, W.player.z = p.x, p.z end
function notoriety_set_max(t, n) W.police_max = n end
function notoriety_reset() W.police_max = nil W.police = 0 end
W.police = 0
-- The street: whether the game brings in gang members, cops, street scenes and passers-by, and how often it was emptied.
W.street, W.emptied = { gangs = true, cops = true, scenes = true, people = true }, 0
function ambient_gang_spawn_disable() W.street.gangs = false end
function ambient_gang_spawn_enable() W.street.gangs = true end
function ambient_cop_spawn_disable() W.street.cops = false end
function ambient_cop_spawn_enable() W.street.cops = true end
function special_spawns_enable(v) W.street.scenes = v end
function spawning_peds(v) W.street.people = v if not v then W.emptied = W.emptied + 1 end end
function notoriety_set(t, n) W.police = math.min(n, W.police_max or 5) end
function notoriety_get(t) return math.floor(W.police) end

-- People who follow the player: three at most, like the game, and calls when one is sent away.
W.party, W.dismissed, W.attacks, W.idle, W.recruits, W.bar = {}, {}, {}, {}, true, nil
function party_add(n)
  known("people", n, "person")
  if W.up[n] ~= "alive" then error(n .. " can't follow: not there") end
  if #W.party >= 3 then error("no room for " .. n) end
  W.party[#W.party + 1] = n
end
function party_dismiss(n)
  for i = #W.party, 1, -1 do if W.party[i] == n then table.remove(W.party, i) W.put(n) local f = W.dismissed[n] if f then thread(f, n) end end end
end
function party_dismiss_all() for i = #W.party, 1, -1 do party_dismiss(W.party[i]) end end
function party_set_recruitable(v) W.recruits = v end
function on_dismiss(f, n) known("people", n, "person") W.dismissed[n] = f ~= "" and f or nil end
function set_ignore_ai_flag(n, v) known("people", n, "person") W.idle[n] = v end
function attack_safe(n, target) known("people", n, "person") if not is_dead(n) then W.attacks[n] = target end end
function damage_indicator_on(n, min, tag) known("people", n, "person") if not W.help[tag] then error("no text for " .. tag) end W.bar = n end
function damage_indicator_off() W.bar = nil end

W.up, W.deaths, W.wrecks, W.pickups = {}, {}, {}, {}
function group_create(g, block)
  known("groups", g, "group")
  local at = W.time + 1
  W.groups = W.groups or {}
  W.groups[g] = at
  if block then while W.time < at do thread_yield() end end
  W.show(g)
end
function W.show(g)
  if W.groups[g] == "up" then return end
  W.groups[g] = "up"
  for n, p in pairs(W.places.people) do if p.group == g then W.up[n] = "alive" end end
  for n, v in pairs(W.places.vehicles) do if v.group == g then W.up[n] = "alive" end end
  for n, v in pairs(W.places.items) do if v.group == g then W.up[n] = "alive" end end
end
function group_destroy(g) known("groups", g, "group") end
release_to_world = group_destroy
-- Like the game: someone who isn't there counts as dead.
function is_dead(n) known("people", n, "person") return W.up[n] ~= "alive" end
function is_vehicle_destroyed(n) known("vehicles", n, "vehicle") return W.up[n] ~= "alive" end
function on_death(f, n) known("people", n, "person") W.deaths[n] = f ~= "" and f or nil end
function on_vehicle_destroyed(f, n) known("vehicles", n, "vehicle") W.wrecks[n] = f ~= "" and f or nil end
function on_pickup(f, n) known("items", n, "item") W.pickups[n] = f ~= "" and f or nil end
function get_char_in_vehicle(n, seat) known("vehicles", n, "vehicle") return W.driving == n and "#PLAYER#" or nil end
-- Where someone is: the player, whoever follows them, and everyone else where they were put.
W.at = {}
function W.put(n) W.at[n] = { x = W.player.x, z = W.player.z } end
function W.pos(who)
  if who == "#PLAYER#" then return W.player end
  for _, n in ipairs(W.party) do if n == who then return W.at[who] or W.player end end
  known("people", who, "person")
  return W.at[who] or W.places.navs[who]
end
function get_dist_char_to_nav(who, n) local p, q = known("navs", n, "place"), W.pos(who) return math.sqrt((p.x - q.x) ^ 2 + (p.z - q.z) ^ 2) end

MINIMAP_ICON_KILL, MINIMAP_ICON_LOCATION, MINIMAP_ICON_PROTECT_ACQUIRE = "kill", "place", "get"
INGAME_EFFECT_KILL, INGAME_EFFECT_LOCATION, INGAME_EFFECT_PROTECT_ACQUIRE = "e1", "e2", "e3"
INGAME_EFFECT_VEHICLE_KILL, INGAME_EFFECT_VEHICLE_LOCATION, INGAME_EFFECT_VEHICLE_PROTECT_ACQUIRE = "e4", "e5", "e6"
local function marker(kind, list)
  _G["add_marker_" .. kind] = function(n, i, e)
    if not (W.places[list][n] or W.city[list] and W.city[list][n]) then error("marker on unknown " .. kind .. " " .. n) end
    assert(i and e, "marker without a picture")
    -- The game puts no marker on someone who's dead or not there yet.
    if (list == "people" or list == "vehicles") and W.up[n] ~= "alive" then return end
    W.markers[n] = i
  end
  _G["remove_marker_" .. kind] = function(n) W.markers[n] = nil end
end
marker("npc", "people") marker("vehicle", "vehicles") marker("trigger", "triggers") marker("navpoint", "navs")
function mission_waypoint_add(n) known("navs", n, "place") W.route = n end
function mission_waypoint_remove() W.route = nil end

W.triggers = {}
local function trig(n) if not (W.places.triggers[n] or W.city.triggers[n]) then error("no trigger " .. n, 3) end W.triggers[n] = W.triggers[n] or {} return W.triggers[n] end
function on_trigger(f, n) trig(n).call = f ~= "" and f or nil end
function trigger_enable(n) trig(n).on = true trig(n).inside = false end
function trigger_disable(n) trig(n).on = false end
function hud_timer_set(ms, f) assert(rawget(_G, f), "no function " .. f) W.clock = { left = ms / 1000, call = f } end
function hud_timer_stop() W.clock = nil end

function W.begin(n)
  W.active, W.result, W.reason = n, nil, nil
  W.up, W.deaths, W.wrecks, W.pickups, W.groups = {}, {}, {}, {}, {}
  W.party, W.dismissed, W.attacks, W.idle, W.at = {}, {}, {}, {}, {}
  thread(W.missions[n].start)
end
function W.kill(n) W.up[n] = "dead" local f = W.deaths[n] if f then thread(f, n) end end
function W.vanish(n) W.up[n] = nil end
function W.wreck(n) W.up[n] = "dead" local f = W.wrecks[n] if f then thread(f, n) end end
function W.grab(n) local f = W.pickups[n] if W.up[n] == "alive" and f then thread(f, n) end end
function W.tick()
  W.time = W.time + dt
  for g, at in pairs(W.groups or {}) do if at ~= "up" and W.time >= at then W.show(g) end end
  for n, t in pairs(W.triggers) do
    local p = W.places.triggers[n] or W.city.triggers[n]
    local nav = W.places.navs[p.nav] or W.city.navs[p.nav]
    -- As the game: one whose place names no piece of the city never comes on.
    local inside = nav.piece and math.sqrt((nav.x - W.player.x) ^ 2 + (nav.z - W.player.z) ^ 2) <= p.radius
    -- One call on walking in, and none for staying: whether the game repeats it isn't known, so a mission mustn't count on it.
    local fresh = p.press or not t.inside
    if t.on then t.inside = inside end
    if t.on and t.call and inside and fresh and (not p.press or W.pressing) and W.time >= (t.next or 0) then t.next = W.time + 1 thread(t.call, "#PLAYER#", n) end
  end
  if W.clock then W.clock.left = W.clock.left - dt if W.clock.left <= 0 then local f = W.clock.call W.clock = nil thread(f) end end
  for _, m in pairs(W.missions) do if not m.unlocked and not W.active then thread(m.unlock) end end
  local now = threads
  for i = 1, #now do
    local t = now[i]
    if not t.dead then
      local ok, err = coroutine.resume(t.co)
      if not ok then error(t.name .. ": " .. tostring(err), 0) end
      if coroutine.status(t.co) == "dead" then t.dead = true end
    end
  end
  local keep = {}
  for _, t in ipairs(threads) do if not t.dead then keep[#keep + 1] = t end end
  threads = keep
end
function W.run(s) local n = math.ceil(s / dt) for _ = 1, n do W.tick() end end
function W.guard() setmetatable(_G, { __index = function(_, k) error("read '" .. tostring(k) .. "', which nobody set", 2) end }) end
