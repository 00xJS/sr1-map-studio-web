# The portable version

Map Studio as a download for Windows: unzip it and run it, with no install, no admin rights and no internet. It is
the same site built from the same source, not a second copy of it.

```sh
npm run portable
```

This makes `release/SR1 Map Studio/` (ready to run) and `release/SR1-Map-Studio-portable-<version>.zip`. It needs
Windows and nothing else: the launcher is compiled with the C# compiler that comes with every Windows 10 and 11. Maps
in `release/SR1 Map Studio/data` survive a rebuild and never go in the zip.

## How it works

- `portable/Launcher.cs` serves the files in `app/` on `127.0.0.1:41873` and opens them in an app window of Edge (or
  Chrome). The window's storage is `data/` next to the program. It closes when the window does.
- The port never changes: the browser files maps under the full address, so another port would show none of them.
- The server answers only `127.0.0.1` and `localhost`, only reads, and only from `app/`. Its
  `Content-Security-Policy` stops the page reaching anything but the program.
- With neither Edge nor Chrome, it opens the default browser and stays as an icon by the clock. Maps are then in that
  browser, not in `data/`.
- `VITE_PORTABLE=1` turns on `PORTABLE` in `src/lib/portable.ts`. The build also blanks the Supabase settings, so
  accounts, cloud saves, the gallery and link hosting are off exactly as on a site without a server.

## What goes in the zip

`scripts/portableGuard.mjs` checks every file before it is zipped and stops the build at a game file, a key, a server
address or a settings file. The zip also holds the licence, the source it was built from (`source.zip`, which the GPL
asks for) and other projects' licences (`THIRD-PARTY.txt`).

## Checking it

`tests/portable.test.ts` tests the guard and the launcher's server. `scripts/prove-portable.mjs` tries the zip itself:
it unzips it into an empty folder and, with the browser cut off from the internet, loads a data pack, generates,
edits, checks, walks, installs and exports a map, then closes it and opens it again. Run it from PowerShell:

```powershell
node scripts/prove-portable.mjs release/SR1-Map-Studio-portable-2.0.0.zip C:/Temp/studio-proof "C:/path/to/SR1_Map_Studio_v1.13"
```

## Known limits

- Not signed, so Windows SmartScreen warns the first time, and Smart App Control (on some new Windows 11 PCs) blocks
  it. Only a code-signing certificate fixes that.
- No automatic updates: unzip the new version over the old folder.
- Windows only.
- Edge makes connections of its own to Microsoft in any window, this one included.
