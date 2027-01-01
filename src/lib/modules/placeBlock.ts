import { wearOf } from './durability'
import { Block } from 'prismarine-block'
import { Vec3 } from 'vec3'
import { Item } from 'prismarine-item'
import type { IndexedBlock } from 'minecraft-data'
import { withCount } from '../windowClicks'
import { SIDES } from '../redstone/blocks'
import type { CustomWorld } from './world'

const materialToSound = {
  undefined: 'stone',
  rock: 'stone',
  dirt: 'grass',
  plant: 'grass',
  wool: 'cloth',
  web: 'cloth',
  wood: 'wood'
}

/** sound group of a block for its place sound (1.8 materials, or the 1.13+ tool tags minecraft-data has as `material`) */
function soundGroupOf (block: { name: string, material?: string }): string {
  const material = block.material ?? ''
  if (materialToSound[material]) return materialToSound[material]
  const { name } = block
  if (name.includes('glass')) return 'glass'
  if (name.includes('wool') || name.includes('carpet')) return 'cloth'
  if (name.includes('snow')) return 'snow'
  if (name.includes('sand')) return 'sand'
  if (material.includes('mineable/axe')) return 'wood'
  if (material.includes('leaves') || material.includes('plant') || name === 'grass_block' || name.endsWith('_grass')) return 'grass'
  if (material.includes('mineable/shovel')) return 'gravel'
  return 'stone'
}

const BACK = { north: 'south', south: 'north', west: 'east', east: 'west', up: 'down', down: 'up' }
/** where a block looks that can also look up and down. The others look at the player: `facing` */
function facingOf (name: string, direction: number, facing: string, pitch: number) {
  // it points into the block that was clicked
  if (name === 'hopper') return direction < 2 ? 'down' : BACK[SIDES[direction]]
  const looksAtPlayer = /^((sticky_)?piston|dispenser|dropper|barrel|(chain_|repeating_)?command_block)$/.test(name)
  if (!looksAtPlayer && name !== 'observer') return facing
  // 256 are a full turn, more than 45 degrees up or down
  const side = pitch > 32 ? 'up' : pitch < -32 ? 'down' : facing
  return looksAtPlayer ? side : BACK[side]
}

export const server = (serv: Server, { version }: Options) => {
  const mcData = serv.mcData

  const itemPlaceHandlers = new Map()
  serv.placeItem = (data) => {
    const handler = itemPlaceHandlers.get(data.item.type)
    return handler ? handler(data) : (serv.supportFeature('theFlattening') ? {} : { id: data.item.type, data: data.item.metadata })
  }

  serv.blockFromItem = async ({ item, player, world, direction, angle, placedPosition, half = direction === 0 ? 'top' : 'bottom', directionVector = directionToVector[direction], referencePosition = placedPosition.minus(directionVector) }) => {
    const { id, data } = await serv.placeItem({
      item,
      angle,
      direction,
      player,
      referencePosition,
      placedPosition,
      directionVector,
      properties: {
        rotation: Math.floor(angle / 22.5 + 0.5) & 0xF,
        axis: directionToAxis[direction],
        facing: facingOf(item.name, direction, directionToFacing[Math.floor(angle / 90 + 0.5) & 0x3], player.pitch ?? 0),
        half,
        waterlogged: (await world.getBlock(placedPosition)).type === mcData.blocksByName.water.id
      }
    }) ?? {}
    const block = mcData.blocks[id]
    if (!block || serv.blacklistedBlocks?.has(block.name)) return
    return { block, stateId: serv.supportFeature('theFlattening') ? block.minStateId! + data : id << 4 | data }
  }

  /**
   * The handler is called when an item of the given type is
   * used to place a block. Arguments are the item, direction
   * and angle
   * It should return the id and data of the block to place
   */
  serv.onItemPlace = (name, handler, warn = true) => {
    const item = mcData.itemsByName[name] ?? mcData.blocksByName[name]
    if (!item) {
      serv.warn(`Unknown item or block ${name}`)
      return
    }
    if (itemPlaceHandlers.has(item.id) && warn) {
      serv.warn(`onItemPlace handler was registered twice for ${name}`)
    }
    itemPlaceHandlers.set(item.id, handler)
  }

  serv.itemUseHandlers = new Map()

  serv.onItemUse = (name, handler) => {
    const item = mcData.itemsByName[name] ?? mcData.blocksByName[name]
    if (!item) {
      serv.warn(`[onItemUse] Unknown item or block ${name}`)
      return
    }
    serv.itemUseHandlers.set(item.id, handler)
  }

  if (serv.supportFeature('theFlattening')) {
    serv.setBlockDataProperties = (baseData, states, properties) => {
      let encodedData = 0
      let stride = 1
      for (let i = states.length - 1; i >= 0; i--) {
        const state = states[i]
        const replacement = properties[state.name]
        let stateIndex = Math.floor(baseData / stride) % state.num_values
        if (replacement !== undefined) {
          switch (state.type) {
            case 'enum':
              stateIndex = state.values.indexOf(replacement)
              break
            case 'bool':
              stateIndex = replacement ? 0 : 1
              break
            default:
              stateIndex = parseInt(replacement, 10)
          }
        }
        encodedData += stride * stateIndex
        stride *= state.num_values
      }
      return encodedData
    }

    // Register default handlers for item -> block conversion
    for (const name of Object.keys(mcData.itemsByName)) {
      const block = mcData.blocksByName[name]
      if (block) {
        if (block.states && block.states.length > 0) {
          serv.onItemPlace(name, ({ properties }) => {
            const data = block.defaultState! - block.minStateId!
            return { id: block.id, data: serv.setBlockDataProperties(data, block.states, properties) }
          })
        } else {
          serv.onItemPlace(name, () => {
            return { id: block.id, data: 0 }
          })
        }
      }
    }
  }

  const blockInteractHandler = new Map()
  serv.interactWithBlock = async (data) => {
    const handler = blockInteractHandler.get(data.block.type)
    return handler ? handler(data) : false
  }

  /**
   * The handler is called when a player interact with a block
   * of the given type. Arguments are the block and the player
   * It should return true if the block placement should be
   * cancelled.
   */
  serv.onBlockInteraction = (name, handler) => {
    const block = mcData.blocksByName[name]
    if (blockInteractHandler.has(block.id)) {
      serv.warn(`onBlockInteraction handler was registered twice for ${name}`)
    }
    blockInteractHandler.set(block.id, handler)
  }

  const { blocksArray: blocks } = serv.mcData
  // todo use map for speed
  // doors/gates opening/closing
  const blocksWithOpenState = blocks.filter(b => ['_door', '_gate', '_trapdoor'].some(predicate => b.name.endsWith(predicate)) && !/^iron_/.test(b.name)).map((b) => b.name)
  for (const block of blocksWithOpenState) {
    serv.onBlockInteraction(block, ({ block, player }) => {
      const thisBlock = block
      const toggleDoorState = async (pos) => {
        const block = await player.world.getBlock(pos)
        if (block?.type !== thisBlock.type) return
        const props = {
          ...block.getProperties(),
        }
        props.open = !props.open
        const newBlock = serv.PrismarineBlock.fromProperties(block.type, props as any, block.biome.id)
        player.setBlock(block.position, newBlock.stateId)
      }
      toggleDoorState(block.position)
      if (block.getProperties().half) {
        toggleDoorState(block.position.offset(0, block.getProperties().half === 'upper' ? -1 : 1, 0))
      }
      return true
    })
  }
}

