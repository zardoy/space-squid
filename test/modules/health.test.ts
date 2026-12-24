import { EventEmitter } from 'events'
import { expect, test } from 'vitest'
import { server } from '../../src/lib/modules/health'

const setup = (health: number) => {
  const player: any = { health, updateHealth (value: number) { player.health = value } }
  const serv: any = Object.assign(new EventEmitter(), { players: [player], gamerules: {} })
  server(serv)
  return { player, serv, tick: (count: number) => { for (let i = 0; i < count; i++) serv.emit('tick') } }
}

test('half a heart comes back every 4 seconds, up to full health', () => {
  const { player, tick } = setup(17.5)
  tick(79)
  expect(player.health).toBe(17.5)
  tick(1)
  expect(player.health).toBe(18.5)
  tick(160)
  expect(player.health).toBe(20)
  // the wait starts again with the next damage
  tick(50)
  player.health = 10
  tick(79)
  expect(player.health).toBe(10)
  tick(1)
  expect(player.health).toBe(11)
})

test('dead players and naturalRegeneration false do not heal', () => {
  const dead = setup(0)
  dead.tick(200)
  expect(dead.player.health).toBe(0)
  const off = setup(5)
  off.serv.gamerules.naturalRegeneration = false
  off.tick(200)
  expect(off.player.health).toBe(5)
})
