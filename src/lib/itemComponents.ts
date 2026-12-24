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
