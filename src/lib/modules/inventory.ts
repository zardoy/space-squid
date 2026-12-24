import { sameComponents } from '../itemComponents'
import { Vec3 } from 'vec3'
import PrismarineItem, { type Item } from 'prismarine-item'
import PrismarineWindows, { type Window } from 'prismarine-windows'

export const player = function (player: Player, serv: Server, { version }: Options) {
  const windows = PrismarineWindows(version)
  const Item = serv.PrismarineItem

  player.heldItemSlot = 0
  // player.heldItem = new Item(256, 1)
  player.inventory = windows.createWindow(1, 'minecraft:inventory', 'inv', 36)

  player.openCustomWindow = (options: OpenCustomWindowOptions) => {
    const windowInfo = windows.windows[options.inventoryType]
    // before 1.14 `minecraft:chest` / `minecraft:container` have no fixed size: the caller gives the slot count
    if (windowInfo === undefined || (!windowInfo && options.slotCount === undefined)) {
      throw new Error(`Invalid inventory type: ${options.inventoryType}`)
    }
    const craftSlot = windowInfo?.craft

    const window = windows.createWindow(1, windowInfo ? windowInfo.type : options.inventoryType, options.title as string, options.slotCount) as CustomWindow
    // todo fix in prismarine-windows
    window.type = windowInfo ? windowInfo.type : options.inventoryType
    for (let i = 0; i < window.inventoryStart; i++) {
      window.slots[i] = options.windowSlots[i] ?? null
    }
    if (craftSlot !== undefined && craftSlot !== -1 && options.resultSlot) {
      window.slots[craftSlot] = options.resultSlot
    }
    for (let i = window.inventoryStart; i < window.inventoryEnd; i++) {
      if (!options.noPlayerInventory) {
        window.slots[i] = player.inventory.slots[i - window.inventoryStart + player.inventory.inventoryStart]
      } else {
        window.slots[i] = options.windowSlots[i] ?? null
      }
    }

    if (player.windowId === undefined) { player.windowId = 1 } else { player.windowId = player.windowId + 1 }
    player.writePacket('open_window', {
      windowId: player.windowId,
      inventoryType: window.type as any,
      windowTitle: serv._createChatComponent(options.title).toNetworkFormat(),
      entityId: player.id,
      slotCount: options.slotCount ?? window.slots.length,
      useProvidedTitle: true,
    })

    const sendItems = () => {
      // Sending container content
      player.writePacket('window_items', {
        windowId: player.windowId,
        stateId: 1,
        items: window.slots.map(item => Item.toNotch(item)),
        carriedItem: Item.toNotch(null!)
      })
    }
    sendItems()

    const updateSlotBackInInventory = (slot: number, item: Item | null) => {
      if (slot < window.inventoryStart || slot > window.inventoryEnd || player.lockInventory || options.noPlayerInventory) return
      player.inventory.updateSlot(slot - window.inventoryStart + player.inventory.inventoryStart, item!)
    }

    let closed = false
    const onWindowClosed = () => {
      if (closed) return
      closed = true
      player.writePacket('window_items', {
        windowId: 0,
        stateId: 1,
        items: player.inventory.slots.map(item => Item.toNotch(item)),
        carriedItem: Item.toNotch(null!)
      })
      options.onClose?.(window)
    }

    const listener = ({ windowId }: { windowId: number } | { windowId: any }): void => {
      if (windowId !== player.windowId) return
      onWindowClosed()
      unlisten()
    }
    const unlisten = player.onPacket('close_window', listener)

    //@ts-ignore
    window.on('updateSlot', (oldSlot: number, oldItem: Item | null, newItem: Item | null) => {
      updateSlotBackInInventory(oldSlot, oldItem)

      options.onSlotClick?.(oldSlot, oldItem, newItem, closeWindow)
    })

    const closeWindow = () => {
      player.writePacket('close_window', {
        windowId: player.windowId,
      })
      onWindowClosed()
    }
    window.close = closeWindow
    player.customWindow = window as any
    return window
  }

  serv.tabComplete.add('inventoryType', () => {
    return Object.keys(windows.windows)
  })

  serv.commands.add({
    base: 'testwindow',
    info: 'testwindow',
    usage: '/testwindow <inventoryType>',
    parse (string, ctx) {
      return string.split(' ')
    },
    tab: [
      'inventoryType'
    ],
    action: (data, ctx) => {
      const [inventoryType] = data
      if (!inventoryType) {
        return 'Usage: /testwindow <inventoryType>'
      }
      player.openCustomWindow({
        inventoryType: inventoryType as any,
        title: 'Test Window',
        windowSlots: new Array(52).fill(null).map((_, i) => new serv.PrismarineItem(1, 1, 0)),
        resultSlot: new serv.PrismarineItem(serv.mcData.itemsByName.redstone_block.id, 1, 0),
        onSlotClick: (slot, oldItem, newItem, closeWindow) => {
        }
      })
    }
  })

  player._client.on('held_item_slot', async ({ slotId } = {}) => {
    const { cancelled } = await player.behavior('changeHeldItemSlot', { slot: slotId, item: player.inventory.slots[36 + slotId] })
    if (cancelled) {
      player.writePacket('held_item_slot', { slot: player.heldItemSlot })
      return
    }
    player.heldItemSlot = slotId
    player.setEquipment(0, player.inventory.slots[36 + player.heldItemSlot])

    if (serv.supportFeature('allEntityEquipmentInOne')) {
      player._writeOthersNearby('entity_equipment', {
        entityId: player.id,
        equipments: [{
          slot: 0,
          item: Item.toNotch(player.heldItem)
        }]
      })
    } else {
      player._writeOthersNearby('entity_equipment', {
        entityId: player.id,
        slot: 0,
        item: Item.toNotch(player.heldItem)
      })
    }
  })

  // Dynamic window ID feature (closing window)
  player._client.on('close_window', function (clickInfo) {
    // When window is closed we remove data about it from player
    player.windowType = ''
    player.windowPos = undefined
    player.customWindow = undefined
  })

  player._client.on('window_click', function (clickInfo) {
    // Do other stuff the inventory doesn't do, eg spawn the dropped item.
    // I've left in stuff that inventory handles, because the cancelling hooks
    // might go here (?)
    switch (clickInfo.mode) {
      case 0: {
        if (clickInfo.mouseButton === 0) {
          // Left mouse click
          // Inventory deals with this
        } else {
          // Right mouse click
          // Inventory deals with this
        }
        break
      }

      case 1: {
        if (clickInfo.mouseButton === 0) {
          // Shift + Left click
          // Inventory deals with this
          return
        } else {
          // Shift + right click
          // Inventory deals with this
          return
        }
      }

      case 2: {
        // button 0 -> 8, indication hotbar switching items
        // (Nothing to do with held_item_slot)
        // DANGER! crashes because windows.js hasn't implemented it yet.
        return
      }

      case 3: {
        // Middle click
        // DANGER! crashes because windows.js hasn't implemented it yet.
        return
      }

      case 4: {
        if (player.lockInventory || player.customWindow || player.inventory.selectedItem) return
        const { slot, mouseButton } = clickInfo
        const item = player.inventory.slots[slot]
        if (!item || slot < player.inventory.inventoryStart || slot >= player.inventory.inventoryEnd || ![0, 1].includes(mouseButton)) return
        serv.spawnObject(serv.mcData.entitiesByName[serv.mcData.version['<']('1.11') ? 'Item' : 'item'].id, player.world, player.position.clone(), {
          item, itemId: item.type, itemDamage: item.metadata, itemCount: mouseButton === 0 ? 1 : item.count,
          pickupTime: 500, deathTime: 300000
        })
        break
      }

      // Inventory does not support dragging yet, so not implementing yet.
      case 5: {
        if (clickInfo.slot === -999) {
          switch (clickInfo.mouseButton) {
            case 0: {
              // Start left mouse drag
              return
            }

            case 4: {
              // Start right mouse drag
              return
            }

            case 2: {
              // End left mouse drag
              return
            }

            case 6: {
              // End right mouse drag
              return
            }
          }
        } else {
          switch (clickInfo.mouseButton) {
            case 1: {
              // Add slot for left mouse drag
              return
            }

            case 5: {
              // Add slot for right mouse drag
              return
            }
          }
        }
        break
      }

      // Inventory does not support double click yet, so not implementing yet.
      case 6: {
        // Double click
        return
      }
    }

    if (!player.customWindow && player.lockInventory) {
      player._client.write('window_items', {
        windowId: 0,
        stateId: 1,
        items: player.inventory.slots.map(item => Item.toNotch(item)),
        carriedItem: Item.toNotch(null!)
      })
      return
    }

    const window = (player.customWindow || player.inventory)
    const formAcceptClickData = (index) => {
      return {
        ...clickInfo,
        "windowId": window.id,
        "slot": index,
        "item": window.slots[index],
      }
    }

    // Let the inventory know of the click.
    // It's important to let it know of the click later, because it destroys
    // information we need about the inventory.
    try {
      window.acceptClick(formAcceptClickData(clickInfo.slot), player.gameMode)
    } catch (err) {
      serv.emit('error', err)
    }
  })

  player._client.on('set_creative_slot', ({ slot, item } = {}) => {
    if (player.gameMode !== 1) return

    const window = player.customWindow || player.inventory
    if (item.blockId === -1) {
      window.updateSlot(slot, null!)
      return
    }

    const newItem = Item.fromNotch(item)
    if (newItem) {
      if (serv.blacklistedBlocks && serv.blacklistedBlocks.has(newItem.name)) {
        return
      }
    }
    window.updateSlot(slot, newItem!)
  })

  //@ts-ignore
  player.inventory.on('updateSlot', function (slot, oldItem, newItem) {
    if (player.customWindow) return
    const equipments = {
      5: 4,
      6: 3,
      7: 2,
      8: 1
    }
    equipments[player.heldItemSlot] = 0
    if (equipments[slot] !== undefined) {
      player.setEquipment(equipments[slot], newItem)
      if (serv.supportFeature('allEntityEquipmentInOne')) {
        player._writeOthersNearby('entity_equipment', {
          entityId: player.id,
          equipments: [{
            slot: equipments[slot],
            item: Item.toNotch(newItem)
          }]
        })
      } else {
        player._writeOthersNearby('entity_equipment', {
          entityId: player.id,
          slot: equipments[slot],
          item: Item.toNotch(newItem)
        })
      }
    }

    player._client.write('set_slot', {
      windowId: 0,
      slot,
      item: Item.toNotch(newItem)
    })
  })

  player.collect = (collectEntity) => {
    const stack = collectEntity.droppedItem ?? new Item(collectEntity.itemId, collectEntity.itemCount ?? 1, collectEntity.itemDamage)
    const inv = player.inventory
    let remaining = stack.count
    const changes: [number, Item][] = []
    for (const merge of [true, false]) {
      for (let slot = inv.inventoryStart; remaining && slot < inv.inventoryEnd; slot++) {
        const current = inv.slots[slot]
        if (!!current !== merge) continue
        if (current && (!Item.equal(current, stack, false) ||
            !sameComponents(current, stack))) continue
        const count = current?.count ?? 0
        const add = Math.min(stack.stackSize - count, remaining)
        if (add <= 0) continue
        const next = Item.fromNotch(Item.toNotch(stack))!
        next.count = count + add
        changes.push([slot, next])
        remaining -= add
      }
    }
    if (remaining) return
    collectEntity._writeOthersNearby('collect', {
      collectedEntityId: collectEntity.id, collectorEntityId: player.id, pickupItemCount: stack.count
    })
    collectEntity.destroy()
    for (const [slot, item] of changes) inv.updateSlot(slot, item)
    player.playSoundAtSelf('random.pop')
  }
}

