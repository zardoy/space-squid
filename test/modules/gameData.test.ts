import { expect, test } from 'vitest'
import PrismarineChat from 'prismarine-chat'
import { GameData } from '../../src/lib/containers/gameData'
import { chatToNbt } from '../../src/lib/chatNbt'

test('a recipe bundle without tag files still cooks logs and sand', async () => {
  const data = new GameData({ version: '1.21.4', gameDataJars: [] })
  await data.ready
  data.registry.addVirtualFiles('bundle', {
    'data/minecraft/recipe/charcoal.json': { type: 'minecraft:smelting', ingredient: '#minecraft:logs_that_burn', result: { id: 'minecraft:charcoal' }, cookingtime: 200, experience: 0.15 }
  } as any)
  const recipe = data.recipes().find(r => r.result === 'charcoal')!
  expect(recipe.ingredients).toEqual(['#minecraft:logs_that_burn'])
  expect(data.itemTag('minecraft:logs_that_burn')).toEqual(expect.arrayContaining(['spruce_log', 'stripped_oak_wood']))
  expect(data.itemTag('#minecraft:smelts_to_glass')).toEqual(['sand', 'red_sand'])
  expect(data.itemTag('minecraft:unknown')).toEqual([])
})

test('translated, coloured and nested messages reach 1.20.3+ clients as components', () => {
  const ChatMessage = (PrismarineChat as any)('1.21.4')
  const read = (message: any) => ChatMessage.fromNotch(chatToNbt(message))
  expect(read('hello').toString()).toBe('hello')
  expect(read({ translate: 'container.furnace' }).toString()).toBe('Furnace')
  const message = read({ text: '', extra: [{ text: 'red', color: 'red', bold: true }, ' plain'] })
  expect(message.toString()).toBe('red plain')
  expect(message.extra[0].color).toBe('red')
})
