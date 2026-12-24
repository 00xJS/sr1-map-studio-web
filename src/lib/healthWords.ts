// The health score in words: one way of saying it, for the wizard, the Check tab, Install in game and the map's first
// check. Light: no checks in here, only what they found.
import type { HealthReport, Risk } from './analysis/types'

/** The health score as a school grade. */
export function grade(score: number): 'A' | 'B' | 'C' | 'D' | 'E' {
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 55 ? 'D' : 'E'
}

export const scoreWords = (score: number) => `Grade ${grade(score)} · ${score}/100`

/** How many spawns there are of each kind: what the map shows green, yellow and red. */
export type SpawnCounts = Record<Risk, number>
export function spawnCounts(r: Pick<HealthReport, 'spawns'>): SpawnCounts {
  const n: SpawnCounts = { ok: 0, watch: 0, campable: 0 }
  for (const s of r.spawns) n[s.risk]++
  return n
}

/** "32 spawns: 10 safe, 22 need cover, none easy to camp." */
export function spawnWords({ ok, watch, campable }: SpawnCounts): string {
  const all = ok + watch + campable
  if (!all) return 'No spawns yet.'
  return `${all} spawn${all === 1 ? '' : 's'}: ${ok || 'none'} safe, ${watch || 'none'} need${watch === 1 ? 's' : ''} cover, ${campable || 'none'} easy to camp.`
}

/** How the spawns look as a whole: as bad as the worst of them (the colours the map shows them in). */
export const spawnTone = ({ ok, watch, campable }: SpawnCounts): 'ok' | 'warn' | 'bad' =>
  campable || !(ok + watch) ? 'bad' : watch ? 'warn' : 'ok'

/** The findings to say after spawnWords: without the one that only counts them again. */
export const moreFindings = (findings: readonly string[]) => findings.filter((f) => !/^(No spawn is easy to camp;|Every spawn is out of sight)/.test(f))

/** A map whose textures don't fit the game's memory loads black: that comes first, whatever else it scores. */
export function withTextures<T extends Pick<HealthReport, 'score' | 'findings'>>(r: T, tex: { pictures: number; mb: number; over: boolean }): T {
  if (!tex.over) return r
  return {
    ...r, score: Math.min(r.score, 20),
    findings: [`Textures come to about ${tex.mb} MB (${tex.pictures} different pictures): the biggest map known to load has about 25 MB, and past that the game may load none of them, leaving the map black. Use fewer different textures, or a smaller area.`, ...r.findings],
  }
}
