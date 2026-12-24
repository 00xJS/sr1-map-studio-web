# Developing SR1 Map Studio (web)

Notes for working on the code. The [README](../README.md) covers what the site does.

## Develop

```sh
npm install
npm run dev
```

`npm run dev` bundles the Python (`studio-py/` + `py/`) into `public/py/studio.zip` and starts Vite.
Set `VITE_BACKEND=local` in `.env.development.local` to try accounts, cloud saves and the Showcase against a
simulated server in IndexedDB. `npm run build` type-checks and builds.

## Test

| Command | What it runs |
| --- | --- |
| `npm test` | Everything except the slow extras below, in about a minute. Each new-map-wizard setting and layout is built with one seed (the four seed setups take turns, so all are covered). |
| `npm run test:game` | The checks that read a local Saints Row install (`tests/gameObjects.test.ts`, `city.test.ts`, `sr1char.test.ts`, `gameSky.test.ts`): `SR1_PACKFILES`, or `C:/Games/SaintsReborn/dist/game/packfiles`. Skipped when there is no install. Nothing from the game is copied into the repo. |
| `npm run test:full` | All of it: the game install checks and every wizard setting and layout with all four seeds. Run before a release or after changing the generators. |
| `npm run lint` | ESLint: TypeScript's recommended rules and React's rules of hooks (warnings for effect dependencies). Type errors are `npm run typecheck` (`tsc -b`). |
| `npm run test:e2e` | Playwright: the core loop in Chromium (`tests/e2e/smoke.spec.ts`). Set `E2E_URL` to test a running site or a deploy preview; otherwise it starts the dev server on port 4188. First time: `npx playwright install chromium`. |

Component tests are `tests/**/*.test.tsx` (jsdom, Testing Library). `tests/prefabGeometry.test.ts` hashes every prefab's parts: update its snapshot (`-u`) only when a prefab changed on purpose. The mode is vitest's `--mode` (`game` or `full`), read in `tests/testMode.ts`. Showcase rules are tested in `tests/showcase.test.ts`. The Python checks in `tests/*_check.py` run separately (see the table below).

Deploying with Supabase and Netlify: see [docs/DEPLOY.md](docs/DEPLOY.md).
The download that runs on a PC without the site: see [DESKTOP.md](DESKTOP.md).

## After an in-game test

Change the feature in `src/lib/featureStatus.ts`: its `state` (`'proven'` once it works in game) and `tested` (when, and on which map, as `'2026-10-24, Dust and Sublot'`), and its `note` to what was seen. Every badge and note on the site reads from there: the `<Status>` chips, the hints, the export summary and the site's `/proven` page, which also builds the sprint's test maps (`src/lib/testMaps.ts`; checks in `tests/testMaps.test.ts`).

## Layout

