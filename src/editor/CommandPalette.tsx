// What the editor adds to Find anything (Ctrl+K, src/find) while a map is open: its tools and keys (shortcuts.ts),
// every prefab, the settings in the side panel's tabs and the top bar's actions.
import { useEffect, useRef } from 'react'
import { selectedItems, useEditor, type SideTab } from './store'
import { SHORTCUTS } from './shortcuts'
import { TOOL_ENTRIES, chooseTool } from './Tools'
import { openTab, showPicked } from './layout'
import { similarItems } from './actions'
import { toolKey } from './quick'
import { toggleOverlay } from './overlays'
import { getViewer } from './Viewport'
import { openMore } from './More'
import { markPrefabUsed } from './prefabLists'
import { setLook, useLook } from './look'
import { runHealthCheck } from './health'
import { alignSelected, distributeSelected } from './ArrangePanel'
import { saveCurrentView, useSavedViews } from './savedViews'
import { toast } from '../ui'
import { AI_AVAILABLE } from '../lib/portable'
import { prefabEntries } from '../lib/prefabIndex'
import { keyLabel } from '../lib/keys'
import { prefs, scrollHow, setPrefs } from '../lib/prefs'
import { useFind } from '../find/store'
import type { Entry } from '../find/search'
import { leaveEditor } from './leave'

/** What the top bar does, from the editor page. */
export interface PaletteActions { walk: () => void; playHere: () => void; install: () => void; share: () => void; ai: () => void; publish?: () => void; tour: () => void }

/** Opens a tab and brings one of its sections into view (opening its More settings first when it has one). */
export function revealSetting(tab: SideTab, title: string, more?: string) {
  if (more) openMore(more)
  openTab(tab)
  setTimeout(() => {
    // A setting can name itself (data-setting); otherwise the section, field or fold whose title starts with it.
    const named = [...document.querySelectorAll<HTMLElement>('.side [data-setting]')].find((x) => x.dataset.setting === title)
    const el = named ?? [...document.querySelectorAll<HTMLElement>('.side .section-title, .side .field > span, .side .more-toggle')]
      .find((x) => x.textContent?.trim().toLowerCase().startsWith(title.toLowerCase()))
    const box = named ?? el?.closest<HTMLElement>('.section, .field, .more-fold') ?? el
    if (!box) return
    box.scrollIntoView({ behavior: scrollHow(), block: 'center' })
    box.classList.add('flash')
    setTimeout(() => box.classList.remove('flash'), 1400)
  }, 80)
}

interface TabSetting { label: string; tab: SideTab; /** Other words it's found by. */ words?: string; /** The section's title, when it differs. */ title?: string; /** The More settings it sits in. */ more?: string }
const SETTINGS: TabSetting[] = [
  { label: 'Add to your map', tab: 'build', words: 'new object prefab insert place' },
  { label: 'Everything in your map', tab: 'build', title: 'In your map', words: 'objects list outliner' },
  { label: 'Layers', tab: 'build', words: 'hide show group' },
  { label: 'Replace the map with a model', tab: 'build', title: 'Models', more: 'build', words: 'import obj glb fbx blender' },
  { label: 'Library and imports', tab: 'build', title: 'Your library', more: 'build', words: 'files models textures upload' },
  { label: 'Every texture', tab: 'build', more: 'build', words: 'materials pictures images' },
  { label: 'Map health', tab: 'check', words: 'problems errors score' },
  { label: 'To fix', tab: 'check', words: 'problems errors warnings issues' },
  { label: 'Remove invisible walls', tab: 'check', words: 'collision stuck slivers' },
  { label: 'Every spawn and red vs blue', tab: 'check', title: 'Spawns', more: 'check', words: 'fair balance teams camping' },
  { label: 'Game modes', tab: 'game', words: 'gangsta brawl big ass chains protect tha pimp blinged out ride' },
  { label: 'Starting weapons', tab: 'game', words: 'guns loadout' },
  { label: 'Time and weather', tab: 'game', words: 'fog rain clouds sun day night noon' },
  { label: 'Background sound', tab: 'game', words: 'audio music ambience noise' },
  { label: 'Loading screen', tab: 'game', words: 'picture image' },
  { label: 'Sky', tab: 'game', words: 'clouds sun moon stars skybox' },
  { label: 'Minimap', tab: 'game', words: 'radar' },
  { label: 'World scale', tab: 'game', title: 'World', more: 'world', words: 'size metres units' },
  { label: 'Mirror X and flip textures', tab: 'game', title: 'World', more: 'world' },
  { label: 'Surface impacts', tab: 'game', title: 'Surfaces', more: 'world', words: 'bullet holes footsteps sound' },
  { label: 'Spawn table (CTS)', tab: 'game', title: 'Spawn table', more: 'world' },
  { label: 'Ready to play checklist', tab: 'ship', title: 'Ready to play', words: 'install export finish' },
  { label: 'Name in the game', tab: 'ship', title: 'In the game', words: 'title rename map' },
  { label: 'Description', tab: 'ship', title: 'In the game', words: 'about text' },
  { label: 'File name', tab: 'ship', more: 'ship', words: 'export rename' },
]

