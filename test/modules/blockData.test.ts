import { afterEach, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { Vec3 } from 'vec3'
import type { BlockDataAccess } from '../../src/lib/modules/blockData'
import { createTestServer, type TestClient, type TestServer } from '../common/testServer'

let serv: TestServer, folder: string | undefined
afterEach(async () => {
  await serv.stop()
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  folder = undefined
})
const start = async (options = {}) => serv = await createTestServer({ version: '1.21.4', ...options })
const item = (name: string, count = 1) => new serv.PrismarineItem(serv.mcData.itemsByName[name].id, count)
const state = (name: string) => serv.mcData.blocksByName[name].defaultState!
const set = (pos: Vec3, name: string) => serv.setBlock(serv.overworld, pos, state(name))
/** without waiting for anything */
const nameAt = (pos: Vec3) => serv.mcData.blocksByStateId[serv.overworld.getLoadedColumnAt(pos)!.getBlockStateId(new Vec3(pos.x & 15, pos.y, pos.z & 15))].name
/** a yes or no: a failure would print the whole chunk */
const loaded = (pos: Vec3) => !!serv.overworld.getLoadedColumnAt(pos)
const lying = () => Object.values<any>(serv.entities).filter(e => e.droppedItem).map(e => e.droppedItem)
const shown = (items: readonly any[]) => items.filter(i => i).map(i => `${i.count} ${i.name}`).sort()

interface Tank { fluid: string, amount: number, slot?: { name: string, count: number } }
/** a tank that keeps its fluid in the item, and has a slot that falls out. The block is one without any data in the game */
function tanks () {
  const log: string[] = []
  const all: BlockDataAccess<Tank> = serv.blockData.register<Tank>({
    id: 'test:tank',
    blocks: ['lodestone', 'target'],
    create: (_place, { item }) => ({ fluid: 'water', amount: 0, ...serv.itemData.get(item, 'tank') }),
    toItem: ({ fluid, amount }, item) => { if (amount) serv.itemData.set(item, 'tank', { fluid, amount }) },
    contents: ({ slot }) => [slot && item(slot.name, slot.count)],
    added: ({ amount }, { block, position }, how) => { log.push(`${how} ${block} ${amount} at ${position.x}`) },
    removed: ({ amount }, { block, position }, how) => { log.push(`${how} ${block} ${amount} at ${position.x}`) }
  })
  return { all, log, at: (pos: Vec3) => all.at(serv.overworld, pos) }
}

// ------------------------------------------------------------------ setBlock
test('a block can be read right after setBlock', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(2, 0, 0)
  const seen: string[] = []
  serv.overworld.on('blockUpdate' as any, (before: any, after: any) => { seen.push(`${before.name} ${after.name} ${after.position}`) })
  const done = set(at, 'gold_block')
  expect(nameAt(at)).toBe('gold_block')
  expect(seen).toEqual([`air gold_block ${at}`])
  void serv.breakBlock(serv.overworld, at)
  expect(nameAt(at)).toBe('air')
  void player.setBlock(at, state('dirt'))
  void player.changeBlock(at.offset(0, 1, 0), state('sand'))
  expect([nameAt(at), nameAt(at.offset(0, 1, 0))]).toEqual(['dirt', 'sand'])
  await done
})

test('setBlock in a chunk that is not loaded loads it first', async () => {
  await start()
  const far = new Vec3(1000, 80, -1000)
  expect(loaded(far)).toBe(false)
  const done = set(far, 'gold_block')
  expect(loaded(far)).toBe(false)
  await done
  expect(nameAt(far)).toBe('gold_block')
  // the rest of the chunk is there too
  expect(Array.from({ length: 100 }, (_, y) => nameAt(new Vec3(1001, y, -999)))).toContain('grass_block')
})

test('a change at the border does not load the chunk next to it', async () => {
  await start()
  const edge = new Vec3(1007, 80, -1000), next = edge.offset(1, 0, 0)
  await set(edge, 'gold_block')
  await serv.runTicks(5)
  expect(loaded(next)).toBe(false)
  // and updates still reach blocks over the border when it is loaded
  await set(next, 'redstone_wire')
  const seen: string[] = []
  serv.onBlockUpdate('gold_block', async (_world: any, block: any) => { seen.push(`${block.position}`); return false })
  await set(next, 'stone')
  await serv.runTicks(5)
  expect(seen).toEqual([`${edge}`])
})

