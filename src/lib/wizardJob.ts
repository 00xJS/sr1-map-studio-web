// One map from the map wizard's choices, as plain data, for the wizard's worker (wizard.worker.ts) and for anywhere
// that can't start one (the tests, an old browser): the same build either way.
import { wizardSample, type WizardOptions } from './mapWizard'
import { citySample, type CityOptions } from './cityGen'
import { GameCity } from './gameObjects/wizardModules'
import { gamePiecesSuit } from './gameObjects/wizardPieces'
import type { GameObjectEntry } from './gameObjects/indexer'
import type { CityLabels, GameLabels } from './gameObjects/labels'
import type { TextureLibrary } from './gameObjects/textureUse'
import type { AnalysisInput } from './analysis/types'
import type { Wet } from './analysis/builtInput'
import { finishSample, planFor, planMarkersOf, plannedMarkers, rampsFor, withRamps, type Finished } from './finishMap'
import type { MarkerSpec, Sample } from './sampleKit'

/** What the wizard shows of a Game pieces build (GameCity's summary, as plain data). */
export interface CityInfo {
  used: boolean
  ready: boolean
  problems: string[]
  stats: GameCity['stats']
  pieces: { stats: GameCity['pieces']['stats'] }
}

export interface GameLibrary { key: string; entries: GameObjectEntry[]; textures?: TextureLibrary | null; labels: GameLabels; labelsVersion: number; cityLabels: CityLabels }

/** A map as the wizard shows it. `input`: the health check's, once it is finished (one with game models is finished on their real triangles: wizardPreview.ts). */
export interface Built { sample: Sample; city?: CityInfo; input?: AnalysisInput }

/** One map from the choices, with the player's game pieces when asked and the setting suits them. */
export function buildWizard(o: WizardOptions, game: GameLibrary | null): Built {
  const city = game && gamePiecesSuit(o.setting)
    ? new GameCity(game.entries, { setting: o.setting, seed: o.seed, textures: game.textures, labels: game.labels, labelsVersion: game.labelsVersion, cityLabels: game.cityLabels })
    : undefined
  const sample = wizardSample(o, city?.pieces)
  const info = city && { used: city.used, ready: city.ready, problems: [...city.problems], stats: { ...city.stats }, pieces: { stats: { ...city.pieces.stats } } }
  return { ...(sample.parts.some((p) => p.game) ? { sample } : finishSample(sample)), city: info }
}

export const buildCity = (o: CityOptions): Built => ({ sample: citySample(o) })

/** The solids of a map with game models, as they stand, and its markers: what finishing it needs. */
export interface FinishJob { solid: Pick<AnalysisInput, 'tris' | 'flags'>; markers: MarkerSpec[]; wet: Wet }
export type FinishResult = Pick<Finished, 'markers' | 'ramps'>

export function finishBuilt({ solid, markers, wet }: FinishJob): FinishResult {
  const ramps = rampsFor(solid)
  return { ramps, markers: plannedMarkers(markers, planFor(withRamps(solid, ramps), planMarkersOf(markers), { wet }).plan) }
}
