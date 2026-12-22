// The mission's on-screen text. The game never prints text straight from a script: a script names a tag, the tag
// (mission_help.xtbl) names a string key, and the string files hold the words, one file per language. The mod adds
// all three. Keys follow the game's own pattern: MSN_<NAME>_DISPLAY_NAME is the name it shows for a mission.
import type { Mission } from './model'

/** One line of text: the tag scripts use ('' for keys only the game looks up), its string key and the words. */
export interface TextLine { tag: string; key: string; text: string }

/**
 * Text as the string files can hold it: one line, no percent signs (the game fills those in), no backslashes or
 * angle brackets (its line breaks and colours), and only Latin letters, which its fonts have.
 */
export const cleanText = (s: string) => s.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
  .replace(/\s/g, ' ').replace(/[%\\<>]/g, '').replace(/[^\x20-\x7e\xa1-\xff]/g, '').replace(/ +/g, ' ').trim()

export function missionText(m: Mission): TextLine[] {
  const p = m.slot, k = 'MSN_' + m.slot.toUpperCase()
  const name = cleanText(m.name) || 'Mission'
  const out: TextLine[] = [
    { tag: '', key: k + '_DISPLAY_NAME', text: name },
    { tag: '', key: k + '_STORY', text: cleanText(`${name}${m.author ? ', a mission by ' + m.author : ''}. Made with SR1 Map Studio.`) },
    { tag: '', key: k + '_AGAIN', text: cleanText(`play ${name} again`) },
    { tag: p + '_late', key: k + '_LATE', text: cleanText(m.failTime) || 'You ran out of time.' },
    { tag: p + '_lost', key: k + '_LOST', text: cleanText(m.failVehicle) || 'The vehicle was destroyed.' },
    { tag: p + '_died', key: k + '_DIED', text: cleanText(m.failFriend) || 'Someone you needed alive has died.' },
    { tag: p + '_behind', key: k + '_BEHIND', text: cleanText(m.failBehind) || 'You left them behind.' },
    { tag: p + '_health', key: k + '_HEALTH', text: 'Health' },
    { tag: p + '_left', key: k + '_LEFT', text: 'Enemies left: %s' },
  ]
  m.steps.forEach((s, i) => out.push({ tag: `${p}_step${i + 1}`, key: `${k}_STEP${i + 1}`, text: cleanText(s.text) || '...' }))
  return out
}
