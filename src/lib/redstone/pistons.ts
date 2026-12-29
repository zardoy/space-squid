import { Vec3 } from 'vec3'
import { DOWN, DX, DY, DZ, stateWith, type StateInfo } from './blocks'
import type { Circuit, Part } from './circuit'
import { Places } from './places'

/** most blocks a piston moves */
const MOST = 12
const NEVER = /^(obsidian|crying_obsidian|respawn_anchor|reinforced_deepslate|piston_head|moving_piston|enchanting_table|ender_chest|beacon|lodestone|jukebox|conduit|bell|lectern|.*(sign|command_block|banner|skull|head|spawner))$/
/** goes to pieces when something is pushed into it */
const BREAKS = /(torch|_button|_pressure_plate|_door|_bed|_sapling|_leaves|flower|_carpet|_candle|_coral|_coral_fan|_cake)$|^(redstone_wire|repeater|comparator|lever|cake|candle|cobweb|melon|pumpkin|carved_pumpkin|jack_o_lantern|dragon_egg|ladder|cactus|bamboo|sugar_cane|snow|flower_pot|potted_.*|tripwire.*|sea_pickle|turtle_egg|moss_carpet|chorus_.*|lily_pad)$/
const RAIL = /rail$/
const FLUID = /^(water|lava|bubble_column)$/
const sticky = (block: StateInfo) => block.name === 'slime_block' || block.name === 'honey_block'

type Moved = { x: number, y: number, z: number, block: StateInfo }

/** The blocks that move when the one at `x y z` is pushed to `side`, and those that break. Nothing: it does not move */
function moves (circuit: Circuit, x: number, y: number, z: number, side: number, base: Vec3) {
  const moved = new Places<Moved>(), broken = new Places<Moved>()
  const { serv, world } = circuit, bottom = (world as any).min_y ?? 0, top = bottom + ((world as any).height ?? 256)
  const breaks = (block: StateInfo) => BREAKS.test(block.name) || block.empty && !RAIL.test(block.name)
  const movable = (x: number, y: number, z: number, block: StateInfo) => (block.block.hardness ?? 0) >= 0 && !NEVER.test(block.name) && !(block.kind === 'piston' && block.on) && !block.holds &&
    !(base.x === x && base.y === y && base.z === z) && !serv.blockData.has(world, { x, y, z }) && !(world as any).getLoadedColumn(x >> 4, z >> 4).blockEntities?.[`${x},${y},${z}`] && allowed(circuit, x, y, z, 0)
  const todo: Array<[number, number, number, boolean]> = [[x, y, z, true]]
  while (todo.length) {
    const [x, y, z, inTheWay] = todo.pop()!, block = circuit.at(x, y, z)
    if (!block || y < bottom || y >= top) { if (inTheWay) return; continue }
    if (block.name === 'air' || block.name === 'cave_air' || block.name === 'void_air' || moved.has(x, y, z)) continue
    if (FLUID.test(block.name) || breaks(block)) {
      if (!inTheWay) continue
      if (!allowed(circuit, x, y, z, 0)) return
      broken.set(x, y, z, { x, y, z, block })
      continue
    }
    if (!movable(x, y, z, block)) { if (inTheWay) return; continue }
    if (moved.size === MOST) return
    moved.set(x, y, z, { x, y, z, block })
    if (!allowed(circuit, x + DX[side], y + DY[side], z + DZ[side], block.block.id)) return
    todo.push([x + DX[side], y + DY[side], z + DZ[side], true])
    if (!sticky(block)) continue
    for (let i = 0; i < 6; i++) {
      const next = circuit.next(x, y, z, i)
      if (i !== side && next && !(sticky(next) && next.name !== block.name) && !next.name.endsWith('glazed_terracotta')) todo.push([x + DX[i], y + DY[i], z + DZ[i], false])
    }
  }
  return { moved, broken }
}
const allowed = ({ serv, world }: Circuit, x: number, y: number, z: number, block: number) => serv.isBlockAllowed?.(new Vec3(x, y, z), block, { type: 'updateWorld' }) ?? true

