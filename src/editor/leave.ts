// Leaving the editor for another page: from the top bar's menu, and from Find anything.
import { useEditor } from './store'
import { confirmDialog } from '../ui'

/** Goes at once, unless the browser refuses to save: leaving would drop what only this tab has, so it asks first. */
export function leaveEditor(go: () => void) {
  if (useEditor.getState().saveProblem !== 'failed') { go(); return }
  void confirmDialog('Leave without saving?', "Your last changes to this map couldn't be saved. Download a backup first (the note under the top bar), or they may be lost.", { confirm: 'Leave anyway', danger: true }).then((yes) => { if (yes) go() })
}
