// Proves the portable download works: unzips it into an empty folder, runs it with the internet cut off, and takes a
// new player's trip (data pack, generate, edit, check, walk, install, export), then closes it, opens it again and looks
// for the map. Run it from PowerShell or cmd (Edge won't start from Git Bash):
//   node scripts/prove-portable.mjs <the zip> <an empty folder> <SR1 Map Studio package folder> [--show]
// The browser gets no name lookups and a proxy that isn't there, so anything that needs the internet fails.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'

const [zip, dir, pack] = process.argv.slice(2).filter((a) => !a.startsWith('--')).map((p) => resolve(p))
const show = process.argv.includes('--show')
if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} isn't empty`)
mkdirSync(dir, { recursive: true })
const shots = join(dir, '_proof')
mkdirSync(shots)

const report = { seconds: {}, sizes: {}, contacted: [], outside: [], errors: [] }
const time = async (name, f) => { const t = performance.now(); const r = await f(); report.seconds[name] = +((performance.now() - t) / 1000).toFixed(1); console.log(name, report.seconds[name] + ' s'); return r }
const ensure = (ok, what) => { if (!ok) throw new Error('Not so: ' + what); console.log('  ok:', what) }

await time('unzip', () => execFileSync('tar', ['-xf', zip, '-C', dir]))
const app = join(dir, 'SR1 Map Studio')
report.sizes.zip = statSync(zip).size
const CDP = 9377, PORT = 41899
let launcher

