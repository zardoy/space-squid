import type { Item } from 'prismarine-item'

type Component = { type: string, data: any }
type Stack = Item & { components?: Component[], removedComponents?: unknown[], componentMap?: Map<string, Component> }

export function sameComponents (a: Stack, b: Stack) {
  return JSON.stringify([a.components, a.removedComponents]) === JSON.stringify([b.components, b.removedComponents])
}

/** sets a component without touching copies of the item (they share the list) */
function setComponent (item: Stack, type: string, data: any) {
  item.components = [...item.components!.filter(c => c.type !== type), { type, data }]
  item.componentMap = new Map(item.components.map(c => [c.type, c]))
}

/** Used up durability. Since 1.20.5 it is the `damage` component, which prismarine-item reads but does not write. */
export function setItemDamage (item: Stack, used: number) {
  if (item.componentMap) setComponent(item, 'damage', used)
  else (item as any).durabilityUsed = used
}

/**
 * JSON as a list of strings for NBT, where one string ends at 64 KB. Half of a letter outside of the basic plane cannot be written, they are escaped.
 */
export function toPieces (value: unknown) {
  const json = (JSON.stringify(value) ?? 'null').replace(/[\ud800-\udfff]/g, half => `\\u${half.charCodeAt(0).toString(16)}`)
  return json.match(/[^]{1,16000}/g)!
}
export const fromPieces = (pieces: string[]) => JSON.parse(pieces.join(''))

/** custom data of an item as NBT, by name: a component since 1.20.5, a tag before */
const customData = (item: Stack): Record<string, any> => (item.components ? item.components.find(c => c.type === 'custom_data')?.data : item.nbt as any)?.value ?? {}

/** What a plugin has put into an item under this name. */
export function getItemData (item: Stack | null | undefined, name: string): any {
  const pieces = item && customData(item)[name]?.value?.value
  return Array.isArray(pieces) ? fromPieces(pieces) : undefined
}
/** Puts anything JSON can hold into an item, `undefined` takes it out. It stays with the item everywhere, and only items with the same data go on one stack. */
export function setItemData (item: Stack, name: string, data: unknown) {
  const { [name]: _, ...others } = customData(item)
  const all: Array<[string, any]> = Object.entries(others)
  if (data !== undefined) all.push([name, { type: 'list', value: { type: 'string', value: toPieces(data) } }])
  // always in the same order: this is how stacks are compared
  const value = Object.fromEntries(all.sort(([a], [b]) => a < b ? -1 : 1))
  if (!item.components) (item as any).nbt = all.length ? { type: 'compound', name: '', value } : null
  else if (all.length) setComponent(item, 'custom_data', { type: 'compound', value })
  else {
    item.components = item.components.filter(c => c.type !== 'custom_data')
    item.componentMap = new Map(item.components.map(c => [c.type, c]))
  }
}

// Components in the standard on-disk format. custom_data is itself NBT.
export function saveComponents (item: Stack, out: any) {
  const value: any = {}
  for (const { type, data } of item.components ?? []) {
    if (type === 'custom_data') value['minecraft:custom_data'] = data
    if (type === 'damage' && data) value['minecraft:damage'] = { type: 'int', value: data }
  }
  if (Object.keys(value).length) out.components = { type: 'compound', value }
}

export function loadComponents (item: Stack, raw: any) {
  const saved = raw.components?.value
  if (!saved || !item.components) return item
  if (saved['minecraft:custom_data']) setComponent(item, 'custom_data', saved['minecraft:custom_data'])
  if (saved['minecraft:damage']?.value) setComponent(item, 'damage', saved['minecraft:damage'].value)
  return item
}
