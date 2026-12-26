import { afterEach, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { Vec3 } from 'vec3'
import { createTestServer, type TestServer } from '../common/testServer'

let serv: TestServer, folder: string | undefined
afterEach(async () => {
  await serv.stop()
  if (folder) await rm(folder, { recursive: true, force: true })
  folder = undefined
})

const item = (name: string, count = 1) => new serv.PrismarineItem(serv.mcData.itemsByName[name].id, count)
const nameAt = async (pos: Vec3) => (await serv.overworld.getBlock(pos)).name

test('a player joins, places, opens, smelts and digs without waiting', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join('someone'), { player } = client
  expect([player.username, player.gameMode, player.inventory.items().length]).toEqual(['someone', 0, 0])
  expect(client.last('map_chunk')).toBeTruthy()

  const ground = player.position.floored().offset(2, -1, 0), at = ground.offset(0, 1, 0)
  player.inventory.updateSlot(36, item('furnace', 2))
  await client.clickBlock(ground)
  expect(await nameAt(at)).toBe('furnace')
  expect(player.inventory.slots[36]?.count).toBe(1)

  await client.clickBlock(at)
  expect(client.last('open_window')).toBeTruthy()
  player.inventory.updateSlot(37, item('oak_log', 2))
  player.inventory.updateSlot(38, item('coal', 1))
  // 3 slots of the furnace, 27 of the inventory, then the hotbar
  for (const [from, to] of [[31, 0], [32, 1]]) { await client.clickSlot(from); await client.clickSlot(to) }
  const start = performance.now()
  await serv.runTicks(230)
  expect(performance.now() - start).toBeLessThan(5000)
  await client.clickSlot(2, 0, 1)
  await client.closeWindow()
  expect(player.inventory.items().map(i => `${i.count} ${i.name}`)).toContain('1 charcoal')

  await client.dig(at)
  expect(await nameAt(at)).toBe('air')
  // the item lies there for half a second before it can be picked up
  await client.move(at.offset(0.5, 0, 0.5))
  expect(player.inventory.items().find(i => i.name === 'furnace')?.count).toBe(1)
  await serv.runTicks(30)
  expect(player.inventory.items().find(i => i.name === 'furnace')?.count).toBe(2)
})

test('time only passes with runTicks', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const before = serv.tickCount
  await new Promise(resolve => { setTimeout(resolve, 120) })
  expect(serv.tickCount).toBe(before)
  let seen = 0
  serv.on('tick', () => { seen++ })
  await Promise.all([serv.runTicks(3), serv.runTicks(4)])
  expect([serv.tickCount - before, seen]).toEqual([7, 7])
})

test('a world is saved on stop and is the same in the next server', async () => {
  const worldFolder = await mkdtemp(tmpdir() + '/squid-')
  try {
    serv = await createTestServer({ version: '1.21.4', worldFolder })
    const first = await serv.join()
    const at = first.player.position.floored().offset(1, 3, 1)
    await serv.setBlock(serv.overworld, at, serv.mcData.blocksByName.gold_block.defaultState!)
    first.player.inventory.updateSlot(20, item('apple', 7))
    await serv.stop()

    serv = await createTestServer({ version: '1.21.4', worldFolder })
    const { player } = await serv.join()
    expect(await nameAt(at)).toBe('gold_block')
    expect([player.inventory.slots[20]?.name, player.inventory.slots[20]?.count]).toEqual(['apple', 7])
  } finally { await rm(worldFolder, { recursive: true, force: true }) }
})

test('a world remembers its world type', async () => {
  const worldFolder = folder = await mkdtemp(tmpdir() + '/squid-')
  // the template instead of terrain: the data of the noise generator is not needed
  const open = async (preset?: string) => createTestServer({ version: '1.21.4', worldFolder, chunkTemplate: 's', generation: { name: 'noise', options: { preset } } })
  serv = await open('classic')
  await serv.writeLevelDat()
  await serv.stop()
  serv = await open()
  expect(serv.levelData!.generatorName).toBe('classic')
  expect(serv.worldSpecs.overworld).toMatchObject({ generator: 'noise', preset: 'classic' })
})

