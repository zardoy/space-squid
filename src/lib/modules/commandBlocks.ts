import { Vec3 } from 'vec3'
import { DX, DY, DZ, stateWith, type StateInfo } from '../redstone/blocks'
import type { Circuit } from '../redstone/circuit'
import type { CustomWorld } from './world'

/**
 * Command blocks: impulse, chain and repeating ones, conditional or not, with redstone or always active. Data is the block entity of vanilla.
 *
 * Commands run one after the other, never while redstone is computed. All of them together get `MS` of a tick; what they took too much is waited for afterwards, so
 * a repeating `/fill` gets slow and not the server.
 */

/** ms of a tick for commands, over many ticks */
const MS = 10
/** ms of waiting at most, whatever one command took */
const MOST_DEBT = 1000
/** blocks in one chain */
const CHAIN = 1000
/** ms until others get their turn within a chain */
const SLICE = 25
const LONGEST = 32_500
/** vanilla keeps what a command said as a text component: JSON, and a plain string since 1.21.5 */
const outputText = (saved: unknown) => {
  if (typeof saved !== 'string') return ''
  try {
    const text = JSON.parse(saved)
    return typeof text === 'string' ? text : typeof text?.text === 'string' ? text.text : saved
  } catch { return saved }
}
const nextTask = async () => { await new Promise<void>(resolve => { typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0) }) }

export interface CommandBlockData {
  command: string
  /** always active: it needs no redstone */
  auto: boolean
  powered: boolean
  /** what the last command has said, nothing while `trackOutput` is off */
  output: string
  /** remember what commands say. On in a new block */
  trackOutput: boolean
  /** 0: the last command did nothing or was wrong */
  success: number
  /** what it is called in the chat, `@` without a name */
  name: string
}

