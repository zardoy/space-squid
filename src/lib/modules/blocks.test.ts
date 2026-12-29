import { expect, test } from 'vitest'
import { Vec3 } from 'vec3'
import MinecraftData from 'minecraft-data'
import Command from '../command'
import { server as blocksServer } from './blocks'

const VERSION = '1.20.1'
const mc = MinecraftData(VERSION) as any

/** the block commands on a fake server: an in-memory overworld, a player at 0 64 0 */
function setup () {
  const blocks = new Map<string, number>()
  const key = (p: Vec3) => `${p.x},${p.y},${p.z}`
  const world = {
    getBlockStateId: async (p: Vec3) => blocks.get(key(p)) ?? 0,
    setBlockStateId: async (p: Vec3, s: number) => { blocks.set(key(p), s) }
  }
  const drops: string[] = []
  const commands = new Command({})
  const serv = {
    commands,
    overworld: world,
    supportFeature: (f: string) => f === 'theFlattening',
    posFromString: (str: string, pos: number) => {
      if (str.indexOf('~') === -1) return parseFloat(str)
      if (str === '~') return pos
      return parseFloat(str.slice(1)) + pos
    },
    blockUpdates: { in: () => undefined },
    setBlock: async (w, p: Vec3, s: number) => w.setBlockStateId(p, s),
    dropItem: (_w, _p, name: string) => { drops.push(name) }
  } as any
  blocksServer(serv, { version: VERSION } as any)
  const player = { world, position: new Vec3(0.5, 64, 0.5), op: true } as any
  const run = async (cmd: string) => commands.use(cmd, { player })
  const at = (x: number, y: number, z: number) => blocks.get(`${x},${y},${z}`) ?? 0
  const state = (name: string, props: Record<string, any> = {}) => {
    const block = mc.blocksByName[name]
    const PrismarineBlock = require('prismarine-block')(VERSION)
    return Object.keys(props).length ? PrismarineBlock.fromProperties(block.id, props, 0).stateId : block.defaultState
  }
  return { run, at, state, drops, blocks }
}

test('/setblock takes block states, relative coordinates and the minecraft: prefix', async () => {
  const { run, at, state } = setup()
  await run('setblock 1 2 3 ladder[facing=west]')
  expect(at(1, 2, 3)).toBe(state('ladder', { facing: 'west', waterlogged: false }))
  await run('setblock ~1 ~ ~-2 minecraft:redstone_wire[power=15,east=side]')
  expect(at(1, 64, -2)).toBe(state('redstone_wire', { power: 15, east: 'side', north: 'none', south: 'none', west: 'none' }))
  await run('setblock 0 0 0 furnace[ lit = true , facing = south ]')
  expect(at(0, 0, 0)).toBe(state('furnace', { lit: true, facing: 'south' }))
})

test('/setblock keep, destroy, and errors that say what is wrong', async () => {
  const { run, at, state, drops } = setup()
  await run('setblock 1 2 3 stone')
  await expect(run('setblock 1 2 3 dirt keep')).rejects.toThrow('Could not set the block')
  expect(at(1, 2, 3)).toBe(state('stone'))
  await run('setblock 1 2 3 dirt destroy')
  expect(at(1, 2, 3)).toBe(state('dirt'))
  expect(drops).toEqual(['stone'])
  await expect(run('setblock 1 2 3 ladder[facing=up]')).rejects.toThrow(/allowed: north, south, west, east/)
  await expect(run('setblock 1 2 3 nope')).rejects.toThrow(/Unknown block "nope"/)
  await expect(run('setblock 1 2 3 stone sideways')).rejects.toThrow(/Unknown mode/)
  expect(await run('setblock 1 2')).toMatch(/^Usage: \/setblock/)
})

test('/fill places the block (not air), hollow / outline / replace filter, volume limit', async () => {
  const { run, at, state } = setup()
  expect(await run('fill 0 0 0 2 2 2 glass')).toEqual({ success: 'Successfully filled 27 block(s)' })
  expect(at(1, 1, 1)).toBe(state('glass'))
  await run('fill 0 0 0 2 2 2 stone hollow')
  expect(at(0, 0, 0)).toBe(state('stone'))
  expect(at(1, 1, 1)).toBe(0)
  await run('fill 0 0 0 2 2 2 oak_log[axis=x] replace stone')
  expect(at(2, 2, 2)).toBe(state('oak_log', { axis: 'x' }))
  expect(at(1, 1, 1)).toBe(0) // air was not stone, the filter skipped it
  await run('fill 5 0 0 7 2 2 dirt outline')
  expect(at(6, 1, 1)).toBe(0)
  expect(at(5, 1, 1)).toBe(state('dirt'))
  await expect(run('fill 0 0 0 100 100 100 stone')).rejects.toThrow(/Too many blocks/)
})

test('/testforblock compares the block and the written properties', async () => {
  const { run } = setup()
  await run('setblock 1 2 3 ladder[facing=west]')
  expect(await run('testforblock 1 2 3 ladder')).toEqual({ success: 'Successfully found the block' })
  expect(await run('testforblock 1 2 3 ladder[facing=west]')).toEqual({ success: 'Successfully found the block' })
  await expect(run('testforblock 1 2 3 ladder[facing=east]')).rejects.toThrow(/is not ladder\[facing=east\]/)
})
