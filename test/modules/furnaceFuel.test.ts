import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'
import { Vec3 } from 'vec3'
import { describe, expect, it } from 'vitest'
import { fuelTicks, GameData } from '../../src/lib/containers/gameData'
import { server as registerFurnaces } from '../../src/lib/modules/smelting'

type Furnace = 'furnace' | 'blast_furnace' | 'smoker'
type Pack = { version: string, directory: string, recipe: Record<string, unknown> }

// Run the real interaction and tick handlers, with in-memory slots in place of a chunk and client.
async function cookWithOneFuel (furnace: Furnace, fuel: string, ticks: number, pack?: Pack) {
  const input = furnace === 'smoker' ? 'potato' : 'raw_iron'
  const output = furnace === 'smoker' ? 'baked_potato' : 'iron_ingot'
  const items = [input, output, fuel]
  class Item {
    name: string
    constructor (public type: number, public count: number) { this.name = items[type] }
    static toNotch (item: Item | null) { return item }
  }
  const slots: Array<Item | null> = [new Item(0, 32), new Item(2, 1), null]
  const version = pack?.version ?? '1.20.4'
  const gameData = new GameData({ version, gameDataJars: [] })
  await gameData.ready
  if (pack) gameData.registry.addVirtualFiles('test-pack', { [`data/minecraft/${pack.directory}/test.json`]: pack.recipe })
  const interactions = new Map()
  const position = new Vec3(0, 64, 0)
  let lit = false
  const block = { name: furnace, position, getProperties: () => ({ lit }) }
  const world = { getBlock: () => block }
  const entity = {}
  const serv = Object.assign(new EventEmitter(), {
    mcData: {
      itemsByName: Object.fromEntries(items.map((name, id) => [name, { id }])),
      blocksByName: { [furnace]: {} }
    },
    containers: { gameData, entityAt: () => entity, readSlots: () => slots, writeSlots: () => {} },
    PrismarineItem: Item,
    PrismarineBlock: { fromProperties: (_name, props) => ({ stateId: Number(props.lit) }) },
    setBlock: (_world, _position, state: number) => { lit = Boolean(state) },
    supportFeature: () => true,
    onBlockInteraction: (name, handler) => interactions.set(name, handler)
  })
  const player = Object.assign(new EventEmitter(), {
    world, openCustomWindow: () => ({ updateSlot: () => {} }), writePacket: () => {}
  })
  registerFurnaces(serv as unknown as Server, { version } as Options)
  serv.emit('asap')
  await interactions.get(furnace)({ block, player })
  for (let tick = 1; tick <= ticks; tick++) {
    serv.emit('tick', 0.05, tick)
    await setImmediate()
  }
  return slots[2]?.count ?? 0
}

describe('furnace fuel', () => {
  it.each(['wooden_pickaxe', 'wooden_axe', 'wooden_hoe', 'wooden_shovel', 'wooden_sword'])(
    '%s burns for one normal recipe', name => expect(fuelTicks(name)).toBe(200))

  it('keeps sticks at half a normal recipe and rejects iron tools', () => {
    expect(fuelTicks('stick')).toBe(100)
    expect(fuelTicks('iron_pickaxe')).toBe(0)
  })

  const furnaces: Furnace[] = ['furnace', 'blast_furnace', 'smoker']
  it.each(furnaces)('%s cooks eight items with one coal', async furnace => {
    expect(await cookWithOneFuel(furnace, 'coal', 1600)).toBe(8)
  })
  it.each(furnaces)('%s cooks one item with one wooden pickaxe', async furnace => {
    expect(await cookWithOneFuel(furnace, 'wooden_pickaxe', 400)).toBe(1)
  })
  it('burns enough coal for eight items with a legacy blast furnace datapack recipe', async () => {
    const recipe = {
      type: 'minecraft:blasting', ingredient: { item: 'minecraft:raw_iron' },
      result: 'minecraft:iron_ingot', cookingtime: 100, experience: 0.7
    }
    expect(await cookWithOneFuel('blast_furnace', 'coal', 1600, { version: '1.20.4', directory: 'recipes', recipe })).toBe(8)
  })
  it('preserves the yield of a 200-tick blast furnace datapack recipe', async () => {
    const recipe = {
      type: 'minecraft:blasting', ingredient: 'minecraft:raw_iron',
      result: { id: 'minecraft:iron_ingot' }, cookingtime: 200, experience: 0.7
    }
    expect(await cookWithOneFuel('blast_furnace', 'coal', 1600, { version: '26.3', directory: 'recipe', recipe })).toBe(8)
  })
})