/** everything goes one block to `side`, in one go */
function move (circuit: Circuit, { moved, broken }: NonNullable<ReturnType<typeof moves>>, side: number) {
  for (const { x, y, z, block } of broken.values()) if (FLUID.test(block.name)) circuit.set(x, y, z, 0); else circuit.fall(x, y, z)
  const after = new Places<[number, number, number, number]>()
  for (const { x, y, z } of moved.values()) after.set(x, y, z, [x, y, z, 0])
  for (const { x, y, z, block } of moved.values()) after.set(x + DX[side], y + DY[side], z + DZ[side], [x + DX[side], y + DY[side], z + DZ[side], block.state])
  for (const [x, y, z, state] of after.values()) circuit.set(x, y, z, state)
  // an observer sees that it is somewhere else
  for (const { x, y, z, block } of moved.values()) if (block.kind === 'observer') circuit.schedule(x + DX[side], y + DY[side], z + DZ[side], 2)
  return [...moved.values()].map(({ x, y, z }) => new Vec3(x + DX[side], y + DY[side], z + DZ[side]))
}
/** whoever stands where a block has come goes with it */
function pushEntities ({ serv, world }: Circuit, places: Vec3[], side: number) {
  for (const entity of Object.values<any>(serv.entities)) {
    if (entity.world !== world || entity.gameMode === 3 || !entity.position) continue
    const { x, y, z } = entity.position, wide = entity.type === 'object' ? 0.125 : 0.3, tall = entity.type === 'object' ? 0.25 : entity.size?.y ?? 1.8
    if (!places.some(place => x + wide > place.x && x - wide < place.x + 1 && z + wide > place.z && z - wide < place.z + 1 && y + tall > place.y && y < place.y + 1)) continue
    const to = entity.position.offset(DX[side], DY[side], DZ[side])
    if (entity.type === 'player') void entity.teleport(to)
    else entity.position = to
  }
}

/** power from anywhere but the front, or at the place above it */
function powered (circuit: Circuit, x: number, y: number, z: number, { facing }: StateInfo) {
  return circuit.power(x, y, z, facing) > 0 || circuit.power(x, y + 1, z, DOWN) > 0
}

export const piston: Part = {
  update (circuit, x, y, z, block) {
    if (block.on) {
      const head = circuit.next(x, y, z, block.facing)
      if (head && head.kind !== 'pistonHead') return circuit.fall(x, y, z)
    }
    if (powered(circuit, x, y, z, block) !== block.on) circuit.schedule(x, y, z, 1)
  },
  tick (circuit, x, y, z, block) {
    const on = powered(circuit, x, y, z, block), { facing } = block
    if (on === block.on) return
    const hx = x + DX[facing], hy = y + DY[facing], hz = z + DZ[facing], base = new Vec3(x, y, z), pulls = block.name === 'sticky_piston'
    const sound = (name: string) => { circuit.serv.playSound(name, circuit.world, new Vec3(x + 0.5, y + 0.5, z + 0.5), { volume: 0.5, pitch: 0.65 + Math.random() * 0.2 }) }
    if (on) {
      const all = moves(circuit, hx, hy, hz, facing, base)
      if (!all || !allowed(circuit, hx, hy, hz, circuit.serv.mcData.blocksByName.piston_head.id)) return
      const places = move(circuit, all, facing), head = circuit.table(circuit.serv.mcData.blocksByName.piston_head.defaultState!)
      circuit.change(x, y, z, block, { extended: true })
      circuit.set(hx, hy, hz, stateWith(head, { facing: block.props.facing, type: pulls ? 'sticky' : 'normal', short: false }))
      pushEntities(circuit, [...places, new Vec3(hx, hy, hz)], facing)
      sound('block.piston.extend')
    } else {
      if (circuit.at(hx, hy, hz)?.kind === 'pistonHead') circuit.set(hx, hy, hz, 0)
      circuit.change(x, y, z, block, { extended: false })
      const px = hx + DX[facing], py = hy + DY[facing], pz = hz + DZ[facing], pulled = pulls ? circuit.at(px, py, pz) : undefined
      if (pulled && !pulled.empty && !BREAKS.test(pulled.name) && !pulled.name.endsWith('glazed_terracotta')) {
        const all = moves(circuit, px, py, pz, facing ^ 1, base)
        if (all) pushEntities(circuit, move(circuit, all, facing ^ 1), facing ^ 1)
      }
      sound('block.piston.contract')
    }
  }
}
export const pistonHead: Part = {
  update (circuit, x, y, z, { facing }) {
    const base = circuit.next(x, y, z, facing ^ 1)
    if (base && !(base.kind === 'piston' && base.on && base.facing === facing)) circuit.set(x, y, z, 0)
  }
}
