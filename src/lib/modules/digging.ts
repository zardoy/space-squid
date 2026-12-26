import { Vec3 } from 'vec3'
import { Block } from 'prismarine-block'
import { CustomWorld } from './world'

export const player = function (player: Player, serv: Server, { version }: Options) {
  const mcData = serv.mcData
  function cancelDig ({ position, block }) {
    player.sendBlock(position, block.stateId)
  }

  player._client.on('block_dig', ({ location, status, face, sequence }) => {
    if (status === 3 || status === 4) {
      const heldItem = player.inventory.slots[36 + player.heldItemSlot]
      if (player.lockInventory || !heldItem || heldItem.type === -1) return

      const count = (status === 4) ? 1 : heldItem.count

      // TODO: correct position & velocity + physic simulation
      player.behavior('item_drop', {
        blockDropPosition: player.position,
        blockDropWorld: player.world,
        blockDropVelocity: new Vec3(0, 0, 0),
        blockDropId: heldItem.type,
        blockDropDamage: heldItem.metadata,
        blockDropCount: count,
        blockDropPickup: 500,
        blockDropDeath: 60 * 5 * 1000
      }, async (data) => {
        const currentItem = player.inventory.slots[36 + player.heldItemSlot]
        if (currentItem === heldItem && currentItem.count >= count) {
          dropBlock(data, heldItem)
          currentItem.count -= count
          player.inventory.updateSlot(36 + player.heldItemSlot, currentItem.count ? currentItem : null!)
        }
      })
    } else if (status === 5) {
      // TODO: Shoot arrow / finish eating
    } else if (status === 6) {
      const currentSlot = player.inventory.slots[36 + player.heldItemSlot]
      const offhand = player.inventory.slots[45]

      player.inventory.updateSlot(36 + player.heldItemSlot, offhand!)
      player.inventory.updateSlot(45, currentSlot!)
    } else {
      let pos = new Vec3(location.x, location.y, location.z)

      let directionVector = directionToVector[face]
      if (!directionVector) {
        console.warn(`Unknown face ${face} of ${directionToVector.length} for player ${player.username}`)
        directionVector = new Vec3(0, 0, 0)
      }
      const facedPos = pos.plus(directionVector)

      const columnFaced = player.world.getLoadedColumnAt(facedPos)
      const columnBlock = player.world.getLoadedColumnAt(pos)
      if (!columnFaced || !columnBlock) {
        console.warn(`[Digging] Column not loaded for player ${player.username} at ${pos}`)
        return
      }
      const facedBlock = columnFaced.getBlock(new Vec3(facedPos.x & 15, facedPos.y, facedPos.z & 15))
      let block
      if (facedBlock.name === 'fire') {
        block = facedBlock
        pos = facedPos
      } else {
        block = columnBlock.getBlock(new Vec3(pos.x & 15, pos.y, pos.z & 15))
      }

      currentlyDugBlock = block
      if (currentlyDugBlock.type === 0) return
      if (status === 0) {
        if (player.gameMode === 1) {
          void creativeDigging(pos, block, directionVector)
        } else {
          startDigging(pos, sequence)
        }
      } else if (status === 1 || player.gameMode >= 2) {
        cancelDigging(pos, sequence)
      } else if (status === 2) {
        completeDigging(pos, directionVector, sequence)
      }
    }
  })

  function diggingTime () {
    // assume holding nothing and usual conditions
    const customBreakTime = player.customGetBreakTime(currentlyDugBlock)
    if (customBreakTime !== undefined) return customBreakTime * 1000
    return currentlyDugBlock.digTime(player.inventory.slots[36 + player.heldItemSlot]?.type ?? null, false, false, false)
  }

  let currentlyDugBlock: Block
  let startDiggingTime: number
  let animationInterval: NodeJS.Timeout
  let expectedDiggingTime: number
  let lastDestroyState: number
  let currentAnimationId: number
  function startDigging (location: Vec3, sequenceId?: number) {
    serv.entityMaxId++
    currentAnimationId = serv.entityMaxId
    expectedDiggingTime = diggingTime()
    lastDestroyState = 0
    startDiggingTime = Date.now()
    updateAnimation()
    animationInterval = player.setInterval(updateAnimation, 100)
    function updateAnimation () {
      const currentDiggingTime = Date.now() - startDiggingTime
      let newDestroyState = Math.floor(9 * currentDiggingTime / expectedDiggingTime)
      newDestroyState = newDestroyState > 9 ? 9 : newDestroyState
      if (newDestroyState !== lastDestroyState) {
        player.behavior('breakAnimation', {
          lastState: lastDestroyState,
          state: newDestroyState,
          start: startDigging,
          timePassed: currentDiggingTime,
          position: location
        }, ({ state }) => {
          lastDestroyState = state
          player._writeOthersNearby('block_break_animation', {
            entityId: currentAnimationId,
            location,
            destroyStage: state
          })
        })
      }
    }
    if (serv.supportFeature('acknowledgePlayerDigging')) {
      player._client.write('acknowledge_player_digging', {
        sequenceId, // 1.19
        location,
        block: currentlyDugBlock.stateId,
        status: 0,
        successful: true
      })
    }
  }

  function cancelDigging (location: Vec3, sequenceId?: number) {
    clearInterval(animationInterval)
    player._writeOthersNearby('block_break_animation', {
      entityId: currentAnimationId,
      location,
      destroyStage: -1
    })
    if (serv.supportFeature('acknowledgePlayerDigging')) {
      player._client.write('acknowledge_player_digging', {
        sequenceId, // 1.19
        location,
        block: currentlyDugBlock.stateId,
        status: 1,
        successful: true
      })
    }
  }

  /** Survival: the block goes, the tool wears, the drops fall. `done` is called when nobody has cancelled it. */
  async function breakBlock (location: Vec3, block: Block, directionVector: Vec3, done?: () => void) {
    const drops = [] as any[]
    const dropBase = {
      blockDropPosition: location.offset(0.5, 0.5, 0.5),
      blockDropWorld: player.world,
      // since 1.13 the metadata is the block state, items do not have it
      blockDropDamage: serv.supportFeature('theFlattening') ? 0 : block.metadata,
      blockDropPickup: 500,
      blockDropDeath: 60 * 5 * 1000
    }
    if (typeof mcData.blockLoot === 'undefined') {
      drops.push({
        ...dropBase,
        blockDropVelocity,
        blockDropId: serv.supportFeature('theFlattening') ? block.drops?.[0] : block.type
      })
    } else {
      const heldItem = player.inventory.slots[36 + player.heldItemSlot]
      let enchants: { name: string; lvl: number }[] | undefined
      try {
        enchants = heldItem?.enchants
      } catch (e) {
      }
      const silkTouch = enchants?.map(enchant => enchant.name).includes('silk_touch')
      const blockDrops = (mcData.blockLoot?.[block.name]?.drops ?? []).filter(drop => !(drop[`${silkTouch ? 'noS' : 's'}ilkTouch`] ?? false))
      // the listed chances only count the entries of a table: leaves would give everything every time
      const leaves = /_leaves$/.test(block.name)
      const flint = Math.random() < 0.1
      const keep = (item: string) => {
        if (block.name === 'gravel' && !silkTouch) return (item === 'flint') === flint
        if (!leaves) return true
        if (silkTouch || heldItem?.name === 'shears') return /_leaves$/.test(item)
        if (/_leaves$/.test(item)) return false
        return Math.random() < (item === 'stick' ? 0.02 : item === 'apple' ? 0.005 : item === 'jungle_sapling' ? 0.025 : 0.05)
      }
      for (const drop of blockDrops) {
        if (!keep(drop.item)) continue
        drops.push({
          ...dropBase,
          blockDropVelocity,
          blockDropId: mcData.itemsByName[drop.item].id,
          blockDropCount: drop.item === block.name ? 1 : dropCount(block.name)
        })
      }
    }
    const { cancelled } = await player.behavior('dug', {
      position: location,
      block,
      dropBlock: true,
      drops,
      directionVector
    }, async (data) => {
      player.changeBlock(data.position, 0, 0)
      // not for blocks that break instantly
      if ((block.hardness ?? 1) > 0) player.wearHeldItem('mine')
      const aboveBlock = await player.world.getBlock(data.position.offset(0, 1, 0))
      if (aboveBlock.material === 'plant') {
        await player.setBlock(data.position.offset(0, 1, 0), 0)
      }
      if (data.dropBlock) {
        drops.forEach(drop => dropBlock(drop))
      }
      done?.()
    }, cancelDig)
    return !cancelled
  }

  player.digBlock = async (position, directionVector = new Vec3(0, 0, 0)) => {
    const block = player.world.getLoadedColumnAt(position)?.getBlock(new Vec3(position.x & 15, position.y, position.z & 15))
    if (!block || block.type === 0 || player.gameMode >= 2) return false
    if (serv.isBlockAllowed && !serv.isBlockAllowed(position, 0, { player, type: 'updateWorld' })) return false
    return player.gameMode === 1 ? creativeDigging(position, block, directionVector) : breakBlock(position, block, directionVector)
  }

  const blockDropVelocity = new Vec3(Math.random() * 4 - 2, Math.random() * 2 + 2, Math.random() * 4 - 2)
  async function completeDigging (location: Vec3, directionVector: Vec3, sequenceId?: number) {
    clearInterval(animationInterval)
    const diggingTime = Date.now() - startDiggingTime
    let stop = false
    // const MAX_DIG_DISTANCE = 7
    const MAX_DIG_DISTANCE = 8
    const digTimeDiff = expectedDiggingTime - diggingTime
    const DIG_TIME_ALLOWED_THRESHOLD = 50
    const tooFast = digTimeDiff > DIG_TIME_ALLOWED_THRESHOLD
    const tooFar = player.position.distanceTo(location) > MAX_DIG_DISTANCE
    if (tooFar) {
      stop = true
      await player.behavior('suspiciousDigStopped', {
        tooFast,
        digTimeDiff,
        tooFar,
        location,
        digTimeAllowedThreshold: DIG_TIME_ALLOWED_THRESHOLD,
        actualDiggingTime: diggingTime,
        expectedDiggingTime,
        stop
      }, (data) => {
        stop = data.stop
      }, () => {
        stop = false
      })
    }
    if (!stop) {
      void breakBlock(location, currentlyDugBlock, directionVector, () => {
        if (!serv.supportFeature('acknowledgePlayerDigging')) return
        player._client.write('acknowledge_player_digging', {
          sequenceId, // 1.19
          location,
          block: 0,
          status: 2,
          successful: true
        })
      })
    } else {
      player._client.write('block_change', {
        location,
        type: currentlyDugBlock.stateId
      })
      if (serv.supportFeature('acknowledgePlayerDigging')) {
        player.writePacket('acknowledge_player_digging', {
          sequenceId, // 1.19
          location,
          block: currentlyDugBlock.stateId,
          status: 2,
          successful: false
        })
      }
    }
  }

  function dropBlock ({ blockDropPosition, blockDropWorld, blockDropVelocity, blockDropId, blockDropDamage, blockDropCount, blockDropPickup, blockDropDeath }, item?: import('prismarine-item').Item) {
    serv.spawnObject(mcData.entitiesByName[mcData.version['<']('1.11') ? 'Item' : 'item'].id, blockDropWorld, blockDropPosition, {
      velocity: blockDropVelocity,
      item,
      itemId: blockDropId,
      itemDamage: blockDropDamage,
      itemCount: blockDropCount,
      pickupTime: blockDropPickup,
      deathTime: blockDropDeath
    })
  }

  async function creativeDigging (location: Vec3, block: Block, directionVector: Vec3) {
    const { cancelled } = await player.behavior('dug', {
      position: location,
      block,
      directionVector,
      drops: [],
      dropBlock: false,
      blockDropCount: 0,
      blockDropPosition: location.offset(0.5, 0.5, 0.5),
      blockDropWorld: player.world,
      blockDropVelocity: blockDropVelocity,
      blockDropId: block.type,
      blockDropDamage: block.metadata,
      blockDropPickup: 500,
      blockDropDeath: 60 * 5 * 1000
    }, async (data) => {
      player.changeBlock(data.position, 0, 0)
      const aboveBlock = await player.world.getBlock(data.position.offset(0, 1, 0))
      if (aboveBlock.material === 'plant') {
        await player.setBlock(data.position.offset(0, 1, 0), 0)
      }
      if (data.dropBlock) dropBlock(data)
    }, cancelDig)
    return !cancelled
  }
}

