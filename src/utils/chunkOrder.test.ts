import { describe, expect, it } from 'vitest'
import { chunkLead, orderChunks } from './chunkOrder'
import { generateSpiralMatrix } from './spiral'

const at = (x: number, z = 0) => ({ x, z })

describe('chunkLead', () => {
  it('is where the player will be soon, up to half the view distance', () => {
    expect(chunkLead(at(0), at(16), 3, 8)).toEqual({ x: 1, z: 0 })
    expect(chunkLead(at(0, 32), at(0, 10), 1, 8)).toEqual({ x: 0, z: -4 })
    expect(chunkLead(at(0), at(17), 0.1, 10).x).toBe(5)
  })

  it('is nothing at first, without moving and after a teleport', () => {
    for (const lead of [chunkLead(undefined, at(5), 1, 8), chunkLead(at(5), at(5), 1, 8), chunkLead(at(0), at(500), 1, 8), chunkLead(at(0), at(20), 0, 8)]) {
      expect(lead).toEqual({ x: 0, z: 0 })
    }
  })
})

describe('orderChunks', () => {
  it('keeps the order for a player who stands', () => {
    const spiral = generateSpiralMatrix(4)
    expect(orderChunks(spiral, { x: 0, z: 0 })).toBe(spiral)
  })

  it('has every chunk once: first the way ahead, then beside it, behind last', () => {
    const spiral = generateSpiralMatrix(8)
    const order = orderChunks(spiral, { x: 4, z: 0 })
    expect(new Set(order.map(String))).toEqual(new Set(spiral.map(String)))
    expect(order).toHaveLength(spiral.length)
    expect(order.slice(0, 5)).toEqual([[4, 0], [3, 0], [2, 0], [1, 0], [0, 0]])
    // the way and one chunk to each side
    expect(order.slice(0, 21).every(([x, z]) => x >= -1 && x <= 5 && Math.abs(z) <= 1)).toBe(true)
    expect(order.at(-1)![0]).toBe(-8)
  })
})
