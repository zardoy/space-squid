import { afterEach, expect, test } from 'vitest'
import { createTestServer, type TestServer } from '../common/testServer'

let serv: TestServer
afterEach(async () => { await serv.stop() })

test('blocks give as many items as in vanilla', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join(), { player } = client, at = player.position.floored().offset(3, 0, 0)
  const { itemsByName, blocksByName } = serv.mcData
  /** all counts seen, by item */
  async function dig (block: string, tool: string, times: number) {
    player.inventory.updateSlot(36, new serv.PrismarineItem(itemsByName[tool].id, 1))
    const seen: Record<string, number[]> = {}
    for (let i = 0; i < times; i++) {
      await serv.setBlock(serv.overworld, at, blocksByName[block].defaultState!)
      await client.dig(at)
      for (const e of Object.values<any>(serv.entities)) {
        if (!e.droppedItem) continue
        (seen[e.droppedItem.name] ??= []).push(e.droppedItem.count)
        e.destroy()
      }
    }
    return Object.fromEntries(Object.entries(seen).map(([name, counts]) => [name, [Math.min(...counts), Math.max(...counts), counts.length]]))
  }
  expect(await dig('clay', 'iron_shovel', 3)).toEqual({ clay_ball: [4, 4, 3] })
  expect(await dig('stone', 'iron_pickaxe', 3)).toEqual({ cobblestone: [1, 1, 3] })
  expect(await dig('oak_slab', 'iron_axe', 3)).toEqual({ oak_slab: [1, 1, 3] })
  expect(await dig('iron_ore', 'iron_pickaxe', 3)).toEqual({ raw_iron: [1, 1, 3] })
  expect(await dig('deepslate_redstone_ore', 'iron_pickaxe', 40)).toEqual({ redstone: [4, 5, 40] })
  expect(await dig('lapis_ore', 'iron_pickaxe', 100)).toEqual({ lapis_lazuli: [4, 9, 100] })
  // one of the two, never both
  const gravel = await dig('gravel', 'iron_shovel', 200)
  expect(gravel.gravel[2] + gravel.flint[2]).toBe(200)
  expect(gravel.flint[2]).toBeLessThan(45)
}, 20_000)