export const server = (serv: Server) => {
  const table = (circuit: Circuit, { x, y, z }: Vec3) => circuit.at(x, y, z)
  const isCommandBlock = (block?: StateInfo) => block?.kind === 'command'

  function entityAt (world: CustomWorld, pos: Vec3) {
    const column: any = world.getLoadedColumnAt(pos), key = `${pos.x},${pos.y},${pos.z}`
    if (!column) return
    const entity = (column.blockEntities ??= {})[key]
    // `/setdata` of older versions wrote it with one level more
    if (entity?.value && !entity.id) column.blockEntities[key] = entity.value
    return column.blockEntities[key] ??= {
      id: { type: 'string', value: 'minecraft:command_block' }, x: { type: 'int', value: pos.x }, y: { type: 'int', value: pos.y }, z: { type: 'int', value: pos.z }
    }
  }
  const byte = (value: boolean) => ({ type: 'byte', value: value ? 1 : 0 })
  const string = (value: string) => ({ type: 'string', value })
  const loadedBlock = (world: CustomWorld, pos: Vec3) => { const circuit = serv.blockUpdates.in(world); return circuit && table(circuit, pos) }

  function get (world: CustomWorld, position: Vec3): CommandBlockData | undefined {
    const pos = position.floored()
    if (!isCommandBlock(loadedBlock(world, pos))) return
    const entity = entityAt(world, pos), value = (name: string) => entity[name]?.value
    return { command: value('Command') ?? '', auto: !!value('auto'), powered: !!value('powered'), output: outputText(value('LastOutput')), trackOutput: value('TrackOutput') !== 0, success: value('SuccessCount') ?? 0, name: value('CustomName') || '@' }
  }
  function write (world: CustomWorld, pos: Vec3, { command, auto, powered, output, trackOutput, success }: Partial<CommandBlockData>) {
    const entity = entityAt(world, pos)
    if (trackOutput !== undefined) entity.TrackOutput = byte(trackOutput)
    if (command !== undefined) entity.Command = string(command.slice(0, LONGEST))
    if (auto !== undefined) entity.auto = byte(auto)
    if (powered !== undefined) entity.powered = byte(powered)
    if (entity.TrackOutput?.value === 0) delete entity.LastOutput
    else if (output !== undefined) entity.LastOutput = string(serv.mcData.version['>=']('1.21.5') ? output.slice(0, 1000) : JSON.stringify({ text: output.slice(0, 1000) }))
    if (success !== undefined) entity.SuccessCount = { type: 'int', value: success }
    world.saveAt(pos)
  }
  serv.commandBlocks = {
    get,
    set (world, position, data) {
      const pos = position.floored(), before = get(world, pos), circuit = serv.blockUpdates.in(world)
      if (!before || !circuit) return false
      write(world, pos, data)
      const block = table(circuit, pos)!
      // always active from now on: an impulse block does it once
      if (data.auto && !before.auto && block.name !== 'chain_command_block') circuit.schedule(pos.x, pos.y, pos.z, 1)
      return true
    }
  }

  // ---------------------------------------------------------------- running
  const waiting = new Map<string, { circuit: Circuit, pos: Vec3 }>()
  let debt = 0, running = false

  /** returns if it did something */
  async function execute (world: CustomWorld, pos: Vec3): Promise<boolean> {
    const { command, name } = get(world, pos)!, text = command.trim().replace(/^\//, '')
    if (!text) { write(world, pos, { success: 0 }); return false }
    let output = '', success = 0
    try {
      const result: any = await serv.commands.use(text, { source: { world, position: pos.offset(0.5, 0.5, 0.5), name } })
      output = String(result?.error ?? result?.success ?? (typeof result === 'string' ? result : ''))
      success = result?.error || typeof result === 'string' ? 0 : 1
    } catch (err) {
      output = (err as Error).message
      if (!(err as any).userError) serv.warn(`Command block at ${pos}: ${(err as Error).stack}`)
    }
    // the command may have taken the block away
    const now = get(world, pos)
    if (now && now.command === command) {
      write(world, pos, { output, success })
      if (now.success !== success) serv.blockUpdates.contents(world, pos)
    }
    return success > 0
  }
  async function runChain (circuit: Circuit, first: Vec3) {
    const { world } = circuit, done = new Set<string>()
    let slice = performance.now()
    for (let pos = first; done.size < CHAIN && !done.has(`${pos}`);) {
      const block = table(circuit, pos), data = get(world, pos)
      if (!block || !data || done.size && block.name !== 'chain_command_block') return
      done.add(`${pos}`)
      if (pos === first || data.auto || data.powered) {
        const { facing } = block, behind = pos.offset(-DX[facing], -DY[facing], -DZ[facing])
        if (block.props.conditional === 'true' && !get(world, behind)?.success) write(world, pos, { success: 0 })
        else {
          const start = performance.now()
          await execute(world, pos)
          debt = Math.min(MOST_DEBT, debt + performance.now() - start)
        }
      }
      if (performance.now() - slice > SLICE) { await nextTask(); slice = performance.now() }
      // the direction it had: the command may have changed the block
      pos = pos.offset(DX[block.facing], DY[block.facing], DZ[block.facing])
    }
  }
  async function runWaiting () {
    if (running) return
    running = true
    try {
      while (debt < MS) {
        const next = waiting.entries().next().value
        if (!next) break
        waiting.delete(next[0])
        try { await runChain(next[1].circuit, next[1].pos) } catch (err) { serv.emit('error', err as Error) }
      }
    } finally { running = false }
  }
  // this module comes after blockUpdates.ts: redstone is done for this tick
  serv.on('tick', () => {
    debt = Math.max(0, debt - MS)
    if (waiting.size) void runWaiting()
  })

  serv.blockUpdates.parts.command = {
    update (circuit, x, y, z, block) {
      const pos = new Vec3(x, y, z), { world } = circuit, { powered: before, auto } = get(world, pos)!, powered = circuit.power(x, y, z) > 0
      if (powered !== before) write(world, pos, { powered })
      if (block.name === 'repeating_command_block' ? powered || auto : block.name === 'command_block' && powered && !before && !auto) circuit.schedule(x, y, z, 1)
    },
    tick (circuit, x, y, z, block) {
      if ((serv.gamerules as any).commandBlocksEnabled === false) return
      const pos = new Vec3(x, y, z)
      if (block.name === 'chain_command_block') return
      if (block.name === 'repeating_command_block') {
        const { powered, auto } = get(circuit.world, pos)!
        if (!powered && !auto) return
        circuit.schedule(x, y, z, 1)
      }
      waiting.set(`${(circuit.world as any).worldName}:${pos}`, { circuit, pos })
    },
    read: (circuit, x, y, z) => Math.min(15, get(circuit.world, new Vec3(x, y, z))?.success ?? 0),
    removed ({ world }, x, y, z) {
      const column: any = world.getLoadedColumnAt(new Vec3(x, y, z)), key = `${x},${y},${z}`
      if (/command_block$/.test((column?.blockEntities?.[key]?.id?.value ?? ''))) delete column.blockEntities[key]
    }
  }

  // ---------------------------------------------------------------- players
  serv.mayUseCommandBlocks = player => !!player.op && player.gameMode === 1
  serv.once('asap', () => {
    for (const { name } of serv.mcData.blocksArray.filter(block => block.name.endsWith('command_block'))) {
      serv.onBlockInteraction(name, ({ block, player }) => {
        if (!serv.mayUseCommandBlocks(player)) return false
        if (!get(player.world, block.position)) return false
        // the client opens its window with this
        const { version } = serv.mcData, type = version['>=']('1.21.4') ? 23 : version['>=']('1.19.3') ? 22 : version['>=']('1.18') ? 21 : 2
        player._client.write('tile_entity_data', { location: block.position, action: type, nbtData: { type: 'compound', name: '', value: entityAt(player.world, block.position) } })
        return true
      })
    }
  })
}

export const player = (player: Player, serv: Server) => {
  const MODES = ['chain_command_block', 'repeating_command_block', 'command_block']
  player._client.on('update_command_block', ({ location, command, mode, flags }: any) => {
    const pos = new Vec3(location.x, location.y, location.z), { world } = player, circuit = serv.blockUpdates.in(world)
    if (typeof command !== 'string' || pos.distanceTo(player.position) > 10) return
    if (!serv.mayUseCommandBlocks(player)) { player.chat('Only operators in creative mode can change command blocks'); return }
    const block = circuit?.at(pos.x, pos.y, pos.z), name = MODES[mode]
    if (block?.kind !== 'command' || !name) return
    const next = circuit!.table(serv.mcData.blocksByName[name].defaultState!)
    void serv.setBlock(world, pos, stateWith(next, { facing: block.props.facing, conditional: !!(flags & 2) }), { player })
    if (serv.commandBlocks.set(world, pos, { command, auto: !!(flags & 4), trackOutput: !!(flags & 1) }) && command) player.chat(`Command set: ${command}`)
  })
}

declare global {
  interface Server {
    commandBlocks: {
      /** The command block at a position in a loaded chunk, nothing when there is none */
      get: (world: CustomWorld, position: Vec3) => CommandBlockData | undefined
      /** Changes some of its data. False when there is no command block */
      set: (world: CustomWorld, position: Vec3, data: Partial<Pick<CommandBlockData, 'command' | 'auto' | 'trackOutput'>>) => boolean
    }
    /** Operators in creative, like in vanilla. Replace it for other rules */
    mayUseCommandBlocks: (player: Player) => boolean
  }
}