test('listeners of blockUpdate that set the next block: a chain of any length, one after the other', async () => {
  await start()
  const { player } = await serv.join(), start0 = player.position.floored().offset(0, 20, 0)
  const names = ['dirt', 'stone'], order: number[] = []
  let left = 20_000, deep = 0, deepest = 0
  serv.overworld.on('blockUpdate' as any, () => {
    deepest = Math.max(deepest, ++deep)
    order.push(left)
    if (--left > 0) {
      const pos = start0.offset(left % 8, 0, 0)
      void set(pos, names[left >> 3 & 1])
      // written, although its event waits until this one is done
      expect(nameAt(pos)).toBe(names[left >> 3 & 1])
    }
    deep--
  })
  await set(start0, 'gold_block')
  expect([order.length, left, deepest]).toEqual([20_000, 0, 1])
  expect(order).toEqual([...order].sort((a, b) => b - a))
})

test('one listener that fails does not keep the event from others', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(2, 0, 0)
  let events = 0
  const bad = (_: any, { name }: any) => { if (name === 'dirt') { void set(at, 'stone'); throw Error('bad plugin') } }
  serv.overworld.on('blockUpdate' as any, () => { events++ })
  serv.overworld.on('blockUpdate' as any, bad)
  await expect(set(at, 'dirt')).rejects.toThrow('bad plugin')
  expect([nameAt(at), events]).toEqual(['stone', 2])
  await set(at, 'sand')
  expect(events).toBe(3)
})

// ------------------------------------------------------------------ data of blocks
test('data comes and goes with its block, what is in it falls out', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(3, 0, 0), { all, at: tank, log } = tanks()
  expect(tank(at)).toBeUndefined()
  void set(at, 'lodestone')
  expect(tank(at)).toEqual({ fluid: 'water', amount: 0 })
  Object.assign(tank(at)!, { amount: 5, slot: { name: 'bucket', count: 3 } })
  // another state of the same block, or the same again
  void set(at, 'lodestone')
  expect(tank(at)!.amount).toBe(5)
  expect([...all.all()].map(({ position, block, data }) => [position, block, data.amount])).toEqual([[at, 'lodestone', 5]])
  // another block of the same kind starts new
  await set(at, 'target')
  expect(tank(at)).toEqual({ fluid: 'water', amount: 0 })
  expect(shown(lying())).toEqual(['3 bucket'])
  await set(at, 'air')
  expect([tank(at), [...all.all()].length]).toEqual([undefined, 0])
  expect(serv.overworld.getLoadedColumnAt(at)!['blockEntities']).toEqual({})
  expect(log).toEqual([`placed lodestone 0 at ${at.x}`, `broken lodestone 5 at ${at.x}`, `placed target 0 at ${at.x}`, `broken target 0 at ${at.x}`])
})

test('blocks from before the registration and those set past the server get data when it is asked for', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(3, 0, 0)
  await set(at, 'lodestone')
  const { at: tank } = tanks()
  expect(tank(at)).toEqual({ fluid: 'water', amount: 0 })
  await serv.overworld.setBlockStateId(at.offset(1, 0, 0), state('target'))
  tank(at.offset(1, 0, 0))!.amount = 3
  await serv.overworld.setBlockStateId(at.offset(1, 0, 0), 0)
  expect(tank(at.offset(1, 0, 0))).toBeUndefined()
})

