import type { IndexedData } from 'minecraft-data'
import type { Item } from 'prismarine-item'
import type { Window } from 'prismarine-windows'
import { craftingRemainder, findCraftingResult } from './craftingRecipes'
import { sameComponents } from './itemComponents'

/**
 * What a click in a window does, like in vanilla. The server runs this and is always right; clients only predict it.
 * Items in slots are never changed in place: every change is a new item given to `window.updateSlot`, so listeners (chests, furnaces, other viewers) see all of them.
 */

export interface WindowRules {
  /**
   * crafting grid, row by row; the result is in slot 0.
   * `refill`: takes one more of a used ingredient from somewhere else, true when there was one: the grid stays as it is. A shift click then makes one stack at most.
   */
  crafting?: { start: number, width: number, refill?: (item: Item) => boolean }
  /** false: the item cannot be put into the slot (taking is always possible) */
  canPlace?: (slot: number, item: Item) => boolean
  /** slots of the container a shift click on an item of the player tries, in this order (default: all of them) */
  quickMoveTo?: (item: Item) => number[]
}

export interface ClickContext {
  window: Window
  rules: WindowRules
  registry: IndexedData
  Item: { new (type: number, count: number, metadata?: number): Item }
  /** slot 45 and the armor slots exist only in the player's own inventory */
  isPlayerInventory: boolean
  creative: boolean
  /** throws an item into the world */
  drop: (item: Item) => void
}

interface Drag { button: number, slots: Set<number> }
const drags = new WeakMap<Window, Drag>()

const emptyNbt = (nbt: any) => !nbt || !Object.keys(nbt.value ?? {}).length
/** the two items can share a stack */
export function sameItem (a: Item, b: Item) {
  return a.type === b.type && (a.metadata ?? 0) === (b.metadata ?? 0) &&
    ((emptyNbt(a.nbt) && emptyNbt(b.nbt)) || JSON.stringify(a.nbt) === JSON.stringify(b.nbt)) && sameComponents(a as any, b as any)
}

