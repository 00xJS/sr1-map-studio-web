// The tools an AI app sees (Model Context Protocol): names, what each is for and what it takes. Only text: the
// desktop build writes it to app/mcp.json (scripts/build-portable.mjs), which the launcher answers from
// (portable/Mcp.cs). What each tool does is in run.ts.
import { EDITS } from '../lib/aiEditsDoc'

export interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties: false }
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint: false }
}

const text = (description: string) => ({ type: 'string', description })
const num = (description: string) => ({ type: 'number', description })
const oneOf = (values: string[], description: string) => ({ type: 'string', enum: values, description })
const tool = (name: string, title: string, reads: boolean, description: string, properties: Record<string, unknown> = {}, required?: string[], removes = false): ToolDef => ({
  name, title, description,
  inputSchema: { type: 'object', properties, ...(required ? { required } : {}), additionalProperties: false },
  annotations: { readOnlyHint: reads, ...(reads ? {} : { destructiveHint: removes }), openWorldHint: false },
})

// The wizard's own choices. tests/mcpTools.test.ts checks they match mapWizard.ts and cityGen.ts.
export const SETTING_KEYS = ['downtown', 'industrial', 'paintball', 'cyber', 'suburbs', 'docks', 'construction', 'military', 'rundown']
export const LAYOUT_KEYS = ['blocks', 'plaza', 'lanes', 'arena', 'heights', 'neighbourhood', 'crossroads', 'compounds', 'maze', 'scatter']
export const DENSITY_KEYS = ['open', 'normal', 'packed']
export const CITY_KEYS = ['town', 'city', 'big']
export const WORDS = ['textures', 'shapes', 'markers', 'weapons', 'vehicles', 'characters', 'modes', 'sounds', 'physics', 'tags', 'settings'] as const

/** Edits only this has: the chat's prompt leaves them out. */
const MORE_EDITS = `{"do":"add_assembly","id":"<id from find_assemblies>","x":12,"z":-30,"turn":90,"mirror":true}   (a whole set of the game's own models, every part where the game has it; "x","z" is its middle)
{"do":"join_game_object","index":14,"id":"<id from piece_details joins>","spot":0}   (adds a model to a placed one exactly where the game joins the two; "spot" when it has several places)`

