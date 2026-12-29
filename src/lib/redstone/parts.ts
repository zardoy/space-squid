import { Vec3 } from 'vec3'
import { DOWN, DY, UP, type StateInfo } from './blocks'
import type { Circuit, Parts } from './circuit'
import { piston, pistonHead } from './pistons'
import { Places } from './places'

/** A torch that goes on and off this often in this many ticks burns out, and tries again later */
const BURNOUT = 8, BURNOUT_TIME = 60, BURNOUT_PAUSE = 160
const burnouts = new WeakMap<Circuit, Places<number[]>>()

const isDiode = (block?: StateInfo) => block?.kind === 'repeater' || block?.kind === 'comparator'
/** before others: those that go into the side or the back of another one, or a lock and a comparator would see the old value */
const urgency = (circuit: Circuit, x: number, y: number, z: number, { facing, on }: StateInfo) => {
  const next = circuit.next(x, y, z, facing ^ 1)
  return isDiode(next) && next!.facing !== (facing ^ 1) ? -3 : on ? -2 : -1
}
const sound = ({ serv, world }: Circuit, name: string, x: number, y: number, z: number, options = {}) => { serv.playSound(name, world, new Vec3(x + 0.5, y + 0.5, z + 0.5), options) }

/** how bright the sky is for a daylight detector */
export function daylight (time: number, inverted: boolean) {
  const day = ((time / 24000 - 0.25) % 1 + 1) % 1
  let angle = (day * 2 + 0.5 - Math.cos(day * Math.PI) / 2) / 3 * 2 * Math.PI
  const light = 15 - Math.floor((1 - Math.min(1, Math.max(0, Math.cos(angle) * 2 + 0.5))) * 11)
  if (inverted) return 15 - light
  angle += ((angle < Math.PI ? 0 : 2 * Math.PI) - angle) * 0.2
  return Math.min(15, Math.max(0, Math.round(light * Math.cos(angle))))
}

/** hoppers and dispensers are in modules/hoppers.ts, command blocks in modules/commandBlocks.ts */
export const parts: Parts = {
  torch: {
    update (circuit, x, y, z, block) {
      if (block.on === circuit.powerFrom(x, y, z, block.fixed) > 0) circuit.schedule(x, y, z, 2)
    },
    tick (circuit, x, y, z, block) {
      const powered = circuit.powerFrom(x, y, z, block.fixed) > 0
      if (block.on !== powered) return
      let all = burnouts.get(circuit)
      if (!all) burnouts.set(circuit, all = new Places())
      const times = (all.get(x, y, z) ?? []).filter(time => circuit.now - time < BURNOUT_TIME)
      if (block.on) {
        times.push(circuit.now)
        circuit.change(x, y, z, block, { lit: false })
        if (times.length >= BURNOUT) circuit.schedule(x, y, z, BURNOUT_PAUSE)
      } else if (times.length < BURNOUT) circuit.change(x, y, z, block, { lit: true })
      if (times.length) all.set(x, y, z, times)
      else all.delete(x, y, z)
    }
  },
  repeater: {
    update (circuit, x, y, z, block) {
      const locked = circuit.fromTheSides(x, y, z, block) > 0
      if (locked !== (block.props.locked === 'true')) circuit.change(x, y, z, block, { locked })
      if (!locked && block.on !== circuit.powerFrom(x, y, z, block.facing) > 0) circuit.schedule(x, y, z, Number(block.props.delay) * 2, { priority: urgency(circuit, x, y, z, block) })
    },
    tick (circuit, x, y, z, block) {
      if (circuit.fromTheSides(x, y, z, block) > 0) return
      const powered = circuit.powerFrom(x, y, z, block.facing) > 0
      if (block.on && !powered) circuit.change(x, y, z, block, { powered: false })
      else if (!block.on) {
        // also when the power has gone already: a short pulse gets as long as the delay
        circuit.change(x, y, z, block, { powered: true })
        if (!powered) circuit.schedule(x, y, z, Number(block.props.delay) * 2, { priority: -2 })
      }
    }
  },
  comparator: {
    update (circuit, x, y, z, block) {
      if (circuit.compare(x, y, z, block) !== (block.on ? circuit.levels.get(x, y, z) : 0)) circuit.schedule(x, y, z, 2, { priority: isDiode(circuit.next(x, y, z, block.facing ^ 1)) ? -1 : 0 })
    },
    tick (circuit, x, y, z, block) {
      const level = circuit.compare(x, y, z, block), before = block.on ? circuit.levels.get(x, y, z) : 0
      if (level === before) return
      circuit.change(x, y, z, block, { powered: level > 0 })
      circuit.levels.set(x, y, z, level)
      const after = circuit.at(x, y, z)!
      circuit.gives(x, y, z, block, after)
    }
  },
  observer: {
    update (circuit, x, y, z, block) { if (block.on) circuit.schedule(x, y, z, 2) },
    tick (circuit, x, y, z, block) {
      circuit.change(x, y, z, block, { powered: !block.on })
      if (!block.on) circuit.schedule(x, y, z, 2)
    }
  },
  button: {
    update (circuit, x, y, z, block) { if (block.on) circuit.schedule(x, y, z, buttonTime(block)) },
    tick (circuit, x, y, z, block) {
      if (!block.on) return
      circuit.change(x, y, z, block, { powered: false })
      sound(circuit, clickSound(block, 'off'), x, y, z)
    }
  },
  lever: { update () { } },
  plate: {
    update (circuit, x, y, z, block) { if (block.on) circuit.schedule(x, y, z, plateTime(block)) },
    tick (circuit, x, y, z, block) { stepOn(circuit, x, y, z, block) }
  },
  daylight: {
    update (circuit, x, y, z) { circuit.schedule(x, y, z, 1) },
    tick (circuit, x, y, z, block) {
      const { serv, world } = circuit, top = (world as any).height ?? 256
      let open = !world.environment || world.environment === 'normal'
      for (let above = y + 1; open && above < top; above++) if (circuit.at(x, above, z)!.conducts) open = false
      const inverted = block.props.inverted === 'true'
      circuit.change(x, y, z, block, { power: open ? daylight(serv.time, inverted) : inverted ? 15 : 0 })
      circuit.schedule(x, y, z, 20)
    }
  },
  lamp: {
    update (circuit, x, y, z, block) {
      const powered = circuit.power(x, y, z) > 0
      if (powered && !block.on) circuit.change(x, y, z, block, { lit: true })
      else if (!powered && block.on) circuit.schedule(x, y, z, 4)
    },
    tick (circuit, x, y, z, block) { if (block.on && !circuit.power(x, y, z)) circuit.change(x, y, z, block, { lit: false }) }
  },
  bulb: {
    update (circuit, x, y, z, block) {
      const powered = circuit.power(x, y, z) > 0
      if (powered !== block.on) circuit.change(x, y, z, block, powered ? { powered, lit: block.props.lit !== 'true' } : { powered })
    }
  },
  door: {
    update (circuit, x, y, z, block) {
      const { half } = block.props, other = half === 'upper' ? DOWN : half === 'lower' ? UP : -1
      const whole = other >= 0 && circuit.next(x, y, z, other)?.name === block.name
      const powered = circuit.power(x, y, z) > 0 || whole && circuit.power(x, y + DY[other], z) > 0
      if (powered === block.on) return
      const open = block.props.open !== String(powered)
      circuit.change(x, y, z, block, { powered, open: powered })
      if (open && other !== DOWN) sound(circuit, doorSound(block, powered), x, y, z)
    }
  },
  note: {
    update (circuit, x, y, z, block) {
      const powered = circuit.power(x, y, z) > 0
      if (powered === block.on) return
      circuit.change(x, y, z, block, { powered })
      if (powered) playNote(circuit, x, y, z, block)
    }
  },
  piston,
  pistonHead
}