const TAB_NAME: Record<SideTab, string> = { selected: 'Selected', build: 'Build', check: 'Check', game: 'Game', ship: 'Ship' }

const keyed = (act: string) => ({ act, keys: keyLabel(act) || undefined })

function commands(a: PaletteActions): Entry[] {
  const st = useEditor.getState
  const flip = (k: 'snap' | 'wireframe' | 'freeCam' | 'allSettings' | 'plan' | 'mirror' | 'lightReach', label: string, act?: string) => ({ id: 'toggle-' + k, label, group: 'Settings' as const, ...(act ? keyed(act) : {}), hint: st()[k] ? 'on' : 'off', run: () => st().set({ [k]: !st()[k] }) })
  const several = 'two or more objects picked'
  const out: Entry[] = [
    { id: 'walk', label: 'Walk the map', group: 'Actions', words: 'try test first person run around', hint: 'at player height', run: a.walk },
    { id: 'play', label: 'Play in browser', group: 'Actions', words: 'try test run bots', run: a.playHere },
    { id: 'install', label: 'Install in game', group: 'Actions', words: 'export build download zip folder put in game', run: a.install },
    { id: 'share', label: 'Share a link', group: 'Actions', words: 'send friend', run: a.share },
    ...(AI_AVAILABLE ? [{ id: 'ai', label: 'Ask AI', group: 'Actions' as const, words: 'assistant chat', hint: 'describe a change', run: a.ai }] : []),
    ...(a.publish ? [{ id: 'publish', label: 'Publish to the Showcase', group: 'Actions' as const, words: 'share upload hub', run: a.publish }] : []),
    { id: 'check', label: 'Check my map', group: 'Actions', words: 'health problems errors test', run: () => { openTab('check'); void runHealthCheck() } },
    { id: 'undo', label: 'Undo', group: 'Actions', words: 'take back mistake', ...keyed('undo'), run: () => st().undo() },
    { id: 'redo', label: 'Redo', group: 'Actions', words: 'again', ...keyed('redo'), run: () => st().redo() },
    { id: 'history', label: 'Undo history', group: 'Actions', words: 'steps changes go back', run: () => toggleOverlay('history', true) },
    { id: 'versions', label: 'Saved versions', group: 'Actions', words: 'backup restore older history', ...keyed('versions'), run: () => toggleOverlay('versions', true) },
    { id: 'zoom', label: 'Zoom to selection', group: 'Actions', words: 'focus centre center', ...keyed('focus'), run: () => getViewer()?.focusSelection() },
    { id: 'frame', label: 'See the whole map', group: 'Actions', words: 'fit all centre center', run: () => getViewer()?.frameAll() },
    { id: 'tour', label: 'Take the tour', group: 'Actions', words: 'help tutorial learn', run: a.tour },
    { id: 'keys', label: 'Keyboard, mouse and touch', group: 'Actions', words: 'shortcuts hotkeys controls help', ...keyed('keys'), run: () => toggleOverlay('keys', true) },
    ...TOOL_ENTRIES.map((t): Entry => ({ id: 'tool-' + t.id, label: t.label, group: 'Tools', words: t.words, act: 'tool-' + t.id, keys: toolKey(t.id) || undefined, hint: t.help, run: () => chooseTool(t.id) })),
    { id: 'side-panel', label: 'Side panel', group: 'Settings', words: 'hide show wider tabs sidebar', hint: prefs().panelOpen ? 'on' : 'off', run: () => setPrefs({ panelOpen: !prefs().panelOpen }) },
    { id: 'quick-bar', label: 'Quick bar', group: 'Settings', words: 'favourites favorites hotbar number keys', ...keyed('quick'), hint: prefs().quickBar ? 'on' : 'off', run: () => setPrefs({ quickBar: !prefs().quickBar }) },
    flip('allSettings', 'Show all settings'), flip('snap', 'Snap to the grid', 'snap'), flip('wireframe', 'Wireframe'), flip('freeCam', 'Free camera'), flip('lightReach', "Show every light's reach"),
    flip('plan', 'Plan view (from straight above)', 'plan'), flip('mirror', 'Mirror mode (edits copied across the middle)', 'mirror'),
    { id: 'view-save', label: 'Save this camera view', group: 'Actions', words: 'camera bookmark', run: () => { const n = saveCurrentView(); if (n) toast(`Saved as ${n}.`, 'ok', 1800) } },
    { id: 'view-list', label: 'Saved camera views', group: 'Actions', words: 'camera bookmark go to', ...keyed('view'), run: () => useSavedViews.setState({ open: true }) },
    { id: 'box', label: 'Pick with a box', group: 'Actions', words: 'select several many drag marquee area', hint: 'or Shift+drag in the view', run: () => { chooseTool('select'); st().set({ placeMode: 'box' }) } },
    { id: 'similar', label: 'Select all like what\'s picked', group: 'Actions', words: 'same similar every copies', hint: 'an object picked', run: () => { const p = st().project, now = selectedItems(); if (p && now.length) { st().selectItems(similarItems(p, now, 'kind')); showPicked() } else toast('Pick an object first.', 'info', 1800) } },
    { id: 'align-x', label: 'Line up along X (middles)', group: 'Actions', hint: several, run: () => alignSelected(0, 'mid') },
    { id: 'align-z', label: 'Line up along Z (middles)', group: 'Actions', hint: several, run: () => alignSelected(2, 'mid') },
    { id: 'align-y', label: 'Level the bottoms', group: 'Actions', hint: several, run: () => alignSelected(1, 'min') },
    { id: 'space-x', label: 'Space evenly along X', group: 'Actions', hint: 'three or more objects picked', run: () => distributeSelected(0) },
    { id: 'space-z', label: 'Space evenly along Z', group: 'Actions', hint: 'three or more objects picked', run: () => distributeSelected(2) },
    { id: 'collision', label: 'Show collision', group: 'Settings', words: 'solid walls', run: () => st().set({ collisionView: st().collisionView === 'faces' ? 'off' : 'faces' }) },
    { id: 'look-game', label: 'Game lighting', group: 'Settings', words: 'sun shadows', run: () => setLook({ mode: 'game' }) },
    { id: 'look-editor', label: 'Bright editor lighting', group: 'Settings', words: 'brighter dark', run: () => setLook({ mode: 'editor' }) },
    { id: 'look-fog', label: 'Fog while editing', group: 'Settings', words: 'mist haze lighting', hint: useLook.getState().fogWhileEditing ? 'on' : 'off', run: () => setLook({ fogWhileEditing: !useLook.getState().fogWhileEditing }) },
    ...SETTINGS.map(({ label, tab, title, more, words }): Entry => ({ id: 'set-' + label, label, group: 'Settings', words, hint: TAB_NAME[tab] + ' tab', run: () => revealSetting(tab, title ?? label, more) })),
  ]
  // Keys the editor answers to that aren't above: listed so they can be found, run where that makes sense.
  const have = new Set(out.map((c) => c.act).filter(Boolean))
  for (const s of SHORTCUTS) {
    if (have.has(s.ids[0]) || s.group === 'Tools') continue
    const runs = !!s.run && !['copy', 'palette', 'keys', 'nudge-ahead'].includes(s.ids[0])
    out.push({
      id: 'key-' + s.group + s.keys + s.what, label: s.what, group: 'Keys', keys: s.keys || undefined, hint: s.group,
      run: runs ? () => s.run!({ e: new KeyboardEvent('keydown'), st: st(), id: s.ids[0] }) : () => toggleOverlay('keys', true),
    })
  }
  return out
}

function prefabCommands(): Entry[] {
  return prefabEntries().map((e) => ({
    id: 'prefab-' + e.shape, label: e.label, group: 'Prefabs', words: e.text, hint: e.category,
    run: () => {
      useEditor.getState().set({ tool: 'shape', placeMode: null, toolShape: e.shape })
      markPrefabUsed(e.shape)
      toast(`${e.label}: click the map to place it.`, 'info', 3000)
    },
  }))
}

/** Hands the editor's entries to Find anything for as long as the editor is on the page. */
export function EditorEntries({ actions }: { actions: PaletteActions }) {
  const now = useRef(actions)
  now.current = actions
  useEffect(() => {
    const editor = { entries: () => [...commands(now.current), ...prefabCommands()], leave: leaveEditor }
    useFind.setState({ editor })
    return () => useFind.setState({ editor: null })
  }, [])
  return null
}
