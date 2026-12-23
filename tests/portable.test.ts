// The portable version (npm run portable): what may go in the download, and the Windows launcher's file server, run
// for real on a small folder. The launcher needs Windows' own C# compiler, so those tests only run there.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    writeFileSync(join(dir, 'app', 'assets', 'a-1.js'), 'let a = 1')
    writeFileSync(join(dir, 'app', 'thumb (1).webp'), 'pic')
    writeFileSync(join(dir, 'secret.txt'), 'SECRET')
    exe = join(dir, 'SR1 Map Studio.exe')
    const { compileLauncher } = await import('../scripts/build-portable.mjs')
    compileLauncher(exe, '1.2.3')
    server = spawn(exe, ['--no-window', '--port', String(PORT)], { stdio: 'ignore' })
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
  it('keeps the page from reaching the internet', async () => {
    for (const p of ['/', '/assets/a-1.js']) {
      const csp = (await fetch(url(p))).headers.get('content-security-policy')!
      expect(csp).toContain("connect-src 'self' blob: data:")
      expect(csp).toContain("default-src 'self' blob: data:")
    }
  })
  it('knows itself, another copy and another program on its address', () => {
    const start = (from: string, port = PORT) => spawnSync(from, ['--no-window', '--port', String(port)], { encoding: 'utf8', timeout: 20_000 })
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
