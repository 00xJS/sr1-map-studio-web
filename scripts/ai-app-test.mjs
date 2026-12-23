// Lets a free NVIDIA model build maps through the AI app tools, the way Claude or LM Studio would, and writes down how
// it went: where it used a tool wrongly, what was skipped, what it left standing alone, and the finished map's score.
// It is for improving the tools and their instructions (src/mcp/tools.ts), not for training a model.
//
//   node scripts/ai-app-test.mjs                      every task, on the build in release/
//   node scripts/ai-app-test.mjs --task docks --model openai/gpt-oss-20b
//   node scripts/ai-app-test.mjs --ask "a neon arena for 1v1"
//
// The key (free, build.nvidia.com) is read from NVIDIA_API_KEY, or from the file .env.nvidia here:
//   NVIDIA_API_KEY=nvapi-...
// That file is ignored by git and the build refuses to pack a key, so it stays on this PC. Everything the model is
// told (the request, the map, the pieces' names) goes to NVIDIA; pictures don't.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const opt = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback }
const MODEL = opt('model', 'openai/gpt-oss-20b'), EXE = opt('exe', join(root, 'release', 'SR1 Map Studio', 'SR1 Map Studio.exe')), STEPS = +opt('steps', 24)
const API = opt('api', 'https://integrate.api.nvidia.com/v1')

const TASKS = {
  docks: 'Make a run-down docks map for 8 players with a stairwell each team can fight over.',
  cover: 'Make a small downtown plaza for 6 players, then add more cover in the middle without blocking the spawns.',
  street: 'Make a suburbs map for 8 players and dress the streets with real game pieces: a bus stop, dumpsters and street lights on both sides.',
  weapons: 'Make an industrial lanes map for 10 players. Put a sniper rifle at each end and one rocket launcher in the middle.',
}

function key() {
  if (process.env.NVIDIA_API_KEY) return process.env.NVIDIA_API_KEY.trim()
  const f = join(root, '.env.nvidia')
  const k = existsSync(f) ? /^\s*NVIDIA_API_KEY\s*=\s*"?([^"\s]+)/m.exec(readFileSync(f, 'utf8'))?.[1] : ''
  if (!k) { console.error(`No key. Put NVIDIA_API_KEY=... in ${f} (get one free at build.nvidia.com), then run this again.`); process.exit(2) }
  return k
}

/** The desktop program as an AI app sees it. */
function connect() {
  if (!existsSync(EXE)) { console.error(`${EXE} isn't there. Run "npm run desktop" first.`); process.exit(2) }
  const app = spawn(EXE, ['--mcp', ...(opt('port') ? ['--port', opt('port')] : [])], { stdio: ['pipe', 'pipe', 'inherit'] })
  const waiting = new Map()
  let last = 0
  createInterface({ input: app.stdout }).on('line', (l) => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id) })
  app.on('exit', () => waiting.forEach((f) => f({ error: { message: 'the program stopped' } })))
  const ask = (method, params = {}) => new Promise((ok, no) => {
    const id = ++last
    waiting.set(id, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result)))
    app.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })
  return { ask, close: () => app.stdin.end() }
}

async function chat(auth, messages, tools) {
  for (let wait = 5; ; wait *= 2) {
    const r = await fetch(API + '/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' }, body: JSON.stringify({ model: MODEL, messages, tools, temperature: 0.3, max_tokens: 4096 }) })
    if (r.ok) return (await r.json()).choices[0].message
    // The free endpoint takes about 40 requests a minute.
    if ((r.status === 429 || r.status >= 500) && wait <= 40) { await new Promise((ok) => setTimeout(ok, wait * 1000)); continue }
    throw new Error(`NVIDIA answered ${r.status}: ${(await r.text()).slice(0, 300)}`)
  }
}

const words = (r) => r.content.map((c) => (c.type === 'text' ? c.text : '[a picture: this model can\'t see it]')).join('\n')

async function run(name, request, auth, mcp, about, out) {
  const tools = about.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }))
  const messages = [{ role: 'system', content: about.instructions }, { role: 'user', content: request }]
  const log = { task: name, request, model: MODEL, calls: [], errors: 0, skipped: 0, alone: 0, overlaps: 0, score: null, finished: false }
  for (let i = 0; i < STEPS; i++) {
    const m = await chat(auth, messages, tools)
    messages.push({ role: 'assistant', content: m.content ?? '', ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) })
    if (!m.tool_calls?.length) { log.finished = true; log.says = m.content; break }
    for (const c of m.tool_calls) {
      let text, bad = false
      try {
        const r = await mcp.ask('tools/call', { name: c.function.name, arguments: JSON.parse(c.function.arguments || '{}') })
        text = words(r); bad = !!r.isError
      } catch (e) { text = 'Error: ' + e.message; bad = true }
      if (bad) log.errors++
      if (/^Skipped: /m.test(text)) log.skipped++
      if (/^Looks wrong alone:/m.test(text)) log.alone++
      if (/^May overlap/m.test(text)) log.overlaps++
      log.calls.push({ tool: c.function.name, arguments: c.function.arguments, bad, answer: text.slice(0, 1500) })
      console.log(`  ${bad ? 'x' : '-'} ${c.function.name} ${(c.function.arguments || '').slice(0, 110)}`)
      messages.push({ role: 'tool', tool_call_id: c.id, content: text.slice(0, 12000) })
    }
  }
  // The same check and picture for every map, whether the model asked for them or not.
  const check = words(await mcp.ask('tools/call', { name: 'check_map', arguments: {} }))
  log.score = +(/Score (\d+)/.exec(check)?.[1] ?? NaN)
  const pic = (await mcp.ask('tools/call', { name: 'look', arguments: {} })).content.find((x) => x.type === 'image')
  if (pic) writeFileSync(join(out, name + '.jpg'), Buffer.from(pic.data, 'base64'))
  writeFileSync(join(out, name + '.json'), JSON.stringify({ ...log, check }, null, 1))
  return log
}

const auth = key()
const mine = opt('ask'), one = opt('task')
if (one && !TASKS[one]) { console.error('Tasks: ' + Object.keys(TASKS).join(', ')); process.exit(2) }
const tasks = mine ? { ask: mine } : one ? { [one]: TASKS[one] } : TASKS
const out = join(root, 'release', 'ai-app-tests', new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-'))
mkdirSync(out, { recursive: true })
const mcp = connect(), about = { ...(await mcp.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ai-app-test', version: '1' } })), ...(await mcp.ask('tools/list')) }
const rows = []
for (const [name, request] of Object.entries(tasks)) {
  console.log(`${name}: ${request}`)
  try { rows.push(await run(name, request, auth, mcp, about, out)) } catch (e) { console.log('  stopped: ' + e.message); rows.push({ task: name, calls: [], stopped: e.message }) }
}
console.table(rows.map((r) => ({ task: r.task, calls: r.calls.length, errors: r.errors, skipped: r.skipped, 'left alone': r.alone, overlaps: r.overlaps, finished: r.finished, score: r.score })))
console.log('Written to ' + out)
mcp.close()