export type CustomWindow = Window & {
  close: () => void
}

const allWindowTypes = [
  'minecraft:inventory',
  'minecraft:generic_9x1',
  'minecraft:generic_9x2',
  'minecraft:generic_9x3',
  'minecraft:generic_9x4',
  'minecraft:generic_9x5',
  'minecraft:generic_9x6',
  'minecraft:generic_3x3',
  'minecraft:crafter_3x3',
  'minecraft:anvil',
  'minecraft:beacon',
  'minecraft:blast_furnace',
  'minecraft:brewing_stand',
  'minecraft:crafting',
  'minecraft:enchantment',
  'minecraft:furnace',
  'minecraft:grindstone',
  'minecraft:hopper',
  'minecraft:lectern',
  'minecraft:loom',
  'minecraft:merchant',
  'minecraft:shulker_box',
  'minecraft:smithing',
  'minecraft:smoker',
  'minecraft:cartography',
  'minecraft:stonecutter',

  'minecraft:chest',
  'minecraft:crafting_table',
  'minecraft:dispenser',
  'minecraft:enchanting_table',
  'minecraft:container',
  'minecraft:villager',
  'minecraft:dropper',
  'EntityHorse',
]

// todo use from prismarine-windows
type Post1_14Windows =
  | 'minecraft:inventory'
  | 'minecraft:generic_9x1'
  | 'minecraft:generic_9x2'
  | 'minecraft:generic_9x3'
  | 'minecraft:generic_9x4'
  | 'minecraft:generic_9x5'
  | 'minecraft:generic_9x6'
  | 'minecraft:generic_3x3'
  | 'minecraft:crafter_3x3'
  | 'minecraft:anvil'
  | 'minecraft:beacon'
  | 'minecraft:blast_furnace'
  | 'minecraft:brewing_stand'
  | 'minecraft:crafting'
  | 'minecraft:enchantment'
  | 'minecraft:furnace'
  | 'minecraft:grindstone'
  | 'minecraft:hopper'
  | 'minecraft:lectern'
  | 'minecraft:loom'
  | 'minecraft:merchant'
  | 'minecraft:shulker_box'
  | 'minecraft:smithing'
  | 'minecraft:smoker'
  | 'minecraft:cartography'
  | 'minecraft:stonecutter'

