import { Vec3 } from 'vec3'
import { type Item } from 'prismarine-item'
import PrismarineWindows, { type Window } from 'prismarine-windows'
import { clickWindow, hotbarFirst, insertItem, returnItems, sameItem, updateCraftingResult, withCount, type ClickContext, type WindowRules } from '../windowClicks'

interface OpenWindow {
  window: CustomWindow
  rules: WindowRules
  /** the lower part of the window is the inventory of the player (not in menus that fill it themselves) */
  hasPlayerInventory: boolean
  onClose?: (window: Window) => void
}

export const player = function (player: Player, serv: Server, { version }: Options) {
  const windows = PrismarineWindows(version)
  const Item = serv.PrismarineItem

  player.heldItemSlot = 0
  // player.heldItem = new Item(256, 1)
  player.inventory = windows.createWindow(1, 'minecraft:inventory', 'inv', 36)
  const notch = (item: Item | null | undefined) => Item.toNotch(item ?? null!)

  let opened: OpenWindow | undefined
  /** a change is being copied between the open window and the inventory */
  let mirroring = false
  /** a click is being handled: its changes are sent together when it is done */
  let clicking = false

  const dropItem = (item: Item) => {
    const yaw = player.yaw * 2 * Math.PI / 256
    const pitch = player.pitch * 2 * Math.PI / 256
    const speed = 8
    serv.spawnObject(serv.mcData.entitiesByName[serv.mcData.version['<']('1.11') ? 'Item' : 'item'].id, player.world, player.position.offset(0, 1.3, 0), {
      velocity: new Vec3(-Math.sin(yaw) * Math.cos(pitch) * speed, -Math.sin(pitch) * speed + 2, Math.cos(yaw) * Math.cos(pitch) * speed),
      item,
      itemId: item.type,
      itemDamage: item.metadata,
      itemCount: item.count,
      pickupTime: 2000,
      deathTime: 300_000
    })
  }

  const contextOf = (open?: OpenWindow): ClickContext => ({
    window: open?.window ?? player.inventory,
    rules: open?.rules ?? { crafting: { start: 1, width: 2 } },
    registry: serv.mcData,
    Item: Item as any,
    isPlayerInventory: !open,
    creative: player.gameMode === 1,
    drop: open && !open.hasPlayerInventory ? () => {} : dropItem
  })

  const sendWindow = (window: Window) => {
    player.writePacket('window_items', {
      windowId: window === player.inventory ? 0 : player.windowId,
      stateId: 1,
      items: window.slots.map(notch),
      carriedItem: notch(window.selectedItem)
    })
    // before 1.17.1 the packet has no held item
    if (!serv.supportFeature('stateIdUsed')) player.writePacket('set_slot', { windowId: -1, slot: -1, item: notch(window.selectedItem) } as any)
  }
  const sendSlot = (window: Window, slot: number) => {
    player.writePacket('set_slot', { windowId: window === player.inventory ? 0 : player.windowId, stateId: 1, slot, item: notch(window.slots[slot]) } as any)
  }

  /** the open window is gone: what lies in its crafting grid and on the cursor goes back to the player */
  const finishWindow = () => {
    if (!opened) return
    const closed = opened
    if (closed.hasPlayerInventory && !player.lockInventory) returnItems(contextOf(closed))
    opened = undefined
    player.windowType = ''
    player.windowPos = undefined
    player.customWindow = undefined
    sendWindow(player.inventory)
    closed.onClose?.(closed.window)
  }

  /** what to save: the inventory with the items of the crafting grid and the cursor put into free slots */
  player.slotsToSave = () => {
    const { inventory } = player
    const copy: any = {
      slots: inventory.slots.map((item, slot) => slot < 5 ? null : item),
      inventoryStart: inventory.inventoryStart,
      inventoryEnd: inventory.inventoryEnd,
      updateSlot (slot: number, item: Item | null) {
        if (item) item.slot = slot
        this.slots[slot] = item
      }
    }
    const loose = [inventory.selectedItem, ...inventory.slots.slice(1, 5)]
    if (opened?.hasPlayerInventory) {
      const { window, rules } = opened
      loose.push(window.selectedItem)
      if (rules.crafting) loose.push(...window.slots.slice(rules.crafting.start, rules.crafting.start + rules.crafting.width ** 2))
    }
    for (const item of loose) if (item) insertItem(copy, item, hotbarFirst(copy))
    return copy.slots
  }

  player.openCustomWindow = (options: OpenCustomWindowOptions) => {
    const windowInfo = windows.windows[options.inventoryType]
    // before 1.14 `minecraft:chest` / `minecraft:container` have no fixed size: the caller gives the slot count
    if (windowInfo === undefined || (!windowInfo && options.slotCount === undefined)) {
      throw new Error(`Invalid inventory type: ${options.inventoryType}`)
    }
    const craftSlot = windowInfo?.craft

    if (opened) finishWindow()
    else if (!player.lockInventory) returnItems(contextOf())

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
        const item = player.inventory.slots[i - window.inventoryStart + player.inventory.inventoryStart]
        window.slots[i] = item ? withCount(item, item.count) : null
        if (window.slots[i]) window.slots[i]!.slot = i
      } else {
        window.slots[i] = options.windowSlots[i] ?? null
      }
    }

    player.windowId = (player.windowId ?? 0) % 100 + 1
    player.writePacket('open_window', {
      windowId: player.windowId,
      inventoryType: window.type as any,
      windowTitle: serv._createChatComponent(options.title).toNetworkFormat(),
      entityId: player.id,
      slotCount: options.slotCount ?? window.slots.length,
      useProvidedTitle: true,
    })

    const open: OpenWindow = { window, rules: options.rules ?? {}, hasPlayerInventory: !options.noPlayerInventory, onClose: options.onClose }
    opened = open
    player.customWindow = window
    sendWindow(window)

    const closeWindow = () => {
      if (opened !== open) return
      player.writePacket('close_window', { windowId: player.windowId })
      finishWindow()
    }
    window.close = closeWindow

    //@ts-ignore
    window.on('updateSlot', (slot: number, oldItem: Item | null, newItem: Item | null) => {
      if (mirroring) return
      if (opened === open && open.hasPlayerInventory && !player.lockInventory && slot >= window.inventoryStart && slot < window.inventoryEnd) {
        mirroring = true
        try {
          player.inventory.updateSlot(slot - window.inventoryStart + player.inventory.inventoryStart, newItem ? withCount(newItem, newItem.count)! : null!)
        } finally { mirroring = false }
      }
      options.onSlotClick?.(slot, oldItem, newItem, closeWindow)
    })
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

  player._client.on('close_window', ({ windowId } = {} as any) => {
    if (opened) {
      if (windowId === player.windowId) finishWindow()
    } else if (!player.lockInventory) {
      clicking = true
      try { returnItems(contextOf()) } finally { clicking = false }
      sendWindow(player.inventory)
    }
  })
  // before the player is saved
  player.on('disconnected', () => {
    if (opened) finishWindow()
    else if (!player.lockInventory) returnItems(contextOf())
  })

  player._client.on('window_click', (packet) => {
    const { slot, mouseButton, mode } = packet
    const { changedSlots, cursorItem } = packet as any
    if (packet.windowId !== (opened ? player.windowId : 0)) return
    const clicked = opened
    const context = contextOf(clicked)
    const { window } = context
    if (!clicked && player.lockInventory) {
      sendWindow(window)
      return
    }

    // what the client shows after its own prediction of the click
    const shown: Array<Item | null | undefined> = [...window.slots]
    const read = (item: any): Item | null | undefined => { try { return Item.fromNotch(item) } catch { return undefined } }
    for (const { location, item } of changedSlots ?? []) shown[location] = read(item)
    const shownCursor = read(cursorItem)

    clicking = true
    try {
      clickWindow(context, { slot, mouseButton, mode })
    } catch (err) {
      serv.emit('error', err)
    } finally {
      clicking = false
    }
    if (opened !== clicked) return

    if (serv.supportFeature('transactionPacketExists')) player.writePacket('transaction', { windowId: packet.windowId, action: (packet as any).action, accepted: true } as any)
    // a drag is several packets: the last one does something
    if (mode === 5 && (mouseButton & 3) !== 2) return
    const equal = (a: Item | null | undefined, b: Item | null | undefined) => a && b ? a.count === b.count && sameItem(a, b) : a === (b ?? null)
    // clients do not tell what they predicted for drags and double clicks
    if (!changedSlots || mode === 5 || mode === 6 || !equal(shownCursor, window.selectedItem)) {
      sendWindow(window)
      return
    }
    for (let i = 0; i < window.slots.length; i++) {
      // clients wait for the crafting result after every click
      if ((i === 0 && context.rules.crafting) || !equal(shown[i], window.slots[i])) sendSlot(window, i)
    }
  })

  player._client.on('set_creative_slot', ({ slot, item } = {}) => {
    if (player.gameMode !== 1) {
      // the client already shows the item: show the real one again
      if (slot >= 0 && slot < player.inventory.slots.length) sendSlot(player.inventory, slot)
      return
    }

    const newItem = (item as any).blockId === -1 ? null : Item.fromNotch(item)
    if (newItem && serv.blacklistedBlocks?.has(newItem.name)) return
    if (slot < 0) {
      if (newItem) dropItem(newItem)
      return
    }
    if (slot === 0 || slot >= player.inventory.slots.length) return
    player.inventory.updateSlot(slot, newItem!)
    if (slot < 5) updateCraftingResult(contextOf())
  })

  //@ts-ignore
  player.inventory.on('updateSlot', function (slot, oldItem, newItem) {
    // equipment slots: main hand 0, then the off hand (1.9+), boots, leggings, chestplate, helmet
    const equipments = serv.supportFeature('doesntHaveOffHandSlot') ? { 8: 1, 7: 2, 6: 3, 5: 4 } : { 45: 1, 8: 2, 7: 3, 6: 4, 5: 5 }
    equipments[36 + player.heldItemSlot] = 0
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

    if (opened?.hasPlayerInventory && !mirroring && slot >= player.inventory.inventoryStart && slot < player.inventory.inventoryEnd) {
      const { window } = opened
      const windowSlot = slot - player.inventory.inventoryStart + window.inventoryStart
      mirroring = true
      try { window.updateSlot(windowSlot, newItem ? withCount(newItem, newItem.count)! : null!) } finally { mirroring = false }
      if (!clicking) sendSlot(window, windowSlot)
    }
    if (!clicking) sendSlot(player.inventory, slot)
  })

  player.collect = (collectEntity) => {
    const stack = collectEntity.droppedItem ?? new Item(collectEntity.itemId, collectEntity.itemCount ?? 1, collectEntity.itemDamage)
    // on top of the same items first, then into the hotbar, then the rest
    const left = insertItem(player.inventory, stack, hotbarFirst(player.inventory))
    const taken = stack.count - (left?.count ?? 0)
    if (!taken) return
    collectEntity._writeOthersNearby('collect', {
      collectedEntityId: collectEntity.id, collectorEntityId: player.id, pickupItemCount: taken
    })
    collectEntity.destroy()
    if (left) dropRest(collectEntity, left)
    player.playSoundAtSelf('random.pop')
  }
  /** what did not fit stays on the ground */
  const dropRest = (from: Entity, item: Item) => {
    serv.spawnObject(serv.mcData.entitiesByName[serv.mcData.version['<']('1.11') ? 'Item' : 'item'].id, from.world, from.position.clone(), {
      item, itemId: item.type, itemDamage: item.metadata, itemCount: item.count, pickupTime: 500, deathTime: 300_000
    })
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
  /** crafting grid, which items a slot takes, where shift clicks go */
  rules?: WindowRules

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
    /** @internal the saved items are in the inventory */
    inventoryLoaded?: boolean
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
    /** @internal */
    slotsToSave: () => Array<Item | null>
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
