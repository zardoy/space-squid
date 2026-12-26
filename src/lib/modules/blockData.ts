import type { Item } from 'prismarine-item'
import { Vec3 } from 'vec3'
import { fromPieces, getItemData, setItemData, toPieces } from '../itemComponents'
import type { CustomWorld } from './world'

/**
 * Data of single blocks: a machine, a tank, a sign with a picture. Whoever registers it says what the data is, this module creates it with the block, saves and loads it
 * with the chunk and forgets it with the chunk or the block. See docs/blocks.md
 *
 * It is saved as a block entity (`column.blockEntities`) with the data as JSON. The JSON is only made when somebody reads it, so a machine can change its data on every tick.
 */

type Position = { x: number, y: number, z: number }
export interface BlockPlace {
  world: CustomWorld
  position: Vec3
  /** name of the block */
  block: string
}
/** Why a block is set. All of it is optional. */
export interface BlockCause {
  player?: Player
  /** the item it is placed from */
  item?: Item
  /** gets the contents of the block that goes. Without it they fall on the ground */
  collect?: Item[]
  /** @internal */
  moved?: Entry
}
export interface BlockDataType<T> {
  /** name of the block entity in the save, like `mymod:machine` */
  id: string
  /** names of the blocks that have it */
  blocks: readonly string[]
  /** data of a new block. `item` is the item it was placed from, see `toItem` */
  create: (place: BlockPlace, cause: BlockCause) => T
  /** what is saved, anything JSON can hold. Without it: the data itself */
  save?: (data: T) => any
  /** the data from what `save` gave. Without it: what was saved is the data */
  load?: (saved: any, place: BlockPlace) => T
  /** reads a block entity with this id that was not written by this module (NBT). Nothing: the block gets new data */
  upgrade?: (nbt: Record<string, any>, place: BlockPlace) => T | undefined
  /** puts the data into the item of a block that is broken, `create` can take it out again: `serv.itemData` is made for it */
  toItem?: (data: T, item: Item) => void
  /** items that fall out when the block goes, however it goes. Not what `toItem` has put into the item */
  contents?: (data: T) => Array<Item | null | undefined>
  added?: (data: T, place: BlockPlace, how: 'placed' | 'loaded' | 'moved') => void
  removed?: (data: T, place: BlockPlace, how: 'broken' | 'unloaded' | 'moved') => void
}
export interface BlockDataAccess<T> {
  /** the data of the block at a position, nothing in a chunk that is not loaded or when it is another block */
  at: (world: CustomWorld, position: Position) => T | undefined
  /** has to be called after a change, or it is not saved */
  changed: (world: CustomWorld, position: Position) => void
  /** all of them in loaded chunks */
  all: () => IterableIterator<BlockPlace & { data: T }>
}
interface Entry extends BlockPlace {
  type: BlockDataType<any>
  data: any
  /** what is saved cannot be read: it stays there as it is, the block works as if it had no data */
  unreadable?: boolean
}