/** How many items a block gives without silk touch, from the vanilla loot tables. Those of minecraft-data are wrong for everything random, and for slabs they are those of the double one. */
const DROP_COUNTS: Record<string, [least: number, most: number]> = {
  clay: [4, 4], snow_block: [4, 4], bookshelf: [3, 3], ender_chest: [8, 8], campfire: [2, 2], redstone_ore: [4, 5], lapis_ore: [4, 9], copper_ore: [2, 5], nether_gold_ore: [2, 6],
  glowstone: [2, 4], sea_lantern: [2, 3], melon: [3, 7]
}
function dropCount (block: string) {
  const [least, most] = DROP_COUNTS[block.replace(/^(deepslate|lit)_/, '')] ?? [1, 1]
  return least + Math.floor(Math.random() * (most - least + 1))
}

const directionToVector = [new Vec3(0, -1, 0), new Vec3(0, 1, 0), new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(-1, 0, 0), new Vec3(1, 0, 0)]
declare global {
  interface Player {
    debugDigChunkUpdate?: boolean
    /**
     * Breaks one more block for the player, as if they had dug it with the item in the hand, but at once: plugins can cancel it (`dug_cancel`), the tool wears, the drops fall. For tools that break several blocks:
     * call it in `dug_done`, and mind that it emits `dug_done` too. `directionVector` points out of the side that was hit. False: nothing was broken.
     */
    digBlock: (position: Vec3, directionVector?: Vec3) => Promise<boolean>
  }

  interface PlayerBehaviorInputMap {
    'item_drop': {
      _input: {
        blockDropPosition: Vec3
        blockDropWorld: CustomWorld
        blockDropVelocity: Vec3
        blockDropId: number
        blockDropDamage: number
        blockDropCount: number
        blockDropPickup: number
        blockDropDeath: number
      }
    }

    'breakAnimation': {
      _input: {
        lastState: number
        state: number
        start: () => void
        timePassed: number
        position: Vec3
      }
    }
    'dug': {
      _input: {
        position: Vec3
        block: Block
        dropBlock: boolean
        drops: any[]
        directionVector: Vec3
      }
    }

    'suspiciousDigStopped': {
      _input: {
        stop: boolean
        expectedDiggingTime: number
        actualDiggingTime: number
        tooFast: boolean
        tooFar: boolean
        location: Vec3
        digTimeDiff: number
        digTimeAllowedThreshold: number
      }
    }
  }
}