| Path | What it is |
| --- | --- |
| `studio-py/` | The desktop package's Python modules, **unmodified** (Qt UI and tests excluded). |
| `py/web_api.py` | Bridge: repeats what the desktop `MainWindow` did around each exporter call, without Qt. |
| `py/map_features.py`, `bor_mode.py`, `sound_zones.py`, `crate_debris.py` | Post-export extras (water, presets, loading screen, Blinged Out Ride, sound zones, smashing crates); `retail_features.py` is the hook `web_api.py` calls. Checks: `py -3 tests/map_features_check.py`, `tests/retail_features_check.py` (full export with `SR1_DATA_PACK`, real crate effect with `SR1_GAME_PACKFILES`). |
| `src/lib/textureFit.ts`, `textureBudget.ts` | Texture memory: a map the site builds (wizard, catalogue, Describe it) is kept to 24 MB of textures by painting its sharpest generated pictures smaller; the health check measures any map the way the exporter stores it. Retail's biggest is 25.3 MB. |
| `src/lib/gameFiles.ts` | Reads the player's own packfiles in the browser (sound names, crate effect); nothing is stored or uploaded. |
| `py/native_sky.py`, `src/lib/gameSky.ts` | The game's own sky at export: the five sky objects of retail `mp_bac_01` (Sun, Moon, Stars, Atmosphere, Cloud Layer: records, meshes, materials, pictures) copied from the player's `mp_city_stream.vpp_xbox2` into free slots of the map template, listed in the chunk's sky list; the fake sky box is emptied when it goes in, and stays as the fallback otherwise. The editor's walk-through shows a painted stand-in (`src/editor/skyLook.ts`). Checks: `tests/gameSky.test.ts`; `py -3 tests/native_sky_check.py` (with `SR1_GAME_PACKFILES`, and `SR1_DATA_PACK` for full exports). Untested in game. |
| `src/lib/gameObjects/` | The "From my game" library: a TypeScript reader for map chunks (`chunk.ts`, the reading half of `sr_reborn_core.read_chunk`), the index of distinct objects (`indexer.ts`), cutting one out with its textures (`extract.ts`, `textures.ts`) in a worker (`worker.ts`), and placing it as an OBJ + PNGs stored with origin `game` (`place.ts`). Backups carry only where each object came from (`policy.ts`); hub, Showcase and share links refuse or leave them out. UI: `src/editor/GameObjectsTab.tsx`, `gameObjectActions.ts`. Tests: `tests/gameObjects.test.ts` (with `npm run test:game` it also indexes a local install when there is one: `SR1_PACKFILES`); full export of a real object: `tests/game_objects_check.py`. In the dev server, `SR1_PACKFILES=<packfiles folder> npx vite` and `await __sr1GameObjects.useDevServer()` in the console stand in for the folder picker (dev only, not in builds). |
| `src/lib/gameObjects/wizardModules.ts`, `wholes.ts` | The map wizard's Game pieces from Stilwater modules, groups and structures. `wholes.ts` holds the rules about what belongs together: `completeParts` gives every part the partners its rule says it is never without (and leaves out what can't have them), `held` drops what nothing holds up, `units` keeps a fence and its posts together when a module comes down onto the flat floor, `standsAlone` says which joined structures make sense on their own. A building with a side missing (`GameObjectEntry.open`, measured by `eyeCover.ts openSides` when the library is read) goes only where that side is flush against another building's wall. Wall things go on the wall itself, not the roof's edge (`walls`, `wallsIn`); kerb things (`areaKits.ts AT_KERB`) at the kerb. The ground a set brings (`sheetOf`, `onOwnGround`) lies on the map's floor and its building goes down to where it stood in the street (`streetAt`: the depth the library measured, else what the city stands on the ground round it, else its other copies); one whose street can't be told stays out; a sheet reaching past the plot is left out, and nothing of a set reaches into the outer wall (`insideWall`). Modules left out are listed with the reason in the wizard. Tests: `tests/wholes.test.ts`, `tests/wizardModules.test.ts`, and on a local install `tests/wizardModulesGame.test.ts`. |
| `src/lib/gameObjects/grounding.ts`, `stand.ts` | The last look at a Game pieces map, on the models themselves: every loose thing (`GamePart.stands`, with the pieces of its `unit`) comes down onto what is really under it, or up out of the floor, and is left out when that is more than 1.2 m away; a wall thing stays only on a wall. The preview and the map builder both run it, so the picture, the score and the map agree. `sinkOf` says how deep a model stands in the ground: the library's own figure is nonsense for what lies on shelves or in dumpsters, so nothing goes more than a quarter of its height down. Tests: `tests/grounding.test.ts`, and on real maps `tests/wizardModulesGame.test.ts` (no loose thing in the air or under the floor). |
| `src/lib/dummies/` | Decoy dummies (plan and research: `docs/decoys-plan.md`): the player or one of the game's people, posed on its own skeleton (`rigPose.ts`) and baked into static triangles with one picture per material (`bake.ts`, `pictures.ts`) from the player's own packfiles, stored as an OBJ and PNGs with origin `game` (`place.ts`). One object per dummy: the character is look only and its 13 body boxes (`figure.ts`, invisible texture, Flesh surface) are its only solid part (`SceneItem.collision_materials`, made into face exclusions at export by `py/map_features.py prepare_solid_materials`). Share links, the Showcase and the hub get the site-made stand-in figure (`standIn.ts`, recipe kind `figure`); backups and cloud saves keep the recipe and rebuild from the opener's game. UI: `src/editor/DummyPanel.tsx`, `dummyActions.ts`. Tests: `tests/dummies.test.ts` (with `npm run test:game` it bakes every model from a local install), `tests/e2e/dummy.spec.ts`, `py -3 tests/map_features_check.py`. Untested in game. |
| `py/surface_registration.py` | Early surface registration (desktop v1.15's "Register surface impacts early", Export tab, off by default): upstream copies the map's surface textures into a map-specific `sf_<hash>` environment pair (a stock sky, `sr_custom000001` unless a native sky is chosen) that a full-size city file built from the bundled `surface_preload_presets/surftest.bbcity_xbox2` loads first. This module passes the template and pair from the data pack folder, and after the web's own changes to the map PEG re-runs v1.15's export check on the pair, building it again if a surface texture changed. Map names ≤ 10 characters; the game's own sky is off with it. Check: `tests/surface_registration_check.py` (with `SR1_DATA_PACK`). Untested in game. |
| `py/prop_library.py`, `src/lib/propLibrary.ts` | v1.15's stock object library (`native_props/expanded_v114`, v1.15 package only): upstream reads it when `sr1_prop_catalog` is imported, before the browser has mounted the data pack, so a stand-in keeps v1.13 behaviour until `refresh()` finds it. With it, the physics props whose profile it lists use the retail object record it copied (`map_features.prepare_breakables`), native objects wear their profile's surface, and the Physics panel lists its other profiles (read from the player's data pack in the browser; nothing from it is committed). |
| `py/climb.py`, `studio-py/sr1_ledges.py`, `src/lib/analysis/ledges.ts` | Climb ledges: the edges of the flat tops of objects marked Climbable (`SceneItem.climbable`, Inspector), welded, joined into long segments and written as the chunk's `rec32_348` records and `kdtree356` tree, always "grip to stand". `validate_map` reads them back. The rules are in research report BC section 3. The health checks count the same ledges with a copy of those steps in `ledges.ts`: change both sides, `tests/climbLedges.test.ts` and `tests/fixtures/climb_ledges.json` hold them together. Check: `py -3 tests/climb_check.py` (template and full export with `SR1_DATA_PACK`, its own reader against the retail chunks with `SR1_GAME_PACKFILES`). Untested in game. |
| `py/item_props.py` | "Item prop" markers: the game's own items placed by name in the map CTS `#Items` (names read from the player's game in `src/lib/gameObjects/items.ts`). Untested in game. |
| `py/marker_facing.py` | Which way markers face in the game: heading 0 looks along +Z there, the editor's yaw 0 along −Z (`py -3 tests/marker_facing_check.py`). Upstream mixed them up front to back. |
| `py/fast_dxt.py` | Vectorized texture compression, byte-identical to the original and about 40× faster (`py -3 tests/fast_dxt_check.py`). |
| `py/export_runner.py` | What the worker calls to export: stage progress for the UI, reuse of the last geometry build and of a whole unchanged export, old job folders cleared. |
| `py/export_cache.py`, `py/fast_geometry.py` | Export speed-ups swapped in over upstream functions: compressed textures cached by pixel hash (in memory and in IndexedDB at `/cache`), numpy tiling, collision trees and checks. Same bytes out: `py -3 tests/export_cache_check.py`. |
| `src/lib/py.worker.ts`, `py.ts` | Pyodide worker and its client. |
| `game-mod/` | The one mod for the game's mod loader, for everything Map Studio adds to the game: `patch.lua` puts in the missions in its `missions/` folder (one file per slot, written by `src/lib/mission/mod.ts`, which hands the whole mod out with each mission), and `main.lua` runs the map helpers (surface sounds, map reload, playtest log). Don't add a second mod: put new things here, behind a setting. |
| `src/lib/mission/`, `src/pages/Missions.tsx`, `MissionEditor.tsx` | The mission creator: story missions for the single player city. The 3D view is `src/editor/MissionView3D.tsx` with `mission3d/` (`city3d.ts`: the whole city as blocks from the stored city map, real streets round the camera a 128 m square at a time; `scene.ts`: what the mission places, what is about to be placed, the mouse and camera), and `look.ts` reads the game's own markers, map icons, weapons and gang members for it (`tests/missionLook.test.ts`). `model.ts` is the saved shape, `cts.ts` writes the placed things, `script.ts` the game script (Lua 5.0) and the lines added to the city's script, `mod.ts` the mod (one `patch.lua` that puts it all into the loader's copy of the packfiles). A step's enemies are written as batches (`batches` in `model.ts`): one game group per moment they appear. `from` on the script, the places and the mod makes a test that begins at a later step. A mission takes the name of a leftover file pair (`SLOTS`), since the loader can only replace files, and the name has to begin with tss, lc, vk or wr or the game never ends it. Missions are kept in this browser (`store.ts`); heights come from the game's own floors (`floors.ts`), and `room.ts` says whether there is room at a place: nothing solid where the body goes, and walls that show their front (a building nobody can enter has only outsides). It's a warning, under the mouse in 3D and in the checks. A mission can have a marker in its own colour, with its own logo (`marker.ts`; `dxt.ts` packs the pictures): `game-mod/marker.lua` makes it on the player's PC from a copy of their own marker files, under the name of a marker the game never shows, and `looks.lua` hands it to the mission; `tests/missionMarkerGame.test.ts` reads the result back. Fight, hold out and protect steps keep the local gang away unless the step has `locals` (`street_off` and `street_on` in the script, always undone in cleanup). Tests: `tests/mission.test.ts` runs the mod in a Lua VM and plays missions on a stand-in engine (`tests/fixtures/mission-engine.lua`), `tests/missionGame.test.ts` (with `npm run test:game`) runs it on a local install's files and counts the room check's mistakes on the places the game's own missions use (a quarter of them; `MISSION_ALL=1` for all); `MISSION_OUT=<folder>` with it writes the test mission out as a mod. What has been seen working in the game: `missions` in `featureStatus.ts`. |
| `src/lib/geometry.ts` | JS port of the OBJ parser and scene transforms (must match the Python face order). |
| `src/lib/prefs.ts`, `src/lib/keys.ts` | The Settings page's choices, on the website and in the desktop version. Read one with `prefs().players` anywhere, or `usePrefs((s) => s.players)` in a component; change one with `setPrefs({ players: 8 })`. A map the player starts is made with `startProject()` (`project.ts`), which puts in their weather and name. Keys are listed by what they do in `keys.ts`: handlers ask `pressedAction(e, ['edit'])` which one a press is for, and anything on screen that names one uses `keyLabel` or `withKey`, so a changed key shows everywhere |
| `src/find/` | Find anything (Ctrl+K, and the button in the header) on every page. `siteEntries.ts` lists the pages, the player's maps and missions, and the settings; the editor adds its own while a map is open (`src/editor/CommandPalette.tsx`), so other pages don't load it. What people call a thing goes in its entry's `words`. A new setting on the Settings page needs a line in `siteEntries.ts` (`tests/components/findAnything.test.tsx` fails until it has one). |
| `src/editor/` | Editor UI, three.js viewer, undo/redo store (selection follows each thing by uid through edits and undo). Commands are in `act/` (`actions.ts` re-exports them); every key and the `?` sheet come from `shortcuts.ts`. |
| `src/lib/featureStatus.ts` | What has been tried in game. Every "not yet tried in game" note (`<Status>` in `ui.tsx`, `statusSentence`, the export summary) reads from it: after an in-game test, change the feature's state there. |
| `src/lib/testMaps.ts` | The in-game test sprint's maps, one per batch (the defaults, dry interiors, the opt-ins), built from sample-map parts with a checklist from the features' notes; shown on `/proven` (`src/pages/Proven.tsx`). |
| `src/lib/prefabKit.ts` | The helpers the prefab packs share (`pf`, `pfp`, `num`, `sel`, `yesNo`, `solid`). |
| `src/lib/units.ts`, `src/lib/touch.ts` | Editor units to game metres (by the map's world scale) and metre formatting; pointer and screen checks. |
| `scripts/bundle-pyodide.mjs` | Run by `bundle:py`: the Python runtime into `public/pyodide` (numpy and Pillow wheels downloaded once, checked against `pyodide-lock.json`, kept in `.cache/`), so export doesn't depend on a CDN. |
| `src/lib/analysis/` | Map health checks (sight lines, spawn safety, red vs blue fairness, bot playtest): `analyzeMap(input)` is pure; `client.ts` runs it in workers. `raised.ts` finds floors standing in the air (0.28 to 1.8 m up, open underneath, no ramp or steps): they cost health, so the wizard's own gate turns such a map down. |
| `src/lib/backend/` | Account/hub API: `supabase.ts` (production), `local.ts` (simulated). |
| `src/lib/hubRules.ts` | Publish rules shared by the browser and `netlify/functions/publish.mts`. |
| `supabase/migrations/` | Database schema, row-level security and storage policies. |

Project files keep the desktop scene-item schema, so the original Python reads them unchanged.
Desktop `.sr1map.json` projects can be imported from the home page together with their files.

## Updating the exporter

Copy the new desktop version's Python modules into `studio-py/` (leave out the Qt UI ones: `sr1_halo_map_studio.py`, `*_ui.py`, and the tests), then run
`py -3 scripts/dump-catalogs.py` to refresh the marker/weapon/vehicle catalogs, and check
`src/lib/datapack-manifest.json` against the new `PACKAGE_MANIFEST.json`.
The speed-ups in `py/export_cache.py`, `py/fast_geometry.py` and `py/export_runner.py` replace
upstream functions by name, so rerun `tests/export_cache_check.py` and `tests/fast_dxt_check.py`
(with `SR1_DATA_PACK` set) after an update: they compare against the new originals. Run every `tests/*_check.py`
with both a v1.13 and a v1.15 folder as `SR1_DATA_PACK`: the data pack page accepts either package.

## Verified

- The exporter self-test passes in the browser.
- An export from the editor is byte-identical to the same project exported by desktop Python (all six
  map files: BBChunk, PEG, BBCity, HMAP, PVSV, CTS).
- Exports through the caches write the same bytes as without them (`tests/export_cache_check.py`: cold
  cache, nothing changed, a marker moved, a new page reading the disk cache; and the full Downtown
  Crossroads sample compared by hand against an export from before the caches existed).
- Not yet tested: loading exported maps in the game, and the Supabase backend against a real project.

## Notes

- Python changes (`studio-py/`, `py/`) only reach the browser after `npm run bundle:py`; `npm run dev` runs it on start.
- Prefab thumbnails ship with the site (`public/thumbs/`, about 2.5 MB). After adding or changing a prefab, run `npm run thumbs` and commit `public/thumbs/`. Playwright draws in Chromium, or the installed Edge or Chrome, through `prefabRender.drawParts`. Only prefabs whose signature changed are redrawn, and every one when what they are drawn with changed (or with `-- --all`), and the new set replaces the old only once it is complete. `tests/prefabThumbsShipped.test.ts` fails until you do. It also fails when what they are drawn with changes: the renderer, the texture generators, the shape builders, three.js or `public/textures/thumbs` (`scripts/thumbSources.mjs`). If prefabs look different then, bump `THUMB_VERSION` (`src/lib/prefabIndex.ts`); either way run `npm run thumbs`. A prefab without a matching picture is drawn live in the visitor's browser, so nothing breaks in the meantime.
- The AI assistant calls NVIDIA's chat API through the edge function `netlify/edge-functions/ai.ts` (in development, the Vite proxy in `vite.config.ts`). Users bring their own key; the relay stores nothing.
- Sample-map previews in `public/samples` are rendered by the editor; regenerate `stats.json` with `UPDATE_STATS=1 npx vitest run tests/sampleStats.test.ts`.
