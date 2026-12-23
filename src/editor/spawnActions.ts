// "Spawns and weapons" in the health panel: every spawn and weapon where a player can use it (lib/markerPlan.ts), on
// the open map's real collision. Ones inside something, in the air or on floor nobody can walk to move to the nearest
// usable spot; spawns and weapons are added up to what a full match wants. One undo step.
import { useEditor, currentProject, isCurrent, startRun, stillCurrent, type Run } from './store'
import { applySpawnFix, planSpawnFix, type SpawnFixPlan } from '../lib/finishProject'

export { applySpawnFix }

export interface SpawnFix { moved: number; added: { spawns: number; weapons: number }; reasons: string[]; floor: number }

/** What a plan comes to, for the build log. */
export function spawnFixSummary({ plan }: SpawnFixPlan): SpawnFix & { text: string } {
  const spawns = plan.added.filter((a) => a.type !== 'Weapon pickup').length, weapons = plan.added.length - spawns
  const reasons = [...new Set(plan.moved.map((m) => m.why))]
  const text = plan.floor
    ? `Spawns and weapons: ${plan.moved.length} moved${reasons.length ? ` (${reasons.join('; ')})` : ''}, ${spawns} spawn${spawns === 1 ? '' : 's'} and ${weapons} weapon${weapons === 1 ? '' : 's'} added.`
    : 'Spawns and weapons: no floor a player can stand on was found.'
  return { moved: plan.moved.length, added: { spawns, weapons }, reasons, floor: plan.floor, text }
}

/** The spawn fix being planned now, if any, and the run it belongs to. */
let planning: { done: Promise<SpawnFix>; run: Run } | null = null

/** Placed where this map needs them: mirror mode doesn't copy them (their mirror images could land in walls). */
const NOT_MIRRORED = { noMirror: true }

/**
 * Plans the fix on the open map and applies it. One at a time: a second one (Place spawns automatically clicked
 * again, or the Check tab's fix meanwhile) waits for the first to land and plans from its result, so nothing is
 * added twice. A plan whose run ended (Stop, a map opened) can't land, so nothing waits for it.
 */
export async function fixSpawnsAndWeapons(): Promise<SpawnFix> {
  while (planning && isCurrent(planning.run)) await planning.done.catch(() => undefined)
  const run = startRun()
  const done = planAndApply(run)
  const mine = { done, run }
  planning = mine
  try { return await done } finally { if (planning === mine) planning = null }
}

async function planAndApply(run: Run): Promise<SpawnFix> {
  const project = currentProject()
  if (!project) return { moved: 0, added: { spawns: 0, weapons: 0 }, reasons: [], floor: 0 }
  const fix = await planSpawnFix(project)
  // A map was opened (or Fix all stopped) while it planned: this plan is not about it.
  stillCurrent(run)
  if (fix.plan.moved.length || fix.plan.added.length) useEditor.getState().update('Fix spawns and weapons', (d) => applySpawnFix(d, fix), NOT_MIRRORED)
  const { text, ...out } = spawnFixSummary(fix)
  useEditor.getState().log(text)
  return out
}
