import { blockStateProperties, propertyValues } from '../blockArgument'

/** What redstone has to know about a block state. Made once for a state, when it is seen first: later it is one lookup. */

export const DOWN = 0, UP = 1, NORTH = 2, SOUTH = 3, WEST = 4, EAST = 5
export const SIDES = ['down', 'up', 'north', 'south', 'west', 'east'] as const
/** the way to the next block, the opposite of `side` is `side ^ 1` */
export const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0]
const HORIZONTAL = [NORTH, SOUTH, WEST, EAST]

export type Kind = 'wire' | 'torch' | 'repeater' | 'comparator' | 'observer' | 'lever' | 'button' | 'plate' | 'daylight' | 'source' | 'lamp' | 'bulb' | 'door' | 'piston' | 'pistonHead' |
  'dispenser' | 'hopper' | 'note' | 'command'

export interface StateInfo {
  state: number
  name: string
  block: any
  kind?: Kind
  props: Record<string, string>
  /** a full block: power goes through it, wire on it does not go down past it */
  conducts: boolean
  /** bit for each side something can be fixed to */
  sturdy: number
  /** -1: it has none */
  facing: number
  /** `powered`, `lit`, `extended`, `triggered`: what it calls it when it is on */
  on: boolean
  /** the side it is fixed to and falls off from, -1: it stands on its own */
  fixed: number
  /** power that comes out of each side */
  weak: number[]
  /** the part of it that goes through a full block */
  strong: number[]
  /** wire: its power. Plates with weight, daylight detectors: what they give */
  power: number
  /** what a comparator reads, -1: nothing (containers and command blocks are asked for themselves) */
  read: number
  /** nothing solid */
  empty: boolean
  /** it has slots: a comparator reads how full they are, hoppers use them */
  holds: boolean
  /** gives power to something, now */
  emits: boolean
}

const NOT_CONDUCTING = /^(glowstone|sea_lantern|redstone_block|observer|(sticky_)?piston|piston_head|moving_piston|tnt|beacon|barrier|spawner|trial_spawner|vault|.*glass|.*leaves|(waxed_)?(exposed_|weathered_|oxidized_)?copper_grate|ice|frosted_ice|.*shulker_box|farmland|dirt_path|chorus_.*|scaffolding|sculk_catalyst|sculk_sensor)$/
const HOLDS = /^((trapped_)?chest|barrel|hopper|dispenser|dropper|(blast_)?furnace|smoker|(.*_)?shulker_box)$/
const FULL = /^(soul_sand|mud)$/
const none = () => [0, 0, 0, 0, 0, 0]
const all = (power: number) => [power, power, power, power, power, power]

