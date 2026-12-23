// @vitest-environment jsdom
/// <reference types="vite/client" />
// The pages round the editor: what a change of page does, errors that stay with their page, jobs that end after the
// player has left, lists that couldn't be fetched, what is dropped on My maps, and dialogs that keep what is in them.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { strToU8, zipSync } from 'fflate'
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Choice, Dialogs, ErrorBoundary, Modal, Toasts, toastError } from '../../src/ui'

const m = vi.hoisted(() => ({
  gallery: vi.fn(), openFiles: vi.fn(async () => {}), openDrop: vi.fn(async () => {}), importZip: vi.fn(async () => 'backup1'), importDesktop: vi.fn(async () => ({ projectId: 'desk1', missing: [], notes: [] })),
  upgrade: vi.fn(), write: vi.fn(), exists: vi.fn(async () => true), remove: vi.fn(async () => {}), links: [] as unknown[],
}))
vi.mock('../../src/play/shareApi', async (orig) => ({ ...(await orig<typeof import('../../src/play/shareApi')>()), hostedShares: true, listGallery: m.gallery, deleteShare: m.remove, myShares: () => m.links }))
vi.mock('../../src/play/makeShare', () => ({ issueText: String, planShare: async () => ({ doc: { title: 'M', project: { scene_items: [], markers: [] }, models: {}, textures: {} }, issues: [], dropped: 0, swapped: 0, dataPack: 0, galleryReady: false }) }))
vi.mock('../../src/lib/mapFolder/store', async (orig) => ({ ...(await orig<typeof import('../../src/lib/mapFolder/store')>()), openMapFiles: m.openFiles, openMapDrop: m.openDrop }))
vi.mock('../../src/lib/projectFiles', async (orig) => ({ ...(await orig<typeof import('../../src/lib/projectFiles')>()), importProjectZip: m.importZip, importDesktopProject: m.importDesktop }))
vi.mock('../../src/lib/install', async (orig) => ({ ...(await orig<typeof import('../../src/lib/install')>()), installSupported: () => true, mapsFolder: async () => ({}), mapFolderExists: m.exists, writeMap: m.write }))
vi.mock('../../src/lib/mapFolder/open', () => ({ openMapProject: vi.fn(), readMapInfo: async () => ({ identity: { displayName: 'Dust', modes: [], otherModes: [] }, stem: 'dust', bytes: 1, cts: {} }) }))
vi.mock('../../src/lib/mapFolder/upgrades', () => ({ MAP_UPGRADES: [{ key: 'sky', title: 'Game sky', hint: 'h' }], checkUpgrades: async () => ({ upgrades: { sky: { state: 'available' } } }), runUpgrades: m.upgrade }))

const { RouteEffects } = await import('../../src/pages/RouteEffects')
const { useOpenWhenDone } = await import('../../src/pages/useOpenWhenDone')
const { dropOnMaps } = await import('../../src/pages/dropOnMaps')
const { isWalkFirst, noteWalkFirst } = await import('../../src/lib/walkFirst')

beforeEach(() => {
  history.replaceState(null, '', '/')
  localStorage.clear()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  Element.prototype.scrollIntoView = vi.fn()
  // (jsdom's files can't be read as bytes.)
  Blob.prototype.arrayBuffer ??= function (this: Blob) { return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as ArrayBuffer); r.readAsArrayBuffer(this) }) }
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks() })