test('data is saved with the chunk, whenever it changed, and comes back with it', async () => {
  folder = await mkdtemp(tmpdir() + '/squid-')
  await start({ worldFolder: folder })
  const { player } = await serv.join(), at = player.position.floored().offset(3, 0, 0), { all, at: tank } = tanks()
  await set(at, 'lodestone')
  // longer than one string of NBT can be, and letters that take more than two bytes
  const fluid = 'лава🌋'.repeat(20_000)
  tank(at)!.fluid = fluid
  tank(at)!.amount = 1
  all.changed(serv.overworld, at)
  // no need to say it again before the save
  tank(at)!.amount = 2
  await serv.stop()

  await start({ worldFolder: folder })
  const again = tanks()
  await serv.join()
  expect(again.at(at)).toEqual({ fluid, amount: 2 })
  expect(again.log).toEqual([`loaded lodestone 2 at ${at.x}`])
  // the chunk goes and comes back
  again.at(at)!.amount = 7
  again.all.changed(serv.overworld, at)
  await serv.overworld.saveNow()
  serv.overworld.unloadColumn(at.x >> 4, at.z >> 4)
  expect(again.at(at)).toBeUndefined()
  await serv.overworld.getColumnAt(at)
  expect(again.at(at)!.amount).toBe(7)
  expect(again.log.slice(1)).toEqual([`unloaded lodestone 7 at ${at.x}`, `loaded lodestone 7 at ${at.x}`])
})

test('own ways to save, an older format, and data that cannot be read', async () => {
  folder = await mkdtemp(tmpdir() + '/squid-')
  await start({ worldFolder: folder })
  const { player } = await serv.join(), at = player.position.floored().offset(2, 0, 0)
  const places = [at, at.offset(1, 0, 0), at.offset(2, 0, 0)]
  for (const place of places) await set(place, 'lodestone')
  const entities = serv.overworld.getLoadedColumnAt(at)!['blockEntities']
  const int = (value: number) => ({ type: 'int', value })
  const entity = (id: string, { x, y, z }: Vec3, more: any) => { entities[`${x},${y},${z}`] = { id: { type: 'string', value: id }, x: int(x), y: int(y), z: int(z), ...more } }
  entity('test:set', places[0], { old: int(5) })
  entity('test:set', places[1], { data: { type: 'list', value: { type: 'string', value: ['{"broken'] } } })
  const kind = {
    id: 'test:set', blocks: ['lodestone'], create: () => new Set([1]), save: (set: Set<number>) => [...set], load: (saved: number[]) => new Set(saved),
    upgrade: (nbt: any) => new Set<number>([nbt.old.value])
  }
  let sets = serv.blockData.register(kind)
  expect(places.map(p => sets.at(serv.overworld, p))).toEqual([new Set([5]), undefined, new Set([1])])
  sets.at(serv.overworld, places[2])!.add(3)
  sets.changed(serv.overworld, places[2])
  expect(serv.moveBlock(serv.overworld, places[1], places[1].offset(0, 1, 0))).toBe(false)
  await serv.stop()

  await start({ worldFolder: folder })
  sets = serv.blockData.register(kind)
  await serv.overworld.getColumnAt(at)
  expect(places.map(p => sets.at(serv.overworld, p))).toEqual([new Set([5]), undefined, new Set([1, 3])])
  expect(serv.overworld.getLoadedColumnAt(at)!['blockEntities'][`${places[1].x},${places[1].y},${places[1].z}`].data.value.value).toEqual(['{"broken'])
  await set(places[1], 'air')
  await set(places[1], 'lodestone')
  expect(sets.at(serv.overworld, places[1])).toEqual(new Set([1]))
})

test('mistakes of a plugin are named', async () => {
  await start()
  tanks()
  const more = (id: string, ...blocks: string[]) => () => serv.blockData.register({ id, blocks, create: () => 0 })
  expect(more('test:tank', 'stone')).toThrow('There is already block data with the id test:tank')
  expect(more('test:other', 'target')).toThrow('target already has the data of test:tank')
  expect(more('test:other', 'no_block')).toThrow('there is no block no_block')
  // nothing of the refused ones is left
  more('test:other', 'stone')()
})

// ------------------------------------------------------------------ data of items
async function fullTank (client: TestClient, at: Vec3, amount: number, { at: tank }: ReturnType<typeof tanks>) {
  await set(at, 'lodestone')
  tank(at)!.amount = amount
  await client.dig(at)
  await pickUp(client)
}
/** they fly a little to the side when they fall */
async function pickUp ({ player }: TestClient) {
  await serv.runTicks(20)
  for (const e of Object.values<any>(serv.entities)) if (e.droppedItem) { e.position = player.position.clone(); e.velocity = new Vec3(0, 0, 0) }
  await serv.runTicks(40)
}

