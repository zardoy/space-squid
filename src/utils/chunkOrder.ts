/** About what a chunk needs from being asked for until it is seen while the generator is busy. */
const LEAD_SECONDS = 3
/** A longer way since the last time (blocks) is a teleport and tells nothing about where the player is going. */
const MAX_STEP = 64

type Place = { x: number, z: number }

/**
 * How many chunks ahead of a moving player the chunks are looked for first, at most half the view distance.
 * `from`, `to`: where the player was and is (blocks), `seconds`: the time between.
 */
export function chunkLead (from: Place | undefined, to: Place, seconds: number, viewDistance: number): Place {
  const x = from ? to.x - from.x : 0
  const z = from ? to.z - from.z : 0
  const way = Math.hypot(x, z)
  if (way === 0 || way > MAX_STEP || !(seconds > 0)) return { x: 0, z: 0 }
  const chunks = Math.min(way / seconds * LEAD_SECONDS / 16, viewDistance / 2)
  return { x: x / way * chunks, z: z / way * chunks }
}

/**
 * Sorts chunk offsets from the player's chunk (given nearest first) by how near they are to the way from the player to `lead`, of equally
 * near ones the furthest ahead first. By the time a chunk is there a fast player is somewhere else: nearest to the player alone, the new
 * chunks came up below and behind them.
 */
export function orderChunks (offsets: Array<[number, number]>, lead: Place): Array<[number, number]> {
  const length = lead.x ** 2 + lead.z ** 2
  if (length === 0) return offsets
  const rank = ([x, z]: [number, number]) => {
    const along = Math.min(Math.max((x * lead.x + z * lead.z) / length, 0), 1)
    return (x - along * lead.x) ** 2 + (z - along * lead.z) ** 2 - along * 0.5
  }
  return offsets.map(offset => ({ offset, rank: rank(offset) })).sort((a, b) => a.rank - b.rank).map(({ offset }) => offset)
}