export type BlockTable = (state: number) => StateInfo
export function blockTable (mcData: any): BlockTable {
  const infos: Array<StateInfo | undefined> = []
  const shapes = mcData.blockCollisionShapes
  const shapeOf = (block: any, state: number): number[][] => {
    const id = shapes?.blocks[block.name], shape = shapes?.shapes[Array.isArray(id) ? id[state - block.minStateId] ?? id[0] : id]
    return shape ?? (block.boundingBox === 'block' ? [[0, 0, 0, 1, 1, 1]] : [])
  }
  const covers = (boxes: number[][], side: number) => boxes.some(([x, y, z, X, Y, Z]) => {
    const [touches, a, b, A, B] = [[y <= 0, x, z, X, Z], [Y >= 1 && Y < 1.1, x, z, X, Z], [z <= 0, x, y, X, Y], [Z >= 1, x, y, X, Y], [x <= 0, y, z, Y, Z], [X >= 1, y, z, Y, Z]][side] as [boolean, number, number, number, number]
    return touches && a <= 0 && b <= 0 && A >= 1 && B >= 1
  })

  function describe (state: number): StateInfo {
    const block = mcData.blocksByStateId[state] ?? mcData.blocksByStateId[0], { name } = block
    const props = block.states?.length ? blockStateProperties(block, state) : {}
    const boxes = shapeOf(block, state)
    const full = FULL.test(name) || boxes.length > 0 && [0, 1, 2, 3, 4, 5].every(side => covers(boxes, side))
    const leaves = name.endsWith('leaves')
    const info: StateInfo = {
      state, name, block, props,
      conducts: full && !NOT_CONDUCTING.test(name) && (!block.transparent || FULL.test(name)),
      sturdy: leaves ? 0 : full ? 63 : [0, 1, 2, 3, 4, 5].reduce((bits, side) => bits | (covers(boxes, side) ? 1 << side : 0), name === 'hopper' ? 1 << UP : 0),
      facing: props.facing ? SIDES.indexOf(props.facing as any) : -1,
      on: (props.powered ?? props.lit ?? props.extended ?? props.triggered) === 'true',
      fixed: -1, weak: none(), strong: none(), power: Number(props.power ?? 0), read: -1, empty: boxes.length === 0, holds: HOLDS.test(name), emits: false
    }
    const { facing, on } = info
    // lever, button: on the floor, the ceiling or a wall
    const wall = props.face === 'floor' ? DOWN : props.face === 'ceiling' ? UP : facing ^ 1
    const lit = props.lit === 'true'
    const from = (weak: number[], strongTo: number) => { info.weak = weak; if (strongTo >= 0) info.strong[strongTo] = weak[strongTo] }

    if (name === 'redstone_wire') {
      info.kind = 'wire'
      info.fixed = DOWN
      if (info.power) {
        for (const side of HORIZONTAL) if (props[SIDES[side]] !== 'none') info.weak[side] = info.power
        info.weak[DOWN] = info.power
        info.strong = info.weak
      }
    } else if (name === 'redstone_block') Object.assign(info, { kind: 'source', weak: all(15) })
    else if (name === 'redstone_torch' || name === 'redstone_wall_torch') {
      info.kind = 'torch'
      info.on = lit
      info.fixed = name === 'redstone_torch' ? DOWN : facing ^ 1
      if (lit) { from(all(15), UP); info.weak[info.fixed] = 0 }
    } else if (name === 'lever' || name.endsWith('_button')) {
      info.kind = name === 'lever' ? 'lever' : 'button'
      info.fixed = wall
      if (on) from(all(15), wall)
    } else if (name.endsWith('_pressure_plate')) {
      info.kind = 'plate'
      info.fixed = DOWN
      info.on = on || info.power > 0
      if (info.on) from(all(info.power || 15), DOWN)
    } else if (name === 'repeater' || name === 'comparator') {
      info.kind = name
      info.fixed = DOWN
      // a comparator gives up to 15, `Circuit.weakAt` knows how much
      if (on) { info.weak[facing ^ 1] = 15; info.strong = info.weak }
    } else if (name === 'observer') {
      info.kind = 'observer'
      if (on) { info.weak[facing ^ 1] = 15; info.strong = info.weak }
    } else if (name === 'daylight_detector') Object.assign(info, { kind: 'daylight', weak: all(info.power) })
    else if (name === 'target') info.weak = all(info.power)
    else if (name === 'redstone_lamp') Object.assign(info, { kind: 'lamp', on: lit })
    else if (name.endsWith('copper_bulb')) Object.assign(info, { kind: 'bulb', read: lit ? 15 : 0 })
    else if (/_(door|trapdoor|fence_gate)$/.test(name)) { info.kind = 'door'; if (name.endsWith('_door')) info.fixed = DOWN }
    else if (name === 'piston' || name === 'sticky_piston') info.kind = 'piston'
    else if (name === 'piston_head') info.kind = 'pistonHead'
    else if (name === 'dispenser' || name === 'dropper') info.kind = 'dispenser'
    else if (name === 'hopper') Object.assign(info, { kind: 'hopper', on: props.enabled === 'true' })
    else if (name === 'note_block') info.kind = 'note'
    else if (name.endsWith('command_block')) info.kind = 'command'
    else if (name === 'composter' || name.endsWith('_cauldron')) info.read = Number(props.level ?? 3)
    else if (name === 'cauldron') info.read = Number(props.level ?? 0)
    else if (name === 'cake') info.read = 14 - 2 * Number(props.bites)
    else if (name.endsWith('candle_cake')) info.read = 14
    else if (name === 'beehive' || name === 'bee_nest') info.read = Number(props.honey_level)
    else if (name === 'end_portal_frame') info.read = props.eye === 'true' ? 15 : 0
    else if (name === 'respawn_anchor') info.read = Math.floor(Number(props.charges) / 4 * 15)
    info.emits = info.weak.some(power => power > 0)
    return info
  }
  return state => infos[state] ??= describe(state)
}

/** the state of the same block with other values: `{ powered: true }`. Values and properties it does not have are left out */
export function stateWith ({ state, block, props }: StateInfo, values: Record<string, string | number | boolean>): number {
  let out = state, size = 1
  for (let i = (block.states?.length ?? 0) - 1; i >= 0; i--) {
    const property = block.states[i], value = values[property.name]
    if (value !== undefined) {
      const all = propertyValues(property), index = all.indexOf(String(value))
      if (index >= 0) out += (index - all.indexOf(props[property.name])) * size
    }
    size *= property.num_values
  }
  return out
}