test('a tank keeps what is in it when it is broken and placed again', async () => {
  await start()
  const client = await serv.join(), { player } = client, at = player.position.floored().offset(1, 0, 0), kind = tanks()
  await fullTank(client, at, 500, kind)
  expect(lying()).toEqual([])
  const slot = player.inventory.slots.findIndex(i => i?.name === 'lodestone')
  expect(serv.itemData.get(player.inventory.slots[slot], 'tank')).toEqual({ fluid: 'water', amount: 500 })
  expect(slot).toBe(36)
  await client.clickBlock(at.offset(1, -1, 0))
  expect(kind.at(at.offset(1, 0, 0))).toEqual({ fluid: 'water', amount: 500 })
  expect(player.inventory.items()).toEqual([])
  // an empty one is a plain item
  kind.at(at.offset(1, 0, 0))!.amount = 0
  await client.dig(at.offset(1, 0, 0))
  await pickUp(client)
  expect(player.inventory.items().map(i => [i.name, serv.itemData.get(i, 'tank'), (i as any).components])).toEqual([['lodestone', undefined, []]])
})

test('the data stays with the item in windows, creative, on the ground and in the save; the same data stacks', async () => {
  folder = await mkdtemp(tmpdir() + '/squid-')
  await start({ worldFolder: folder })
  let client = await serv.join(), { player } = client
  const at = player.position.floored().offset(1, 0, 0), kind = tanks()
  const stacks = () => player.inventory.items().map(i => [i.count, serv.itemData.get(i, 'tank')?.amount])
  for (const amount of [500, 500, 20]) await fullTank(client, at, amount, kind)
  expect(stacks()).toEqual([[2, 500], [1, 20]])
  // half of two to the cursor, into another slot, and back onto the rest
  await client.clickSlot(36, 1)
  await client.clickSlot(20)
  expect(stacks().sort()).toEqual([[1, 20], [1, 500], [1, 500]])
  await client.clickSlot(20)
  await client.clickSlot(36)
  expect(stacks().sort()).toEqual([[1, 20], [2, 500]])
  // different data does not stack, the two change places
  await client.clickSlot(36)
  await client.clickSlot(37)
  await client.clickSlot(36)
  expect([36, 37].map(slot => serv.itemData.get(player.inventory.slots[slot], 'tank').amount)).toEqual([20, 500])
  // with shift from the inventory to the hotbar, onto the same
  await client.clickSlot(37)
  await client.clickSlot(20)
  await client.clickSlot(36, 0, 1)
  expect(stacks().sort()).toEqual([[1, 20], [2, 500]])
  player.heldItemSlot = 0
  player.inventory.updateSlot(36, player.inventory.slots[20])
  player.inventory.updateSlot(20, null!)

  // thrown away and picked up
  await client.send('block_dig', { status: 3, location: { x: 0, y: 0, z: 0 }, face: 0, sequence: 1 })
  expect(lying().map(i => [i.count, serv.itemData.get(i, 'tank').amount])).toEqual([[2, 500]])
  await pickUp(client)
  expect(stacks().sort()).toEqual([[1, 20], [2, 500]])

  // a creative client sends back what it was given, and it is still the same item
  const sent = serv.PrismarineItem.toNotch(player.inventory.slots[36]!)
  await player.setGameMode(1)
  await client.send('set_creative_slot', { slot: 40, item: JSON.parse(JSON.stringify(sent)) })
  expect(player.inventory.slots[40]).toMatchObject({ name: 'lodestone', count: 2 })
  await client.clickSlot(40)
  await client.clickSlot(36)
  expect(player.inventory.slots[36]!.count).toBe(4)

  await serv.stop()
  await start({ worldFolder: folder })
  client = await serv.join()
  player = client.player
  expect(stacks().sort()).toEqual([[1, 20], [4, 500]])
})