test('a second teleport before the client answered the first one counts', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join(), { player } = client
  const from = player.position.clone()
  await player.teleport(from.offset(5, 0, 0))
  const late = client.last('position').teleportId
  await player.teleport(from.offset(0, 0, 5))
  expect(player.position).toEqual(from.offset(0, 0, 5))
  // the answer to the first one, and where the client was then
  await client.send('teleport_confirm', { teleportId: late })
  await client.send('position', { ...from.offset(5, 0, 0), onGround: true })
  expect(player.position).toEqual(from.offset(0, 0, 5))
  await client.confirmTeleport()
  // and one that comes after the answer, but before the client has moved
  await player.teleport(from.offset(-5, 0, 0))
  await client.send('teleport_confirm', { teleportId: client.last('position').teleportId })
  await player.teleport(from.offset(-9, 0, 0))
  await client.confirmTeleport()
  expect(player.position).toEqual(from.offset(-9, 0, 0))
  await client.move(from.offset(-8, 0, 0))
  expect(player.position).toEqual(from.offset(-8, 0, 0))
})

test('a player who is moving when a teleport comes goes on from there', async () => {
  serv = await createTestServer({ version: '1.21.4' })
  const client = await serv.join(), { player } = client
  const from = player.position.clone()
  await player.teleport(from.offset(5, 0, 0))
  const { teleportId } = client.last('position')
  await client.send('teleport_confirm', { teleportId })
  // the first position is a step further already
  for (const x of [5.6, 6.2, 6.8]) await client.send('position', { ...from.offset(x, 0, 0), onGround: false })
  expect(player.position).toEqual(from.offset(6.8, 0, 0))
  expect(client.last('position').teleportId).toBe(teleportId)
  // somewhere else is not a step
  await player.teleport(from)
  await client.send('teleport_confirm', { teleportId: client.last('position').teleportId })
  await client.send('position', { ...from.offset(30, 0, 0), onGround: true })
  expect(player.position).toEqual(from)
  expect(client.last('position')).toMatchObject({ x: from.x, teleportId: teleportId + 2 })
})

test('the first step after a teleport does not lead into a wall or out of a safe zone', async () => {
  serv = await createTestServer({ version: '1.21.4', basePositionAntiCheat: true })
  const client = await serv.join(), { player } = client
  const from = player.position.floored().offset(0.5, 0, 0.5)
  const teleport = async () => {
    await player.teleport(from)
    await client.send('teleport_confirm', { teleportId: client.last('position').teleportId })
  }
  const wall = from.offset(1, 0, 0)
  await serv.setBlock(serv.overworld, wall.floored(), serv.mcData.blocksByName.stone.defaultState!)
  await teleport()
  await client.send('position', { ...wall, onGround: true })
  expect(player.position).toEqual(from)

  serv.addSafeZones(from.x - 1, 0, from.z - 1, from.x + 1, 255, from.z + 1)
  await teleport()
  await client.send('position', { ...from.offset(-8, 0, 0), onGround: true })
  expect(player.position.x).toBeGreaterThanOrEqual(from.x - 1.5)
  await teleport()
  await client.send('position', { ...from.offset(-0.3, 0, 0), onGround: true })
  expect(player.position).toEqual(from.offset(-0.3, 0, 0))
})

test('a player who flew in creative takes fall damage again in survival', async () => {
  serv = await createTestServer({ version: '1.21.4', gameMode: 1 })
  const client = await serv.join(), { player } = client
  await client.send('abilities', { flags: 2 })
  expect(player.flying).toBeTruthy()
  player.setGameMode(0)
  const ground = player.position.clone()
  for (const y of [5, 10, 5, 0]) { await client.move(ground.offset(0, y, 0), y === 0); await serv.runTicks(2) }
  expect(player.health).toBe(13)
})

test('a server that has ended does not stay in memory', async () => {
  setFlagsFromString('--expose-gc')
  const gc = runInNewContext('gc')
  const run = async () => {
    serv = await createTestServer({ version: '1.21.4' })
    await serv.join()
    await serv.stop()
    return new WeakRef(serv)
  }
  const first = await run()
  await run()
  for (let i = 0; i < 20 && first.deref(); i++) { await new Promise(resolve => { setTimeout(resolve, 50) }); gc() }
  // not `toBeUndefined`: a failure would print the whole server
  expect(!!first.deref()).toBe(false)
})
