import { Vec3 } from 'vec3'
import { SIDES, stateWith, type StateInfo } from '../redstone/blocks'
import type { Circuit } from '../redstone/circuit'
import { clickSound, parts, playNote, press, stepOn } from '../redstone/parts'

/** What players do with redstone: they place it, press buttons, turn repeaters, stand on plates. How it works: src/lib/redstone, docs/redstone.md */

export const server = (serv: Server) => {
  if (!serv.supportFeature('theFlattening')) return
  Object.assign(serv.blockUpdates.parts, parts)
  const { blocksByName, blocksArray } = serv.mcData

  serv.once('asap', () => {
    const named = (pattern: RegExp) => blocksArray.filter(({ name }) => pattern.test(name)).map(({ name }) => name)

    // ---------------------------------------------------------------- placing
    /** nothing when it would fall off at once */
    const place = (name: string, values: (data: { direction: number, facing: string }) => Record<string, any> | undefined, item = name, blockName = (_direction: number) => name) => {
      if (!serv.mcData.itemsByName[item]) return
      serv.onItemPlace(item, ({ player, placedPosition: { x, y, z }, direction, properties }) => {
        const circuit = serv.blockUpdates.in(player.world), found = values({ direction, facing: properties.facing }), block = blocksByName[blockName(direction)]
        if (!circuit || !found) return
        const state = stateWith(circuit.table(block.defaultState!), found)
        return circuit.stands(x, y, z, circuit.table(state)) ? { id: block.id, data: state - block.minStateId! } : undefined
      }, false)
    }
    const opposite = (facing: string) => SIDES[SIDES.indexOf(facing as any) ^ 1]
    place('redstone_wire', () => ({ north: 'side', south: 'side', west: 'side', east: 'side' }), 'redstone')
    place('redstone_torch', ({ direction }) => direction > 0 ? { facing: SIDES[direction] } : undefined, 'redstone_torch', direction => direction < 2 ? 'redstone_torch' : 'redstone_wall_torch')
    for (const name of ['repeater', 'comparator']) place(name, ({ facing }) => ({ facing }))
    for (const name of named(/_pressure_plate$/)) place(name, () => ({}))
    for (const name of ['lever', ...named(/_button$/)]) {
      place(name, ({ direction, facing }) => direction < 2 ? { face: direction ? 'floor' : 'ceiling', facing: opposite(facing) } : { face: 'wall', facing: SIDES[direction] })
    }
    for (const name of named(/command_block$/)) {
      serv.onItemPlace(name, ({ player, properties }) => {
        const block = blocksByName[name], circuit = serv.blockUpdates.in(player.world)
        // machines have no `username`
        if (!circuit || player.username && !serv.mayUseCommandBlocks(player)) return
        return { id: block.id, data: stateWith(circuit.table(block.defaultState!), { facing: properties.facing }) - block.minStateId! }
      }, false)
    }

    // ---------------------------------------------------------------- clicks
    const click = (names: string[], act: (circuit: Circuit, position: Vec3, block: StateInfo, player: Player) => boolean | void) => {
      for (const name of names) {
        if (!blocksByName[name]) continue
        serv.onBlockInteraction(name, ({ block: { position }, player }) => {
          const { x, y, z } = position, circuit = serv.blockUpdates.in(player.world), block = circuit?.at(x, y, z)
          return !!block && player.gameMode !== 3 && act(circuit!, position, block, player) !== false
        })
      }
    }
    const sound = ({ world }: Circuit, position: Vec3, name: string, pitch = 1) => { serv.playSound(name, world, position.offset(0.5, 0.5, 0.5), { pitch, volume: 0.3 }) }
    click(['lever'], (circuit, position, block) => {
      circuit.change(position.x, position.y, position.z, block, { powered: !block.on })
      sound(circuit, position, clickSound(block, 'on'), block.on ? 0.5 : 0.6)
    })
    click(named(/_button$/), (circuit, { x, y, z }, block) => { press(circuit, x, y, z, block) })
    click(['repeater'], (circuit, { x, y, z }, block, { gameMode }) => {
      if (gameMode === 2) return false
      circuit.change(x, y, z, block, { delay: Number(block.props.delay) % 4 + 1 })
    })
    click(['comparator'], (circuit, position, block, { gameMode }) => {
      if (gameMode === 2) return false
      const subtract = block.props.mode === 'compare'
      circuit.change(position.x, position.y, position.z, block, { mode: subtract ? 'subtract' : 'compare' })
      sound(circuit, position, 'block.comparator.click', subtract ? 0.55 : 0.5)
    })
    click(['daylight_detector'], (circuit, { x, y, z }, block) => { circuit.change(x, y, z, block, { inverted: block.props.inverted !== 'true' }) })
    // a wire that goes nowhere: a cross or a dot
    click(['redstone_wire'], (circuit, { x, y, z }, block, { gameMode }) => {
      const ways = ['north', 'south', 'west', 'east'], all = ways.every(way => block.props[way] === 'side'), none = ways.every(way => block.props[way] === 'none')
      const alone = [-1, 0, 1].every(dy => [[0, -1], [0, 1], [-1, 0], [1, 0]].every(([dx, dz]) => circuit.at(x + dx, y + dy, z + dz)?.kind !== 'wire'))
      if (gameMode === 2 || !(all && alone || none)) return false
      circuit.change(x, y, z, block, Object.fromEntries(ways.map(way => [way, all ? 'none' : 'side'])))
    })
    click(['note_block'], (circuit, { x, y, z }, block) => {
      circuit.change(x, y, z, block, { note: (Number(block.props.note) + 1) % 25 })
      playNote(circuit, x, y, z, circuit.at(x, y, z)!)
    })
  })

  // ---------------------------------------------------------------- plates
  // before the blocks of this tick
  serv.prependListener('tick' as any, (_time: number, tick: number) => {
    for (const entity of Object.values<any>(serv.entities)) {
      // things on the ground every other tick
      if (entity.type !== 'player' && (tick & 1) || !entity.position || entity.gameMode === 3) continue
      const { x, y, z } = entity.position, wide = entity.type === 'object' ? 0.125 : 0.3, circuit = serv.blockUpdates.in(entity.world), by = Math.floor(y + 0.01)
      if (!circuit) continue
      for (let bx = Math.floor(x - wide); bx <= Math.floor(x + wide); bx++) {
        for (let bz = Math.floor(z - wide); bz <= Math.floor(z + wide); bz++) {
          const block = circuit.at(bx, by, bz)
          if (block?.kind !== 'plate' || block.on) continue
          stepOn(circuit, bx, by, bz, block)
          if (circuit.at(bx, by, bz)!.on) sound(circuit, bx, by, bz, block)
        }
      }
    }
  })
  const sound = ({ world }: Circuit, x: number, y: number, z: number, block: StateInfo) => { serv.playSound(clickSound(block, 'on').replace('_button', '_pressure_plate'), world, new Vec3(x + 0.5, y, z + 0.5), { volume: 0.3 }) }
}