test('data of several plugins in one item', async () => {
  await start()
  const a = item('stick'), b = item('stick')
  serv.itemData.set(a, 'one', { deep: [1, null, 'ж'] })
  serv.itemData.set(a, 'two', 2)
  serv.itemData.set(b, 'two', 2)
  serv.itemData.set(b, 'one', { deep: [1, null, 'ж'] })
  expect((a as any).components).toEqual((b as any).components)
  serv.itemData.set(a, 'one', undefined)
  expect([serv.itemData.get(a, 'one'), serv.itemData.get(a, 'two'), serv.itemData.get(undefined, 'two')]).toEqual([undefined, 2, undefined])
  serv.itemData.set(a, 'two', undefined)
  expect((a as any).components).toEqual((item('stick') as any).components)
})

// ------------------------------------------------------------------ breaking, placing, moving
test('breakBlock gives everything a block had', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(4, 0, 0), { at: tank } = tanks(), world = serv.overworld
  await set(at, 'chest')
  ;(await serv.containerAt(world, at))!.set(5, item('apple', 12))
  expect(shown((await serv.breakBlock(world, at, { drop: false }))!)).toEqual(['1 chest', '12 apple'])
  expect(world.getLoadedColumnAt(at)!['blockEntities']).toEqual({})
  await set(at, 'lodestone')
  Object.assign(tank(at)!, { amount: 9, slot: { name: 'bucket', count: 1 } })
  const items = (await serv.breakBlock(world, at, { drop: false }))!
  expect(shown(items)).toEqual(['1 bucket', '1 lodestone'])
  expect(serv.itemData.get(items.find(i => i.name === 'lodestone'), 'tank').amount).toBe(9)
  expect([lying(), nameAt(at)]).toEqual([[], 'air'])

  await set(at, 'clay')
  expect(shown((await serv.breakBlock(world, at))!)).toEqual(['4 clay_ball'])
  expect(shown(lying())).toEqual(['4 clay_ball'])
  // nothing to break
  await set(at, 'water')
  expect(await serv.breakBlock(world, at)).toBeUndefined()
  expect(await serv.breakBlock(world, at.offset(0, 3, 0))).toBeUndefined()
  await set(at, 'bedrock')
  expect(await serv.breakBlock(world, at)).toBeUndefined()
})

test('placeBlock places like a player, but not into something', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(4, 0, 0), { at: tank } = tanks(), world = serv.overworld
  const full = item('lodestone', 3)
  serv.itemData.set(full, 'tank', { fluid: 'lava', amount: 4 })
  expect(await serv.placeBlock(world, at, full)).toBe(true)
  expect([tank(at), full.count]).toEqual([{ fluid: 'lava', amount: 4 }, 3])
  expect(await serv.placeBlock(world, at, full)).toBe(false)
  await set(at, 'water')
  expect(await serv.placeBlock(world, at, item('furnace'), { facing: 'east' })).toBe(true)
  expect((await world.getBlock(at)).getProperties()).toMatchObject({ facing: 'east' })
  expect(await serv.placeBlock(world, at.offset(0, 1, 0), item('chest'), { facing: 'west' })).toBe(true)
  expect((await world.getBlock(at.offset(0, 1, 0))).getProperties()).toMatchObject({ facing: 'west', type: 'single' })
  expect(await serv.placeBlock(world, at.offset(1, 0, 0), item('stick'))).toBe(false)
  // the player stands there
  expect(await serv.placeBlock(world, player.position.floored(), item('stone'))).toBe(false)
  expect(await serv.placeBlock(world, player.position.floored(), item('torch'))).toBe(true)
})

