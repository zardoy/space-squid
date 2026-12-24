import nbt from 'prismarine-nbt'

const toTag = (value: any): any => {
  if (typeof value === 'string') return nbt.string(value)
  if (typeof value === 'boolean') return nbt.byte(value ? 1 : 0)
  if (typeof value === 'number') return Number.isInteger(value) ? nbt.int(value) : nbt.double(value)
  if (Array.isArray(value)) {
    // a list has one type: strings between components become components
    return value.length ? nbt.list(nbt.comp(value.map(item => chatToNbt(item).value)) as any) : undefined
  }
  if (value && typeof value === 'object') return nbt.comp(tagsOf(value))
  return undefined
}

const tagsOf = (object: Record<string, any>) => Object.fromEntries(Object.entries(object)
  .map(([key, value]) => [key, toTag(value)])
  .filter(([, tag]) => tag !== undefined))

/** A text or JSON chat component as the NBT component that packets have since 1.20.3 */
export const chatToNbt = (message: any): any => {
  if (Array.isArray(message)) return chatToNbt({ text: '', extra: message })
  if (message && typeof message === 'object') return nbt.comp(tagsOf(message))
  return nbt.comp({ text: nbt.string(String(message)) })
}