const columnOf = ({ x, z }: Position) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`
const keyOf = ({ x, y, z }: Position) => `${x},${y},${z}`
const inColumn = ({ x, y, z }: Position) => new Vec3(x & 15, y, z & 15)
const int = (value: number) => ({ type: 'int', value })
const string = (value: string) => ({ type: 'string', value })

export const server = (serv: Server) => {
  const byBlock = new Map<string, BlockDataType<any>>(), byId = new Map<string, BlockDataType<any>>()
  /** by world and column */
  const worlds = new Map<CustomWorld, Map<string, Map<string, Entry>>>()
  const flat = serv.supportFeature('theFlattening')

  const loadedColumn = (world: CustomWorld, position: Position): any => world.getLoadedColumnAt(position as Vec3)
  const nameIn = (column: any, position: Position): string | undefined => {
    const state = column.getBlockStateId(inColumn(position))
    return (flat ? serv.mcData.blocksByStateId[state] : serv.mcData.blocks[state >> 4])?.name
  }
  const entryAt = (world: CustomWorld, position: Position) => worlds.get(world)?.get(columnOf(position))?.get(keyOf(position))
  function remember (entry: Entry) {
    let columns = worlds.get(entry.world)
    if (!columns) worlds.set(entry.world, columns = new Map())
    const entries = columns.get(columnOf(entry.position))
    if (entries) entries.set(keyOf(entry.position), entry)
    else columns.set(columnOf(entry.position), new Map([[keyOf(entry.position), entry]]))
  }

  function add (entry: Entry, how: 'placed' | 'loaded' | 'moved') {
    const { world, position, type } = entry, column = loadedColumn(world, position), key = keyOf(position)
    remember(entry)
    column.blockEntities ??= {}
    column.blockEntities[key] = {
      id: string(type.id), x: int(position.x), y: int(position.y), z: int(position.z),
      data: { type: 'list', value: { type: 'string', get value () { return toPieces(type.save ? type.save(entry.data) : entry.data) } } }
    }
    if (how !== 'loaded') world.saveAt(position)
    type.added?.(entry.data, entry, how)
  }

  function forget (world: CustomWorld, position: Position) {
    const key = keyOf(position), column = loadedColumn(world, position)
    worlds.get(world)?.get(columnOf(position))?.delete(key)
    if (column?.blockEntities?.[key]) {
      delete column.blockEntities[key]
      world.saveAt(position as Vec3)
    }
  }

  /** A block may have changed: the data of the old one goes, a new one gets its own. Does nothing when both are there already. */
  function update (world: CustomWorld, position: Position, cause: BlockCause = {}) {
    const column = loadedColumn(world, position)
    if (!column) return
    const name = nameIn(column, position), old = entryAt(world, position), type = byBlock.get(name!)
    if (old?.block === name) return
    if (old) forget(world, position)
    if (old && !old.unreadable) {
      const items = (old.type.contents?.(old.data) ?? []).filter((item): item is Item => !!item)
      if (cause.collect) cause.collect.push(...items)
      else if (items.length) serv.containers.dropStacks?.(world, old.position, items)
      old.type.removed?.(old.data, old, 'broken')
    }
    if (!type) return
    const place = { world, position: new Vec3(position.x, position.y, position.z), block: name! }
    if (cause.moved?.type === type) add({ ...cause.moved, ...place }, 'moved')
    else add({ ...place, type, data: type.create(place, cause) }, 'placed')
  }

  /** the data of a column that was just loaded, or of one type that is new */
  function load (world: CustomWorld, corner: Position, only?: BlockDataType<any>) {
    const column = loadedColumn(world, corner)
    for (const entity of Object.values<any>(column?.blockEntities ?? {})) {
      const type = byId.get(entity?.id?.value)
      if (!type || only && type !== only) continue
      const position = new Vec3(entity.x.value, entity.y.value, entity.z.value), block = nameIn(column, position)
      // left over from another block
      if (byBlock.get(block!) !== type) continue
      const place = { world, position, block: block! }
      try {
        const pieces = entity.data?.value?.value
        const data = Array.isArray(pieces) ? (type.load ?? (saved => saved))(fromPieces(pieces), place) : type.upgrade?.(entity, place)
        add({ ...place, type, data: data ?? type.create(place, {}) }, 'loaded')
      } catch (err) {
        serv.warn(`The data of ${block} at ${position} cannot be read, it stays in the save as it is: ${(err as Error).message}`)
        remember({ ...place, type, data: undefined, unreadable: true })
      }
    }
  }
  function unload (world: CustomWorld, corner: Position) {
    const entries = worlds.get(world)?.get(columnOf(corner))
    worlds.get(world)?.delete(columnOf(corner))
    for (const entry of entries?.values() ?? []) if (!entry.unreadable) entry.type.removed?.(entry.data, entry, 'unloaded')
  }

  serv.itemData = { get: getItemData as any, set: setItemData as any }

  const watched = new Set<CustomWorld>()
  serv.blockData = {
    register (type) {
      if (byId.has(type.id)) throw Error(`There is already block data with the id ${type.id}`)
      for (const name of type.blocks) {
        if (!serv.mcData.blocksByName[name]) throw Error(`${type.id}: there is no block ${name}`)
        if (byBlock.has(name)) throw Error(`${type.id}: ${name} already has the data of ${byBlock.get(name)!.id}`)
      }
      byId.set(type.id, type)
      for (const name of type.blocks) byBlock.set(name, type)
      for (const world of watched) for (const { chunkX, chunkZ } of world.getColumns()) load(world, { x: +chunkX * 16, y: 0, z: +chunkZ * 16 }, type)
      const find = (world: CustomWorld, position: Position) => {
        const entry = entryAt(world, position)
        return entry?.type === type ? entry.data : undefined
      }
      return {
        at (world, position) {
          const known = find(world, position)
          if (known !== undefined) return known
          // a block that did not come from `setBlock`: made by the world generator, or older than the registration
          update(world, position)
          return find(world, position)
        },
        changed: (world, position) => { world.saveAt(position as Vec3) },
        * all () {
          for (const columns of worlds.values()) for (const entries of columns.values()) for (const entry of entries.values()) if (entry.type === type && !entry.unreadable) yield entry
        }
      }
    },
    itemWithData (world, position, item) {
      const entry = entryAt(world, position)
      if (entry?.type.toItem && !entry.unreadable && item.name === entry.block) entry.type.toItem(entry.data, item)
      return item
    },
    has: (world, position) => !!entryAt(world, position),
    update,
    take (world, position) {
      const entry = entryAt(world, position)
      if (!entry || entry.unreadable) return
      forget(world, position)
      entry.type.removed?.(entry.data, entry, 'moved')
      return entry
    },
    watch (world) {
      if (watched.has(world)) return
      watched.add(world)
      const changed = (_before: any, { position }: any) => { update(world, position) }
      const loaded = (corner: Vec3) => { unload(world, corner); load(world, corner) }
      const unloaded = (corner: Vec3) => { unload(world, corner) }
      // before those of plugins: they can ask for the data
      world.prependListener('blockUpdate', changed)
      world.prependListener('chunkColumnLoad', loaded)
      world.prependListener('chunkColumnUnload', unloaded)
      serv.cleanupFunctions?.push(() => { world.off('blockUpdate', changed); world.off('chunkColumnLoad', loaded); world.off('chunkColumnUnload', unloaded) })
      for (const { chunkX, chunkZ } of world.getColumns()) load(world, { x: +chunkX * 16, y: 0, z: +chunkZ * 16 })
    }
  }
  serv.on('worldRemoved' as any, () => {
    for (const world of watched) if (!Object.values(serv.worlds).includes(world)) { watched.delete(world); worlds.delete(world) }
  })
}

declare global {
  interface Server {
    /**
     * Data of plugins in items, by name: anything JSON can hold. It stays with the item in windows, in creative, on the ground and in the save, and only items with the same data share a stack.
     * The client gets it too. `set` changes the item, `undefined` takes the data out.
     */
    itemData: {
      get: (item: Item | null | undefined, name: string) => any
      set: (item: Item, name: string, data: unknown) => void
    }
    /** Data of single blocks that is saved with the world, see docs/blocks.md */
    blockData: {
      /** Gives blocks their own data. Once for each kind of data, any time: blocks in loaded chunks get theirs at once. */
      register: <T>(type: BlockDataType<T>) => BlockDataAccess<T>
      /** puts the data of the block at `position` into its own item (`toItem`), other items stay as they are */
      itemWithData: (world: CustomWorld, position: Position, item: Item) => Item
      /** @internal */
      has: (world: CustomWorld, position: Position) => boolean
      /** @internal */
      update: (world: CustomWorld, position: Position, cause?: BlockCause) => void
      /** @internal takes the data away without dropping anything */
      take: (world: CustomWorld, position: Position) => Entry | undefined
      /** @internal */
      watch: (world: CustomWorld) => void
    }
  }
}
