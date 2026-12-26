import type { Item } from 'prismarine-item'
import { setItemDamage } from '../itemComponents'
import { withCount } from '../windowClicks'

/**
 * Tool wear: mining, hitting, shooting and lighting fires use up the durability of the item in the hand (survival and adventure only), Unbreaking makes it last longer.
 * An item that is used up is removed and the clients get the "item broke" status (`entity_status` 47): the client plays the break sound and shows the particles.
 * No mending and no wear of armour (yet).
 */
export type ToolUse = 'mine' | 'attack' | 'use'

const WEAR: Array<[RegExp, Partial<Record<ToolUse, number>>]> = [
  [/_(pickaxe|axe|shovel|hoe)$/, { mine: 1, attack: 2, use: 1 }],
  [/_sword$/, { mine: 2, attack: 1 }],
  [/^(trident|mace)$/, { mine: 2, attack: 1, use: 1 }],
  [/^shears$/, { mine: 1, use: 1 }],
  [/^(bow|crossbow|fishing_rod|flint_and_steel|brush)$/, { use: 1 }]
]
/** durability points one use costs, 0 for things that are no tools */
export const wearOf = (itemName: string, use: ToolUse) => WEAR.find(([pattern]) => pattern.test(itemName))?.[1][use] ?? 0

/** What a use costs for a tool of a plugin: durability points, or a function that returns the item afterwards (null = it is used up) for tools that need something else, such as fuel. */
export type ToolWear = Partial<Record<ToolUse, number>> | ((use: ToolUse, item: Item, player: Player) => Item | null)

/** the item after losing `points`, null when it broke; `random` decides about Unbreaking */
export function wearItem (item: Item, points: number, random = Math.random): Item | null {
  const max = (item as any).maxDurability
  if (!max || points <= 0) return item
  let unbreaking = 0
  try { unbreaking = item.enchants?.find(({ name }) => name === 'unbreaking')?.lvl ?? 0 } catch {}
  let lost = 0
  for (let i = 0; i < points; i++) if (random() < 1 / (unbreaking + 1)) lost++
  if (!lost) return item
  const used = ((item as any).durabilityUsed ?? 0) + lost
  if (used >= max) return null
  // `nbt` of older versions is shared by copies
  const worn = withCount(item, item.count)!
  if (worn.nbt) worn.nbt = structuredClone(worn.nbt)
  setItemDamage(worn, used)
  return worn
}

export const server = function (serv: Server) {
  serv.toolWear = new Map()
}

export const player = function (player: Player, serv: Server) {
  player.wearHeldItem = (use) => {
    if (player.gameMode === 1 || player.gameMode === 3) return false
    const slot = 36 + player.heldItemSlot
    const item = player.inventory.slots[slot]
    if (!item) return false
    const custom = serv.toolWear.get(item.name)
    const worn = typeof custom === 'function' ? custom(use, item, player) : wearItem(item, custom ? custom[use] ?? 0 : wearOf(item.name, use))
    if (worn === item) return false
    player.inventory.updateSlot(slot, worn!)
    if (worn) return false
    player._client.write('entity_status', { entityId: player.id, entityStatus: 47 })
    player._writeOthersNearby('entity_status', { entityId: player.id, entityStatus: 47 })
    player.emit('toolBroke' as any, item)
    return true
  }
}

declare global {
  interface Server {
    /** tools of plugins by item name; the vanilla ones are known */
    toolWear: Map<string, ToolWear>
  }
  interface Player {
    /** wears the tool in the main hand (survival / adventure); true when it broke and was removed */
    wearHeldItem: (use: ToolUse) => boolean
  }
}
