import { EventEmitter } from 'node:events'
import { expect, test } from 'vitest'
import MinecraftData from 'minecraft-data'
import { Vec3 } from 'vec3'
import { player as playerModule, server as serverModule } from '../../src/lib/modules/placeBlock'

const mcData = MinecraftData('1.21.4')
const sleep = (ms: number) => new Promise(resolve => { setTimeout(resolve, ms) })

function setup (blockName: string) {
  const serv: any = { mcData, warn () {}, supportFeature: () => true, playSound () {} }
  serverModule(serv, { version: '1.21.4' } as any)
  const uses: string[] = []
  serv.onItemUse('water_bucket', () => { uses.push('poured') })
  const b = mcData.blocksByName[blockName]
  const _client: any = Object.assign(new EventEmitter(), { write () {} })
  const player: any = {
    _client, gameMode: 0, crouching: false, heldItemSlot: 0, position: new Vec3(0, 70, 0),
    inventory: { slots: { 36: { type: mcData.itemsByName.water_bucket.id, name: 'water_bucket', count: 1 } } },
    // the world answers a moment later
    world: { getBlock: async () => { await sleep(5); return { type: b.id, name: b.name, boundingBox: 'block', stateId: b.defaultState } } }
  }
  playerModule(player, serv, { version: '1.21.4' } as any)
  const clickBlock = () => _client.emit('block_place', { hand: 0, location: { x: 3, y: 70, z: 3 }, direction: 1, cursorX: 0, cursorY: 0, cursorZ: 0 })
  const useItem = async () => { _client.emit('use_item', { hand: 0 }); await sleep(20) }
  return { serv, player, uses, clickBlock, useItem }
}

test('a block that takes the click keeps the item in the hand from being used as well', async () => {
  const { serv, player, uses, clickBlock, useItem } = setup('barrel')
  serv.onBlockInteraction('barrel', () => true)
  clickBlock()
  await useItem()
  expect(uses).toEqual([])
  // crouching goes around the block
  player.crouching = true
  clickBlock()
  await useItem()
  expect(uses).toEqual(['poured'])
  // a later click into the air
  player.crouching = false
  clickBlock()
  await sleep(120)
  await useItem()
  expect(uses).toEqual(['poured', 'poured'])
})
test('a block that does nothing lets the item be used', async () => {
  const { uses, clickBlock, useItem } = setup('stone')
  clickBlock()
  await useItem()
  expect(uses).toEqual(['poured'])
})
