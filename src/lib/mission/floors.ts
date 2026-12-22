// The floors under one point of the city, from the game's own geometry: where someone placed there would stand.
import { forEachTriangle } from '../city/city'
import type { Chunk } from '../gameObjects/chunk'

export interface Floor {
  y: number
  /** Metres of clear space above it (Infinity: open sky). */
  room: number
}

/** A standing person needs this much (m). */
const HEAD = 2.1
/** Two surfaces this close (m) are one floor: paint on a road, a rug. */
const SAME = 0.35

/** Every floor at x, z with room to stand on it, lowest first. */
export function floorsAt(chunks: Chunk[], x: number, z: number): Floor[] {
  const up: number[] = [], all: number[] = []
  for (const ch of chunks) {
    forEachTriangle(ch, (t) => {
      const p = t.p
      const d = (p[3] - p[0]) * (p[8] - p[2]) - (p[6] - p[0]) * (p[5] - p[2])
      if (Math.abs(d) < 1e-9 || Math.abs(t.ny) < 0.3) return
      const a = ((p[3] - x) * (p[8] - z) - (p[6] - x) * (p[5] - z)) / d
      const b = ((p[6] - x) * (p[2] - z) - (p[0] - x) * (p[8] - z)) / d
      if (a < -1e-6 || b < -1e-6 || a + b > 1 + 1e-6) return
      const y = a * p[1] + b * p[4] + (1 - a - b) * p[7]
      // Leaves, wires and the like are see-through to the player; only solid things stop heads and hold feet.
      if (!t.solid) return
      all.push(y)
      if (t.ny > 0.6) up.push(y)
    }, { x0: x - 0.01, z0: z - 0.01, x1: x + 0.01, z1: z + 0.01 })
  }
  const floors = [...up].sort((p, q) => p - q).filter((y, i, list) => i === list.length - 1 || list[i + 1] - y > SAME)
  all.sort((p, q) => p - q)
  return floors.map((y) => ({ y, room: (all.find((v) => v > y + SAME) ?? Infinity) - y })).filter((f) => f.room >= HEAD)
}

/** The floor to stand on: the lowest above the sea bed, which is the street wherever there is one. */
export const pickFloor = (floors: Floor[]): Floor | null => floors.find((f) => f.y > -5.6) ?? floors[0] ?? null
