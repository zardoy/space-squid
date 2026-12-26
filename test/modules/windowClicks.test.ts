import { describe, expect, test } from 'vitest'
import MinecraftData from 'minecraft-data'
import PrismarineItem from 'prismarine-item'
import PrismarineWindows from 'prismarine-windows'
import { clickWindow, hotbarFirst, insertItem, returnItems, type ClickContext } from '../../src/lib/windowClicks'
import { findCraftingResult } from '../../src/lib/craftingRecipes'

const setup = (version = '1.21.4', type = 'minecraft:inventory', extra: Partial<ClickContext> = {}) => {
  const registry = MinecraftData(version)
  const Item = PrismarineItem(version) as any
  const windows = PrismarineWindows(version) as any
  const window = windows.createWindow(1, type, 'test', 36)
  const dropped: string[] = []
  const inventory = type === 'minecraft:inventory'
  const ctx: ClickContext = {
    window, registry, Item, isPlayerInventory: inventory, creative: false,
    rules: inventory ? { crafting: { start: 1, width: 2 } } : type.startsWith('minecraft:crafting') ? { crafting: { start: 1, width: 3 } } : {},
    drop: item => { dropped.push(show(item)!) },
    ...extra
  }
  const show = (item: any) => item ? `${item.count} ${item.name}` : null
  const item = (name: string, count = 1) => new Item(registry.itemsByName[name].id, count)
  return {
    ctx, window, dropped, item, registry,
    put: (slot: number, name: string, count = 1) => window.updateSlot(slot, item(name, count)),
    at: (slot: number) => show(window.slots[slot]),
    cursor: () => show(window.selectedItem),
    click: (slot: number, mouseButton = 0, mode = 0) => clickWindow(ctx, { slot, mouseButton, mode }),
    total: (name: string) => [...window.slots.slice(ctx.rules.crafting ? 1 : 0), window.selectedItem].reduce((sum, i) => sum + (i?.name === name ? i.count : 0), 0)
  }
}

describe('crafting in the inventory', () => {
  test('log -> planks -> crafting table', () => {
    const t = setup()
    t.put(36, 'oak_log', 3)
    t.click(36); t.click(1, 1)
    expect([t.cursor(), t.at(1), t.at(0)]).toEqual(['2 oak_log', '1 oak_log', '4 oak_planks'])
    t.click(37)
    t.click(0)
    expect([t.cursor(), t.at(1), t.at(0)]).toEqual(['4 oak_planks', null, null])
    for (const slot of [1, 2, 3, 4]) t.click(slot, 1)
    expect([t.cursor(), t.at(0)]).toEqual([null, '1 crafting_table'])
    t.click(0)
    expect([t.cursor(), t.at(0), t.at(1), t.at(4)]).toEqual(['1 crafting_table', null, null, null])
  })
  test('used ingredients come from somewhere else as long as there are any', () => {
    let stored = 5
    const t = setup('1.21.4', 'minecraft:crafting', { rules: { crafting: { start: 1, width: 3, refill: item => item.name === 'oak_log' && item.count === 1 && stored > 0 && !!stored-- } } })
    t.put(1, 'oak_log', 2)
    t.click(0)
    expect([t.cursor(), t.at(1), stored]).toEqual(['4 oak_planks', '2 oak_log', 4])
    t.click(20); t.click(0, 0, 1)
    // 4 from there, then the 2 in the grid
    expect([t.total('oak_planks'), t.at(1), t.at(0), stored]).toEqual([4 + 24, null, null, 0])
    stored = 100
    t.put(1, 'oak_log')
    t.click(0, 0, 1)
    expect([t.total('oak_planks'), t.at(1), stored]).toEqual([28 + 64, '1 oak_log', 84])
  })
  test('the result is not a place to put things', () => {
    const t = setup()
    t.put(1, 'oak_log'); t.put(36, 'dirt', 5)
    t.click(36); t.click(0)
    expect([t.cursor(), t.at(0), t.at(1)]).toEqual(['5 dirt', '4 oak_planks', '1 oak_log'])
  })
  test('shift click makes everything and keeps what has no room', () => {
    const t = setup()
    t.put(1, 'oak_log', 10)
    t.click(0, 0, 1)
    expect([t.total('oak_planks'), t.at(1), t.at(0)]).toEqual([40, null, null])
    const full = setup()
    for (let i = 9; i < 45; i++) full.put(i, 'dirt', 64)
    full.window.updateSlot(20, null); full.put(1, 'oak_log', 20)
    full.click(0, 0, 1)
    expect([full.at(20), full.at(1), full.at(0)]).toEqual(['64 oak_planks', '4 oak_log', '4 oak_planks'])
  })
  test('the result goes on top of the held stack only when all of it fits', () => {
    const t = setup()
    t.put(1, 'oak_log', 2); t.put(36, 'oak_planks', 62)
    t.click(36); t.click(0)
    expect([t.cursor(), t.at(1)]).toEqual(['62 oak_planks', '2 oak_log'])
  })
  test('closing gives the grid and the held items back', () => {
    const t = setup()
    t.put(1, 'oak_log', 2); t.put(36, 'dirt', 5)
    t.click(36)
    returnItems(t.ctx)
    expect([t.cursor(), t.at(1), t.at(0), t.at(36), t.at(37)]).toEqual([null, null, null, '5 dirt', '2 oak_log'])
  })
})

describe('recipes', () => {
  const result = (t: ReturnType<typeof setup>, names: Array<string | null>, width: number) => {
    const found = findCraftingResult(t.registry, names.map(name => name ? t.item(name) : null), width)
    return found && `${found.count} ${t.registry.items[found.id].name}`
  }
  const _ = null
  test('shapes anywhere in the grid, mirrored, mixed woods', () => {
    const t = setup()
    const [p, s, o] = ['oak_planks', 'stick', 'spruce_planks']
    expect(result(t, [_, p, _, _, p, _, _, _, _], 3)).toBe('4 stick')
    expect(result(t, [p, _, o, _], 2)).toBe('4 stick')
    expect(result(t, [p, o, o, p], 2)).toBe('1 crafting_table')
    expect(result(t, [p, p, p, _, s, _, _, s, _], 3)).toBe('1 wooden_pickaxe')
    expect(result(t, [p, p, _, p, s, _, _, s, _], 3)).toBe('1 wooden_axe')
    expect(result(t, [_, p, p, _, s, p, _, s, _], 3)).toBe('1 wooden_axe')
    expect(result(t, [p, _, _, _, _, _, _, _, _], 3)).toBe('1 oak_button')
    expect(result(t, [p, _, _, p], 2)).toBeUndefined()
    expect(result(t, [_, _, _, _], 2)).toBeUndefined()
  })
  test('shapeless', () => {
    const t = setup()
    expect(result(t, [_, 'flint', 'iron_ingot', _], 2)).toBe('1 flint_and_steel')
    expect(result(t, ['iron_ingot', _, _, 'flint'], 2)).toBe('1 flint_and_steel')
  })
  test('versions with metadata', () => {
    const t = setup('1.12.2')
    const log = t.item('log')
    log.metadata = 1
    const found = findCraftingResult(t.registry, [log, null, null, null], 2)
    expect([t.registry.items[found!.id].name, found!.metadata, found!.count]).toEqual(['planks', 1, 4])
  })
  test('a recipe added while running, buckets stay', () => {
    const t = setup('1.21.4', 'minecraft:crafting')
    for (const [i, name] of ['milk_bucket', 'milk_bucket', 'milk_bucket', 'sugar', 'egg', 'sugar', 'wheat', 'wheat', 'wheat'].entries()) t.put(i + 1, name)
    t.click(20)
    expect(t.at(0)).toBe('1 cake')
    t.click(0)
    expect([t.cursor(), t.at(1), t.at(3), t.at(4)]).toEqual(['1 cake', '1 bucket', '1 bucket', null])
  })
})