describe('a change of page', () => {
  const site = () => render(<BrowserRouter><RouteEffects /><Link to="/maps">maps</Link><Link to="/about#part">part</Link><Link to="/editor/w1">edit</Link>
    <Routes><Route path="/about" element={<p id="part">part of it</p>} /><Route path="*" element={<p>page</p>} /></Routes></BrowserRouter>)

  it('names the tab and starts at the top, or at the part linked to', () => {
    site()
    expect(document.title).toBe('SR1 Map Studio')
    expect(window.scrollTo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('maps'))
    expect(document.title).toBe('Map catalog · SR1 Map Studio')
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0)
    fireEvent.click(screen.getByText('part'))
    expect(window.scrollTo).toHaveBeenCalledTimes(1)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('leaves Back where the browser puts it', async () => {
    site()
    fireEvent.click(screen.getByText('maps'))
    act(() => history.back())
    await waitFor(() => expect(document.title).toBe('SR1 Map Studio'))
    expect(window.scrollTo).toHaveBeenCalledTimes(1)
  })

  it('counts a map being walked first as started once the editor has it', () => {
    noteWalkFirst({ id: 'w1', name: 'W', sample: 's', small: false, at: '' })
    site()
    expect(isWalkFirst('w1')).toBe(true)
    fireEvent.click(screen.getByText('edit'))
    expect(isWalkFirst('w1')).toBe(false)
  })
})

describe('ErrorBoundary', () => {
  const Broken = ({ why }: { why: string }): JSX.Element => { throw new Error(why) }
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

  it('leaves one page\'s error behind on the way to the next', () => {
    render(<BrowserRouter><Link to="/b">next</Link><Routes>
      <Route path="/" element={<ErrorBoundary label="A broke"><Broken why="oh no" /></ErrorBoundary>} />
      <Route path="/b" element={<ErrorBoundary label="B broke"><p>all well</p></ErrorBoundary>} />
    </Routes></BrowserRouter>)
    expect(screen.getByText('A broke')).toBeTruthy()
    fireEvent.click(screen.getByText('next'))
    expect(screen.getByText('all well')).toBeTruthy()
    expect(screen.queryByText('B broke')).toBeNull()
  })

  it('asks for a reload when a part of the site is gone after an update, and hides extras quietly', () => {
    render(<><ErrorBoundary><Broken why="Failed to fetch dynamically imported module: https://x/assets/Catalog-1.js" /></ErrorBoundary><ErrorBoundary quiet><Broken why="reel" /></ErrorBoundary><Toasts /></>)
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(screen.queryByText(/dynamically|reel/)).toBeNull()
    act(() => toastError(new TypeError('Failed to fetch dynamically imported module: https://x/a.js')))
    expect(screen.getAllByText(/Reload the page to carry on/)).toHaveLength(2)
  })
})

describe('a job that ends after its page was left', () => {
  let done = () => {}
  function Maker() { const open = useOpenWhenDone(); done = () => open('/made', 'Docks'); return <p>making</p> }
  const site = () => render(<MemoryRouter initialEntries={['/make']}><Link to="/other">leave</Link><Routes>
    <Route path="/make" element={<Maker />} /><Route path="/other" element={<p>other page</p>} /><Route path="/made" element={<p>the map</p>} />
  </Routes><Toasts /></MemoryRouter>)

  it('opens the map when still there, and only offers it when not', () => {
    site()
    act(() => done())
    expect(screen.getByText('the map')).toBeTruthy()
    cleanup()
    site()
    fireEvent.click(screen.getByText('leave'))
    act(() => done())
    expect(screen.getByText('other page')).toBeTruthy()
    expect(screen.getByText('“Docks” is ready.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(screen.getByText('the map')).toBeTruthy()
    expect(screen.queryByText('“Docks” is ready.')).toBeNull()
  })
})

describe('the gallery', () => {
  it('says it couldn\'t load and tries again', async () => {
    const Gallery = (await import('../../src/pages/Gallery')).default
    m.gallery.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [], total: 0 })
    render(<MemoryRouter><Gallery /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No maps yet')).toBeTruthy()
    expect(screen.queryByText('Loading…')).toBeNull()
  })
})

describe('a drop on My maps', () => {
  const zip = (name: string, inside: string) => new File([zipSync({ [inside]: strToU8('{}') })], name)
  const drop = (...files: File[]) => dropOnMaps({ files, items: files.map(() => ({})) } as unknown as DataTransfer)

  it('imports a backup, whatever it is called, and opens a map zip as a map', async () => {
    expect(await drop(zip('My map.sr1map.zip', 'project.json'))).toBe('backup1')
    expect(await drop(zip('renamed.zip', 'project.json'))).toBe('backup1')
    expect(m.openFiles).not.toHaveBeenCalled()
    expect(await drop(zip('dust.zip', 'dust/bundle_info.xtbl'))).toBeNull()
    expect(m.openFiles).toHaveBeenCalledTimes(1)
    expect(await drop(new File(['{}'], 'old.sr1map.json'), new File(['x'], 'wall.png'))).toBe('desk1')
    await expect(drop(new File(['x'], 'photo.png'))).rejects.toThrow('Drop a map folder')
  })
})

describe('Open a Saints Row map', () => {
  it('stays open while it writes into the game, and says Upgraded only once it has', async () => {
    const OpenMapHost = (await import('../../src/pages/OpenMapDialog')).default
    const { useOpenMap } = await import('../../src/lib/mapFolder/store')
    useOpenMap.setState({ sources: [{ name: 'Dust', files: new Map() }] })
    m.upgrade.mockResolvedValue({ applied: ['sky'], skipped: {}, log: [], folder: 'Dust', entries: {} })
    let written = () => {}
    m.write.mockImplementation(() => new Promise((r) => { written = () => r(3) }))
    render(<MemoryRouter><OpenMapHost /><Dialogs /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Upgrade it in my game' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy())
    expect(m.write).not.toHaveBeenCalled()
    expect(screen.queryByText(/^Upgraded: /)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Upgrade it in my game' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(m.write).toHaveBeenCalled())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    expect(screen.getByRole('dialog')).toBeTruthy()
    await act(async () => written())
    expect(await screen.findByText('Upgraded: Game sky')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
  })
})

describe('removing a play link', () => {
  it('asks first', async () => {
    const { ShareDialog } = await import('../../src/play/ShareDialog')
    const { useEditor } = await import('../../src/editor/store')
    const { newProject } = await import('../../src/lib/project')
    const p = newProject('M')
    act(() => useEditor.getState().open(p))
    m.links = [{ token: 't1', title: 'Docks', created_at: new Date().toISOString(), project_id: p.id, listed: true }]
    render(<MemoryRouter><ShareDialog projectId={p.id} onClose={() => {}} /><Dialogs /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/leaves the gallery with its ratings/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove link' })).toBeNull())
    expect(m.remove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove link' }))
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith('t1'))
    act(() => useEditor.getState().close())
  })
})

describe('shared pieces', () => {
  it('a dialog with something in it isn\'t closed by a click outside, and still is by Escape', () => {
    const close = vi.fn()
    const { container, rerender } = render(<Modal title="T" onClose={close} keepOpen>x</Modal>)
    fireEvent.mouseDown(container.querySelector('.modal-backdrop')!)
    expect(close).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(close).toHaveBeenCalledTimes(1)
    rerender(<Modal title="T" onClose={close}>x</Modal>)
    fireEvent.mouseDown(container.querySelector('.modal-backdrop')!)
    expect(close).toHaveBeenCalledTimes(2)
  })

  it('a choice says whether it is the chosen one', () => {
    render(<><Choice on>Small</Choice><Choice on={false}>Large</Choice></>)
    expect(screen.getByRole('button', { name: 'Small', pressed: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Large', pressed: false })).toBeTruthy()
  })
})
