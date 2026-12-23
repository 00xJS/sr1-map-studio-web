// npm run desktop: the desktop version for Windows, in release/ (docs/DESKTOP.md).
//   release/SR1 Map Studio/                     the folder, ready to run
//   release/SR1-Map-Studio-desktop-<v>.zip     the same, zipped
// The site is built from the same source as always, with VITE_PORTABLE=1 and no account settings. The launcher is
// compiled with the C# compiler every Windows 10 and 11 has, so there is no toolchain to install. Nothing is uploaded.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { strFromU8, unzipSync, zipSync } from 'fflate'
import { problems } from './portableGuard.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'SR1 Map Studio'
const release = join(root, 'release')
const out = join(release, NAME)
// PORTABLE_VERSION: a published build counts up by itself (.github/workflows/desktop.yml), so an update is always newer.
const version = process.env.PORTABLE_VERSION || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 2.1.0`)
const run = (file, args, env = {}) => execFileSync(file, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
const step = (t) => console.log(`\n== ${t}`)

/** Compiles the launcher to `exe`. */
export function compileLauncher(exe, v = version) {
  const csc = ['Framework64', 'Framework'].map((f) => join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe')).find(existsSync)
  if (!csc) throw new Error('The desktop version can only be built on Windows (it needs the C# compiler that comes with it).')
  const info = join(dirname(exe), 'version.cs')
  writeFileSync(info, `[assembly: System.Reflection.AssemblyVersion("${v}.0")]\n[assembly: System.Reflection.AssemblyFileVersion("${v}.0")]\n`)
  try {
    execFileSync(csc, ['/nologo', '/target:winexe', '/optimize+', '/warnaserror+', `/win32icon:${join(root, 'portable', 'icon.ico')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', '/r:System.Management.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll', `/out:${exe}`, ...['Launcher.cs', 'Mcp.cs', 'Updater.cs', 'Game.cs'].map((f) => join(root, 'portable', f)), info], { stdio: 'pipe' })
  } catch (e) { throw new Error('The launcher did not compile:\n' + (e.stdout?.toString() || e.message)) } finally { rmSync(info, { force: true }) }
}

/** What an AI app is told about Map Studio and its tools (src/mcp/tools.ts), for the launcher to answer from. */
export async function aiAppManifest(v = version) {
  const { outputFiles } = await build({ entryPoints: [join(root, 'src', 'mcp', 'tools.ts')], bundle: true, write: false, format: 'esm', platform: 'neutral' })
  const { manifest } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
  return JSON.stringify(manifest(v))
}

/** Every file under a folder, as "a/b.c" -> bytes. */
function readTree(dir, prefix = '') {
  const files = {}
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) Object.assign(files, readTree(p, `${prefix}${e.name}/`))
    else files[prefix + e.name] = new Uint8Array(readFileSync(p))
  }
  return files
}

/** The source this was built from: every file git tracks, as it is now (a stray note beside them stays out). The pictures are in app/ already. */
function sourceZip() {
  const stray = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 1 << 26 }).toString().trim()
  if (stray) throw new Error('Files git doesn\'t know, so they may be private or missing from the source. Commit or remove them first:\n' + stray)
  const list = execFileSync('git', ['ls-files', '-z', '--cached'], { cwd: root, maxBuffer: 1 << 26 }).toString().split('\0').filter(Boolean)
  const files = {}
  for (const p of list) {
    if (/^(docs\/screenshots|public\/(textures|thumbs|samples))\//.test(p) || !existsSync(join(root, p))) continue
    files[p] = new Uint8Array(readFileSync(join(root, p)))
  }
  files['SOURCE.txt'] = new TextEncoder().encode(`The source code of SR1 Map Studio ${version}, desktop version.\n\nTo build it: copy app\\textures, app\\thumbs and app\\samples from the download into public\\ here, then with\nNode 22 or newer run "npm ci" and "npm run desktop" (docs\\DESKTOP.md).\n`)
  const bad = problems(files)
  if (bad.length) throw new Error('Not packing the source:\n  ' + bad.join('\n  '))
  return zipSync(files, { level: 9 })
}

