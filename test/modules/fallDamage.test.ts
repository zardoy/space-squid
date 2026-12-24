import { EventEmitter } from 'events'
import { Vec3 } from 'vec3'
import { expect, test } from 'vitest'
import { server } from '../../src/lib/modules/fallDamange'

/** damage of an entity that falls 10 blocks */
const fall = async (props: any) => {
  const damages: number[] = []
  const entity: any = {
    ready: true, onGround: false, position: new Vec3(0, 80, 0), world: { getBlock: async () => ({ name: 'air' }) },
    takeDamage: ({ damage }: { damage: number }) => { damages.push(damage) }, ...props
  }
  const serv: any = Object.assign(new EventEmitter(), { entities: { 1: entity } })
  server(serv)
  const tick = async () => { serv.emit('tick'); await new Promise(resolve => { setTimeout(resolve, 5) }) }
  await tick()
  entity.position = new Vec3(0, 70, 0)
  entity.onGround = true
  await tick()
  return damages
}

test('players and mobs are hurt by a fall, dropped items and arrows are not', async () => {
  expect(await fall({ type: 'player', gameMode: 0, enableFallDamage: true, inventory: { slots: [] } })).toEqual([7])
  expect(await fall({ type: 'mob', name: 'cow' })).toEqual([7])
  expect(await fall({ type: 'object', name: 'item' })).toEqual([])
  expect(await fall({ type: 'object', name: 'arrow' })).toEqual([])
})
