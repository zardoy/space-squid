import { describe, expect, test } from 'vitest'
import MinecraftData from 'minecraft-data'
import PrismarineItem from 'prismarine-item'
import { wearItem, wearOf } from '../../src/lib/modules/durability'
import { loadComponents, saveComponents } from '../../src/lib/itemComponents'
import { sameItem, withCount } from '../../src/lib/windowClicks'

for (const version of ['1.12.2', '1.16.5', '1.21.4']) {
  describe(`durability ${version}`, () => {
    const Item = PrismarineItem(version) as any
    const pickaxe = () => new Item(MinecraftData(version).itemsByName.wooden_pickaxe.id, 1)

    test('wears, reaches the client and breaks after 59 uses', () => {
      const fresh = pickaxe()
      const max = fresh.maxDurability
      expect(max).toBeGreaterThanOrEqual(59)
      let item = fresh
      for (let i = 1; i < max; i++) {
        item = wearItem(item, 1)
        expect(item.durabilityUsed).toBe(i)
      }
      // what the client gets
      expect(Item.fromNotch(Item.toNotch(item)).durabilityUsed).toBe(max - 1)
      expect(wearItem(item, 1)).toBeNull()
      // copies and the original are left alone
      expect(fresh.durabilityUsed).toBe(0)
      expect(sameItem(fresh, item)).toBe(false)
      expect(withCount(item, 1)!.durabilityUsed).toBe(max - 1)
    })
  })
}

test('since 1.20.5 the wear is saved next to custom data', () => {
  const Item = PrismarineItem('1.21.4') as any
  const { id } = MinecraftData('1.21.4').itemsByName.wooden_pickaxe
  const item = wearItem(new Item(id, 1), 7) as any
  item.components.push({ type: 'custom_data', data: { type: 'compound', value: { charge: { type: 'int', value: 5 } } } })
  const nbt: any = {}
  saveComponents(item, nbt)
  expect(nbt.components.value['minecraft:damage']).toEqual({ type: 'int', value: 7 })
  const loaded = loadComponents(new Item(id, 1), nbt) as any
  expect(loaded.durabilityUsed).toBe(7)
  expect(loaded.componentMap.get('custom_data').data.value.charge.value).toBe(5)
})

test('what costs durability', () => {
  expect(['iron_pickaxe', 'iron_axe', 'iron_sword', 'bow', 'dirt'].map(name => [wearOf(name, 'mine'), wearOf(name, 'attack'), wearOf(name, 'use')]))
    .toEqual([[1, 2, 1], [1, 2, 1], [2, 1, 0], [0, 0, 1], [0, 0, 0]])
})

test('unbreaking', () => {
  const Item = PrismarineItem('1.16.5') as any
  const item = new Item(MinecraftData('1.16.5').itemsByName.iron_pickaxe.id, 1)
  item.enchants = [{ name: 'unbreaking', lvl: 3 }]
  expect(wearItem(item, 1, () => 0.3)).toBe(item)
  expect((wearItem(item, 1, () => 0.2) as any).durabilityUsed).toBe(1)
})
