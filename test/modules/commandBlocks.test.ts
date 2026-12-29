import { afterEach, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { Vec3 } from 'vec3'
import { createTestServer, type TestServer } from '../common/testServer'
import { buildOn, type Build } from '../common/build'

let serv: TestServer, b: Build, folder: string | undefined
afterEach(async () => {
  await serv.stop()
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  folder = undefined
})
const start = async (options = {}) => { serv = await createTestServer({ version: '1.21.4', ...options }); b = await buildOn(serv); await serv.runTicks(2) }
/** a command block with its command */
const block = async (x: number, y: number, z: number, command: string, kind = 'command_block', data: any = {}) => { await b.put(x, y, z, kind); expect(serv.commandBlocks.set(b.world, b.at(x, y, z), { command, ...data })).toBe(true) }
const data = (x: number, y: number, z: number) => serv.commandBlocks.get(b.world, b.at(x, y, z))!
const pulse = async (x: number, y: number, z: number) => { await b.put(x, y, z, 'redstone_block'); await serv.runTicks(3); await b.put(x, y, z, 'air'); await serv.runTicks(2) }

test('redstone runs it once for each pulse, places are counted from the block', async () => {
  await start()
  await block(0, 0, 0, '/setblock ~ ~2 ~ gold_block')
  await b.put(1, 0, 0, 'lever[face=floor,powered=true]')
  await serv.runTicks(3)
  expect(b.name(0, 2, 0)).toBe('gold_block')
  expect(data(0, 0, 0)).toMatchObject({ success: 1, output: expect.stringMatching(/^Changed the block at/) })
  await b.put(0, 2, 0, 'air')
  await serv.runTicks(10)
  expect(b.name(0, 2, 0)).toBe('air')
  await b.put(1, 0, 0, 'lever[face=floor,powered=false]')
  await serv.runTicks(2)
  await b.put(1, 0, 0, 'lever[face=floor,powered=true]')
  await serv.runTicks(3)
  expect(b.name(0, 2, 0)).toBe('gold_block')
})
test('what it sets works with redstone: a lamp, and its own power', async () => {
  await start()
  // it takes its own power away, so it can be started again and again
  await block(0, 0, 0, 'fill ~1 ~ ~ ~1 ~ ~ air')
  await block(0, 0, 3, 'setblock ~ ~ ~1 redstone_block')
  await b.put(0, 0, 5, 'redstone_lamp')
  await b.put(1, 0, 0, 'redstone_block')
  await b.put(1, 0, 3, 'stone_button[face=floor,powered=true]')
  await serv.runTicks(4)
  expect([b.name(1, 0, 0), b.name(0, 0, 4), b.props(0, 0, 5).lit]).toEqual(['air', 'redstone_block', 'true'])
  expect(data(0, 0, 0).powered).toBe(false)
})
test('a repeating one runs every tick while it has power, always active without', async () => {
  await start()
  const said: string[] = []
  serv.commands.add({ base: 'note', info: '', usage: '', op: true, parse: s => s, action: s => { said.push(s); return 'ok' } })
  await block(0, 0, 0, 'note a', 'repeating_command_block')
  await serv.runTicks(5)
  expect(said).toEqual([])
  await b.put(1, 0, 0, 'redstone_block')
  await serv.runTicks(10)
  expect(said.length).toBeGreaterThanOrEqual(8)
  await b.put(1, 0, 0, 'air')
  await serv.runTicks(3)
  said.length = 0
  await serv.runTicks(5)
  expect(said).toEqual([])
  await block(0, 0, 0, 'note b', 'repeating_command_block', { auto: true })
  await serv.runTicks(6)
  expect(said.length).toBeGreaterThanOrEqual(5)
  // and an impulse one does it once
  await b.put(0, 0, 0, 'air')
  await serv.runTicks(2)
  said.length = 0
  await block(3, 0, 0, 'note c', 'command_block', { auto: true })
  await serv.runTicks(6)
  expect(said).toEqual(['c'])
})
test('a chain runs in order, a conditional block only after success, a ring only once', async () => {
  await start()
  const said: string[] = []
  serv.commands.add({ base: 'note', info: '', usage: '', op: true, parse: s => s, action: async s => { await Promise.resolve(); said.push(s); return 'ok' } })
  await block(0, 0, 0, 'note 1', 'command_block[facing=east]')
  await block(1, 0, 0, 'note 2', 'chain_command_block[facing=east]', { auto: true })
  await block(2, 0, 0, 'testforblock ~ ~5 ~ stone', 'chain_command_block[facing=east]', { auto: true })
  await block(3, 0, 0, 'note no', 'chain_command_block[facing=east,conditional=true]', { auto: true })
  await block(4, 0, 0, 'note 3', 'chain_command_block[facing=south]', { auto: true })
  await block(4, 0, 1, 'note needs power', 'chain_command_block[facing=west]')
  await block(3, 0, 1, 'note 4', 'chain_command_block[facing=west]', { auto: true })
  await pulse(0, 1, 0)
  expect(said).toEqual(['1', '2', '3', '4'])
  expect(data(2, 0, 0)).toMatchObject({ success: 0, output: expect.stringMatching(/is not stone/) })
  await b.put(2, 5, 0, 'stone')
  said.length = 0
  await pulse(0, 1, 0)
  expect(said).toEqual(['1', '2', 'no', '3', '4'])
  // a ring of chain blocks behind an impulse one
  await b.put(5, 0, 5, 'air')
  await block(4, 0, 4, 'note x', 'command_block[facing=east]')
  for (const [x, z, facing] of [[5, 4, 'south'], [5, 5, 'west'], [4, 5, 'north']] as const) await block(x, 0, z, `note ${x}${z}`, `chain_command_block[facing=${facing}]`, { auto: true })
  said.length = 0
  await pulse(4, 1, 4)
  expect(said).toEqual(['x', '54', '55', '45'])
})
test('admin commands, commands for players and nonsense end with a text, not with an error', async () => {
  await start()
  for (const command of ['op player', '/stop', 'ban someone', 'mv create x', 'changeworld nether', 'gibberish', 'setblock 1 2', 'setblock ~ ~3 ~ nothing', 'pile pig']) {
    await block(0, 0, 0, command)
    await pulse(1, 0, 0)
    expect([command, data(0, 0, 0).success, data(0, 0, 0).output !== ''], command).toEqual([command, 0, true])
  }
  expect(data(0, 0, 0).output).toMatch(/player only/)
})
test('commands know where the block is: @p, summon, tp, say', async () => {
  await start()
  const near = await serv.join('near'), far = await serv.join('far')
  near.player.position = b.at(2, 0, 2)
  far.player.position = b.at(30, 0, 0)
  await block(0, 0, 0, 'tp @p ~ ~10 ~')
  await pulse(1, 0, 0)
  expect(near.player.position.y).toBeGreaterThan(b.at(0, 9, 0).y)
  expect(far.player.position.x).toBe(b.at(30, 0, 0).x)
  await block(0, 0, 0, 'summon pig ~ ~1 ~3')
  await pulse(1, 0, 0)
  const pig = Object.values<any>(serv.entities).find(e => e.name === 'pig')
  expect(pig && [Math.floor(pig.position.x), Math.floor(pig.position.z)]).toEqual([b.at(0, 0, 0).x, b.at(0, 0, 3).z])
  await block(0, 0, 0, 'say hi')
  await pulse(1, 0, 0)
  expect(JSON.stringify(near.received.filter(p => /chat/.test(p.name)).at(-1))).toMatch(/\[@\] hi/)
})
test('a comparator reads the success, in another world too', async () => {
  await start()
  b = await buildOn(serv, serv.netherworld)
  await block(0, 0, 0, 'setblock ~ ~4 ~ stone')
  await b.put(0, 0, 1, 'comparator[facing=north]')
  await b.put(0, 0, 2, 'redstone_wire')
  await pulse(-1, 0, 0)
  await serv.runTicks(4)
  expect([b.name(0, 4, 0), b.props(0, 0, 2).power]).toEqual(['stone', '1'])
  // nothing to do the second time
  await pulse(-1, 0, 0)
  await serv.runTicks(4)
  expect(b.props(0, 0, 2).power).toBe('0')
})
test('a clock of /setblock and a big /fill in every tick do not stop the server', async () => {
  await start()
  await b.put(0, 0, 0, 'air')
  await block(0, 0, 0, 'fill ~-7 ~3 ~-7 ~23 ~33 ~23 stone', 'repeating_command_block[facing=up]', { auto: true })
  await block(0, 1, 0, 'fill ~-7 ~2 ~-7 ~23 ~32 ~23 dirt', 'chain_command_block', { auto: true })
  const before = performance.now()
  await serv.runTicks(100)
  // 100 ticks are 5 seconds in the game
  expect(performance.now() - before).toBeLessThan(4000)
  expect(data(0, 0, 0).success + data(0, 1, 0).success).toBe(2)
})
test('/setblock with data, /setdata, and the window of the game; not for everybody', async () => {
  await start()
  const client = await serv.join(), { player } = client
  player.gameMode = 1
  player.op = true
  player.position = b.at(1, 0, 1)
  const { x, y, z } = b.at(0, 0, 0)
  await player.handleCommand(`setblock ${x} ${y} ${z} repeating_command_block[facing=up]{Command:"say \\"a } b\\"",auto:1b} replace`)
  expect([b.name(0, 0, 0), b.props(0, 0, 0).facing, data(0, 0, 0)]).toMatchObject(['repeating_command_block', 'up', { command: 'say "a } b"', auto: true }])
  await player.handleCommand(`setdata ${x} ${y} ${z} say new one`)
  expect(data(0, 0, 0).command).toBe('say new one')
  await client.send('update_command_block', { location: { x, y, z }, command: 'say window', mode: 2, flags: 3 })
  expect([b.name(0, 0, 0), b.props(0, 0, 0), data(0, 0, 0)]).toMatchObject(['command_block', { facing: 'up', conditional: 'true' }, { command: 'say window', auto: false }])
  client.received.length = 0
  await client.clickBlock(b.at(0, 0, 0))
  expect(client.last('tile_entity_data').nbtData.value.Command.value).toBe('say window')
  // what a command has said is a text for vanilla clients, and readable for us
  await b.put(0, 0, 0, 'command_block')
  serv.commandBlocks.set(b.world, b.at(0, 0, 0), { command: 'gibberish "x"' })
  await pulse(1, 0, 0)
  await client.clickBlock(b.at(0, 0, 0))
  const { value: saved } = client.last('tile_entity_data').nbtData.value.LastOutput
  expect([JSON.parse(saved).text, data(0, 0, 0).output !== '']).toEqual([data(0, 0, 0).output, true])
  serv.commandBlocks.set(b.world, b.at(0, 0, 0), { command: 'say window' })
  for (const [op, gameMode] of [[false, 1], [true, 0]] as const) {
    Object.assign(player, { op, gameMode })
    await client.send('update_command_block', { location: { x, y, z }, command: 'say bad', mode: 2, flags: 4 })
    player.inventory.updateSlot(36, new serv.PrismarineItem(serv.mcData.itemsByName.command_block.id, 1))
    await client.clickBlock(b.at(3, -1, 0))
    if (gameMode) await client.dig(b.at(0, 0, 0))
    await serv.runTicks(1)
    expect([data(0, 0, 0)?.command, b.name(3, 0, 0)], `${op} ${gameMode}`).toEqual(['say window', 'air'])
  }
  Object.assign(player, { op: true, gameMode: 1 })
  await client.clickBlock(b.at(3, -1, 0))
  expect(b.name(3, 0, 0)).toBe('command_block')
})
test('the last output can be switched off', async () => {
  await start()
  const client = await serv.join(), { player } = client, { x, y, z } = b.at(0, 0, 0)
  Object.assign(player, { op: true, gameMode: 1, position: b.at(1, 0, 1) })
  await block(0, 0, 0, 'testforblock ~ ~ ~ command_block')
  await pulse(1, 0, 0)
  expect(data(0, 0, 0)).toMatchObject({ trackOutput: true, output: expect.stringMatching(/./) })
  await client.send('update_command_block', { location: { x, y, z }, command: 'testforblock ~ ~ ~ command_block', mode: 2, flags: 0 })
  expect(data(0, 0, 0)).toMatchObject({ trackOutput: false, output: '' })
  await pulse(1, 0, 0)
  expect(data(0, 0, 0)).toMatchObject({ output: '', success: 1 })
  await client.send('update_command_block', { location: { x, y, z }, command: 'testforblock ~ ~ ~ command_block', mode: 2, flags: 1 })
  await pulse(1, 0, 0)
  expect(data(0, 0, 0).output).not.toBe('')
})
test('commands are not sent with chunks, only operators can read them', async () => {
  await start()
  await block(0, 0, 0, 'say secret')
  serv.looseProtocolMode = true
  const client = await serv.join(), { player } = client, location = b.at(0, 0, 0)
  await player.sendChunk(location.x >> 4, location.z >> 4, await b.world.getColumnAt(location) as any)
  expect(JSON.stringify(client.received)).not.toContain('secret')
  player.op = false
  await client.send('query_block_nbt', { transactionId: 1, location })
  expect(client.last('nbt_query_response')).toBeUndefined()
  player.op = true
  await client.send('query_block_nbt', { transactionId: 2, location })
  expect(client.last('nbt_query_response')).toMatchObject({ transactionId: 2, nbt: { value: { Command: { value: 'say secret' } } } })
  await client.send('query_block_nbt', { transactionId: 3, location: b.at(1, 0, 0) })
  expect(client.last('nbt_query_response')).toEqual({ transactionId: 3, nbt: undefined })
  await client.send('query_block_nbt', { transactionId: 4, location: new Vec3(1e6, 0, 0) })
  expect(client.last('nbt_query_response').transactionId).toBe(4)
})
test('it keeps its command and goes on after a restart, and leaves nothing behind when it is gone', async () => {
  folder = await mkdtemp(`${tmpdir()}/squid-commands-`)
  await start({ worldFolder: folder })
  await block(0, 0, 0, 'setblock ~ ~1 ~ gold_block', 'repeating_command_block', { auto: true })
  await block(2, 0, 0, 'say x')
  await b.put(2, 0, 0, 'stone')
  await serv.runTicks(4)
  await b.put(0, 1, 0, 'air')
  await serv.stop()
  serv = await createTestServer({ version: '1.21.4', worldFolder: folder })
  const column = await serv.overworld.getColumnAt(new Vec3(8, 100, 8)) as any
  expect(Object.keys(column.blockEntities)).toEqual(['8,100,8'])
  await serv.runTicks(4)
  expect(column.getBlock(new Vec3(8, 101, 8)).name).toBe('gold_block')
})
