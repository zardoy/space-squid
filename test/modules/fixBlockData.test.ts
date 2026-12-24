import { expect, test } from 'vitest'
import MinecraftData from 'minecraft-data'
import PrismarineBlock from 'prismarine-block'
import { fixBlockMaterials } from '../../src/lib/fixBlockData'

test('pickaxes are fast on ores that need a better one than wood', () => {
  const mcData = MinecraftData('1.21.4')
  fixBlockMaterials(mcData)
  const Block = PrismarineBlock('1.21.4') as any
  const digTime = (block: string, tool: string) => Block.fromStateId(mcData.blocksByName[block].defaultState, 0).digTime(mcData.itemsByName[tool].id, false, false, false)
  // the times of the Minecraft wiki
  expect(digTime('iron_ore', 'stone_pickaxe')).toBe(1150)
  expect(digTime('iron_ore', 'iron_pickaxe')).toBe(750)
  expect(digTime('diamond_ore', 'iron_pickaxe')).toBe(750)
  // too weak: fast hits but the slow time of a wrong tool
  expect(digTime('iron_ore', 'wooden_pickaxe')).toBe(7500)
  expect(mcData.blocksArray.filter(block => block.material?.includes('incorrect'))).toEqual([])
})
