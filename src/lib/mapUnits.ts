// How a sample's parts become the map's objects, as plain data: which parts go together, each object's shape text,
// place and materials. The map builder (samples.ts materialize) stores what this says, and the wizard's check
// (analysis/builtInput.ts) measures it, so a map is scored on exactly the solids it is built with. Pure.
import { ALL_PREFABS } from './prefabRegistry'
import { prefabModel } from './prefabModel'
import type { Part, Tex } from './sampleKit'
import { compoundObj, shapeName, shapeObj, type CompoundPiece, type Shape } from './shapes'
import type { FileRecipe } from './recipes'
import type { SceneItem, Vec3 } from './project'
import { partShape, unflicker } from './zfight'

/** Whether a material keeps its see-through pixels: it stops players, not sight. */
export const seeThrough = (t: Tex) => !('lib' in t) && !('game' in t) && !!t.alpha

export interface MapUnit {
  name: string
  /** The model: its OBJ text (made when asked for), file name and recipe. */
  text: () => string
  file: string
  recipe: Extract<FileRecipe, { kind: 'shape' | 'compound' }>
  position: Vec3
  turn: number
  /** Material name to texture, and which of them are see-through. */
  mats: [name: string, tex: Tex][]
  alpha: Record<string, boolean>
  /** What the object carries besides: its shape, prefab, water and climbable marks. */
  extra: Partial<SceneItem>
  /** The first part, for the build's progress. */
  label: string
  prefab?: NonNullable<Part['prefab']>
}

/**
 * The parts sorted into objects, in the order the map lists them: parts of a prefab (same group) become one, the rest
 * stay one each, nudged apart where their faces share a plane (zfight.ts).
 */
export function partGroups(parts: readonly Part[]): Part[][] {
  const units: Part[][] = []
  const byGroup = new Map<string, Part[]>()
  const loose = unflicker(parts.filter((part) => !part.group))
  let next = 0
  for (const part of parts) {
    if (!part.group) { units.push([loose[next++]]); continue }
    if (!byGroup.has(part.group)) { byGroup.set(part.group, []); units.push(byGroup.get(part.group)!) }
    byGroup.get(part.group)!.push(part)
  }
  return units
}

/** One group of parts as the object it becomes. */
export function mapUnit(unit: Part[]): MapUnit {
  if (unit.length === 1) {
    const part = unit[0], shape: Shape = partShape(part)
    // Terrain has a third material for its rocky ground.
    const rock = part.kind === 'terrain' ? part.rock ?? part.side : null
    return {
      name: shapeName(part.label, shape), text: () => shapeObj(shape), file: `${part.kind}.obj`, recipe: { kind: 'shape', shape },
      position: part.at, turn: part.rot ?? 0, label: part.label,
      mats: [['top', part.top], ['side', part.side], ...(rock ? [['rock', rock] as [string, Tex]] : [])],
      alpha: { top: seeThrough(part.top), side: seeThrough(part.side), ...(rock ? { rock: false } : {}) },
      extra: { shape, ...(part.water ? { swimmable_water: true } : {}), ...(part.climbable ? { climbable: true } : {}) },
    }
  }
  // Prefab: origin at its placement point (or the first part's base), turned as placed; one material per distinct texture.
  const tag = unit[0].prefab
  const { pieces, matOf, mats, origin, turnBy } = prefabModel(unit)
  // Water parts: their materials, unless a solid part shares the same texture.
  const solid = new Set(unit.filter((p) => !p.water).flatMap((p) => [matOf(p.top), matOf(p.side)]))
  const water = [...new Set(unit.filter((p) => p.water).flatMap((p) => [matOf(p.top), matOf(p.side)]))].filter((m) => !solid.has(m))
  return {
    name: (tag && ALL_PREFABS[tag.key]?.label) || unit[0].group!.split('@')[0].replace(/[~|]+$/, ''),
    text: () => compoundObj(pieces as CompoundPiece[]), file: 'prefab.obj', recipe: { kind: 'compound', pieces },
    position: origin, turn: turnBy, label: unit[0].label,
    mats: [...mats], alpha: Object.fromEntries([...mats].map(([m, t]) => [m, seeThrough(t)])),
    extra: water.length ? { swimmable_water: true, water_materials: water } : {},
    ...(tag ? { prefab: tag } : {}),
  }
}
