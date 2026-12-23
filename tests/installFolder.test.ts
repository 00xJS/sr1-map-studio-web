// Which folder "Install to game" writes maps to, for each folder a player might choose (src/lib/install.ts).
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/db', () => ({ db: { getMeta: async () => null, setMeta: async () => {} } }))
import { mapsFolder } from '../src/lib/install'

type Tree = { [name: string]: Tree }
const dir = (name: string, tree: Tree, path = name): any => ({
  name, path, getDirectoryHandle: async (n: string) => { if (!tree[n]) throw new Error('NotFound'); return dir(n, tree[n], `${path}/${n}`) },
})
const install: Tree = { game: {}, maps: {}, mods: {} }
const choose = async (name: string, tree: Tree) => {
  vi.stubGlobal('window', { showDirectoryPicker: async () => dir(name, tree), dispatchEvent: () => {} })
  return (await mapsFolder(true) as any).path
}
afterEach(() => vi.unstubAllGlobals())

describe('the maps folder', () => {
  it('is found from the SaintsReborn folder, dist, maps itself, or the older game an update keeps', async () => {
    expect(await choose('SaintsReborn', { dist: install, 'dist-v0.10': install })).toBe('SaintsReborn/dist/maps')
    expect(await choose('dist', install)).toBe('dist/maps')
    expect(await choose('maps', {})).toBe('maps')
    expect(await choose('dist-v0.10', install)).toBe('dist-v0.10/maps')
  })
  it('refuses any other folder, even one with maps in it', async () => {
    await expect(choose('Documents', { maps: {} })).rejects.toThrow(/isn't the game's maps folder/)
    await expect(choose('game', {})).rejects.toThrow(/isn't the game's maps folder/)
  })
})
