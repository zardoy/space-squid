import { test, expect } from 'vitest'
import nbt from 'prismarine-nbt'
import { longArrayToNumber, longArrayToNumberBigint, numberToLongArray } from './levelDat'

const seeds = [0n, 1n, -1n, 12_345n, 2_147_483_648n, 4_294_967_295n, -2_147_483_649n, 9_223_372_036_854_775_807n, -9_223_372_036_854_775_808n, 7_035_853_184_574_934_210n, -4_172_144_997_902_289_642n]

test('numberToLongArray gives signed int32 halves that round-trip', () => {
  for (const seed of seeds) {
    const [high, low] = numberToLongArray(seed)
    expect(high).toBe(high | 0)
    expect(low).toBe(low | 0)
    expect(longArrayToNumberBigint([high, low])).toBe(seed)
  }
})

test('a seed with the low half >= 2^31 can be written as an NBT long and read back', () => {
  for (const seed of seeds) {
    const written = nbt.writeUncompressed({ type: 'compound', name: '', value: { RandomSeed: { type: 'long', value: numberToLongArray(seed) } } } as any)
    const parsed = nbt.parseUncompressed(written) as any
    expect(longArrayToNumberBigint(parsed.value.RandomSeed.value)).toBe(seed)
  }
})

test('longArrayToNumber reads times above 2^31 and the high half', () => {
  expect(longArrayToNumber(numberToLongArray(3_000_000_000))).toBe(3_000_000_000)
  expect(longArrayToNumber([1, 5])).toBe(2 ** 32 + 5)
  expect(longArrayToNumber(numberToLongArray(-5))).toBe(-5)
})
