import { Vec3 } from 'vec3'
import { parseBlockArgument, blockStateProperties } from '../../src/lib/blockArgument'
import type { TestServer } from './testServer'

/** Builds on a stone floor high above the ground, `y` 0 is on the floor. Blocks are written like in a command: `repeater[facing=west]` */
export async function buildOn (serv: TestServer, world = serv.overworld, origin = new Vec3(8, 100, 8)) {
  // with the chunks around it: a machine at the edge of what is loaded waits
  for (const x of [-16, 0, 16]) for (const z of [-16, 0, 16]) await world.getColumnAt(origin.offset(x, 0, z))
  const at = (x: number, y: number, z: number) => origin.offset(x, y, z)
  const put = (x: number, y: number, z: number, block: string) => serv.setBlock(world, at(x, y, z), parseBlockArgument(serv.mcData as any, block).stateId)
  const column = (x: number, z: number) => world.getLoadedColumnAt(at(x, 0, z)) as any
  const inColumn = (x: number, y: number, z: number) => { const pos = at(x, y, z); return new Vec3(pos.x & 15, pos.y, pos.z & 15) }
  const state = (x: number, y: number, z: number): number => column(x, z).getBlockStateId(inColumn(x, y, z))
  const name = (x: number, y: number, z: number): string => serv.mcData.blocksByStateId[state(x, y, z)].name
  const props = (x: number, y: number, z: number) => blockStateProperties(serv.mcData.blocksByStateId[state(x, y, z)] as any, state(x, y, z))
  const floor = async (x: number, z: number, X: number, Z: number, block = 'stone') => { for (let i = x; i <= X; i++) for (let j = z; j <= Z; j++) await put(i, -1, j, block) }
  /** the power of wires in a row from x to X */
  const row = (x: number, X: number, y = 0, z = 0) => Array.from({ length: X - x + 1 }, (_, i) => Number(props(x + i, y, z).power))
  await floor(-7, -7, 7, 7)
  return { at, put, state, name, props, floor, row, world }
}
export type Build = Awaited<ReturnType<typeof buildOn>>
