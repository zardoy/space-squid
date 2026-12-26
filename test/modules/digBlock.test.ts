import { afterEach, expect, test } from 'vitest'
import { Vec3 } from 'vec3'
import { createTestServer, type TestServer } from '../common/testServer'

let serv: TestServer
afterEach(() => serv.stop())

const UP = new Vec3(0, 1, 0)
const item = (name: string) => new serv.PrismarineItem(serv.mcData.itemsByName[name].id, 1)
async function start (gameMode = 0) {
  serv = await createTestServer({ version: '1.21.4', gameMode })
  const client = await serv.join(), { player } = client, home = player.position.floored()
  const set = async (x: number, y: number, z: number, name: string) => { await serv.setBlock(player.world, home.offset(x, y, z), serv.mcData.blocksByName[name].defaultState!) }
  const name = async (x: number, y: number, z: number) => (await player.world.getBlock(home.offset(x, y, z))).name
  const drops = () => Object.values(serv.entities).flatMap((e: any) => e.droppedItem ? `${e.droppedItem.count} ${e.droppedItem.name}` : [])
  return { client, player, home, set, name, drops }
}

test('digBlock breaks a block like the player: drops, wear, events', async () => {
  const { player, home, set, name, drops } = await start()
  player.inventory.updateSlot(36, item('iron_pickaxe'))
  await set(3, 0, 0, 'stone')
  const seen: any[] = []
  player.on('dug_done', ({ position, block, directionVector }: any, _: any, cancelled: boolean) => { seen.push([position.minus(home).toArray(), block.name, directionVector.toArray(), cancelled]) })
  expect(await player.digBlock(home.offset(3, 0, 0), UP)).toBe(true)
  expect([await name(3, 0, 0), drops(), (player.inventory.slots[36] as any).durabilityUsed]).toEqual(['air', ['1 cobblestone'], 1])
  expect(seen).toEqual([[[3, 0, 0], 'stone', [0, 1, 0], false]])
  expect(await player.digBlock(home.offset(3, 0, 0)), 'air').toBe(false)
  expect(await player.digBlock(home.offset(3000, 0, 0)), 'not loaded').toBe(false)
})

test('digBlock can be forbidden, and the client hears that the block is still there', async () => {
  const { client, player, home, set, name, drops } = await start()
  // the default state is not the first one: the state counts, not the block
  await set(3, 0, 0, 'deepslate')
  const { defaultState } = serv.mcData.blocksByName.deepslate
  player.on('dug_cancel', (_: any, cancel: () => void) => cancel())
  client.received.length = 0
  expect(await player.digBlock(home.offset(3, 0, 0))).toBe(false)
  expect([await name(3, 0, 0), drops(), client.last('block_change')?.type]).toEqual(['deepslate', [], defaultState])
  player.removeAllListeners('dug_cancel')
  serv.isBlockAllowed = () => false
  expect(await player.digBlock(home.offset(3, 0, 0))).toBe(false)
  expect([await name(3, 0, 0), drops()]).toEqual(['deepslate', []])
  serv.isBlockAllowed = undefined
  player.gameMode = 2
  expect(await player.digBlock(home.offset(3, 0, 0))).toBe(false)
})

test('in creative nothing drops, and the event has the side that was hit', async () => {
  const { client, player, home, set, name, drops } = await start(1)
  await set(3, 0, 0, 'stone')
  await set(3, 0, 1, 'stone')
  const sides: any[] = []
  player.on('dug', ({ directionVector }: any) => { sides.push(directionVector.toArray()) })
  await client.dig(home.offset(3, 0, 0), 2)
  expect(await player.digBlock(home.offset(3, 0, 1), UP)).toBe(true)
  expect([await name(3, 0, 0), await name(3, 0, 1), drops(), sides]).toEqual(['air', 'air', [], [[0, 0, -1], [0, 1, 0]]])
})

test('tools of plugins wear as they say', async () => {
  const { player, home, set } = await start()
  const held = () => player.inventory.slots[36] as any
  const dig = async () => { await set(3, 0, 0, 'stone'); await player.digBlock(home.offset(3, 0, 0)) }
  serv.toolWear.set('iron_pickaxe', { mine: 100 })
  player.inventory.updateSlot(36, item('iron_pickaxe'))
  await dig()
  expect(held().durabilityUsed).toBe(100)
  player.wearHeldItem('attack')
  expect(held().durabilityUsed).toBe(100)
  await dig()
  await dig()
  expect(held()).toBeNull()
  // one that needs something else
  let fuel = 2
  serv.toolWear.set('stick', (use, item) => use === 'mine' && --fuel === 0 ? null : item)
  player.inventory.updateSlot(36, item('stick'))
  await dig()
  expect(held().name).toBe('stick')
  await dig()
  expect(held()).toBeNull()
})
