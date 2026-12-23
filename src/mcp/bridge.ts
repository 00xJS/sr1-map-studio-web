// The window's side of the AI app connection (desktop version only; portable/Mcp.cs is the other): asks the launcher
// for the next tool call, runs it on the open map (run.ts) and hands back the answer. One window does this at a time.
import { create } from 'zustand'
import { launcher } from '../lib/launcher'

export interface ToolResult { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean }
export type RunTool = (name: string, args: Record<string, unknown>) => Promise<ToolResult>

/** What AI apps have asked for since the window opened (the Settings page shows it). */
export const useAiApp = create<{ calls: number; last: number | null; now: string | null }>(() => ({ calls: 0, last: null, now: null }))

export const failed = (text: string): ToolResult => ({ isError: true, content: [{ type: 'text', text }] })

async function answer(id: string, text: string, run: RunTool) {
  let result: ToolResult
  try {
    const { name, arguments: args } = JSON.parse(text) as { name: string; arguments?: Record<string, unknown> }
    useAiApp.setState((s) => ({ calls: s.calls + 1, now: name }))
    result = await run(name, args ?? {})
  } catch (err) { result = failed(err instanceof Error ? err.message : String(err)) }
  useAiApp.setState({ now: null, last: Date.now() })
  await launcher('reply', `${id} ${JSON.stringify(result)}`).catch(() => { /* the launcher stopped waiting */ })
}

/** Answers calls until `signal` ends it. */
export async function serve(run: RunTool, signal: AbortSignal): Promise<void> {
  const me = crypto.randomUUID()
  // One at a time, in order; asking goes on meanwhile, which is how the launcher knows the window is still there.
  let queue = Promise.resolve()
  while (!signal.aborted) {
    try {
      const r = await launcher('next', '', { signal, headers: { 'X-Window': me } })
      if (r.status === 200) {
        const t = await r.text(), space = t.indexOf(' ')
        queue = queue.then(() => answer(t.slice(0, space), t.slice(space + 1), run))
      } else if (r.status !== 204) throw new Error('HTTP ' + r.status)
    } catch {
      if (signal.aborted) return
      await new Promise((ok) => setTimeout(ok, 2000))
    }
  }
}

/** Serves while this window holds the lock, so with several open only one answers. */
export function serveOnce(run: RunTool): () => void {
  const stop = new AbortController()
  void navigator.locks.request('sr1ms.ai-app', { signal: stop.signal }, () => serve(run, stop.signal)).catch(() => { /* closed while waiting its turn */ })
  return () => stop.abort()
}