/** Opens the program the way a double-click does (its window hidden unless --show) and waits for My maps. */
async function open() {
  const offline = `--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1" --proxy-server=127.0.0.1:9 --remote-debugging-port=${CDP}${show ? '' : ' --headless=new'}`
  launcher = spawn(join(app, 'SR1 Map Studio.exe'), ['--port', String(PORT), '--browser-args', offline], { cwd: dir, stdio: 'ignore' })
  let browser
  for (let i = 0; !browser; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP}`) } catch (e) { if (i > 200) throw e; await new Promise((r) => setTimeout(r, 100)) }
  }
  const context = browser.contexts()[0]
  let page
  for (let i = 0; !(page = context.pages().find((p) => p.url().includes(String(PORT)))); i++) { if (i > 200) throw new Error('no window opened'); await new Promise((r) => setTimeout(r, 100)) }
  page.on('pageerror', (e) => report.errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && report.errors.push(m.text().slice(0, 300)))
  page.on('response', (r) => { if (r.status() >= 400) report.errors.push(`${r.status()} ${r.url()}`) })
  page.on('request', (r) => { const u = new URL(r.url()); if (/^http|^ws/.test(u.protocol) && !report.contacted.includes(u.host)) report.contacted.push(u.host) })
  await page.getByRole('button', { name: /make your first map|new map/i }).first().waitFor()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: shots })
  return { browser, page }
}

/**
 * Connections to anywhere but this PC, by the program and everything it started, with the names of the processes. A
 * child must have started after its parent: Windows reuses process numbers, so an older program can seem to be one.
 */
function outside() {
  const ps = `$all=Get-CimInstance Win32_Process; $mine=@($all|?{$_.ProcessId -eq ${launcher.pid}}); for($i=0;$i -lt $mine.Count;$i++){$p=$mine[$i]; $mine+=@($all|?{$_.ParentProcessId -eq $p.ProcessId -and $_.CreationDate -ge $p.CreationDate -and $_.ProcessId -ne $p.ProcessId})}; ($mine|group Name|%{"$($_.Count) $($_.Name)"}) -join ', '; Get-NetTCPConnection -ErrorAction SilentlyContinue|%{$c=$_; $o=$mine|?{$_.ProcessId -eq $c.OwningProcess}; if($o -and $c.RemoteAddress -notin '127.0.0.1','0.0.0.0','::','::1'){"$($o.Name) $($c.State) $($c.RemoteAddress):$($c.RemotePort)"}}`
  const [names, ...found] = execFileSync('powershell', ['-NoProfile', '-Command', ps]).toString().trim().split(/\r?\n/)
  for (const f of found.filter(Boolean)) if (!report.outside.includes(f)) report.outside.push(f)
  return names
}

/** Closes the window and waits for the program to stop by itself. */
async function close({ browser, page }) {
  const ended = new Promise((r) => (launcher.exitCode === null ? launcher.once('exit', r) : r(launcher.exitCode)))
  await page.goto('about:blank')
  await page.close({ runBeforeUnload: false }).catch(() => {})
  if (!show) await browser.newBrowserCDPSession().then((c) => c.send('Browser.close')).catch(() => {})
  return Promise.race([ended, new Promise((_, no) => setTimeout(() => no(new Error('the program is still running 20 s after its window closed')), 20000))])
}

const downloaded = async (re) => { for (let i = 0; i < 600; i++) { const f = readdirSync(shots).find((n) => re.test(n)); if (f) return join(shots, f); await new Promise((r) => setTimeout(r, 200)) } throw new Error('no download ' + re) }
const shot = (page, name) => page.screenshot({ path: join(shots, name + '.png') })

try {
  let s = await time('first start', open)
  let { page } = s
  await shot(page, '1-home')
  ensure(await page.evaluate(() => isSecureContext && 'showDirectoryPicker' in window), 'folders can be picked (install in game, game library)')
  const reached = await page.evaluate(() => Promise.all(['https://sr1-mapstudio.netlify.app/', 'https://cdn.jsdelivr.net/', 'https://1.1.1.1/'].map((u) => fetch(u, { mode: 'no-cors' }).then(() => true, () => false))))
  ensure(!reached.some(Boolean), 'nothing on the internet can be reached')
  report.errors.length = 0 // those three failures

  const go = async (to) => { await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, to) }
  await go('/connect')
  await page.locator('#datapack input[type=file]').nth(1).setInputFiles(pack)
  await time('data pack', () => page.getByText(/Loaded \d+ files/).waitFor({ timeout: 120000 }))
  ensure(await page.getByText('needs the online version').isVisible(), 'the AI assistant is explained, not offered')
  await shot(page, '2-connect')

  await go('/')
  await page.getByRole('button', { name: /make your first map/i }).click()
  const dialog = page.getByRole('dialog')
  await time('generate a map', async () => {
    await dialog.getByRole('button', { name: /create this map/i }).first().click()
    await page.waitForURL(/\/editor\//, { timeout: 90000 })
    await page.getByRole('button', { name: /walk/i }).first().waitFor()
  })
  await page.waitForTimeout(4000)
  const tour = page.getByRole('button', { name: /skip/i }).first()
  if (await tour.isVisible().catch(() => false)) await tour.click()
  await shot(page, '3-editor')

  const count = async () => +(/IN YOUR MAP \((\d+)\)/i.exec(await page.locator('#side-panel').innerText())?.[1] ?? 0)
  const before = await count()
  await page.locator('#side-panel').getByRole('button', { name: 'Light', exact: true }).click()
  await page.waitForTimeout(500)
  if ((await count()) === before) await page.locator('canvas').first().click({ position: { x: 500, y: 520 } })
  await page.waitForTimeout(800)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  ensure((await count()) > before, `editing works (${before} things in the map, then ${await count()})`)

  await page.locator('#tab-check').click()
  await time('check the map', async () => {
    await page.getByRole('button', { name: /check my map/i }).first().click()
    await page.getByText(/\d+\/100/).first().waitFor({ timeout: 90000 })
  })
  const score = /(\d+)\/100/.exec(await page.locator('#side-panel').innerText())[1]
  console.log('  health', score); report.health = +score
  // Its textures as the check counts them (the number and its label come in either order).
  const panel = await page.locator('#side-panel').innerText()
  const tex = /textures \(mb\)\s*([\d.]+)/i.exec(panel) ?? /([\d.]+)(?:\s*\/\s*\d+)?\s*textures \(mb\)/i.exec(panel)
  report.textures = { counted: tex ? +tex[1] : null }
  await shot(page, '4-check')

  await page.getByRole('button', { name: /^🚶 walk$|^walk$/i }).first().click()
  await page.getByText(/walking the map/i).waitFor()
  await page.waitForTimeout(1500)
  await shot(page, '5-walk')
  await page.getByRole('button', { name: /stop walking/i }).click()

  // Install in game, into a folder of the page's own standing in for SaintsReborn/dist/maps (a script can't work the
  // folder picker).
  await page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('maps', { create: true }) })
  await page.getByRole('button', { name: /install in game/i }).first().click()
  await time('build and install', async () => {
    await dialog.getByRole('button', { name: /put it in my game/i }).click()
    await page.getByText('Your map is in the game!').or(page.getByText("It didn't build")).first().waitFor({ timeout: 280000 })
  })
  report.connections = outside()
  const installed = await page.evaluate(async () => {
    const out = {}
    const walk = async (d, at) => { for await (const h of d.values()) h.kind === 'file' ? (out[at + h.name] = (await h.getFile()).size) : await walk(h, at + h.name + '/') }
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('maps'), '')
    return out
  })
  await shot(page, '6-installed')
  ensure(Object.keys(installed).some((f) => /levels\/.*\.bbchunk_xbox2$/.test(f)), `installed ${Object.keys(installed).length} files`)
  await dialog.getByRole('button', { name: /download a copy/i }).click()
  const map = await downloaded(/^(?!.*sr1map).*\.zip$/)
  const inside = unzipSync(new Uint8Array(readFileSync(map)))
  report.map = Object.fromEntries(Object.entries(inside).map(([k, v]) => [k, v.length]))
  ensure(Object.keys(inside).length === Object.keys(installed).length, 'the downloaded zip holds the same files')
  // The biggest map known to load has 25.3 MB of textures (src/lib/textureFit.ts keeps built maps to 24).
  report.textures.exported = Math.max(...Object.entries(report.map).filter(([k]) => /\.peg_xbox2$/.test(k)).map(([, v]) => v)) / 1e6
  ensure(report.textures.exported <= 25 && Math.abs(report.textures.exported - report.textures.counted) < 0.2, `its textures fit the game: ${report.textures.exported.toFixed(1)} MB exported, ${report.textures.counted} counted`)
  await dialog.getByRole('button', { name: /back to editing/i }).click()
  await page.waitForTimeout(1500)

  await go('/')
  await page.getByRole('button', { name: 'Backup' }).first().click()
  const backup = await downloaded(/\.sr1map\.zip$/)
  ensure(statSync(backup).size > 1000, 'a backup saves')
  await shot(page, '7-my-maps')
  await time('close', () => close(s))
  ensure(launcher.exitCode === 0, 'closing the window stops the program')

  s = await time('next start', open)
  page = s.page
  ensure(await page.getByText('Downtown City blocks').first().isVisible(), 'the map is still there after closing')
  await page.getByRole('button', { name: /open or import/i }).first().click()
  await page.locator('input[type=file][accept*=".json"]').first().setInputFiles(backup)
  await page.waitForURL(/\/editor\//, { timeout: 60000 })
  ensure(true, 'a backup opens as a map')
  await page.waitForTimeout(2500)
  outside()
  await close(s)
  const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0)
  report.sizes.data = size(join(app, 'data'))
  report.sizes.unzipped = size(app) - report.sizes.data
  ensure(report.contacted.every((h) => h === `127.0.0.1:${PORT}`), 'the page only ever asked this PC for anything')
  // Edge makes connections of its own in any window (to Microsoft's servers, past the proxy given here): reported, not
  // counted against the program.
  ensure(!report.outside.some((o) => !/^(msedge|chrome)\.exe /.test(o)), 'the program itself connected to nothing but this PC')
  // The logo wall's texture has no small picture (public/textures/thumbs); the site asks for it too.
  const known = (e) => /textures\/thumbs\/saints_reborn_wall\.jpg/.test(e) || /^Failed to load resource/.test(e)
  ensure(report.errors.every(known), 'no errors on the page')
  console.log('\nPROVEN')
} catch (e) {
  console.error('\nFAILED:', e.message)
  process.exitCode = 1
  launcher?.exitCode === null && execFileSync('taskkill', ['/PID', String(launcher.pid), '/T', '/F'])
}
writeFileSync(join(shots, 'report.json'), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report, null, 1))
process.exit()
