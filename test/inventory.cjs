// Run after pnpm build-npm with node test/inventory.cjs: clicks, crafting and pickup with a real client, which must show the same as the server
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { setTimeout: sleep } = require('node:timers/promises')
const { createBot } = require('mineflayer')
globalThis.__hot_reload = true
const { createMCServer } = require('../dist')

const show = item => item ? `${item.count} ${item.name}` : null

async function run (version) {
  let step = 'start'
  const timer = setTimeout(() => { console.error(version, 'stuck after:', step); process.exit(1) }, 25_000)
  const server = createMCServer({
    version, host: '127.0.0.1', 'online-mode': false, port: 0, logging: false, noConsoleOutput: true, gameMode: 0,
    'everybody-op': true, 'view-distance': 2, 'max-players': 5, startingPearls: false,
    generation: { name: 'superflat', options: { seed: 1 } }, plugins: {}, worldFolder: undefined, kickTimeout: 20000, motd: 'test'
  })
  server.on('error', e => { throw e })
  await once(server, 'listening')
  const bot = createBot({ host: '127.0.0.1', port: server._server.socketServer.address().port, username: 'Alice', version })
  bot.on('kicked', reason => { throw Error(JSON.stringify(reason)) })
  await once(bot, 'spawn')
  const player = server.players[0]
  const flat = server.supportFeature('theFlattening')
  const [log, planks] = flat ? ['oak_log', 'oak_planks'] : ['log', 'planks']
  const Item = server.PrismarineItem
  const item = (name, count) => new Item(server.mcData.itemsByName[name].id, count)
  const click = async (slot, button = 0, mode = 0) => { await bot.clickWindow(slot, button, mode); await sleep(60) }
  const same = label => {
    step = label
    const [a, b] = [player.customWindow ?? player.inventory, bot.currentWindow ?? bot.inventory]
    assert.deepEqual(b.slots.map(show), a.slots.map(show), `${version} ${label}`)
    assert.equal(show(b.selectedItem), show(a.selectedItem), `${version} ${label}: held`)
  }
  const at = slot => show((player.customWindow ?? player.inventory).slots[slot])

  player.inventory.updateSlot(36, item(log, 3))
  await sleep(300)
  await click(36); await click(1); same('logs in the grid')
  assert.equal(at(0), `4 ${planks}`)
  await click(0); same('planks taken')
  await click(0); await click(0); same('all taken')
  assert.equal(show(player.inventory.selectedItem), `12 ${planks}`)
  for (const slot of [1, 2, 3, 4]) await click(slot, 1)
  same('table')
  assert.equal(at(0), '1 crafting_table')
  await click(0, 0, 0)
  assert.equal(at(0), '1 crafting_table', 'the held planks are in the way')
  await click(37); await click(0, 0, 1); same('table moved')
  assert.deepEqual([at(1), at(2), at(3), at(4), at(0)], [null, null, null, null, null])
  // pickup while the inventory is in use
  const drop = count => server.spawnObject(server.mcData.entitiesByName[server.mcData.version['<']('1.11') ? 'Item' : 'item'].id, player.world, player.position.clone(), {
    itemId: item(log).type, itemCount: count, itemDamage: flat ? 23 : 0, pickupTime: 100
  })
  for (let i = 0; i < 4; i++) drop(1)
  await sleep(1200)
  same('picked up')
  assert.equal(at(36), `4 ${log}`)

  // crafting table block
  const pos = player.position.floored().offset(1, 0, 0)
  const id = server.mcData.blocksByName.crafting_table
  await server.setBlock(player.world, pos, flat ? id.defaultState : id.id << 4)
  await sleep(500)
  bot.activateBlock(bot.blockAt(pos)).catch(() => {})
  await once(bot, 'windowOpen')
  await sleep(200); same('open table')
  drop(2)
  await sleep(1000)
  same('picked up with a table open')
  const start = bot.currentWindow.inventoryStart
  assert.equal(at(start + 27), `6 ${log}`)
  await click(start + 27); await click(1); await click(0, 0, 1); same('crafted all')
  assert.equal(at(1), null)
  await click(start + 28); await click(5, 1)
  bot.closeWindow(bot.currentWindow)
  await sleep(300)
  assert.equal(player.customWindow, undefined)
  same('closed')
  assert.equal(player.inventory.slots.reduce((sum, i) => sum + (i?.name === planks ? i.count : 0), 0), 8 + 24)
  clearTimeout(timer)
  console.log(version, 'OK')
}

(async () => {
  for (const version of process.argv.slice(2).length ? process.argv.slice(2) : ['1.21.4', '1.16.5', '1.12.2']) await run(version)
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })
