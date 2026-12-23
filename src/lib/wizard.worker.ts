// The map wizard off the main thread: builds a map from the wizard's choices (wizardJob.ts, pure) so dragging a
// slider or rerolling never stalls the dialog, and a Stilwater-style city the same way. With Game pieces, the player's
// library and their labels come over once (they stay in this worker until they change) and each map is built from
// them here. See wizardClient.ts.
import { buildCity, buildWizard, finishBuilt, type Built, type FinishJob, type FinishResult, type GameLibrary } from './wizardJob'
import type { CityOptions } from './cityGen'
import type { WizardOptions } from './mapWizard'

export type WizardRequest =
  | { kind: 'library'; lib: GameLibrary }
  | { kind: 'build'; id: number; o: WizardOptions; game: boolean }
  | { kind: 'city'; id: number; o: CityOptions }
  | { kind: 'finish'; id: number; job: FinishJob }

export type WizardReply =
  | ({ id: number; kind: 'built' } & Built)
  | ({ id: number; kind: 'finished' } & FinishResult)
  | { id: number; kind: 'error'; message: string }

let lib: GameLibrary | null = null

const post = (m: WizardReply) => (self as unknown as Worker).postMessage(m)

self.onmessage = (e: MessageEvent<WizardRequest>) => {
  const m = e.data
  if (m.kind === 'library') { lib = m.lib; return }
  try {
    if (m.kind === 'finish') post({ id: m.id, kind: 'finished', ...finishBuilt(m.job) })
    else post({ id: m.id, kind: 'built', ...(m.kind === 'city' ? buildCity(m.o) : buildWizard(m.o, m.game ? lib : null)) })
  } catch (err) {
    post({ id: m.id, kind: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}