const WOODEN = /^(oak|spruce|birch|jungle|acacia|dark_oak|pale_oak|mangrove|cherry|bamboo|crimson|warped)_/
const buttonTime = ({ name }: StateInfo) => WOODEN.test(name) ? 30 : 20
const plateTime = ({ props }: StateInfo) => props.power === undefined ? 20 : 10
export const clickSound = ({ name, kind }: StateInfo, how: 'on' | 'off') => kind === 'lever' ? 'block.lever.click' : `block.${WOODEN.test(name) ? 'wooden' : 'stone'}_button.click_${how}`
export const doorSound = ({ name }: StateInfo, open: boolean) => `block.${/^(iron|copper)/.test(name) ? 'iron' : 'wooden'}_${name.endsWith('_trapdoor') ? 'trapdoor' : 'door'}.${open ? 'open' : 'close'}`.replace(/^block\.wooden_door/, name.endsWith('_fence_gate') ? 'block.fence_gate' : 'block.wooden_door')

/** presses a button or a plate and says when it comes back */
export function press (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) {
  if (block.on) return
  circuit.change(x, y, z, block, { powered: true })
  sound(circuit, clickSound(block, 'on'), x, y, z)
}
/** who stands on a plate: it goes down, stays, or comes up */
export function stepOn (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) {
  const { serv, world } = circuit, weighs = block.props.power !== undefined, everything = weighs || WOODEN.test(block.name)
  let count = 0
  for (const entity of Object.values<any>(serv.entities)) {
    if (entity.world !== world || !everything && entity.type !== 'player' && entity.type !== 'mob' || entity.gameMode === 3 || entity.dead) continue
    const { x: ex, y: ey, z: ez } = entity.position, wide = entity.type === 'object' ? 0.125 : 0.3
    if (ey >= y - 0.01 && ey < y + 0.25 && ex + wide > x + 0.0625 && ex - wide < x + 0.9375 && ez + wide > z + 0.0625 && ez - wide < z + 0.9375) count++
  }
  const power = block.name.startsWith('heavy') ? Math.ceil(count / 10) : count
  circuit.change(x, y, z, block, weighs ? { power: Math.min(15, power) } : { powered: count > 0 })
  if (count) circuit.schedule(x, y, z, plateTime(block))
}
export function playNote (circuit: Circuit, x: number, y: number, z: number, { props }: StateInfo) {
  if (circuit.at(x, y + 1, z)?.name !== 'air') return
  sound(circuit, `block.note_block.${props.instrument}`, x, y, z, { pitch: 2 ** ((Number(props.note) - 12) / 12), volume: 3 })
}
