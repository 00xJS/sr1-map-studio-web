// The desktop version's own program, as the page talks to it (portable/Launcher.cs): the header is how it knows this
// is Map Studio's page and not another site open in a browser on this PC.
const HEADER = { 'X-Map-Studio': '1' }
const url = (path: string) => '/__portable/' + path

export const launcher = (path: string, body: BodyInit = '', init: RequestInit = {}) =>
  fetch(url(path), { method: 'POST', body, ...init, headers: { ...HEADER, ...(init.headers as Record<string, string>) } })

export const launcherGet = (path: string, headers: Record<string, string> = {}) => fetch(url(path), { headers: { ...HEADER, ...headers } })

/**
 * A file on this PC the launcher reads for the page, a range at a time: it stands in for the File a folder pick gives.
 * Sent to a worker it arrives as its plain fields (url, size…), which vpp.ts opens again.
 */
export class LauncherFile {
  constructor(readonly url: string, readonly size: number, readonly name: string, readonly lastModified: number) {}
  slice(from = 0, to = this.size) { return part(this.url, from, Math.min(to, this.size)) }
  async arrayBuffer(): Promise<ArrayBuffer> { return this.slice().arrayBuffer() }
  async text(): Promise<string> { return new TextDecoder().decode(await this.arrayBuffer()) }
}

/** Bytes `from` up to `to` of an address, shaped like a Blob slice. */
export function part(address: string, from: number, to: number) {
  return {
    size: Math.max(0, to - from),
    async arrayBuffer(): Promise<ArrayBuffer> {
      if (to <= from) return new ArrayBuffer(0)
      const r = await fetch(address, { headers: { ...HEADER, Range: `bytes=${from}-${to - 1}` } })
      if (r.status !== 206 && r.status !== 200) throw new Error('Couldn\'t read ' + decodeURIComponent(address.split('/').pop()!) + ' from your game. Is it still there?')
      return r.arrayBuffer()
    },
  }
}