/** a copy with another count, null when nothing is left */
export function withCount (item: Item, count: number): Item | null {
  if (count <= 0) return null
  const ItemClass = item.constructor as any
  const copy = Object.assign(Object.create(ItemClass.prototype) as any, item) as unknown as Item
  copy.count = count
  return copy
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

const ARMOR_SLOTS: Record<number, RegExp> = { 5: /_helmet$|_skull$|_head$|^skull$|^carved_pumpkin$/, 6: /_chestplate$|^elytra$/, 7: /_leggings$/, 8: /_boots$/ }
/** items added with `registerContent` can name their slot: `equipSlot: 6` is worn on the chest */
const wornIn = ({ registry }: ClickContext, slot: number, item: Item) => ARMOR_SLOTS[slot].test(item.name) || (registry.itemsByName[item.name] as any)?.equipSlot === slot

const canPlace = (ctx: ClickContext, slot: number, item: Item) => {
  const { window, rules, isPlayerInventory } = ctx
  if (slot === 0 && rules.crafting) return false
  if (isPlayerInventory && ARMOR_SLOTS[slot]) return wornIn(ctx, slot, item)
  return slot >= window.inventoryStart || rules.canPlace?.(slot, item) !== false
}
const maxStack = (ctx: ClickContext, slot: number, item: Item) => ctx.isPlayerInventory && ARMOR_SLOTS[slot] ? 1 : item.stackSize

const slotOf = (window: Window, slot: number) => window.slots[slot] ?? null
const setSlot = (window: Window, slot: number, item: Item | null) => window.updateSlot(slot, item as Item)
const setCursor = (window: Window, item: Item | null) => { (window as any).selectedItem = item }
const cursorOf = (window: Window): Item | null => (window as any).selectedItem ?? null

/** Puts an item into the slots, on top of the same items first, then into empty slots. Returns what did not fit. */
export function insertItem (window: Window, item: Item, slots: number[], ctx?: ClickContext): Item | null {
  let left = item.count
  for (const merge of [true, false]) {
    for (const slot of slots) {
      if (left <= 0) return null
      const current = slotOf(window, slot)
      if (merge ? !current || !sameItem(current, item) : current) continue
      if (ctx && !canPlace(ctx, slot, item)) continue
      const amount = Math.min(left, (ctx ? maxStack(ctx, slot, item) : item.stackSize) - (current?.count ?? 0))
      if (amount <= 0) continue
      setSlot(window, slot, withCount(item, (current?.count ?? 0) + amount))
      left -= amount
    }
  }
  return withCount(item, left)
}

/** how many of the item fit into the slots */
export function roomFor (window: Window, item: Item, slots: number[]) {
  return slots.reduce((room, slot) => {
    const current = slotOf(window, slot)
    return room + (!current ? item.stackSize : sameItem(current, item) ? Math.max(0, item.stackSize - current.count) : 0)
  }, 0)
}

export const hotbarFirst = (window: Window) => [...range(window.inventoryEnd - 9, window.inventoryEnd), ...range(window.inventoryStart, window.inventoryEnd - 9)]

const gridSlots = ({ start, width }: { start: number, width: number }) => range(start, start + width * width)

export function updateCraftingResult ({ window, rules, registry, Item }: ClickContext) {
  if (!rules.crafting) return
  const found = findCraftingResult(registry, gridSlots(rules.crafting).map(slot => slotOf(window, slot)), rules.crafting.width)
  const current = slotOf(window, 0)
  if (!found) { if (current) setSlot(window, 0, null); return }
  const result = new Item(found.id, found.count, found.metadata)
  if (!current || current.count !== result.count || !sameItem(current, result)) setSlot(window, 0, result)
}

/** uses up one of every ingredient */
function consumeIngredients (ctx: ClickContext) {
  const { window, rules, registry, Item } = ctx
  for (const slot of gridSlots(rules.crafting!)) {
    const item = slotOf(window, slot)
    if (!item) continue
    const remainderId = craftingRemainder(registry, item)
    const rest = rules.crafting!.refill?.(withCount(item, 1)!) ? item : withCount(item, item.count - 1)
    if (remainderId === undefined) { if (rest !== item) setSlot(window, slot, rest); continue }
    const remainder = new Item(remainderId, 1)
    setSlot(window, slot, rest ?? remainder)
    if (rest) giveOrDrop(ctx, remainder)
  }
}

function giveOrDrop (ctx: ClickContext, item: Item) {
  const left = insertItem(ctx.window, item, hotbarFirst(ctx.window))
  if (left) ctx.drop(left)
}

/** the items of the crafting grid and the cursor go back to the player: the window closes */
export function returnItems (ctx: ClickContext) {
  const { window, rules } = ctx
  drags.delete(window)
  const cursor = cursorOf(window)
  if (cursor) {
    setCursor(window, null)
    giveOrDrop(ctx, cursor)
  }
  if (!rules.crafting) return
  for (const slot of gridSlots(rules.crafting)) {
    const item = slotOf(window, slot)
    if (!item) continue
    setSlot(window, slot, null)
    giveOrDrop(ctx, item)
  }
  updateCraftingResult(ctx)
}

function takeCrafted (ctx: ClickContext, accept: (result: Item) => boolean) {
  updateCraftingResult(ctx)
  const result = slotOf(ctx.window, 0)
  if (!result || !accept(result)) return false
  consumeIngredients(ctx)
  updateCraftingResult(ctx)
  return true
}

function normalClick (ctx: ClickContext, slot: number, right: boolean) {
  const { window } = ctx
  const cursor = cursorOf(window)
  if (ctx.rules.crafting && slot === 0) {
    takeCrafted(ctx, result => {
      if (cursor && (!sameItem(cursor, result) || cursor.count + result.count > cursor.stackSize)) return false
      setCursor(window, withCount(result, (cursor?.count ?? 0) + result.count))
      return true
    })
    return
  }
  const item = slotOf(window, slot)
  if (!cursor) {
    if (!item) return
    const taken = right ? Math.ceil(item.count / 2) : item.count
    setCursor(window, withCount(item, taken))
    setSlot(window, slot, withCount(item, item.count - taken))
    return
  }
  const placeable = canPlace(ctx, slot, cursor)
  const max = maxStack(ctx, slot, cursor)
  if (!item || (placeable && sameItem(item, cursor))) {
    if (!placeable) return
    const amount = Math.min(right ? 1 : cursor.count, max - (item?.count ?? 0))
    if (amount <= 0) return
    setSlot(window, slot, withCount(cursor, (item?.count ?? 0) + amount))
    setCursor(window, withCount(cursor, cursor.count - amount))
  } else if (sameItem(item, cursor)) {
    // a slot that only gives (furnace result): it goes on top of the held stack
    if (cursor.count + item.count > cursor.stackSize) return
    setSlot(window, slot, null)
    setCursor(window, withCount(cursor, cursor.count + item.count))
  } else if (placeable && cursor.count <= max) {
    setSlot(window, slot, cursor)
    setCursor(window, item)
  }
}

function shiftClick (ctx: ClickContext, slot: number) {
  const { window, rules, isPlayerInventory } = ctx
  const { inventoryStart, inventoryEnd } = window
  const main = range(inventoryStart, inventoryEnd - 9)
  const hotbar = range(inventoryEnd - 9, inventoryEnd)
  const all = [...main, ...hotbar]
  if (rules.crafting && slot === 0) {
    updateCraftingResult(ctx)
    const first = slotOf(window, 0)
    // until the ingredients or the room run out, or the grid makes something else
    const most = first && rules.crafting.refill ? Math.max(1, Math.floor(first.stackSize / first.count)) : 1000
    for (let i = 0; first && i < most; i++) {
      const made = takeCrafted(ctx, result => {
        if (!sameItem(result, first) || roomFor(window, result, all) < result.count) return false
        insertItem(window, result, [...all].reverse())
        return true
      })
      if (!made) break
    }
    return
  }
  const item = slotOf(window, slot)
  if (!item) return
  let targets: number[]
  if (slot < inventoryStart || (isPlayerInventory && slot === 45)) {
    targets = isPlayerInventory || rules.crafting ? all : [...all].reverse()
  } else if (isPlayerInventory) {
    const armor = Object.keys(ARMOR_SLOTS).map(Number).filter(s => wornIn(ctx, s, item) && !slotOf(window, s))
    targets = armor.length ? armor : slot < inventoryEnd - 9 ? hotbar : main
  } else {
    targets = rules.quickMoveTo?.(item) ?? (rules.crafting ? gridSlots(rules.crafting) : range(0, inventoryStart))
    const fits = targets.some(s => {
      const current = slotOf(window, s)
      return canPlace(ctx, s, item) && (!current || (sameItem(current, item) && current.count < item.stackSize))
    })
    if (!fits) targets = rules.quickMoveTo || rules.crafting ? (slot < inventoryEnd - 9 ? hotbar : main) : []
  }
  const left = insertItem(window, item, targets, ctx)
  if ((left?.count ?? 0) !== item.count) setSlot(window, slot, left)
}

function numberKey (ctx: ClickContext, slot: number, key: number) {
  const { window, isPlayerInventory } = ctx
  const target = key === 40 ? (isPlayerInventory ? 45 : -1) : window.inventoryEnd - 9 + key
  if (target < 0 || target === slot || (key > 8 && key !== 40)) return
  const other = slotOf(window, target)
  if (ctx.rules.crafting && slot === 0) {
    if (!other) takeCrafted(ctx, result => { setSlot(window, target, result); return true })
    return
  }
  const item = slotOf(window, slot)
  if (!item && !other) return
  if (other && (!canPlace(ctx, slot, other) || other.count > maxStack(ctx, slot, other))) return
  setSlot(window, slot, other)
  setSlot(window, target, item)
}

function dropFromSlot (ctx: ClickContext, slot: number, all: boolean) {
  const { window } = ctx
  if (cursorOf(window)) return
  if (ctx.rules.crafting && slot === 0) {
    takeCrafted(ctx, result => { ctx.drop(result); return true })
    return
  }
  const item = slotOf(window, slot)
  if (!item) return
  const count = all ? item.count : 1
  setSlot(window, slot, withCount(item, item.count - count))
  ctx.drop(withCount(item, count)!)
}

/** the held stack is spread over the slots the mouse went over */
function dragClick (ctx: ClickContext, slot: number, mouseButton: number) {
  const { window } = ctx
  const button = mouseButton >> 2 // 0 left (even parts), 1 right (one each), 2 middle (full stacks, creative)
  const phase = mouseButton & 3
  if (phase === 0) { drags.set(window, { button, slots: new Set() }); return }
  const drag = drags.get(window)
  if (!drag || drag.button !== button) return
  if (phase === 1) { drag.slots.add(slot); return }
  drags.delete(window)
  const cursor = cursorOf(window)
  if (!cursor || (button === 2 && !ctx.creative)) return
  if (drag.slots.size === 1 && button !== 2) {
    normalClick(ctx, [...drag.slots][0], button === 1)
    return
  }
  const slots = [...drag.slots].filter(s => {
    const item = slotOf(window, s)
    return isSlot(ctx, s) && canPlace(ctx, s, cursor) && (!item || sameItem(item, cursor))
  }).slice(0, button === 2 ? undefined : cursor.count)
  if (!slots.length) return
  const each = button === 0 ? Math.floor(cursor.count / slots.length) : button === 1 ? 1 : cursor.stackSize
  let left = cursor.count
  for (const s of slots) {
    const count = slotOf(window, s)?.count ?? 0
    const amount = Math.min(each, maxStack(ctx, s, cursor) - count)
    if (amount <= 0) continue
    setSlot(window, s, withCount(cursor, count + amount))
    if (button !== 2) left -= amount
  }
  setCursor(window, withCount(cursor, left))
}

/** gathers the same items of the whole window into the held stack */
function doubleClick (ctx: ClickContext) {
  const { window } = ctx
  const cursor = cursorOf(window)
  if (!cursor) return
  let { count } = cursor
  for (const fullStacks of [false, true]) {
    for (let slot = ctx.rules.crafting ? 1 : 0; slot < window.slots.length && count < cursor.stackSize; slot++) {
      const item = slotOf(window, slot)
      if (!item || !sameItem(item, cursor) || (item.count >= item.stackSize) !== fullStacks) continue
      const amount = Math.min(item.count, cursor.stackSize - count)
      setSlot(window, slot, withCount(item, item.count - amount))
      count += amount
    }
  }
  setCursor(window, withCount(cursor, count))
}

const isSlot = ({ window }: ClickContext, slot: number) => Number.isInteger(slot) && slot >= 0 && slot < window.slots.length

export function clickWindow (ctx: ClickContext, { slot, mouseButton, mode }: { slot: number, mouseButton: number, mode: number }) {
  const { window } = ctx
  if (mode === 5) {
    if ((mouseButton & 3) === 1 && !isSlot(ctx, slot)) return
    dragClick(ctx, slot, mouseButton)
  } else {
    drags.delete(window)
    if (slot === -999) {
      const cursor = cursorOf(window)
      if (mode !== 0 || !cursor) return
      const count = mouseButton === 0 ? cursor.count : 1
      setCursor(window, withCount(cursor, cursor.count - count))
      ctx.drop(withCount(cursor, count)!)
      return
    }
    if (!isSlot(ctx, slot)) return
    if (mode === 0 && mouseButton <= 1) normalClick(ctx, slot, mouseButton === 1)
    else if (mode === 1) shiftClick(ctx, slot)
    else if (mode === 2) numberKey(ctx, slot, mouseButton)
    else if (mode === 3) {
      const item = slotOf(window, slot)
      if (ctx.creative && item && !cursorOf(window)) setCursor(window, withCount(item, item.stackSize))
    } else if (mode === 4) dropFromSlot(ctx, slot, mouseButton === 1)
    else if (mode === 6) {
      // clicking the crafting result quickly crafts again, it does not gather
      if (ctx.rules.crafting && slot === 0) normalClick(ctx, slot, false)
      else doubleClick(ctx)
    }
  }
  updateCraftingResult(ctx)
}
