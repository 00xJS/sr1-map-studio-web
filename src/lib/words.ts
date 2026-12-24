// How a search reads words, for every search box alike. On its own, so a page can search without loading the prefabs.

/** Lower case, no accents, words separated by single spaces. */
export const normalize = (s: string) => ' ' + s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' '

/** "Trees" finds "tree"; short words stay as typed. */
export const stem = (w: string) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)