export const TOOLS: ToolDef[] = [
  tool('get_status', 'What is open', true, 'What Map Studio has open and connected: the open map, whether the player\'s game library is ready (needed for real Saints Row models), and what is missing. Call this first.'),
  tool('list_maps', 'List maps', true, 'The player\'s saved maps, newest first, with the ids open_map takes.'),
  tool('open_map', 'Open a map', false, 'Opens one of the player\'s saved maps in the editor. The map open now is saved first.', { id: text('A map id from list_maps.') }, ['id']),
  tool('create_map', 'Make a new map', false, 'Makes a new map with the map generator and opens it: fair and point-symmetric, with spawns, weapons and lights placed. Usually the best start; then change it with edit_map. The map open now is saved first and is not changed. Can take a minute or two.', {
    name: text('A short map name.'),
    blank: { type: 'boolean', description: 'true: an empty map with nothing in it; the other choices are ignored.' },
    setting: oneOf(SETTING_KEYS, 'What kind of place.'),
    layout: oneOf(LAYOUT_KEYS, 'How it is laid out.'),
    players: { type: 'integer', minimum: 2, maximum: 12, description: 'Sets the size.' },
    density: oneOf(DENSITY_KEYS, 'How much clutter and cover.'),
    pieces: oneOf(['auto', 'game', 'studio'], 'game: built from the player\'s own Saints Row models (needs the game library). studio: Map Studio\'s own pieces, which can also be shared. auto (default): game when the library is ready.'),
    city: oneOf(CITY_KEYS, 'Instead of an arena, a whole city this big. Setting, layout, players and density are then ignored.'),
    seed: { type: 'integer', minimum: 1, description: 'The same choices and seed give the same map. Leave out for a new one.' },
  }, ['name']),
  tool('describe_map', 'Read the map', true, 'Everything in the open map: each object with its index, place and size, spawns, weapons and other markers, lights and settings. Indices change after edits, so read it again before editing by index.'),
  tool('look', 'Look at the map', true, 'A picture of the open map. Use it after edits to see that things stand right: nothing floating, overlapping or facing the wrong way.', {
    view: oneOf(['above', 'at', 'here'], 'above: straight down on the whole map, +X right and +Z down. at: from the side at a spot (give x and z). here: what the player sees now. Default above.'),
    x: num('For at: the spot, map units.'), z: num('For at: the spot, map units.'), y: num('For at: its height. Default 4.'),
    distance: num('For at: how far back, units. Default 40.'),
    from: num('For at: which side to look from, degrees: 0 from +Z, 90 from +X. Default 45.'),
  }),
  tool('find_pieces', 'Search pieces', true, 'Finds single things to place. For each real game model it says how it fits: "stands alone" can go anywhere; a "connecting piece", "part of a set" or "part of a building" must not be left alone, so use find_assemblies or piece_details for those.', {
    query: text('What to look for, in plain words: "dumpster", "chinatown sign", "run-down cover".'),
    source: oneOf(['both', 'game', 'studio'], 'game: models from the player\'s game (add_game_object). studio: Map Studio\'s prefabs (add_prefab). Default both.'),
    alone: { type: 'boolean', description: 'true: only game models that stand alone.' },
    limit: { type: 'integer', minimum: 1, maximum: 40, description: 'Default 12.' },
  }, ['query']),
  tool('piece_details', 'How a piece fits', true, 'Everything known about one game model: whether it stands alone, what it must be placed with, which buildings it belongs to, which models join it and exactly where, how the city stands it (ground, wall, roof, hanging), what usually stands near it, and the assemblies that have it.', { id: text('A game model id from find_pieces.') }, ['id']),
  tool('find_assemblies', 'Search assemblies', true, 'Finds whole sets of the game\'s models, arranged as Stilwater has them: structures (stairs with rails, track, rooms), groups (a bus stop, dumpster and boxes) and modules (a building with what stands round it). Prefer these to building from connecting pieces. Place one with the add_assembly edit.', {
    query: text('Plain words, or empty for the most used.'),
    what: oneOf(['any', 'structure', 'group', 'module'], 'Default any.'),
    max_size: num('Longest side at most, metres (a map unit is half a metre).'),
    limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Default 10.' },
  }),
  tool('names', 'Names to use', true, 'The exact names edits take: textures, shapes, marker types, weapon ids and so on. Never invent one.', { about: { type: 'array', items: { type: 'string', enum: [...WORDS] }, minItems: 1, description: 'Which lists.' } }, ['about']),
  tool('edit_map', 'Change the map', false, `Changes the open map. All edits in one call are one undo step. Numbers are map units (2 units = 1 metre); things drop onto the surface below x,z. Answers with how many were made, what was skipped and why, and the indices of new objects.
"mirror": true also places the twin at (-x,-z) turned 180°; use it for anything off the middle so both teams get the same map. Red's end is -Z, blue's +Z. Keep spawns and weapons on open floor. Deletes happen after everything else in the call.
Edits, by example:
${EDITS.split('\n').filter((l) => !l.startsWith('{"do":"generate_map"')).join('\n')}
${MORE_EDITS}`, {
    what: text('What this does, in a few words, for the player\'s undo list: "More cover in the middle".'),
    edits: { type: 'array', minItems: 1, maxItems: 100, description: 'The edits, in order, each an object with "do" as in the examples.', items: { type: 'object', properties: { do: { type: 'string' } }, required: ['do'], additionalProperties: true } },
  }, ['what', 'edits'], true),
  tool('check_map', 'Check the map', true, 'Tests the open map as a player would find it: a score out of 100, camped spawns, long sight lines, fairness, places nobody can reach, texture memory, and ready-made fixes to pass to edit_map. Run it when you think you are done. Can take a minute.'),
  tool('undo', 'Undo', false, 'Takes back your last edit_map. Refuses when the player has changed something since, so their work is never undone.'),
]

export const SERVER = { name: 'sr1-map-studio', title: 'SR1 Map Studio' }

export const INSTRUCTIONS = `You are helping someone build a Saints Row 1 multiplayer map in SR1 Map Studio, which is open on their PC. They watch the map change as you work.

How to work:
1. get_status, then create_map for a new map or describe_map for the one that is open.
2. find_assemblies and find_pieces before placing game models. Only place a model by itself when it "stands alone". For stairs, track, rooms, walls and buildings, place an assembly.
3. Make changes with edit_map in small batches, then look. Fix what floats, overlaps or faces the wrong way before going on.
4. check_map at the end, and fix what it finds.
Use names exactly as the tools give them. Mirror what you place so both teams get the same map. Tell the player what you did in plain words, without ids. Putting the map in the game is theirs to do: the Install in game button in the editor.`

/** app/mcp.json. */
export const manifest = (version: string) => ({ serverInfo: { ...SERVER, version }, instructions: INSTRUCTIONS, tools: TOOLS })