export const player = function (player: Player, serv: Server, { version }: Options) {
  /** the last click on a block, and if the block took it */
  let blockClick: { time: number, taken: Promise<boolean> } | undefined

  let lastPlace = 0
  player._client.on('block_place', async ({ direction, location, cursorY, hand = 0 }: {
    hand: number
    location: { x: number, y: number, z: number }
    direction: number
    cursorX: number
    cursorY: number
    cursorZ: number
    insideBlock: boolean
    worldBorderHit: boolean
    sequence: number
  }) => {
    if (hand !== 0) return // todo-low implement offhand
    if (Date.now() - lastPlace < 15) return
    lastPlace = Date.now()
    let clickTaken!: (taken: boolean) => void
    blockClick = { time: lastPlace, taken: new Promise(resolve => { clickTaken = resolve }) }
    // a chunk that fails to load must not leave the next item use waiting
    const interact = async (block: any) => {
      let taken = false
      try { taken = !player.crouching && await serv.interactWithBlock({ block, player }) } finally { clickTaken(taken) }
      return taken
    }

    const referencePosition = new Vec3(location.x, location.y, location.z)
    const block = await player.world.getBlock(referencePosition).catch((err) => { clickTaken(false); throw err })
    block.position = referencePosition
    //@ts-ignore TODO
    block.direction = direction
    const directionVector = block.boundingBox === 'empty' ? new Vec3(0, 0, 0) : directionToVector[direction]
    const placedPosition = referencePosition.plus(directionVector)
    if (await interact(block)) {
      // cancel optimistic placement
      void player.world.getBlock(placedPosition).then((block) => {
        // todo need to fix entity data?
        player._client.write('block_change', {
          location: placedPosition,
          type: serv.supportFeature('theFlattening') ? block.stateId : block.type,
          metadata: block.metadata
        })
      })
      return
    }
    if (player.gameMode >= 2) return

    const heldItem = player.inventory.slots[36 + player.heldItemSlot]
    if (!heldItem || direction === -1 || heldItem.type === -1) return

    if (placedPosition.equals(player.position.floored())) return
    const dx = player.position.x - (placedPosition.x + 0.5)
    const dz = player.position.z - (placedPosition.z + 0.5)
    const angle = Math.atan2(dx, -dz) * 180 / Math.PI + 180 // Convert to [0,360[

    if (serv.supportFeature('blockPlaceHasIntCursor')) cursorY /= 16

    let half = cursorY > 0.5 ? 'top' : 'bottom'
    if (direction === 0) half = 'top'
    else if (direction === 1) half = 'bottom'

    const placed = await serv.blockFromItem({ item: heldItem, player, world: player.world, direction, angle, half, directionVector, referencePosition, placedPosition })
    if (!placed) {
      // the client shows it already
      if (heldItem.name in serv.mcData.blocksByName || heldItem.name === 'redstone') player.sendBlock(placedPosition, (await player.world.getBlock(placedPosition)).stateId!)
      return
    }
    const { block: newBlock, stateId } = placed

    if (serv.isBlockAllowed && !serv.isBlockAllowed(placedPosition, newBlock.id, { player, type: 'placeBlock' })) {
      return
    }

    player.emit('blockPlaced', newBlock)

    const sound = 'dig.' + soundGroupOf(newBlock)
    serv.playSound(sound, player.world, placedPosition.offset(0.5, 0.5, 0.5), {
      pitch: 0.8
    })

    // the block can take something out of its item, also from the last one
    const item = withCount(heldItem, 1)!
    if (wearOf(heldItem.name, 'use')) {
      player.wearHeldItem('use')
    } else if (player.gameMode === 0) {
      heldItem.count--
      if (heldItem.count === 0) {
        player.inventory.updateSlot(36 + player.heldItemSlot, null!)
      } else {
        player.inventory.updateSlot(36 + player.heldItemSlot, heldItem)
      }
    }

    player.setBlock(placedPosition, stateId, { player, item })
  })

  let lastItemUse = 0
  player._client.on('use_item', async ({ hand = 0, rotation }: {
    hand: number
    sequence: number
    rotation: any
  }) => {
    if (Date.now() - lastItemUse < 15) return
    lastItemUse = Date.now()
    // the click carries the look direction (1.21.2+): it can arrive before the look packet of the same tick, buckets / pearls aim with it
    if (typeof rotation?.x === 'number' && typeof rotation?.y === 'number') {
      const toByte = (f: number) => { let b = Math.floor((f % 360) * 256 / 360); if (b < -128) b += 256; else if (b > 127) b -= 256; return b }
      player.yaw = toByte(rotation.x)
      player.pitch = toByte(rotation.y)
    }
    // clients can send this right after a click on a block. A chest that was opened with a water bucket in the hand must not get wet
    if (blockClick && lastItemUse - blockClick.time < 100 && await blockClick.taken) return

    const heldItem = player.inventory.slots[hand === 0 ? 36 + player.heldItemSlot : 45]
    if (!heldItem || heldItem.type === -1) return

    const handler = serv.itemUseHandlers.get(heldItem.type)
    if (handler) {
      handler({ item: heldItem, slot: hand === 0 ? player.heldItemSlot : 45, player })
    }
  })
}

