// Which key presses belong to the field the player is in, for everything that listens to the whole page.
import { comboOf } from './keys'

/** Inputs with no text in them: a tick box just clicked mustn't swallow Ctrl+Z. */
const NO_TEXT = new Set(['checkbox', 'radio', 'color', 'button', 'file', 'range'])

/** Ctrl keys that edit the text being typed. */
const TEXT_KEYS = /^ctrl\+(shift\+)?([acvxzy]|arrow\w+|home|end|backspace|delete|enter)$/

/** Whether text is being typed where a key was pressed. */
export function typingIn(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement
  return t.tagName === 'TEXTAREA' || t.isContentEditable === true || (t.tagName === 'INPUT' && !NO_TEXT.has((t as HTMLInputElement).type))
}

/** The press is the field's own: a letter or an edit where text is typed, a letter or arrow in a list, a slider or radio buttons. */
export function fieldsOwn(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement, typing = typingIn(e)
  const field = t.tagName === 'SELECT' || (t.tagName === 'INPUT' && /^(range|radio)$/.test((t as HTMLInputElement).type))
  if ((typing || field) && !((e.ctrlKey || e.metaKey) && !e.altKey)) return true
  return typing && TEXT_KEYS.test(comboOf(e))
}
