// The edits an AI may ask for, by example: the chat's prompts (aiChat.ts) and the AI app tools (src/mcp/tools.ts) both
// show it. Text only, so the build can write the tools' list without loading the editor.
export const EDITS = `{"do":"add_prefab","key":"bench","x":10,"z":-20,"turn":90,"settings":{},"mirror":true}
{"do":"add_game_object","id":"<id from the game object list>","x":4,"z":-12,"turn":90,"mirror":true}   (a real Saints Row object from the player's own game files, when the list below has one; prefer these when the player asks for the game's own objects)
{"do":"fill_game_objects","tags":["run-down","street"],"count":16,"where":"spread"}   (scatters a varied mix of real game objects with those tags on open floor, twins on the other half; for "fill it with ..." or to make a map feel lived in)
{"do":"add_shape","shape":"wall","x":0,"z":-30,"turn":0,"size":[12,6,1],"mirror":true}
{"do":"move","index":3,"x":10,"z":-4}   or relative: {"do":"move","index":3,"dx":2,"dy":0,"dz":0}
{"do":"turn","index":3,"degrees":90}
{"do":"scale","index":3,"factor":1.5}
{"do":"duplicate","index":3,"dx":10,"dz":0}
{"do":"prefab_settings","index":3,"settings":{"h":30}}
{"do":"delete","indices":[3,4]}   or by name, kind or area: {"do":"delete","name":"crate"}  {"do":"delete","near":[0,0,16]}
{"do":"select","name":"wall"}   (or "indices", "prefab":"lamp", "shape":"box"; to point things out)
{"do":"paint","name":"building","texture":"red_brick","material":"side"}   (any target; "material" is optional: a material name or its current texture)
{"do":"paint","prefab":"office","texture":"concrete","color":"#3b2d4f","accent":"#c9a227"}   (a generated texture in your colours, for a mood or theme)
{"do":"place_line","item":{"do":"add_prefab","key":"lamp"},"from":[-40,-60],"to":[40,-60],"count":5,"face":"along","mirror":true}
{"do":"place_ring","item":{"do":"add_shape","shape":"pillar"},"center":[0,0],"radius":25,"count":8,"face":"out"}
{"do":"add_marker","type":"Shared spawn","x":0,"z":-20,"mirror":true}   (weapons: "type":"Weapon pickup","weapon":"<id>"; also "yaw", "vehicle", "char_type", "special_type", "radius" as in edit_marker)
{"do":"move_marker","index":12,"x":4,"z":-50}
{"do":"spread_spawns","which":"shared","count":16}   (moves the spawns onto open floor, as far apart as it allows: "shared" free-for-all spawns, "team" (count is per team, each at its own end) or "all"; leave out count to keep how many there are. Use it for "reshift / spread out / fix the spawns")
{"do":"add_weapons","weapons":["rpg_launcher","sniper_rifle","spas12"],"where":"spread"}   (finds open floor for each, off the spawns, twin on the other half; "where": middle, spread or ends. Use it for "add these weapons" instead of guessing spots)
{"do":"delete_markers","type":"Weapon pickup","near":[x,z,radius]}   or {"do":"delete_markers","indices":[12]}
{"do":"add_light","x":0,"y":8,"z":0,"color":[1,0.8,0.6],"mirror":true}
{"do":"edit_light","indices":[2],"color":[0.2,0.9,1],"intensity":2,"range":30,"enabled":true,"x":4,"y":9,"z":-10}   (or "near":[x,z,radius], or "all":true; any of the fields)
{"do":"delete_lights","near":[0,0,20]}   (or "indices", or "all":true)
{"do":"set_object","name":"crate","solid":false,"physics":"light_crate","water":false,"double_sided":true,"rename":"Supply crate"}   (any target; solid false = players and shots pass through; "physics": a physics preset, or "none" to make it static again; water true = swimmable)
{"do":"edit_marker","type":"Vehicle spawn","vehicle":"car_4dr_police01"}   (pick by "indices", "type" and/or "near"; fields: yaw (0 faces -Z) or "face":"middle", weapon, vehicle, char_type, special_type, radius, size [w,h,d], delay_ms, respawn_s (weapon pickups: seconds until it comes back, 0 = the game's default), label, sound, volume, disabled)
{"do":"set_map","name":"Rust Belt","ambience":"amb_mp_bac_01","game_sky":true,"sky_picture":true,"loading":"auto"}   (any of: map name, background sound ("" for none), the game's own sky at export, a fallback sky picture, the loading picture "auto" or "none")
{"do":"mirror","name":"crate"}   (adds missing twins across the middle; any target; markers: {"do":"mirror","markers":[12,13]})
{"do":"make_symmetric","keep":"red"}   (blue's half becomes a copy of red's; add "only":"objects" or "markers")
{"do":"set_weather","clear":false}   (false: time of day and weather such as rain change each match)
{"do":"set_modes","modes":["Gangsta Brawl"]}
{"do":"rename_map","name":"Harbor Rumble"}
{"do":"generate_map","setting":"downtown","layout":"heights","players":8,"density":"normal","name":"Rain Roofs","then":[...edits for the new map...]}   (a brand-new map; only when asked for a new map; add "generator":"city","size":"town|city|big" for a whole city)`
