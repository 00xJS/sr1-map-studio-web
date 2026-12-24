# The desktop version

Map Studio as a download for Windows: unzip it and run it, with no install, no admin rights and no internet. It is
the same site built from the same source, not a second copy of it. (Kewizzle's original SR1 Map Studio, v1.13 and
v1.15, is a different desktop program. In the code this one is still called `portable`.)

```sh
npm run desktop
```

This makes `release/SR1 Map Studio/` (ready to run) and `release/SR1-Map-Studio-desktop-<version>.zip`. It needs
Windows and nothing else: the launcher is compiled with the C# compiler that comes with every Windows 10 and 11. Maps
in `release/SR1 Map Studio/data` survive a rebuild and never go in the zip.

## How it works

- `portable/Launcher.cs` serves the files in `app/` on `127.0.0.1:41873` and opens them in an app window of Edge (or
  Chrome). The window's storage is `data/` next to the program. It closes when the window does.
- The port never changes: the browser files maps under the full address, so another port would show none of them.
- The page itself can't reach the internet: its `Content-Security-Policy` only lets it talk to the program.
- With neither Edge nor Chrome, it opens the default browser and stays as an icon by the clock. Maps are then in that
  browser, not in `data/`.
- `VITE_PORTABLE=1` turns on `PORTABLE` in `src/lib/portable.ts`. The build also blanks the Supabase settings, so
  accounts, cloud saves, the gallery and link hosting are off exactly as on a site without a server.

## Finding the game

`portable/Game.cs` looks for Saints Reborn in the usual places (Games folders on each drive, Program Files, Desktop,
Downloads, Documents, the folders above Map Studio, then a game that is running) and remembers what it found. A folder
called just "SaintsReborn" wins over copies with longer names. It also looks for Kewizzle's original package, which the
data pack comes from. Nothing has to be picked: `src/pages/AutoSetup.tsx` loads the data pack and reads the game's
models in the background the first time, and again after a game update.

The page can read the game's packfiles, its maps and that package, and nothing else of the PC. It can write only in
`dist\maps`, and only the kinds of file a map is made of. When the game isn't found, the Connect page asks for its
folder once.

## AI apps

A player can build a map by talking to an AI app that speaks the Model Context Protocol (MCP), like Claude or LM
Studio. The Settings page shows how to set one up. There are two ways in:

- `"SR1 Map Studio.exe" --mcp`, started by the AI app, over standard input and output. It opens Map Studio the first
  time a tool is used, not when the AI app starts.
- `http://127.0.0.1:41873/mcp`, while Map Studio is open.

`portable/Mcp.cs` answers what the server is and which tools it has, from `app/mcp.json` (the build writes it from
`src/mcp/tools.ts`). The tools run in the window, on the map open there: the window asks the launcher for the next
call and hands back the answer (`src/mcp/bridge.ts`, `src/mcp/run.ts`). Each `edit_map` is one undo step, and the AI
can only undo its own.

Other websites are kept out. The program only answers `127.0.0.1` and `localhost`, and refuses a request that names
another site or lacks what only the window or an AI app sends. Any program already running on the PC can use it.

To see how well the tools work, `node scripts/ai-app-test.mjs` lets a free NVIDIA model build maps with them and
notes its mistakes, a picture and each map's score in `release/ai-app-tests/`. Put the key in `.env.nvidia`
(`NVIDIA_API_KEY=...`), which git ignores.

## Updates

`portable/Updater.cs` asks GitHub for the newest desktop release when the player presses **Check for updates** in Settings,
or at start if they turned that on. That is the only time the program goes online. Drafts, test releases and releases of
anything else don't count: the tag has to be `v` and a version, with a desktop zip of that same version. It downloads the zip, checks it
against the SHA-256 GitHub gives, and swaps the program's files when Map Studio restarts or closes. If one can't be
swapped, the ones before it go back, and an update cut off halfway is put right at the next start. `data/` is never
touched.

`.github/workflows/desktop.yml` publishes those releases, only when someone presses **Run workflow** on the
repository's Actions page (branch `main`). What is on `main` then becomes a public release, if it passes the type check
and the tests. Its version is `package.json`'s first two numbers and the number of commits, so each is newer than the
last.

Publishing waits for a person's OK. That takes one setting on GitHub, which the workflow can't make itself: under
**Settings > Environments**, make an environment named `desktop-release`, turn on **Required reviewers** and add
yourself. Leave **Prevent self-review** off if you are the only one, or you can't approve your own run. Without that
setting the workflow stops before it builds. The GitHub helpers it uses are pinned to exact commits, with the version
in a comment; change both together.

## What goes in the zip

`scripts/portableGuard.mjs` checks every file before it is zipped and stops the build at a game file, a key, a server
address or a settings file. The zip also holds the licence, the source it was built from (`source.zip`, which the GPL
asks for) and other projects' licences (`THIRD-PARTY.txt`).

## Checking it

`tests/portable.test.ts` tests the guard and the launcher: its server, the AI app connection, reading and writing the game's folder, and a whole update.
`scripts/prove-portable.mjs` tries the zip itself: it unzips it into an empty folder and, with the browser cut off from
the internet, loads a data pack, generates, edits, checks, walks, installs and exports a map, then closes it and opens
it again. Run it from PowerShell:

```powershell
node scripts/prove-portable.mjs release/SR1-Map-Studio-desktop-2.0.0.zip C:/Temp/studio-proof "C:/path/to/SR1_Map_Studio_v1.13"
```

## Known limits

- Not signed, so Windows SmartScreen warns the first time, and Smart App Control (on some new Windows 11 PCs) blocks
  it. Only a code-signing certificate fixes that.
- Windows only.
- Edge makes connections of its own to Microsoft in any window, this one included.
