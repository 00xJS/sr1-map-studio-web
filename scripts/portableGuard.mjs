// What may never be in the portable download: files from the game, and secrets. Checked on every file the build is
// about to zip (scripts/build-portable.mjs), and tested in tests/portable.test.ts.

/** The only kinds of file app/ may hold. A game file (.vpp_xbox2, .bbchunk_xbox2, .xtbl, .cts…) is none of them. */
const APP_KINDS = /\.(html|js|css|json|svg|jpg|png|webp|wasm|whl|zip|txt|md|woff2)$/i
const GAME_FILE = /(_xbox2|\.(vpp|xtbl|cts|bbchunk|peg|xsb|xwb|exe|dll))$/i

const SECRETS = [
  [/eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/, 'a signed key (JWT)'],
  [/\bsb_(secret|publishable)_[\w-]{10,}/, 'a Supabase key'],
  [/https:\/\/[a-z0-9]{20}\.supabase\.co/, 'the address of a Supabase project'],
  [/\bnvapi-[A-Za-z0-9_-]{40,}/, 'an NVIDIA key'],
  [/\b(ghp|gho|github_pat)_[A-Za-z0-9_]{30,}/, 'a GitHub token'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
]

const TEXT = /\.(html|js|mjs|ts|mts|tsx|css|json|svg|txt|md|py|toml|sql|lua|ini|yml|example|cs)$/i

/** What is wrong with one file, or null. `path` uses forward slashes, from the package's root. */
export function problem(path, bytes) {
  const name = path.split('/').pop()
  if (path.startsWith('app/') && (GAME_FILE.test(name) || !APP_KINDS.test(name))) return `${path}: this kind of file isn't allowed in the package`
  if (!path.startsWith('app/') && GAME_FILE.test(name) && name !== 'SR1 Map Studio.exe') return `${path}: looks like a game file`
  if (/(^|\/)\.env/.test(path) && name !== '.env.example') return `${path}: settings files can hold keys`
  // The game's own containers, whatever the file is called: a packfile starts with this number.
  if (bytes.length > 4 && ((bytes[0] === 0x51 && bytes[1] === 0x89 && bytes[2] === 0x0a && bytes[3] === 0xce) || (bytes[0] === 0xce && bytes[1] === 0x0a && bytes[2] === 0x89 && bytes[3] === 0x51))) return `${path}: is a Saints Row packfile`
  if (TEXT.test(name) || !name.includes('.')) {
    const text = new TextDecoder('utf-8').decode(bytes)
    for (const [re, what] of SECRETS) if (re.test(text)) return `${path}: contains ${what}`
  }
  return null
}

export const problems = (files) => Object.entries(files).map(([p, b]) => problem(p, b)).filter(Boolean)