type Pre1_14Windows =
  | 'minecraft:inventory'
  | 'minecraft:chest'
  | 'minecraft:crafting_table'
  | 'minecraft:furnace'
  | 'minecraft:dispenser'
  | 'minecraft:enchanting_table'
  | 'minecraft:brewing_stand'
  | 'minecraft:container'
  | 'minecraft:villager'
  | 'minecraft:beacon'
  | 'minecraft:anvil'
  | 'minecraft:hopper'
  | 'minecraft:dropper'
  | 'minecraft:shulker_box'
  | 'EntityHorse'

interface OpenCustomWindowOptions {
  // crafter_3x3
  inventoryType: Post1_14Windows | Pre1_14Windows
  title: string | object
  /** size of the container part for window types without a fixed size (`minecraft:chest` before 1.14) */
  slotCount?: number
  // slots: Record<number, Item>
  windowSlots: Record<number, Item>
  resultSlot?: Item
  noPlayerInventory?: boolean

  onClose?: (window: Window) => void
  onSlotClick?: (slot: number, oldItem: Item | null, newItem: Item | null, closeWindow: () => void) => void
}

declare global {
  interface Entity {
    // from prismarine-entity
    setEquipment: (slot: number, item: any) => void
  }

  interface Player {
    lockInventory?: boolean
    /** id of the window the player has open (counts up with every window) */
    windowId: number

    /** @internal */
    windowType: string
    /** @internal */
    windowPos: any
    heldItemSlot: number
    heldItem: Item
    inventory: Window
    customWindow: CustomWindow | undefined
    "collect": (collectEntity: Entity & { itemId: number, damage: number }) => void

    openCustomWindow: (options: OpenCustomWindowOptions) => CustomWindow
  }

  interface PlayerBehaviorInputMap {
    'changeHeldItemSlot': {
      _input: {
        slot: number
        item: Item
      }
    }
  }
}
