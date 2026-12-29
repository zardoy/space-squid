import { Vec3 } from 'vec3'
import type { Item } from 'prismarine-item'
import { DOWN, DX, DY, DZ, UP, type StateInfo } from '../redstone/blocks'
import type { Circuit } from '../redstone/circuit'
import { withCount } from '../windowClicks'
import type { ContainerAccess } from './containers'

/** Blocks that move items: hoppers, dispensers and droppers. */

/** ticks after an item was moved, and until a hopper looks again for items on the ground or into a container it was not told about */
const PAUSE = 8, LOOK = 4, LOOK_AGAIN = 40
const INPUT = 0, FUEL = 1, OUTPUT = 2

export const server = (serv: Server) => {
  /** hoppers that have just moved something: the tick they are ready again */
  const resting = new WeakMap<any, Map<string, number>>()
  const restOf = (circuit: Circuit) => { let rest = resting.get(circuit); if (!rest) resting.set(circuit, rest = new Map()); return rest }
  /** items on the ground by block, made once in a tick */
  let lying = new Map<string, Entity[]>(), lyingAt = -1

  function container (circuit: Circuit, x: number, y: number, z: number): ContainerAccess | undefined {
    if (!circuit.at(x, y, z)?.holds) return
    const pos = new Vec3(x, y, z), { world } = circuit, found = serv.furnaceAt(world, pos) ?? serv.loadedContainerAt(world, pos)
    // its loot is made first, it is there the next time
    if (!found) void serv.containerAt(world, pos).catch(err => { serv.emit('error', err) })
    return found
  }
  const same = (a: Item, b: Item) => a.type === b.type && a.metadata === b.metadata && JSON.stringify(serv.containers.itemToNbt(withCount(a, 1)!, 0)) === JSON.stringify(serv.containers.itemToNbt(withCount(b, 1)!, 0))
  /** puts it into the slots, returns how many found room */
  function put (to: ContainerAccess, item: Item, slots?: number[]) {
    const items = to.items(), all = slots ?? items.map((_, i) => i), most = item.stackSize || 64
    let left = item.count
    for (const slot of all) {
      const there = items[slot]
      if (!to.accepts(item, slot) || there && (there.count >= most || !same(there, item))) continue
      const count = Math.min(left, most - (there?.count ?? 0))
      to.set(slot, withCount(there ?? item, (there?.count ?? 0) + count))
      if (!(left -= count)) break
    }
    return item.count - left
  }

  /** gives one item to the block it points at */
  function push (circuit: Circuit, x: number, y: number, z: number, { facing }: StateInfo, own: ContainerAccess) {
    if (!own.items().some(item => item)) return false
    const tx = x + DX[facing], ty = y + DY[facing], tz = z + DZ[facing], to = container(circuit, tx, ty, tz)
    if (!to) return false
    const slots = to.kind === 'furnace' ? [facing === DOWN ? INPUT : FUEL] : undefined, empty = !to.items().some(item => item)
    for (const [slot, item] of own.items().entries()) {
      if (!item) continue
      // before `put`: a hopper that gets its first item rests as well
      if (empty && circuit.at(tx, ty, tz)?.kind === 'hopper') restOf(circuit).set(`${tx},${ty},${tz}`, circuit.now + PAUSE)
      if (!put(to, withCount(item, 1)!, slots)) continue
      own.set(slot, item.count > 1 ? withCount(item, item.count - 1) : null)
      return true
    }
    return false
  }
  /** takes one item out of the container above, or what lies there */
  function pull (circuit: Circuit, x: number, y: number, z: number, own: ContainerAccess) {
    const above = circuit.at(x, y + 1, z)
    if (above?.holds) {
      const from = container(circuit, x, y + 1, z)
      for (const [slot, item] of from?.items().entries() ?? []) {
        if (!item || from!.kind === 'furnace' && slot !== OUTPUT && !(slot === FUEL && item.name === 'bucket')) continue
        if (!put(own, withCount(item, 1)!)) continue
        from!.set(slot, item.count > 1 ? withCount(item, item.count - 1) : null)
        return true
      }
      return false
    }
    if (above?.conducts) return false
    if (lyingAt !== circuit.now) {
      lyingAt = circuit.now
      lying = new Map()
      for (const entity of Object.values<any>(serv.entities)) {
        if (!entity.droppedItem || !entity.position) continue
        const key = `${entity.world.worldName}:${entity.position.floored()}`, list = lying.get(key)
        if (list) list.push(entity)
        else lying.set(key, [entity])
      }
    }
    if (!lying.size) return false
    let moved = false
    for (const place of [new Vec3(x, y + 1, z), new Vec3(x, y, z)]) {
      for (const entity of lying.get(`${(circuit.world as any).worldName}:${place}`) ?? []) {
        const item = entity.droppedItem
        if (!item || !serv.entities[entity.id]) continue
        const count = put(own, item)
        if (!count) continue
        moved = true
        if (count === item.count) entity.destroy()
        else {
          // the client shows how many are left only for a new one
          entity.destroy()
          serv.containers.dropStacks?.(circuit.world, place, [withCount(item, item.count - count)])
        }
      }
    }
    return moved
  }

  serv.blockUpdates.parts.hopper = {
    update (circuit, x, y, z, block) {
      const enabled = !circuit.power(x, y, z)
      if (enabled !== block.on) circuit.change(x, y, z, block, { enabled })
      if (enabled) circuit.schedule(x, y, z, 1, { sooner: true })
    },
    contents (circuit, x, y, z, block) { if (block.on) circuit.schedule(x, y, z, 1, { sooner: true }) },
    tick (circuit, x, y, z, block) {
      if (!block.on) return
      const rest = restOf(circuit), key = `${x},${y},${z}`, ready = rest.get(key) ?? 0
      if (ready > circuit.now) { circuit.schedule(x, y, z, ready - circuit.now); return }
      rest.delete(key)
      const own = container(circuit, x, y, z)
      if (!own) { circuit.schedule(x, y, z, LOOK); return }
      const pushed = push(circuit, x, y, z, block, own), pulled = pull(circuit, x, y, z, own)
      if (pushed || pulled) rest.set(key, circuit.now + PAUSE)
      circuit.schedule(x, y, z, pushed || pulled ? PAUSE : circuit.at(x, y + 1, z)?.conducts || circuit.at(x, y + 1, z)?.holds ? LOOK_AGAIN : LOOK)
    }
  }

  serv.blockUpdates.parts.dispenser = {
    // also with power at the place above it, like a piston
    update (circuit, x, y, z, block) {
      const powered = circuit.power(x, y, z) > 0 || circuit.power(x, y + 1, z, DOWN) > 0
      if (powered === block.on) return
      if (powered) circuit.schedule(x, y, z, 4)
      circuit.change(x, y, z, block, { triggered: powered })
    },
    tick (circuit, x, y, z, { name, facing }) {
      const { world } = circuit, own = container(circuit, x, y, z), sound = (event: string) => { serv.playSound(`block.${name}.${event}`, world, new Vec3(x + 0.5, y + 0.5, z + 0.5)) }
      const filled = [...own?.items().entries() ?? []].filter(([, item]) => item)
      if (!filled.length) return sound('fail')
      const [slot, item] = filled[Math.floor(Math.random() * filled.length)], one = withCount(item!, 1)!
      const to = name === 'dropper' ? container(circuit, x + DX[facing], y + DY[facing], z + DZ[facing]) : undefined
      if (to) {
        const slots = to.kind === 'furnace' ? [facing === DOWN ? INPUT : FUEL] : undefined
        if (!put(to, one, slots)) return
      } else {
        const speed = 4 + Math.random() * 2
        serv.spawnObject(serv.mcData.entitiesByName.item.id, world, new Vec3(x + 0.5 + DX[facing] * 0.7, y + (facing === UP ? 1.1 : facing === DOWN ? -0.3 : 0.35), z + 0.5 + DZ[facing] * 0.7), {
          velocity: new Vec3(DX[facing] * speed, 2 + DY[facing] * speed, DZ[facing] * speed), item: one, itemId: one.type, itemDamage: one.metadata, itemCount: 1, pickupTime: 500, deathTime: 60 * 5 * 1000
        })
      }
      own!.set(slot, item!.count > 1 ? withCount(item!, item!.count - 1) : null)
      sound('dispense')
    }
  }
}
