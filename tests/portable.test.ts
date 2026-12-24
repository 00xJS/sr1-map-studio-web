// The desktop version (npm run desktop): what may go in the download, and the Windows launcher's file server, run
// for real on a small folder. The launcher needs Windows' own C# compiler, so those tests only run there.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { problem } from '../scripts/portableGuard.mjs'

const bytes = (s: string) => new TextEncoder().encode(s)

describe('what may go in the download', () => {
  it('takes the site and its texts', () => {
    for (const p of ['app/index.html', 'app/assets/index-abc.js', 'app/pyodide/pyodide.asm.wasm', 'app/textures/CREDITS.md', 'README.txt', 'SR1 Map Studio.exe']) expect(problem(p, bytes('hello'))).toBeNull()
  })
  it('refuses game files, by name or by what they are', () => {
    for (const p of ['app/a.vpp_xbox2', 'app/maps/m.bbchunk_xbox2', 'app/x.peg_xbox2', 'app/weapons.xtbl', 'app/spawns.cts', 'extra/a.peg_xbox2', 'app/other.exe', 'app/unknown.bin']) expect(problem(p, bytes('x')), p).toMatch(/.+/)
    expect(problem('app/data.zip', new Uint8Array([0x51, 0x89, 0x0a, 0xce, 0, 0, 0, 3]))).toMatch(/packfile/)
  })
  it('refuses keys and settings files', () => {
    expect(problem('.env', bytes(''))).toMatch(/settings/)
    expect(problem('.env.local', bytes(''))).toMatch(/settings/)
    expect(problem('.env.example', bytes('VITE_SUPABASE_URL='))).toBeNull()
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJyb2xlIjoiYW5vbiJ9', 'c2lnbmF0dXJlLWhlcmU'].join('.')
    expect(problem('app/assets/a.js', bytes(`k="${jwt}"`))).toMatch(/signed key/)
    expect(problem('app/assets/a.js', bytes('https://' + 'abcdefghij'.repeat(2) + '.supabase.co'))).toMatch(/Supabase/)
    expect(problem('app/assets/a.js', bytes('nvapi-' + 'a1'.repeat(30)))).toMatch(/NVIDIA/)
  })
})