describe('other clicks', () => {
  test('drags', () => {
    const t = setup()
    const drag = (button: number, slots: number[]) => {
      t.click(-999, button * 4, 5)
      for (const slot of slots) t.click(slot, button * 4 + 1, 5)
      t.click(-999, button * 4 + 2, 5)
    }
    t.put(36, 'oak_planks', 10)
    t.click(36)
    drag(0, [9, 10, 11])
    expect([t.at(9), t.at(10), t.at(11), t.cursor()]).toEqual(['3 oak_planks', '3 oak_planks', '3 oak_planks', '1 oak_planks'])
    t.click(11); t.click(11)
    drag(1, [1, 2, 3, 4])
    expect([t.at(1), t.at(4), t.at(0), t.cursor()]).toEqual(['1 oak_planks', '1 oak_planks', '1 crafting_table', null])
    expect(t.total('oak_planks')).toBe(10)
  })
  test('double click gathers, but not from the result', () => {
    const t = setup()
    t.put(1, 'oak_log'); t.put(9, 'oak_planks', 5); t.put(40, 'oak_planks', 7); t.put(10, 'oak_planks', 1)
    t.click(10); t.click(10, 0, 6)
    expect([t.cursor(), t.at(0), t.at(1), t.at(9)]).toEqual(['13 oak_planks', '4 oak_planks', '1 oak_log', null])
  })
  test('a double click on the crafting result crafts once more', () => {
    const t = setup()
    t.put(1, 'oak_log', 3)
    t.click(0); t.click(0, 0, 6); t.click(0)
    expect([t.cursor(), t.at(1)]).toEqual(['12 oak_planks', null])
  })
  test('drops', () => {
    const t = setup()
    t.put(9, 'dirt', 5)
    t.click(9, 0, 4); t.click(9)
    t.click(-999, 1); t.click(-999)
    expect([t.dropped, t.cursor(), t.at(9)]).toEqual([['1 dirt', '1 dirt', '3 dirt'], null, null])
  })
  test('number keys, armor, shift click between hotbar and the rest', () => {
    const t = setup()
    t.put(9, 'dirt', 5); t.put(36, 'iron_helmet')
    t.click(9, 0, 2)
    expect([t.at(9), t.at(36)]).toEqual(['1 iron_helmet', '5 dirt'])
    t.click(9, 0, 1)
    expect([t.at(5), t.at(9)]).toEqual(['1 iron_helmet', null])
    t.click(36, 0, 1)
    expect([t.at(9), t.at(36)]).toEqual(['5 dirt', null])
    t.click(9); t.click(6)
    expect([t.cursor(), t.at(6)]).toEqual(['5 dirt', null])
  })
  test('an added item is worn in the slot it names', () => {
    const t = setup()
    const { itemsByName } = t.registry as any
    t.ctx.registry = { ...t.registry, itemsByName: { ...itemsByName, clock: { ...itemsByName.clock, equipSlot: 6 } } } as any
    t.put(9, 'clock')
    t.click(9, 0, 1)
    expect([t.at(6), t.at(9)]).toEqual(['1 clock', null])
    t.click(6); t.click(5)
    expect([t.cursor(), t.at(5), t.at(6)]).toEqual(['1 clock', null, null])
  })
  test('chest and furnace', () => {
    const chest = setup('1.21.4', 'minecraft:generic_9x3')
    chest.put(0, 'dirt', 5)
    chest.click(0, 0, 1)
    expect([chest.at(0), chest.at(62)]).toEqual([null, '5 dirt'])
    chest.click(62, 0, 1)
    expect(chest.at(0)).toBe('5 dirt')
    const furnace = setup('1.21.4', 'minecraft:furnace', { rules: { canPlace: (slot, item) => slot === 0 || (slot === 1 && item.name === 'coal'), quickMoveTo: item => item.name === 'coal' ? [1] : [0] } })
    furnace.put(3, 'coal', 3); furnace.put(2, 'iron_ingot', 4)
    furnace.click(3, 0, 1)
    expect(furnace.at(1)).toBe('3 coal')
    furnace.click(2); furnace.click(1); furnace.click(2)
    expect([furnace.cursor(), furnace.at(1), furnace.at(2)]).toEqual(['4 iron_ingot', '3 coal', null])
  })
  test('random clicks never create or lose items', () => {
    const t = setup('1.21.4', 'minecraft:generic_9x3')
    for (const [i, name] of ['dirt', 'stone', 'dirt', 'iron_helmet', 'ender_pearl'].entries()) t.put(i * 7, name, name === 'iron_helmet' ? 1 : 13)
    const count = () => t.window.slots.concat(t.window.selectedItem).reduce((sum: number, i: any) => sum + (i?.count ?? 0), 0) + t.dropped.reduce((sum, d) => sum + parseInt(d), 0)
    const before = count()
    let seed = 7
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
    for (let i = 0; i < 20000; i++) {
      const mode = [0, 0, 0, 1, 2, 5, 5, 5, 6][random(9)]
      t.click(random(63), mode === 5 ? [0, 1, 2, 4, 5, 6][random(6)] : mode === 2 ? random(9) : random(2), mode)
      expect(count()).toBe(before)
    }
  })
  test('picked up items: same stack, then hotbar, then the rest', () => {
    const t = setup()
    t.put(20, 'dirt', 60)
    expect(insertItem(t.window, t.item('dirt', 10), hotbarFirst(t.window))).toBeNull()
    expect([t.at(20), t.at(36), t.at(9)]).toEqual(['64 dirt', '6 dirt', null])
  })
})
