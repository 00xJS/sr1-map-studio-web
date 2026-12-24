# SR1 Map Studio mod

One mod for the Saints Reborn mod loader (Whompay's Mod Loader) with
everything SR1 Map Studio adds to the game: your missions, and helpers that
make testing maps faster and make them sound right.

- **Missions.** The missions you make on SR1 Map Studio's Missions page. Each
  download is this whole mod with the mission in its `missions` folder. Each
  has the look chosen for it: a gang's marker, map icon and title.

- **Surface sounds.** Without the mod, every custom map plays as concrete:
  footsteps, bullet impacts and their marks are the same on metal pipes, wood,
  grass and glass. SR1 Map Studio already names each texture after its surface,
  but the game reads those names too late to use them. This mod fixes that.
- **Map reload.** In a multiplayer match, press **F7** to load the map again
  from its files. Installing the map again from SR1 Map Studio's **Install to
  game** button reloads it by itself. Edit, install, and you're walking around
  the new version a few seconds later, with no need to restart the game.
- **Starting weapons.** A map can say what players spawn with (**Starting
  weapons** in SR1 Map Studio's Game tab). This mod gives them out.
- **Playtest log.** Every match you play is recorded to a small file: where
  you went, where you fell, got stuck or the camera was pushed in, and the
  spots you marked with **End**.

> **Status:** tried in the game on 2026-12-22 and 23 (Windows, Saints Reborn
> 1.3): missions with every kind of step from marker to end, three missions at
> once, failing, trying again and playing one again, markers with their own
> color and logo, and a custom map with its automatic reload. Missions
> were also played in co-op by two players. If something goes wrong, turn on
> `debug` (see Settings) and look at `mods/wml.log`.

> **Missions in co-op:** everyone needs this mod with the same mission in it.
> With Saints Reborn 1.3's co-op, what the others shoot, destroy and reach
> counts, but only the host can pick up an object, meet someone, bring someone
> along or take the mission's car. Enemies that wait for someone to come near
> wait for the host too.

## Install

1. A mission download from SR1 Map Studio has the mod in it: unpack the zip
   into `SaintsReborn/dist/mods`. Without a mission, copy this `game-mod`
   folder there, with the `playtest` folder in it, and name it
   `SR1MapStudio`.
2. Run `SaintsReborn/dist/WhompaysModLoader.exe`, tick **SR1 Map Studio** and
   press **Play**.

If you have the older **SR1 Map Studio Companion** (`companion-mod`), delete
it: this mod does everything it did. While both are on, the older one looks
after your maps and `mods/wml.log` says so.

To remove it, untick it in the mod loader or delete the folder.

## Missions

The game has room for three new missions, in three slots. Each one is a
`missions/<slot>.lua` file, with a `.txt` about it and the mission itself
(`.sr1mission.json`, which SR1 Map Studio can open).

- **Add another:** unpack its download over this mod and let it replace the
  files. Missions in other slots stay; one in the same slot is replaced. Your
  changes to `mod.ini` go back to normal.
- **Take one away:** delete its files from `missions`. To switch them all off,
  set `missions = false` in `mod.ini`.
- **Markers of their own:** a mission can have its own color and logo. The mod
  makes that marker from your game's own files when the game starts. The map has
  one free icon, so with several like that the mission in the first slot gets
  its icon, and the others show their gang's. If one can't be made, the mission
  has its gang's marker and `mods/wml.log` says why.
- **If one doesn't show up:** look in `mods/wml.log` for `Mission not added`,
  which says why. (`Mission added` is only there the first time you start the
  game after a change: the mod loader keeps its work for the next starts.)

With no missions there, the mod changes none of the game's files.

## Testing a map with it

1. In SR1 Map Studio, use **Install to game** (or unzip the export into
   `SaintsReborn/dist/maps`) and start the game.
2. Multiplayer > Create Private Party, pick your map and start a match. You can
   play it alone.
3. Change the map in SR1 Map Studio and press **Install to game** again. Within
   about a second the match shows the loading screen and comes back with your
   changes. You can also press **F7** at any time during the match. You come
   back as your own multiplayer character (the look you made for online play).

What still needs a restart of the game:

- a **new** map (a folder that wasn't in `dist/maps` when the game started);
- changes to the map's **name, game modes or ID**. The game reads the list of
  maps once at start-up.

Everything else in the map's folder (geometry, textures, spawns, items,
lights, sky, ambience) is read again when the level loads, so a reload picks
it up.

Reload only the map you play **on your own**. If friends are in the match,
their game doesn't reload with yours.

## Starting weapons

Choose them in the map's **Game** tab in SR1 Map Studio, export the map and
play it with this mod on. Everyone in the match gets them each time they
spawn, with ammo, the first one in hand.

- Only the host needs the mod. Without it, players get the game's own weapons.
- Weapons the host turns on in the lobby are given instead of the map's.
- Other maps keep the game's own weapons.
- After a reload (F7, or installing the map again) you get them once. The match's
  rules are off from then on, so you have none after dying: start a new match.
- Tried in the game with one player (2026-12-22), not yet with others.

The export writes them in the map's `MAP_STUDIO_EXPORT.txt`, as
`Starting weapons: ak47 150, desert eagle 40` (the game's name for each, and
its rounds). Keep that file with the map when you share it.

## Playtest log

While you play a multiplayer match (not the lobby), the mod writes
`playtest/<map>-<date>-<time>.log` in its folder. Each load of the map,
including a reload, starts a new file. Pausing pauses the recording. The
newest 20 logs are kept (`playtest_keep`); `playtest/index.log` lists them,
and older ones are deleted when a new one starts.

Each line is one event, as JSON, with `t` (seconds since the recording
started), `map`, `pos` (x, y, z in game metres) and `heading`:

| `ev` | When | Extra fields |
|---|---|---|
| `start` | The match is in play | `date`, and from the map's `MAP_STUDIO_EXPORT.txt`: `project`, `exported`, `origin`, `world_scale`, `mirror_x`, `floor_y` |
| `pos` | Once a second | |
| `push` | The camera was pushed in by something in the way | `by` (metres), `usual`, `wanted`, `camera` |
| `fall` | A drop of more than 8 m | `drop`, `from_y`, `speed` |
| `fall` | Falling 3 m below the map's lowest floor | `below_floor`, `floor_y`, `from_y` |
| `stuck` | A move key (WASD or the arrows) held for 2 s without getting half a metre | `seconds`, `keys` |
| `mark` | You pressed **End** | `n` |
| `respawn` | You moved more than 15 m in one frame (died, or the match moved you) | `from` |
| `rain` | The camera went in or out of a rain blocker or indoor room, or the weather changed; then once a second while it rains | `indoor` (the game counts the camera as indoors), `fade` (0 to 1: how far the rain has faded out), `region` (the flags of the region the camera is in, -1 none), `weather` (2-4 rain, 6 thunderstorm), `density` (the console's `Rain_density`, when set), `screen_rain` and `screen_rain2` (the screen-wide rain after the fade), `camera` |
| `end` | The match ended, the map reloaded or you left | `reason` |

Press **End** wherever something is wrong (a wall you can't see, a gap, a bad
spawn) and the log has the spot. The mod only reads the game's
memory; it changes nothing. Turn it off with `playtest_log = false`. Old logs
can be deleted at any time.

Keys (move keys for `stuck`, End for `mark`) only count while the game window
has focus, so typing in SR1 Map Studio or anywhere else logs nothing.

Example:

```
{"t":0,"ev":"start","map":"studiotest","pos":[12.5,0.02,-3.1],"heading":1.571,"date":"2026-10-27T18:02:11Z","project":"5d0c…","world_scale":0.5,"mirror_x":true,"floor_y":-0.25}
{"t":1,"ev":"pos","map":"studiotest","pos":[12.9,0.02,-2.4],"heading":1.571}
{"t":6.42,"ev":"mark","map":"studiotest","pos":[18.2,0.02,4.7],"heading":0.8,"n":1}
```

## Surfaces

The surface comes from the last two letters of the texture name, before the
extension: `..._me.tga` is metal, `..._wo.tga` wood. SR1 Map Studio adds them
for you from each material's surface setting. The letters are:

| | | | |
|---|---|---|---|
| `co` Concrete | `cb` Cardboard | `ca` Carpet | `ce` Ceramic |
| `dt` Dirt | `dw` Drywall | `fl` Flesh | `lv` Foliage |
| `gh` Glass Heavy | `gm` Glass Medium | `gl` Glass Light | `gs` Grass |
| `gv` Gravel | `ma` Marble | `fm` Metal Fence | `me` Metal Solid |
| `tm` Metal Thin | `pl` Plastic | `rb` Rubber | `sa` Sand |
| `wa` Water | `wo` Wood | | |

The mod works on every map, including other people's maps that use these
names. Each player hears surfaces only if they have the mod.

## Settings

Edit `mod.ini` in the mod's folder:

| Setting | Default | What it does |
|---|---|---|
| `missions` | `true` | Put the missions in the `missions` folder into the city. |
| `surface_fix` | `true` | The surface sounds fix. |
| `start_weapons` | `true` | Give players the weapons the map says they start with. |
| `reload_key` | `F7` | Key that reloads the map (`""` = none). On a Mac keyboard hold Fn for the F-keys. |
| `auto_reload` | `true` | Reload when the map you're playing is installed again. |
| `poll_seconds` | `1.0` | How often to check for a new install. |
| `watch_folder` | `""` | The map's folder in `dist/maps` (for example `Studio Test`), if the mod can't find it by itself. |
| `hud_messages` | `false` | Show "Map reloaded" on the screen. |
| `playtest_log` | `true` | Record each match to `playtest/` (see Playtest log). |
| `playtest_keep` | `20` | How many playtest logs to keep (`0` = all). |
| `debug` | `false` | Write every step to `mods/wml.log`. |

## Troubleshooting

Set `debug = true` in `mod.ini`, play, and open `SaintsReborn/dist/mods/wml.log`:

- `surface: <texture> -> me (15)` means a texture got its surface. No such
  lines means the map's texture names have no surface letters (export it
  again with a recent SR1 Map Studio).
- `auto reload: watching <folder>` shows which folder is watched. If it says
  it can't find the folder, set `watch_folder`.
- `turn off or delete the old mod` means the older SR1 Map Studio Companion is
  still on.
- `Reloading map ...` then `Map ... reloaded in N s` is a good reload.
  Anything else (`did not start loading`, `ended in state ...`) is worth
  reporting, together with the log.
- `Online look put back (...)` follows every reload. If it says the look
  `differs from before the reload`, or your character doesn't look like
  yours, report it with the log (with `debug = true` it lists the clothes,
  body sliders and colours before and after).

- `Starting weapons on <map>: ...` is written the first time a map's weapons are
  given. No such line means the map has none in its `MAP_STUDIO_EXPORT.txt`, or
  you aren't the host.
- `Playtest: recording <map> to <file>` starts each recorded match, and
  `Playtest: mark N at [...]` follows each End. `can't write` means the
  mod's folder is read-only.

## Online

Like other script mods, this one makes your game count as modded: use it in a
Private Party, not in public Player or Ranked matches.
