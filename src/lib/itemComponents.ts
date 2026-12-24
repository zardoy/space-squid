import type { Item } from 'prismarine-item'

type Component = { type: string, data: any }
type Stack = Item & { components?: Component[], removedComponents?: unknown[], componentMap?: Map<string, Component> }

export function sameComponents (a: Stack, b: Stack) {
  return JSON.stringify([a.components, a.removedComponents]) === JSON.stringify([b.components, b.removedComponents])
}

// The custom_data component is itself NBT. Keep it in the standard on-disk format.
export function saveCustomData (item: Stack, out: any) {
  const data = item.components?.find(c => c.type === 'custom_data')?.data
  if (data) out.components = { type: 'compound', value: { 'minecraft:custom_data': data } }
}

export function loadCustomData (item: Stack, raw: any) {
  const data = raw.components?.value?.['minecraft:custom_data']
  if (data && item.components && item.componentMap) {
    const component = { type: 'custom_data', data }
    item.components.push(component)
    item.componentMap.set(component.type, component)
  }
  return item
}
