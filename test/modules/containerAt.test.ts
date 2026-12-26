import { afterEach, expect, test } from 'vitest'
import type { Vec3 } from 'vec3'
import { createTestServer, type TestServer } from '../common/testServer'

let serv: TestServer
afterEach(async () => { await serv.stop() })

const item = (name: string, count = 1) => new serv.PrismarineItem(serv.mcData.itemsByName[name].id, count)
const put = (pos: Vec3, name: string, props: Record<string, any> = {}) => {
  const base = (serv.PrismarineBlock as any).fromStateId(serv.mcData.blocksByName[name].defaultState, 0).getProperties()
  return serv.setBlock(serv.overworld, pos, (serv.PrismarineBlock as any).fromProperties(name, { ...base, ...props }, 0).stateId)
}
const shown = (items: readonly any[]) => items.flatMap((i, slot) => i ? [`${slot}: ${i.count} ${i.name}`] : [])

test('items are moved in and out of a chest while a player looks into it', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join(), at = client.player.position.floored().offset(2, 0, 0)
  expect(await serv.containerAt(serv.overworld, at)).toBeUndefined()
  await put(at, 'chest')
  const chest = (await serv.containerAt(serv.overworld, at))!
  expect([chest.size, shown(chest.items())]).toEqual([27, []])
  chest.set(3, item('cobblestone', 20))

  await client.clickBlock(at)
  await client.clickSlot(3)
  expect(client.player.inventory.selectedItem ?? (client.player as any).customWindow?.selectedItem).toMatchObject({ name: 'cobblestone', count: 20 })
  expect(shown(chest.items())).toEqual([])
  await client.clickSlot(5)
  expect(shown(chest.items())).toEqual(['5: 20 cobblestone'])
  // taken away under the player's hand: the click after it gets nothing
  chest.set(5, null)
  expect(client.last('set_slot')).toMatchObject({ slot: 5 })
  await client.clickSlot(5)
  expect((client.player as any).customWindow?.selectedItem ?? null).toBe(null)
  expect(shown(chest.items())).toEqual([])
  await client.closeWindow()

  const before = chest.items()
  expect(chest.items()).toBe(before)
  chest.set(0, item('dirt', 2))
  expect(chest.items()).not.toBe(before)
  expect(chest.valid()).toBe(true)
  await client.dig(at)
  expect(chest.valid()).toBe(false)
})

test('both halves of a double chest are one container', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join(), left = client.player.position.floored().offset(2, 0, 0)
  await put(left, 'chest', { facing: 'north', type: 'left' })
  await put(left.offset(1, 0, 0), 'chest', { facing: 'north', type: 'right' })
  const [a, b] = await Promise.all([left, left.offset(1, 0, 0)].map(p => serv.containerAt(serv.overworld, p)))
  expect(a!.size).toBe(54)
  a!.set(2, item('dirt', 3))
  b!.set(30, item('sand', 4))
  expect(shown(a!.items())).toEqual(['2: 3 dirt', '30: 4 sand'])
  expect(shown(b!.items())).toEqual(shown(a!.items()))
})

test('no shulker box goes into another one', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const at = (await serv.join()).player.position.floored().offset(2, 0, 0)
  await put(at, 'shulker_box')
  const box = (await serv.containerAt(serv.overworld, at))!
  expect([box.accepts(item('dirt')), box.accepts(item('red_shulker_box'))]).toEqual([true, false])
})