/** The licences of what ships in app/: the npm packages in the build, and what runs the exporter. */
function thirdParty() {
  const parts = [`Other people's work in ${NAME} ${version}\n\nPyodide 0.27.2, Python compiled for the browser (MPL-2.0). Source: https://github.com/pyodide/pyodide/tree/0.27.2\nPython 3.12 (PSF License). https://docs.python.org/3.12/license.html\nStarter textures: Poly Haven (CC0). https://polyhaven.com/license\nMap-format code: Saints Reborn Map Converter by whompay (GPL-3.0-or-later).\n`]
  const seen = new Set()
  const visit = (name) => {
    if (seen.has(name)) return
    seen.add(name)
    const dir = join(root, 'node_modules', name)
    if (!existsSync(join(dir, 'package.json'))) return
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (name !== 'pyodide' && !name.startsWith('@types/')) {
      const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f))
      parts.push(`${'='.repeat(72)}\n${name} ${pkg.version} (${pkg.license})\n\n${file ? readFileSync(join(dir, file), 'utf8').trim() : String(pkg.homepage ?? '')}\n`)
    }
    if (name !== 'pyodide') Object.keys(pkg.dependencies ?? {}).forEach(visit)
  }
  Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies).forEach(visit)
  for (const whl of readdirSync(join(root, 'public', 'pyodide')).filter((f) => f.endsWith('.whl'))) {
    const inside = unzipSync(new Uint8Array(readFileSync(join(root, 'public', 'pyodide', whl))), { filter: (f) => /dist-info\/.*LICENSE/i.test(f.name) })
    parts.push(`${'='.repeat(72)}\n${whl}\n\n${Object.values(inside).map((b) => strFromU8(b).trim()).join('\n\n')}\n`)
  }
  return parts.join('\n')
}

const windowsText = (s) => s.replace(/\r?\n/g, '\r\n')

async function main() {
  const t0 = Date.now()
  // Maps someone made while trying the last build are theirs: kept, and never zipped.
  const data = join(out, 'data'), kept = join(release, 'data-kept')
  mkdirSync(release, { recursive: true })
  if (existsSync(data)) {
    if (existsSync(kept)) throw new Error(`Two sets of saved maps: ${data} and ${kept}. Move one of them away first.`)
    renameSync(data, kept)
  }
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })

  step('Site')
  run(process.execPath, ['scripts/bundle-python.mjs'])
  run(process.execPath, ['scripts/bundle-pyodide.mjs'])
  // Set empty rather than left out: these win over any .env file, so no server's address or key gets built in.
  const off = Object.fromEntries(['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_BACKEND', 'VITE_HUB', 'VITE_AUTH_PROVIDERS'].map((k) => [k, '']))
  run(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', relative(root, join(out, 'app')), '--emptyOutDir', '--logLevel', 'warn'], { ...off, VITE_PORTABLE: '1' })
  for (const f of ['index.html', 'pyodide/version.json', 'pyodide/pyodide.asm.wasm', 'py/studio.zip', 'textures/index.json']) if (!existsSync(join(out, 'app', f))) throw new Error(`The build has no ${f}: it would need the internet.`)
  writeFileSync(join(out, 'app', 'mcp.json'), await aiAppManifest())
  // Only link previews on other sites use it.
  rmSync(join(out, 'app', 'og.jpg'), { force: true })

  step('Launcher')
  compileLauncher(join(out, `${NAME}.exe`))

  step('Texts and source')
  writeFileSync(join(out, 'README.txt'), windowsText(readFileSync(join(root, 'portable', 'README.txt'), 'utf8')))
  writeFileSync(join(out, 'LICENSE.txt'), windowsText(readFileSync(join(root, 'LICENSE'), 'utf8')))
  writeFileSync(join(out, 'THIRD-PARTY.txt'), windowsText(thirdParty()))
  writeFileSync(join(out, 'source.zip'), sourceZip())

  step('Check and zip')
  const files = readTree(out)
  const bad = problems(files)
  if (bad.length) throw new Error('Not packing it:\n  ' + bad.join('\n  '))
  const zip = join(release, `SR1-Map-Studio-desktop-${version}.zip`)
  writeFileSync(zip, zipSync(Object.fromEntries(Object.entries(files).map(([p, b]) => [`${NAME}/${p}`, b])), { level: 9 }))
  if (existsSync(kept)) renameSync(kept, data)
  const mb = (n) => (n / 1e6).toFixed(1) + ' MB'
  console.log(`${Object.keys(files).length} files, ${mb(Object.values(files).reduce((n, b) => n + b.length, 0))} unzipped\n${zip}\n${mb(statSync(zip).size)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main()
