import { Vec3 } from 'vec3'
import { blockTable } from '../redstone/blocks'
import { Circuit, type Parts, type UpdateHandler } from '../redstone/circuit'
import type { CustomWorld } from './world'

/** Tells blocks that they or their neighbours have changed, see `Circuit`. What redstone does then is in redstone.ts, hoppers.ts and commandBlocks.ts */

export const server = (serv: Server) => {
  // before 1.13 blocks have no states
  const works = serv.supportFeature('theFlattening')
  const circuits = new Map<CustomWorld, Circuit>(), handlers = new Map<string, UpdateHandler>(), parts: Parts = {}
  const table = blockTable(serv.mcData)

  function watch (world: CustomWorld) {
    if (!works || circuits.has(world)) return
    const circuit = new Circuit(serv, world, table, parts, handlers)
    circuit.now = serv.tickCount
    circuits.set(world, circuit)
    const loaded = ({ x, z }: Vec3) => { circuit.loaded(x >> 4, z >> 4) }
    const unloaded = ({ x, z }: Vec3) => { circuit.unloaded(x >> 4, z >> 4) }
    world.on('chunkColumnLoad', loaded)
    world.on('chunkColumnUnload', unloaded)
    serv.cleanupFunctions?.push(() => { world.off('chunkColumnLoad', loaded); world.off('chunkColumnUnload', unloaded) })
    for (const { chunkX, chunkZ } of world.getColumns()) circuit.loaded(+chunkX, +chunkZ)
  }

  serv.blockUpdates = {
    limits: { ms: 15, blocks: 50_000 },
    parts,
    in: world => circuits.get(world),
    changed: (world, { x, y, z }, before, after) => { circuits.get(world)?.changed(x, y, z, before, after) },
    contents: (world, { x, y, z }) => { circuits.get(world)?.contents(x, y, z) }
  }
  serv.onBlockUpdate = (name, handler) => {
    if (!serv.mcData.blocksByName[name]) throw Error(`onBlockUpdate: there is no block ${name}`)
    if (handlers.has(name)) serv.warn(`onBlockUpdate handler was registered twice for ${name}`)
    handlers.set(name, handler)
  }

  serv.once('pluginsReady', () => { for (const world of Object.values(serv.worlds)) watch(world) })
  serv.on('worldCreated' as any, watch)
  serv.on('worldRemoved' as any, () => { for (const world of circuits.keys()) if (!Object.values(serv.worlds).includes(world)) circuits.delete(world) })

  let slow = 0, turn = 0
  serv.on('tick', (_time, tick) => {
    // a world that needs all the time does not always come first
    const all = [...circuits.values()], first = turn++ % all.length || 0, until = performance.now() + serv.blockUpdates.limits.ms
    let finished = true
    for (let i = 0; i < all.length; i++) finished = all[(first + i) % all.length].run(tick, until, serv.blockUpdates.limits.blocks) && finished
    slow = finished ? 0 : slow + 1
    if (slow === 100) serv.warn('There is more redstone than fits into a tick, for 5 seconds now: it runs slower')
  })
}

declare global {
  interface Server {
    /** Called on the tick after a block with this name, or one next to it, has changed. The chunk is loaded. Read the world in it as it is now: several changes at once are one call. */
    onBlockUpdate: (name: string, handler: UpdateHandler) => void
    /** Redstone and everything else that reacts to its neighbours, see docs/redstone.md */
    blockUpdates: {
      /** What blocks may do in one tick, in all worlds together: milliseconds, and blocks in each world. The rest comes in the next ticks. */
      limits: { ms: number, blocks: number }
      /** @internal what each kind of block does */
      parts: Parts
      /** @internal */
      in: (world: CustomWorld) => Circuit | undefined
      /** @internal every written block comes here */
      changed: (world: CustomWorld, position: Vec3, stateBefore: number, stateAfter: number) => void
      /** Tell it when the slots of a container have changed and you did not use `containerAt`: comparators and hoppers look at it. */
      contents: (world: CustomWorld, position: Vec3) => void
    }
  }
}