test('moveBlock takes the data and what is in it along', async () => {
  folder = await mkdtemp(tmpdir() + '/squid-')
  await start({ worldFolder: folder })
  const { player } = await serv.join(), at = player.position.floored().offset(3, 0, 0), kind = tanks(), world = serv.overworld
  await set(at, 'lodestone')
  const data = Object.assign(kind.at(at)!, { amount: 9, slot: { name: 'bucket', count: 1 } })
  const up = at.offset(0, 1, 0), next = new Vec3((at.x | 15) + 1, at.y + 1, at.z)
  expect(serv.moveBlock(world, at, up)).toBe(true)
  expect([nameAt(at), nameAt(up), kind.at(at)]).toEqual(['air', 'lodestone', undefined])
  // the same object, plugins can keep it
  expect(kind.at(up)).toBe(data)
  // into the next chunk
  expect(serv.moveBlock(world, up, next)).toBe(true)
  expect([kind.at(next), lying()]).toEqual([data, []])
  expect(kind.log.slice(1)).toEqual(['moved lodestone 9 at ' + at.x, 'moved lodestone 9 at ' + at.x, 'moved lodestone 9 at ' + at.x, 'moved lodestone 9 at ' + next.x])
  await set(up, 'chest')
  ;(await serv.containerAt(world, up))!.set(5, item('apple', 12))
  expect(serv.moveBlock(world, up, at)).toBe(true)
  expect(shown((await serv.containerAt(world, at))!.items())).toEqual(['12 apple'])
  // not into another block, a player, or a chunk that is not there
  await set(up, 'stone')
  expect(serv.moveBlock(world, at, up)).toBe(false)
  expect(serv.moveBlock(world, at, player.position.floored())).toBe(false)
  expect(serv.moveBlock(world, at, new Vec3(1000, 80, 1000))).toBe(false)
  expect(nameAt(at)).toBe('chest')
  await serv.stop()

  await start({ worldFolder: folder })
  const again = tanks()
  await serv.join()
  expect([again.at(up), again.at(next)]).toEqual([undefined, data])
})

test('moveBlock does not tear apart what is made of two blocks', async () => {
  await start()
  const { player } = await serv.join(), at = player.position.floored().offset(3, 0, 0), up = at.offset(0, 3, 0), world = serv.overworld
  const put = (name: string, properties: Record<string, any>) => serv.setBlock(world, at, serv.PrismarineBlock.fromProperties(name, properties, 0).stateId!)
  const halves: [string, Record<string, any>][] = [
    ['oak_door', { half: 'lower' }], ['oak_door', { half: 'upper' }], ['red_bed', { part: 'head' }], ['red_bed', { part: 'foot' }], ['sunflower', { half: 'lower' }],
    ['chest', { type: 'left' }], ['trapped_chest', { type: 'right' }], ['piston', { extended: true }], ['piston_head', {}]
  ]
  for (const [name, properties] of halves) {
    await put(name, properties)
    expect([serv.moveBlock(world, at, up), nameAt(at), nameAt(up)], name + JSON.stringify(properties)).toEqual([false, name, 'air'])
  }
  // these only sound like halves
  for (const [name, properties] of [['oak_stairs', { half: 'top' }], ['oak_trapdoor', { half: 'bottom' }], ['oak_slab', { type: 'double' }], ['chest', { type: 'single' }], ['piston', { extended: false }]] as typeof halves) {
    await put(name, properties)
    expect([serv.moveBlock(world, at, up), nameAt(at), nameAt(up)], name).toEqual([true, 'air', name])
    await set(up, 'air')
  }
})

test('a protected block is safe from players and machines, with everything in it', async () => {
  await start()
  const client = await serv.join(), { player } = client, at = player.position.floored().offset(2, 0, 0), world = serv.overworld
  await set(at, 'chest')
  ;(await serv.containerAt(world, at))!.set(5, item('apple', 12))
  serv.isBlockAllowed = position => position.x !== at.x
  for (const mode of [0, 1]) {
    await player.setGameMode(mode)
    await client.dig(at)
    expect(client.last('block_change')).toMatchObject({ location: at, type: state('chest') })
  }
  expect(await serv.breakBlock(world, at)).toBeUndefined()
  expect(serv.moveBlock(world, at, at.offset(1, 0, 0))).toBe(false)
  expect(await serv.placeBlock(world, at.offset(0, 1, 0), item('stone'))).toBe(false)
  expect([nameAt(at), shown((await serv.containerAt(world, at))!.items()), lying()]).toEqual(['chest', ['12 apple'], []])
  await set(at.offset(1, 0, 0), 'stone')
  expect(serv.moveBlock(world, at.offset(1, 0, 0), at.offset(0, 1, 0))).toBe(false)
})
