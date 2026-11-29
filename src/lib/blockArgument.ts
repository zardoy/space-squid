import UserError from './user_error'

/** A block state property as minecraft-data describes it (`blocks[id].states`). */
type BlockStateProperty = { name: string, type: 'enum' | 'bool' | 'int' | string, num_values: number, values?: string[] }

type RegistryBlock = { id: number, name: string, minStateId?: number, maxStateId?: number, defaultState?: number, states?: BlockStateProperty[] }

type BlockRegistry = {
  blocksByName: Record<string, RegistryBlock | undefined>
  blocks: Record<number, RegistryBlock | undefined>
  blocksArray: RegistryBlock[]
}

export type ParsedBlockArgument = {
  block: RegistryBlock
  stateId: number
  /** only the properties written in the argument (`stone[]` and `stone` give {}), used to compare blocks like /testforblock */
  properties: Record<string, string>
}

/** Values of a property in state index order (bool: index 0 is true, like the game's state ids). */
export function propertyValues (property: BlockStateProperty): string[] {
  if (property.values?.length) return property.values
  if (property.type === 'bool') return ['true', 'false']
  return Array.from({ length: property.num_values }, (_, i) => String(i))
}

/** Property values of a state id, e.g. ladder 4659 -> { facing: 'west', waterlogged: 'false' }. */
export function blockStateProperties (block: RegistryBlock, stateId: number): Record<string, string> {
  const states = block.states ?? []
  const out: Record<string, string> = {}
  let rest = stateId - (block.minStateId ?? 0)
  for (let i = states.length - 1; i >= 0; i--) {
    const property = states[i]!
    out[property.name] = propertyValues(property)[rest % property.num_values]!
    rest = Math.floor(rest / property.num_values)
  }
  return out
}

/** State id of a block with the given property values (the others from the default state). */
export function blockStateIdFromProperties (block: RegistryBlock, properties: Record<string, string>): number {
  const states = block.states ?? []
  const values = { ...blockStateProperties(block, block.defaultState ?? block.minStateId ?? 0), ...properties }
  let index = 0
  for (const property of states) {
    const valueIndex = propertyValues(property).indexOf(values[property.name]!)
    index = index * property.num_values + Math.max(0, valueIndex)
  }
  return (block.minStateId ?? 0) + index
}

/**
 * Parses a vanilla block argument: `stone`, `minecraft:ladder[facing=west]`, `redstone_wire[power=15,east=side]`.
 * Unknown blocks, properties and values are a UserError that names what is wrong and what is allowed.
 * Pre-flattening versions (no block states) also take a numeric id; the data value is up to the command.
 */
export function parseBlockArgument (registry: BlockRegistry, input: string): ParsedBlockArgument {
  const match = /^(?:minecraft:)?([a-z0-9_.\-/]+)(?:\[(.*)\])?$/i.exec(input.trim())
  if (!match) throw new UserError(`Invalid block "${input}", expected name or name[property=value,...]`)
  const [, rawName, rawProperties] = match
  const block = /^\d+$/.test(rawName!) ? registry.blocks[+rawName!] : registry.blocksByName[rawName!.toLowerCase()]
  if (!block) throw new UserError(`Unknown block "${rawName}"`)

  const properties: Record<string, string> = {}
  const states = block.states ?? []
  if (rawProperties?.trim()) {
    for (const pair of rawProperties.split(',')) {
      const [rawKey, rawValue, ...extra] = pair.split('=').map(s => s.trim())
      if (!rawKey || rawValue === undefined || rawValue === '' || extra.length) throw new UserError(`Invalid block property "${pair.trim()}", expected property=value`)
      const property = states.find(s => s.name === rawKey)
      if (!property) {
        const known = states.map(s => s.name)
        throw new UserError(`${block.name} has no property "${rawKey}"${known.length ? ` (it has ${known.join(', ')})` : ''}`)
      }
      const allowed = propertyValues(property)
      const value = rawValue.toLowerCase()
      if (!allowed.includes(value)) throw new UserError(`Invalid value "${rawValue}" for ${block.name} ${rawKey} (allowed: ${allowed.join(', ')})`)
      if (properties[rawKey] !== undefined) throw new UserError(`Property "${rawKey}" is given twice`)
      properties[rawKey] = value
    }
  }

  return { block, stateId: blockStateIdFromProperties(block, properties), properties }
}

/** True when the state id is the block and has every property written in the argument (vanilla /testforblock, /execute if block). */
export function blockMatchesArgument (registry: BlockRegistry, parsed: ParsedBlockArgument, stateId: number): boolean {
  const block = registry.blocksArray.find(b => stateId >= (b.minStateId ?? 0) && stateId <= (b.maxStateId ?? b.minStateId ?? 0))
  if (!block || block.id !== parsed.block.id) return false
  const actual = blockStateProperties(block, stateId)
  return Object.entries(parsed.properties).every(([key, value]) => actual[key] === value)
}

/**
 * Tab completion for a block argument being typed: block names, then `name[` with the property names, then the values
 * of the property being typed, `,` / `]` after a complete pair. Returns full tokens (the client replaces the last word).
 */
export function completeBlockArgument (registry: BlockRegistry, typed: string): string[] {
  const bracket = typed.indexOf('[')
  if (bracket === -1) {
    const names = registry.blocksArray.map(b => b.name)
    const block = registry.blocksByName[typed.replace(/^minecraft:/, '')]
    // the exact name typed: offer to open the state list too
    if (block?.states?.length) return [...names, `${typed}[`]
    return names
  }
  const prefix = typed.slice(0, bracket)
  const block = registry.blocksByName[prefix.replace(/^minecraft:/, '')]
  if (!block?.states?.length) return []
  const inner = typed.slice(bracket + 1)
  if (inner.includes(']')) return []
  const pairs = inner.split(',')
  const current = pairs.pop()!
  const done = pairs.map(p => p.split('=')[0]!.trim())
  const head = `${prefix}[${pairs.length ? pairs.join(',') + ',' : ''}`
  const eq = current.indexOf('=')
  if (eq === -1) {
    return block.states.filter(s => !done.includes(s.name)).map(s => `${head}${s.name}=`)
  }
  const key = current.slice(0, eq).trim()
  const property = block.states.find(s => s.name === key)
  if (!property) return []
  const remaining = block.states.some(s => s.name !== key && !done.includes(s.name))
  return propertyValues(property).flatMap(value => {
    const pair = `${head}${key}=${value}`
    return remaining ? [`${pair},`, `${pair}]`] : [`${pair}]`]
  })
}