const CSC = 'C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe'
describe.skipIf(process.platform !== 'win32' || !existsSync(CSC))('the launcher', () => {
  const PORT = 41950 + Math.floor(Math.random() * 40)
  let dir: string, exe: string, server: ChildProcess
  const url = (p: string) => `http://127.0.0.1:${PORT}${p}`
  /** One raw request: fetch() tidies up addresses before sending them, and won't set Host. */
  const raw = (request: string) => new Promise<string>((resolve, reject) => {
    const s = connect(PORT, '127.0.0.1', () => s.write(request))
    let out = ''
    s.on('data', (d) => { out += d.toString('latin1') })
    s.on('end', () => resolve(out)); s.on('error', reject)
  })
  const get = (path: string, host = `127.0.0.1:${PORT}`, method = 'GET') => raw(`${method} ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portable-'))
    mkdirSync(join(dir, 'app', 'assets'), { recursive: true })
    writeFileSync(join(dir, 'app', 'index.html'), '<title>studio</title>')
    writeFileSync(join(dir, 'app', 'mcp.json'), JSON.stringify({ serverInfo: { name: 't', version: '1' }, instructions: 'Hi “there”', tools: [{ name: 'look', inputSchema: { type: 'object' } }] }))
    writeFileSync(join(dir, 'app', 'assets', 'a-1.js'), 'let a = 1')
    writeFileSync(join(dir, 'app', 'thumb (1).webp'), 'pic')
    writeFileSync(join(dir, 'secret.txt'), 'SECRET')
    exe = join(dir, 'SR1 Map Studio.exe')
    const { compileLauncher } = await import('../scripts/build-portable.mjs')
    compileLauncher(exe, '1.2.3')
    server = spawn(exe, ['--no-window', '--no-game', '--port', String(PORT)], { stdio: 'ignore' })
    for (let i = 0; i < 100; i++) { if (await fetch(url('/')).then(() => true, () => false)) return; await new Promise((r) => setTimeout(r, 50)) }
    throw new Error('the launcher did not start')
  }, 60_000)
  afterAll(async () => {
    if (server?.exitCode === null) { const gone = new Promise((r) => server.once('exit', r)); server.kill(); await gone }
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })

  it('serves the site, and its own pages by any address', async () => {
    const r = await fetch(url('/'))
    expect(await r.text()).toBe('<title>studio</title>')
    expect(r.headers.get('content-type')).toContain('text/html')
    for (const p of ['/editor/abc-123', '/about', '/play/s/tok?x=1']) expect(await (await fetch(url(p))).text(), p).toBe('<title>studio</title>')
    const js = await fetch(url('/assets/a-1.js'))
    expect(js.headers.get('content-type')).toContain('javascript')
    expect(js.headers.get('cache-control')).toContain('immutable')
    expect(await (await fetch(url('/thumb%20(1).webp?v=2'))).text()).toBe('pic')
  })
  it('says "not found" instead of a page for files and for the site\'s online services', async () => {
    for (const p of ['/assets/gone', '/assets/gone.js', '/textures/none.jpg', '/api/ai', '/api/share']) expect((await fetch(url(p))).status, p).toBe(404)
  })
  it('asks again after an update, and sends nothing when the file is the same', async () => {
    const r = await fetch(url('/'))
    expect(r.headers.get('cache-control')).toBe('no-cache')
    const again = await raw(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\nIf-None-Match: ${r.headers.get('etag')}\r\nConnection: close\r\n\r\n`)
    expect(again).toMatch(/^HTTP\/1\.1 304 /)
    expect(again).not.toContain('studio')
  })
  it('never reads outside the app folder', async () => {
    for (const p of ['/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/..%5csecret.txt', '/assets/../../secret.txt', '/C:/Windows/win.ini', '/c:%5cWindows%5cwin.ini', '//127.0.0.1/c$/Windows/win.ini', '/index.html::$DATA', '/.../secret.txt', '/con', '/%00', '/%']) {
      const r = await get(p)
      expect(r, p).not.toContain('SECRET')
      expect(r, p).not.toContain('[fonts]')
    }
    expect(await get('/../secret.txt')).toMatch(/^HTTP\/1\.1 404 /)
  })
  it('only answers this PC\'s own address, and only reads', async () => {
    expect(await get('/', 'evil.example')).toMatch(/^HTTP\/1\.1 403 /)
    expect(await get('/', `evil.example:${PORT}`)).toMatch(/^HTTP\/1\.1 403 /)
    for (const m of ['POST', 'PUT', 'DELETE', 'OPTIONS']) expect(await get('/', undefined, m), m).toMatch(/^HTTP\/1\.1 405 /)
    const head = await get('/', undefined, 'HEAD')
    expect(head).toMatch(/^HTTP\/1\.1 200 /)
    expect(head).not.toContain('studio')
  })
  // ---- AI apps ----
  const post = (path: string, body: string, headers: Record<string, string> = {}) => fetch(url(path), { method: 'POST', body, headers: { 'content-type': 'application/json', ...headers } })
  const rpc = (method: string, params: object = {}, id: unknown = 1) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
  /** A window that answers one call. */
  const window1 = async (answer: (call: { name: string; arguments: unknown }) => object) => {
    const r = await post('/__portable/next', '', { 'X-Map-Studio': '1', 'X-Window': 'w1' })
    const t = await r.text(), space = t.indexOf(' ')
    await post('/__portable/reply', t.slice(0, space) + ' ' + JSON.stringify(answer(JSON.parse(t.slice(space)))), { 'X-Map-Studio': '1' })
  }
  it('tells an AI app what it is and what it can do', async () => {
    const hello = await (await post('/mcp', rpc('initialize', { protocolVersion: '2025-03-26' }, 'a"1'))).json()
    expect(hello).toMatchObject({ jsonrpc: '2.0', id: 'a"1', result: { protocolVersion: '2025-03-26', instructions: 'Hi “there”', serverInfo: { name: 't' }, capabilities: { tools: {} } } })
    expect((await (await post('/mcp', rpc('initialize', { protocolVersion: '1999-01-01' }))).json()).result.protocolVersion).toBe('2025-11-25')
    expect((await (await post('/mcp', rpc('tools/list'))).json()).result.tools).toEqual([{ name: 'look', inputSchema: { type: 'object' } }])
    expect((await post('/mcp', JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))).status).toBe(202)
    expect((await (await post('/mcp', '{nope')).json()).error.code).toBe(-32700)
    expect((await (await post('/mcp', rpc('tools/call', { name: 'format_disk' }))).json()).error.code).toBe(-32602)
    expect((await (await post('/mcp', rpc('resources/list'))).json()).error.code).toBe(-32601)
  })
  it('hands a tool call to the window and its answer back', async () => {
    const done = window1((c) => ({ content: [{ type: 'text', text: `ran ${c.name} ${JSON.stringify(c.arguments)} é` }] }))
    const r = await (await post('/mcp', rpc('tools/call', { name: 'look', arguments: { x: 1.5, note: 'ü' } }, 7))).json()
    await done
    expect(r).toEqual({ jsonrpc: '2.0', id: 7, result: { content: [{ type: 'text', text: 'ran look {"x":1.5,"note":"ü"} é' }] } })
  })
  it('does the same over standard input and output, one line each', async () => {
    const app = spawn(exe, ['--mcp', '--port', String(PORT)])
    let out = ''
    app.stdout.on('data', (d) => { out += d.toString('utf8') })
    const lines = async (n: number) => { for (let i = 0; i < 200 && out.split('\n').length <= n; i++) await new Promise((r) => setTimeout(r, 50)); return out.trim().split('\n').map((l) => JSON.parse(l)) }
    app.stdin.write(rpc('initialize', {}, 1) + '\n' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
    expect((await lines(1))[0]).toMatchObject({ id: 1, result: { serverInfo: { name: 't' } } })
    const done = window1((c) => ({ content: [{ type: 'text', text: 'line one\nline two ' + JSON.stringify(c.arguments) }] }))
    app.stdin.write(rpc('tools/call', { name: 'look', arguments: { place: 'Señor' } }, 2) + '\n')
    await done
    expect((await lines(2))[1]).toMatchObject({ id: 2, result: { content: [{ text: 'line one\nline two {"place":"Señor"}' }] } })
    const gone = new Promise((r) => app.once('exit', r))
    app.stdin.end()
    expect(await gone).toBe(0)
  }, 30_000)
  it('keeps other sites out of all of it', async () => {
    const send = (path: string, headers: string) => raw(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${PORT}\r\n${headers}Content-Length: 2\r\nConnection: close\r\n\r\n{}`)
    const evil = 'Origin: https://evil.example\r\n'
    for (const p of ['/mcp', '/__portable/call', '/__portable/next', '/__portable/update/check', '/__portable/update/restart']) {
      expect(await send(p, evil + 'Content-Type: application/json\r\nX-Map-Studio: 1\r\n'), p).toMatch(/^HTTP\/1\.1 403 /)
      // What a page can send without asking first: no JSON type and no header of ours.
      expect(await send(p, 'Content-Type: text/plain\r\n'), p).toMatch(/^HTTP\/1\.1 403 /)
    }
    expect(await get('/mcp', undefined, 'OPTIONS')).toMatch(/^HTTP\/1\.1 405 /)
    expect(await get('/mcp')).toMatch(/^HTTP\/1\.1 405 /)
  })
  it('won\'t restart into an update there isn\'t', async () => {
    expect((await post('/__portable/update/restart', '', { 'X-Map-Studio': '1' })).status).toBe(409)
    expect(await (await post('/__portable/update/status', '', { 'X-Map-Studio': '1' })).json()).toMatchObject({ version: '1.2.3', state: 'idle', program: exe })
  })

  it('keeps the page from reaching the internet', async () => {
    for (const p of ['/', '/assets/a-1.js']) {
      const csp = (await fetch(url(p))).headers.get('content-security-policy')!
      expect(csp).toContain("connect-src 'self' blob: data:")
      expect(csp).toContain("default-src 'self' blob: data:")
    }
  })
  it('knows itself, another copy and another program on its address', () => {
    const start = (from: string, port = PORT) => spawnSync(from, ['--no-window', '--no-game', '--port', String(port)], { encoding: 'utf8', timeout: 20_000 })
    // The same copy, opened twice: the second one leaves it to the first.
    expect(start(exe).status).toBe(0)
    const other = mkdtempSync(join(tmpdir(), 'portable-'))
    try {
      const exe2 = join(other, 'SR1 Map Studio.exe')
      writeFileSync(exe2, readFileSync(exe))
      const bare = start(exe2)
      expect(bare.status).toBe(1)
      expect(bare.stderr).toMatch(/Unzip the whole download/)
      mkdirSync(join(other, 'app'))
      writeFileSync(join(other, 'app', 'index.html'), 'x')
      const second = start(exe2)
      expect(second.status).toBe(1)
      expect(second.stderr).toMatch(/Another copy of Map Studio is already open/)
    } finally { rmSync(other, { recursive: true, force: true, maxRetries: 10 }) }
  })
})

describe.skipIf(process.platform !== 'win32' || !existsSync(CSC))('an update', () => {
  const PORT = 41800 + Math.floor(Math.random() * 40), TOP = 'SR1 Map Studio/'
  let dir: string, exe: string, next: Uint8Array, feed: ReturnType<typeof createServer>, at: string
  let release: { tag: string; zip: Uint8Array; digest?: string } | null = null
  /** Other releases on the same page, before and after the desktop one. */
  let others: object[] = []
  const running = () => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.text(), () => '')
  const ask = async (what: string) => (await fetch(`http://127.0.0.1:${PORT}/__portable/update/${what}`, { method: 'POST', headers: { 'X-Map-Studio': '1' } }))
  /** Asks, then waits until it is no longer busy. */
  const settle = async (what: string) => {
    await ask(what)
    for (let i = 0; i < 200; i++) { const s = await (await ask('status')).json(); if (!/ing$/.test(s.state)) return s; await new Promise((r) => setTimeout(r, 50)) }
    throw new Error('still busy')
  }
  const start = async () => {
    spawn(exe, ['--no-window', '--no-game', '--port', String(PORT), '--update-feed', at + '/releases'], { stdio: 'ignore' })
    for (let i = 0; i < 100 && !(await running()); i++) await new Promise((r) => setTimeout(r, 50))
  }
  /** Stops whichever program answers on this test's own port (after an update it isn't the one started here). */
  const stop = () => spawnSync('powershell', ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }`])
  const pack = (files: Record<string, Uint8Array>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [TOP + k, v])))
  const whole = () => ({ 'SR1 Map Studio.exe': next, 'app/index.html': bytes('new'), 'app/mcp.json': bytes('{}'), 'README.txt': bytes('new readme') })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portable-up-'))
    exe = join(dir, 'SR1 Map Studio.exe')
    const { compileLauncher } = await import('../scripts/build-portable.mjs')
    compileLauncher(exe, '2.0.10')
    next = new Uint8Array(readFileSync(exe))
    compileLauncher(exe, '2.0.9')
    for (const d of ['app', 'data']) mkdirSync(join(dir, d))
    writeFileSync(join(dir, 'app', 'index.html'), 'old')
    writeFileSync(join(dir, 'app', 'gone.js'), 'only in the old one')
    writeFileSync(join(dir, 'app', 'mcp.json'), '{}')
    writeFileSync(join(dir, 'data', 'map.txt'), 'my map')
    feed = createServer((q, a) => {
      if (!release) { a.end(JSON.stringify(others)); return }
      if (q.url === '/zip') { a.end(release.zip); return }
      const digest = 'digest' in release ? release.digest : 'sha256:' + createHash('sha256').update(release.zip).digest('hex')
      const mine = { tag_name: release.tag, body: 'Better maps', html_url: at, assets: [{ name: 'notes.txt' }, { name: `SR1-Map-Studio-desktop-${release.tag.slice(1)}.zip`, size: release.zip.length, digest, browser_download_url: at + '/zip' }] }
      a.end(JSON.stringify([...others, mine, ...others]))
    })
    await new Promise<void>((r) => feed.listen(0, '127.0.0.1', r))
    at = `http://127.0.0.1:${(feed.address() as { port: number }).port}`
    await start()
  }, 60_000)
  afterAll(() => { stop(); feed?.close(); if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 }) })

  it('says when there is none, and when this is the newest', async () => {
    expect((await settle('check')).state).toBe('none')
    release = { tag: 'v2.0.9', zip: pack(whole()) }
    expect(await settle('check')).toMatchObject({ state: 'current', latest: '2.0.9' })
  })
  it('only counts finished desktop releases', async () => {
    const zip = (v: string) => [{ name: `SR1-Map-Studio-desktop-${v}.zip`, size: 1, browser_download_url: at + '/zip' }]
    others = [
      { tag_name: 'v9.0.0', assets: [{ name: 'game-mod.zip' }] },
      { tag_name: 'mod-v9.0.1', assets: zip('9.0.1') },
      { tag_name: 'v9.0.2', assets: zip('2.0.1') },
      { tag_name: 'v9.0.3', draft: true, assets: zip('9.0.3') },
      { tag_name: 'v9.0.4', prerelease: true, assets: zip('9.0.4') },
      { tag_name: 'v2.0.3', assets: zip('2.0.3') },
    ]
    expect(await settle('check')).toMatchObject({ state: 'current', latest: '2.0.9' })
    release = null
    others = others.slice(0, 5)
    expect((await settle('check')).state).toBe('none')
    others = []
  })
  it('refuses a damaged one, one with no checksum, and one that writes where it shouldn\'t', async () => {
    const bad: [string, NonNullable<typeof release>, RegExp][] = [
      ['damaged', { tag: 'v2.0.10', zip: pack(whole()), digest: 'sha256:' + '0'.repeat(64) }, /damaged/],
      ['unchecked', { tag: 'v2.0.10', zip: pack(whole()), digest: undefined }, /no checksum/],
      ['climbing out', { tag: 'v2.0.10', zip: pack({ ...whole(), '../evil.txt': bytes('x') }) }, /doesn't belong/],
      ['over the maps', { tag: 'v2.0.10', zip: pack({ ...whole(), 'data/map.txt': bytes('x') }) }, /doesn't belong/],
      ['half', { tag: 'v2.0.10', zip: pack({ 'app/index.html': bytes('new') }) }, /isn't complete/],
    ]
    for (const [name, r, why] of bad) {
      release = r
      expect((await settle('check')).state, name).toBe('available')
      const s = await settle('download')
      expect(s.state, name).toBe('error')
      expect(s.error, name).toMatch(why)
    }
    expect(await running()).toBe('old')
    expect(readFileSync(join(dir, 'data', 'map.txt'), 'utf8')).toBe('my map')
  }, 30_000)
  it('goes in when Map Studio restarts, and leaves the maps alone', async () => {
    release = { tag: 'v2.0.10', zip: pack(whole()) }
    expect(await settle('check')).toMatchObject({ state: 'available', latest: '2.0.10', notes: 'Better maps' })
    expect((await settle('download')).state).toBe('ready')
    expect(await running(), 'nothing changes before the restart').toBe('old')
    expect((await ask('restart')).status).toBe(202)
    for (let i = 0; i < 200 && (await running()) !== 'new'; i++) await new Promise((r) => setTimeout(r, 100))
    expect(await running()).toBe('new')
    expect((await (await ask('status')).json()).version).toBe('2.0.10')
    expect((await settle('check')).state).toBe('current')
    expect(existsSync(join(dir, 'app', 'gone.js'))).toBe(false)
    expect(readFileSync(join(dir, 'README.txt'), 'utf8')).toBe('new readme')
    expect(readFileSync(join(dir, 'data', 'map.txt'), 'utf8')).toBe('my map')
  }, 60_000)
  it('puts back an update that was cut off halfway', async () => {
    stop()
    for (let i = 0; i < 100 && (await running()); i++) await new Promise((r) => setTimeout(r, 50))
    mkdirSync(join(dir, 'update-old-5'))
    renameSync(join(dir, 'app'), join(dir, 'update-old-5', 'app'))
    await start()
    expect(await running()).toBe('new')
    expect(existsSync(join(dir, 'update-old-5'))).toBe(false)
  }, 30_000)
})

describe.skipIf(process.platform !== 'win32' || !existsSync(CSC))('the player\'s game', () => {
  const PORT = 41700 + Math.floor(Math.random() * 40)
  let dir: string, game: string, server: ChildProcess
  const ask = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${PORT}/__portable/game${path}`, { ...init, headers: { 'X-Map-Studio': '1', ...(init.headers as object) } })
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'portable-game-'))
    game = join(dir, 'My Games', 'SaintsReborn')
    for (const d of ['dist/game/packfiles', 'dist/maps/Dust/levels', 'dist/mods']) mkdirSync(join(game, d), { recursive: true })
    writeFileSync(join(game, 'dist/game/packfiles/misc2.vpp_xbox2'), '0123456789')
    writeFileSync(join(game, 'dist/game/packfiles/notes.txt'), 'SECRET')
    writeFileSync(join(game, 'dist/maps/Dust/levels/dust.cts'), 'spawns')
    writeFileSync(join(game, 'dist/maps/Dust/levels/sf_0123456789ab.peg_xbox2'), 'old')
    writeFileSync(join(game, 'dist/friends.txt'), 'SECRET')
    const home = join(dir, 'studio')
    for (const d of ['app', 'data', 'SR1_Map_Studio_v1.13/native_glass']) mkdirSync(join(home, d), { recursive: true })
    writeFileSync(join(home, 'app/index.html'), 'x')
    writeFileSync(join(home, 'SR1_Map_Studio_v1.13/native_glass/pane.obj'), 'pane')
    // The folder it was shown before, by the maps folder inside it.
    writeFileSync(join(home, 'data/game-folder.txt'), join(game, 'dist', 'maps'))
    const { compileLauncher } = await import('../scripts/build-portable.mjs')
    compileLauncher(join(home, 'SR1 Map Studio.exe'), '1.0.0')
    server = spawn(join(home, 'SR1 Map Studio.exe'), ['--no-window', '--no-game', '--port', String(PORT)], { stdio: 'ignore' })
    for (let i = 0; i < 100; i++) { if (await ask('').then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 50)) }
    throw new Error('the launcher did not start')
  }, 60_000)
  afterAll(async () => {
    if (server?.exitCode === null) { const gone = new Promise((r) => server.once('exit', r)); server.kill(); await gone }
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  })

  it('is found from a folder inside it, with its packfiles, its maps and the package beside Map Studio', async () => {
    const g = await (await ask('')).json()
    expect(g).toMatchObject({ folder: game, maps: join(game, 'dist', 'maps'), packs: { 'misc2.vpp_xbox2': { size: 10 } }, package: { name: 'SR1_Map_Studio_v1.13', files: [{ path: 'SR1_Map_Studio_v1.13/native_glass/pane.obj', size: 4 }] } })
    expect(Object.keys(g.packs)).toEqual(['misc2.vpp_xbox2'])
    expect(await (await ask('/package/0')).text()).toBe('pane')
    expect((await ask('/package/1')).status).toBe(404)
  })
  it('gives a packfile a piece at a time', async () => {
    const r = await ask('/pack/misc2.vpp_xbox2', { headers: { Range: 'bytes=2-5' } })
    expect([r.status, r.headers.get('content-range'), await r.text()]).toEqual([206, 'bytes 2-5/10', '2345'])
    expect(await (await ask('/pack/misc2.vpp_xbox2', { headers: { Range: 'bytes=8-99' } })).text()).toBe('89')
    expect((await ask('/pack/misc2.vpp_xbox2', { headers: { Range: 'bytes=10-12' } })).status).toBe(416)
  })
  it('lists, writes and replaces maps, and clears an old export\'s leftovers', async () => {
    expect((await (await ask('/list')).json()).map((x: { name: string }) => x.name)).toEqual(['Dust'])
    const put = (p: string, body: string | Uint8Array) => ask('/write/' + p, { method: 'POST', body })
    expect((await put('My%20Map/levels/my.bbchunk_xbox2', new Uint8Array([0, 255, 13, 10]))).status).toBe(200)
    expect([...readFileSync(join(game, 'dist/maps/My Map/levels/my.bbchunk_xbox2'))]).toEqual([0, 255, 13, 10])
    expect((await put('Dust/levels/dust.cts', 'new spawns')).status).toBe(200)
    expect(await (await ask('/map/Dust/levels/dust.cts')).text()).toBe('new spawns')
    expect((await ask('/remove/Dust/levels/sf_0123456789ab.peg_xbox2', { method: 'POST' })).status).toBe(200)
    expect((await ask('/remove/Dust/levels/dust.cts', { method: 'POST' })).status).toBe(403)
    expect((await (await ask('/list/Dust/levels')).json())).toEqual([{ name: 'dust.cts', kind: 'file', size: 10, modified: expect.any(Number) }])
  })
  it('reads and writes nothing else of it', async () => {
    for (const p of ['/pack/notes.txt', '/pack/..%2f..%2ffriends.txt', '/pack/..%5c..%5cfriends.txt', '/map/..%2ffriends.txt', '/map/Dust/..%2f..%2f..%2ffriends.txt', '/map/Dust/../../friends.txt', '/map/C:%2fWindows%2fwin.ini', '/list/Dust%2f..%2f..', '/list/..%2f..'])
      expect((await ask(p)).status, p).toBe(404)
    for (const p of ['..%2fmods%2fevil.txt', 'Dust/evil.exe', 'Dust/evil.lua', 'Dust/patch.dll', 'loose.txt', 'Dust/con.txt', 'Dust/a.txt:b.txt', 'Dust/..%5c..%5cx.txt', 'Dust/x.txt.'])
      expect((await ask('/write/' + p, { method: 'POST', body: 'x' })).status, p).toBe(403)
    expect(existsSync(join(game, 'dist/mods/evil.txt'))).toBe(false)
  })
  it('is only for Map Studio\'s own page', async () => {
    for (const p of ['', '/list', '/pack/misc2.vpp_xbox2']) expect((await fetch(`http://127.0.0.1:${PORT}/__portable/game${p}`)).status, p).toBe(403)
    expect((await ask('/write/Dust/x.txt', { method: 'POST', body: 'x', headers: { Origin: 'https://evil.example' } })).status).toBe(403)
  })
})

it('starts other programs without sharing its port or an AI app\'s pipes with them', () => {
  for (const f of ['Launcher.cs', 'Mcp.cs', 'Updater.cs', 'Game.cs']) expect(readFileSync(`portable/${f}`, 'utf8'), f).not.toContain('UseShellExecute = false')
})
