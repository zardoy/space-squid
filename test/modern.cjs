// Run after pnpm build with node test/modern.cjs
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const { createBot } = require('mineflayer')
globalThis.__hot_reload = true
const { createMCServer } = require('../dist')
const version = '1.21.4'

async function until (check, label) {
  for (let i = 0; i < 160; i++) {
    if (check()) return
    await sleep(50)
  }
  throw Error(label)
}

async function run () {
  const server = createMCServer({
    version, host: '127.0.0.1', 'online-mode': false, port: 0, logging: false, noConsoleOutput: true, gameMode: 0,
    'everybody-op': true, 'view-distance': 2, 'max-players': 5, startingPearls: false,
    generation: { name: 'superflat', options: { seed: 1 } }, plugins: {}, worldFolder: undefined,
    kickTimeout: 20000, motd: 'test'
  })
  server.on('error', e => { throw e })
  await once(server, 'listening')
  async function join (username) {
    const bot = createBot({ host: '127.0.0.1', port: server._server.socketServer.address().port, username, version })
    bot.on('kicked', reason => { throw Error(JSON.stringify(reason)) })
    await once(bot, 'spawn')
    return bot
  }
  const a = await join('Alice')
  const b = await join('Bob')
  const [first, second] = server.players
  await until(() => b.entities[first.id], 'player spawn')
  const target = second.position.offset(9, 0, 0)
  first.teleport(target)
  await until(() => Math.abs(b.entities[first.id].position.x - target.x) < 0.2, 'movement')
  const Item = server.PrismarineItem
  const stack = new Item(server.mcData.itemsByName.iron_ingot.id, 37)
  stack.components.push({ type: 'custom_data', data: { type: 'compound', value: { charge: { type: 'int', value: 1234 } } } })
  const drop = server.spawnObject(server.mcData.entitiesByName.item.id, second.world, second.position.clone(), {
    itemId: stack.type, itemCount: stack.count, item: stack, pickupTime: 1000
  })
  await until(() => b.entities[drop.id]?.getDroppedItem()?.count === 37, 'dropped stack')
  await until(() => b.inventory.items().some(i => i.type === stack.type), 'pickup')
  const got = b.inventory.items().find(i => i.type === stack.type)
  assert.equal(got.count, 37)
  assert.equal(got.componentMap.get('custom_data').data.value.charge.value, 1234)
  const fs = require('node:fs/promises')
  const dir = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'squid-'))
  const playerDat = require('../dist/lib/playerDat')
  const { createContainerStore } = require('../dist/lib/containers/store')
  const { loadComponents } = require('../dist/lib/itemComponents')
  const nbt = require('prismarine-nbt')
  try {
    second.inventory.updateSlot(40, new Item(server.mcData.itemsByName.wooden_pickaxe.id, 1))
    second.heldItemSlot = 4
    second.wearHeldItem('mine')
    await playerDat.save(second, dir, true, true, false)
    const data = await playerDat.read(second.uuid, async () => second.position, dir, false)
    const pickaxe = data.inventory.find(x => x.id.value === 'minecraft:wooden_pickaxe')
    assert.equal(loadComponents(new Item(server.mcData.itemsByName.wooden_pickaxe.id, 1), pickaxe).durabilityUsed, 1)
    const saved = data.inventory.find(x => x.id.value === 'minecraft:iron_ingot')
    const restored = loadComponents(new Item(stack.type, 37), saved)
    const chest = createContainerStore(server, { version })
    const raw = nbt.writeUncompressed(nbt.comp(chest.itemToNbt(restored, 1)))
    const reopened = createContainerStore(server, { version }).itemFromNbt(nbt.parseUncompressed(raw).value)
    assert.equal(reopened.componentMap.get('custom_data').data.value.charge.value, 1234)
  } finally {
    await fs.rm(dir, { recursive: true })
  }
  const pos = second.position.floored().offset(2, 0, 0)
  const dirt = server.mcData.blocksByName.dirt
  delete server.mcData.blockLoot.dirt
  await server.setBlock(second.world, pos, dirt.defaultState)
  await until(() => b.blockAt(pos)?.name === 'dirt', 'block sync')
  await b.dig(b.blockAt(pos))
  await sleep(250)
  assert.equal((await second.world.getBlock(pos)).name, 'air')
  a.end()
  b.end()
  console.log('1.21.4 spawn, movement, stack and charge OK')
}
setTimeout(() => { throw Error('timeout') }, 30000)
run().then(() => process.exit(0), e => { console.error(e); process.exit(1) })