const directionToVector = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(1, 0, 0)]
const directionToAxis = ['y', 'y', 'z', 'z', 'x', 'x']
const directionToFacing = ['south', 'west', 'north', 'east',]

type MaybePromise<T> = T | Promise<T>

declare global {
  interface Server {
    /** @internal */
    setBlockDataProperties: (baseData: any, states: any, properties: any) => number
    /** @internal */
    'placeItem': (data: any) => any
    /** @internal the block an item becomes at a place, nothing when it is none or not allowed */
    'blockFromItem': (data: { item: Item, player: Player, world: CustomWorld, placedPosition: Vec3, direction: number, angle: number, half?: string, directionVector?: Vec3, referencePosition?: Vec3 }) => Promise<{ block: IndexedBlock, stateId: number } | undefined>
    /** Register a handler that will be called when an item of type `name` is called to place a block.
     *
     * The argument given to the handler is an object containing the held item that triggered the event, the direction (face) on which the player clicked, the angle of the player around the placed block. It should return an object containing the id and data of the block to place.
     */
    'onItemPlace': (name: string, handler: (data: { item: Item, direction: number, angle: number, player: Player, referencePosition: Vec3, placedPosition: Vec3, directionVector: Vec3, properties: any }) => MaybePromise<{ id: number, data: number } | void>, warn?: boolean) => void
    'onItemUse': (name: string, handler: (data: { item: Item, slot: number, player: Player }) => void) => void
    itemUseHandlers: Map<number, (data: { item: Item, slot: number, player: Player }) => void>
    /** @internal */
    'interactWithBlock': (data: any) => Promise<boolean>
    /** Register a handler that will be called when a player interact with a block of type `name`.
     *
     * The argument given to the handler is an object containing the clicked block and the player. It should return true if the block interaction occurred and the block placement should be cancelled.
     */
    'onBlockInteraction': (name: string, handler: (data: { block: Block, player: Player }) => boolean | Promise<boolean>) => void
  }
}
