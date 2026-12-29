import { Vec3 } from 'vec3'
import { blockDrops } from '../blockDrops'
import type { CustomWorld } from '../modules/world'
import { DOWN, DX, DY, DZ, EAST, NORTH, SIDES, SOUTH, stateWith, UP, WEST, type BlockTable, type Kind, type StateInfo } from './blocks'
import { Places } from './places'

/** What one kind of block does. `update`: it or something next to it has changed. `tick`: the time it has asked for with `schedule` is over. */
export interface Part {
  update?: (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) => void
  tick?: (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) => void
  /** what is in it, or in the container next to it, has changed */
  contents?: (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) => void
  /** another block is here now */
  removed?: (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) => void
  /** what a comparator reads */
  read?: (circuit: Circuit, x: number, y: number, z: number, block: StateInfo) => number
}
export type Parts = Partial<Record<Kind, Part>>
/** of a plugin: called when a block of this name or one next to it has changed */
export type UpdateHandler = (world: CustomWorld, block: any) => unknown

interface Scheduled { x: number, y: number, z: number, name: string, tick: number, priority: number, dead?: boolean }
interface Wire { x: number, y: number, z: number, block: StateInfo, power: number, external: number }
type Place = [x: number, y: number, z: number]

const HORIZONTAL = [NORTH, SOUTH, WEST, EAST]
/** wires that are solved in one go, the rest comes right after */
const WIRES = 4096
/** things that may fall off in one tick, more of them are just gone */
const DROPS = 100
const columnKey = (cx: number, cz: number) => `${cx},${cz}`

/**
 * Everything in one world that reacts to its neighbours: redstone, and the blocks of plugins (`serv.onBlockUpdate`).
 *
 * Fast: it only reads loaded chunks, never waits, and a block that has to look at its neighbours several times at once does it once.
 * Safe: a tick stops at its limits and goes on in the next one. A machine that is too big gets slow, not the server.
 */
export class Circuit {
  now = 0
  private column: any
  private columnX = NaN
  private columnZ = NaN
  private readonly cell = new Vec3(0, 0, 0)

  /** x, y, z of the blocks that have to look, first come first served */
  private queue: number[] = []
  private head = 0
  private readonly queued = new Places<true>()
  private readonly wires = new Places<Place>()
  private readonly later = new Map<number, Scheduled[]>()
  private readonly scheduled = new Places<Scheduled>()
  private due: Scheduled[] = []
  private dueHead = 0
  /** by column: blocks that need a chunk which is not loaded. They stay as they are until it comes */
  private readonly waiting = new Map<string, Places<Place>>()
  private readonly shown = new Map<string, { cx: number, cz: number, places: Places<Place> }>()
  /** what comparators give */
  readonly levels = new Places<number>()
  /** wires do not count: power for wire does not come from wire through a block */
  private quiet = false
  /** the wires are solved, only others have to hear of it */
  private wiresDone = false
  private drops = 0

  constructor (
    readonly serv: Server, readonly world: CustomWorld, readonly table: BlockTable,
    private readonly parts: Parts, private readonly handlers: ReadonlyMap<string, UpdateHandler>
  ) { }

  // ---------------------------------------------------------------- blocks
  /** nothing: the chunk is not loaded */
  at (x: number, y: number, z: number): StateInfo | undefined {
    const cx = x >> 4, cz = z >> 4
    if (cx !== this.columnX || cz !== this.columnZ) {
      this.column = (this.world as any).getLoadedColumn(cx, cz)
      this.columnX = cx
      this.columnZ = cz
    }
    if (!this.column) return
    const { cell } = this
    cell.x = x & 15
    cell.y = y
    cell.z = z & 15
    return this.table(this.column.getBlockStateId(cell))
  }
  next (x: number, y: number, z: number, side: number) { return this.at(x + DX[side], y + DY[side], z + DZ[side]) }
  /** writes a state in a loaded chunk. The players get it at the end of the tick */
  set (x: number, y: number, z: number, state: number) {
    void this.serv.writeBlock(this.world, new Vec3(x, y, z), state).catch(err => { this.failed(err) })
    this.show(x, y, z)
  }
  change (x: number, y: number, z: number, block: StateInfo, values: Record<string, string | number | boolean>) {
    const state = stateWith(block, values)
    if (state !== block.state) this.set(x, y, z, state)
  }
  /** it has nothing to stand on any more */
  fall (x: number, y: number, z: number) {
    const place = new Vec3(x, y, z), block = this.world.getLoadedColumnAt(place)?.getBlock(new Vec3(x & 15, y, z & 15))
    this.set(x, y, z, 0)
    if (!block || (this.serv.gamerules as any)?.doTileDrops === false || this.drops++ >= DROPS) return
    const items = blockDrops(this.serv, block as any, undefined).filter(({ id }) => id !== undefined).map(({ id, count = 1 }) => new this.serv.PrismarineItem(id, count))
    this.serv.containers.dropStacks?.(this.world, place, items)
  }
  stands (x: number, y: number, z: number, block: StateInfo) {
    if (block.fixed < 0 || block.props.half === 'upper') return true
    const base = this.next(x, y, z, block.fixed)
    return !base || !!(base.sturdy >> (block.fixed ^ 1) & 1) || block.fixed === DOWN && (block.kind === 'torch' || block.kind === 'plate') && /_(fence|wall)$/.test(base.name)
  }
  failed (err: unknown) { this.serv.emit('error', err as Error) }

  // ---------------------------------------------------------------- power
  private weakAt (x: number, y: number, z: number, block: StateInfo, side: number) {
    if (!block.emits || this.quiet && block.kind === 'wire') return 0
    return block.kind === 'comparator' && block.weak[side] ? this.level(x, y, z, block) : block.weak[side]
  }
  /** the power this block gives into the block at its `side`, also into a full one that passes it on */
  strongAt (x: number, y: number, z: number, block: StateInfo, side: number) {
    return block.strong[side] && this.weakAt(x, y, z, block, side)
  }
  /** the power that comes from the block at `side`, its own or what goes through it */
  powerFrom (x: number, y: number, z: number, side: number) {
    x += DX[side]; y += DY[side]; z += DZ[side]
    const block = this.at(x, y, z)
    if (!block) return 0
    let power = this.weakAt(x, y, z, block, side ^ 1)
    if (!block.conducts) return power
    for (let i = 0; i < 6 && power < 15; i++) {
      const source = this.next(x, y, z, i)
      if (source?.emits) power = Math.max(power, this.strongAt(x + DX[i], y + DY[i], z + DZ[i], source, i ^ 1))
    }
    return power
  }
  power (x: number, y: number, z: number, except = -1) {
    let power = 0
    for (let side = 0; side < 6 && power < 15; side++) if (side !== except) power = Math.max(power, this.powerFrom(x, y, z, side))
    return power
  }
  /** what a comparator reads from the block here, -1: nothing */
  read (x: number, y: number, z: number, block: StateInfo): number {
    if (block.holds) return this.serv.containerPower(this.world, new Vec3(x, y, z))
    return (block.kind && this.parts[block.kind]?.read?.(this, x, y, z, block)) ?? block.read
  }
  /** what a comparator gives, when it is on */
  private level (x: number, y: number, z: number, block: StateInfo) {
    const known = this.levels.get(x, y, z)
    if (known !== undefined) return known
    // after its chunk was loaded
    const { quiet } = this
    this.quiet = false
    this.levels.set(x, y, z, 0)
    const level = this.compare(x, y, z, block)
    this.levels.set(x, y, z, level)
    this.quiet = quiet
    return level
  }
  compare (x: number, y: number, z: number, block: StateInfo) {
    const { facing } = block, back = this.next(x, y, z, facing)
    if (!back) return 0
    let input = back.kind === 'wire' ? back.power : this.powerFrom(x, y, z, facing)
    const bx = x + DX[facing], bz = z + DZ[facing], read = this.read(bx, y, bz, back)
    if (read >= 0) input = read
    else if (input < 15 && back.conducts) {
      const behind = this.next(bx, y, bz, facing), through = behind ? this.read(bx + DX[facing], y, bz + DZ[facing], behind) : -1
      if (through >= 0) input = through
    }
    const side = this.fromTheSides(x, y, z, block)
    return block.props.mode === 'subtract' ? Math.max(0, input - side) : side > input ? 0 : input
  }
  /** the strongest input at the sides of a repeater (only other repeaters and comparators count) or a comparator */
  fromTheSides (x: number, y: number, z: number, { kind, facing }: StateInfo) {
    let power = 0
    for (const side of facing < WEST ? [WEST, EAST] : [NORTH, SOUTH]) {
      const block = this.next(x, y, z, side)
      if (!block?.emits) continue
      if (kind === 'comparator' && block.kind === 'source') return 15
      if (kind === 'comparator' && block.kind === 'wire') power = Math.max(power, block.power)
      else if (kind === 'comparator' || block.kind === 'repeater' || block.kind === 'comparator') power = Math.max(power, this.strongAt(x + DX[side], y, z + DZ[side], block, side ^ 1))
    }
    return power
  }

  // ---------------------------------------------------------------- who has to look
  /** the block here looks at its neighbours, in this tick or the next one */
  ask (x: number, y: number, z: number, block = this.at(x, y, z)) {
    if (!block) return
    if (block.kind === 'wire') { if (!this.wiresDone) this.wires.set(x, y, z, [x, y, z]) }
    else if ((block.kind && this.parts[block.kind]?.update || this.handlers.has(block.name)) && !this.queued.has(x, y, z)) {
      this.queued.set(x, y, z, true)
      this.queue.push(x, y, z)
    }
  }
  private around (x: number, y: number, z: number) { for (let side = 0; side < 6; side++) this.ask(x + DX[side], y + DY[side], z + DZ[side]) }
  /** who gets power from here. Pistons and the like also take what comes to the place above them */
  gives (x: number, y: number, z: number, before: StateInfo, after: StateInfo) {
    for (let side = 0; side < 6; side++) {
      const nx = x + DX[side], ny = y + DY[side], nz = z + DZ[side]
      this.ask(nx, ny, nz)
      if ((before.strong[side] || after.strong[side]) && this.at(nx, ny, nz)?.conducts) this.around(nx, ny, nz)
      if (side === UP) continue
      const below = this.at(nx, ny - 1, nz)
      if (below?.kind === 'piston' || below?.kind === 'dispenser') this.ask(nx, ny - 1, nz, below)
    }
  }
  /** a block was written, by whomever */
  changed (x: number, y: number, z: number, stateBefore: number, stateAfter: number) {
    if (stateBefore === stateAfter) return
    const before = this.table(stateBefore), after = this.table(stateAfter)
    if (before.name !== after.name) {
      this.levels.delete(x, y, z)
      if (before.kind && before.kind !== after.kind) this.parts[before.kind]?.removed?.(this, x, y, z, before)
    }
    this.ask(x, y, z, after)
    if (before.emits || after.emits) this.gives(x, y, z, before, after)
    else this.around(x, y, z)
    for (let side = 0; side < 6; side++) {
      const block = this.next(x, y, z, side)
      // it looks here
      if (block?.kind === 'observer' && block.facing === (side ^ 1) && !block.on) this.schedule(x + DX[side], y + DY[side], z + DZ[side], 2)
    }
    if ((before.kind === 'wire') !== (after.kind === 'wire')) {
      for (const side of HORIZONTAL) for (const dy of [-1, 1]) if (this.at(x + DX[side], y + dy, z + DZ[side])?.kind === 'wire') this.ask(x + DX[side], y + dy, z + DZ[side])
    }
    if (before.read !== after.read) this.contents(x, y, z)
  }
  /** what a comparator reads here is another value now */
  contents (x: number, y: number, z: number, alone = false) {
    const here = this.at(x, y, z)
    if (!here) return
    if (here.holds) {
      this.hearsOfContents(x, y, z)
      for (let side = 0; side < 6; side++) this.hearsOfContents(x + DX[side], y + DY[side], z + DZ[side])
    }
    for (const side of HORIZONTAL) {
      const nx = x + DX[side], nz = z + DZ[side], block = this.at(nx, y, nz)
      if (block?.kind === 'comparator') this.ask(nx, y, nz, block)
      else if (block?.conducts && this.next(nx, y, nz, side)?.kind === 'comparator') this.ask(nx + DX[side], y, nz + DZ[side])
    }
    // the other half of a chest
    if (!alone && (here.props.type === 'left' || here.props.type === 'right')) {
      const [dx, dz] = [-DZ[here.facing], DX[here.facing]], sign = here.props.type === 'left' ? 1 : -1
      this.contents(x + dx * sign, y, z + dz * sign, true)
    }
  }
  private hearsOfContents (x: number, y: number, z: number) {
    const block = this.at(x, y, z)
    if (block?.kind) this.parts[block.kind]?.contents?.(this, x, y, z, block)
  }

  /** `tick` of the block here in so many ticks. False when it waits for one already, `sooner` replaces that one if it comes later */
  schedule (x: number, y: number, z: number, ticks: number, { priority = 0, sooner = false } = {}) {
    const block = this.at(x, y, z), tick = this.now + Math.max(1, Math.ceil(ticks)), old = this.scheduled.get(x, y, z)
    if (!block) return false
    if (old && old.name === block.name && !(sooner && tick < old.tick)) return false
    if (old) old.dead = true
    const entry = { x, y, z, name: block.name, tick, priority }
    this.scheduled.set(x, y, z, entry)
    const list = this.later.get(tick)
    if (list) list.push(entry)
    else this.later.set(tick, [entry])
    return true
  }
  isScheduled (x: number, y: number, z: number) { return this.scheduled.get(x, y, z)?.name === this.at(x, y, z)?.name }

  // ---------------------------------------------------------------- a tick
  /** Nothing to do, now and later */
  get idle () { return !this.wires.size && this.head === this.queue.length && this.dueHead === this.due.length && !this.later.size && !this.shown.size }
  /** returns false when it had to stop at `until` (`performance.now()`) or after `most` blocks */
  run (now: number, until: number, most: number) {
    this.now = now
    this.columnX = NaN
    this.drops = 0
    const list = this.later.get(now)
    if (list) {
      this.later.delete(now)
      // what comes first of those with the same priority stays first
      this.due = this.due.slice(this.dueHead).concat(list.sort((a, b) => a.priority - b.priority))
      this.dueHead = 0
    }
    let count = 0, finished = true
    while (true) {
      if (count >= most || (count & 31) === 31 && performance.now() > until) { finished = false; break }
      count++
      try {
        if (this.wires.size) count += this.solveWires()
        else if (this.head < this.queue.length) this.updateNext()
        else if (this.dueHead < this.due.length) this.tickNext()
        else break
      } catch (err) {
        this.quiet = this.wiresDone = false
        this.failed(err)
      }
    }
    this.flush()
    return finished
  }
  private updateNext () {
    const x = this.queue[this.head], y = this.queue[this.head + 1], z = this.queue[this.head + 2]
    this.head += 3
    if (this.head === this.queue.length) { this.queue = []; this.head = 0 } else if (this.head > 30_000) { this.queue = this.queue.slice(this.head); this.head = 0 }
    this.queued.delete(x, y, z)
    const block = this.at(x, y, z)
    if (!block || this.waits(x, y, z)) return
    const handler = this.handlers.get(block.name)
    if (handler) this.callHandler(handler, x, y, z)
    if (!block.kind) return
    if (!this.stands(x, y, z, block)) this.fall(x, y, z)
    else this.parts[block.kind]?.update?.(this, x, y, z, block)
  }
  private tickNext () {
    const entry = this.due[this.dueHead++], { x, y, z } = entry
    if (this.dueHead === this.due.length) { this.due = []; this.dueHead = 0 }
    if (entry.dead) return
    this.scheduled.delete(x, y, z)
    const block = this.at(x, y, z)
    if (block?.name === entry.name && block.kind && !this.waits(x, y, z)) this.parts[block.kind]?.tick?.(this, x, y, z, block)
  }
  private callHandler (handler: UpdateHandler, x: number, y: number, z: number) {
    const place = new Vec3(x, y, z), block: any = this.world.getLoadedColumnAt(place)?.getBlock(new Vec3(x & 15, y, z & 15))
    block.position = place
    const result = handler(this.world, block)
    if (result instanceof Promise) result.catch(err => { this.failed(err) })
  }
  /** It is at the edge of a chunk whose neighbour is not loaded: nobody knows what comes from there. It looks again when it is. */
  private waits (x: number, y: number, z: number) {
    const west = (x - 2) >> 4, east = (x + 2) >> 4, north = (z - 2) >> 4, south = (z + 2) >> 4
    if (west === east && north === south) return false
    for (const cx of west === east ? [west] : [west, east]) {
      for (const cz of north === south ? [north] : [north, south]) {
        if ((this.world as any).getLoadedColumn(cx, cz)) continue
        const key = columnKey(cx, cz)
        let places = this.waiting.get(key)
        if (!places) this.waiting.set(key, places = new Places())
        places.set(x, y, z, [x, y, z])
        return true
      }
    }
    return false
  }

  // ---------------------------------------------------------------- wire
  /**
   * Power in wires, like light: first those lose their power that have it from nowhere any more, then it spreads again from what is left. Only wires that a change can
   * reach are looked at, however long the line is, and each is written once.
   */
  private solveWires () {
    const known = new Places<Wire | undefined>(), asked: Wire[] = [], dark: Wire[] = []
    const wireAt = (x: number, y: number, z: number): Wire | undefined => {
      let wire = known.get(x, y, z)
      if (!wire) {
        const block = this.at(x, y, z)
        if (block?.kind !== 'wire') return
        known.set(x, y, z, wire = { x, y, z, block, power: block.power, external: -1 })
      }
      return wire
    }
    const places: Place[] = []
    for (const place of this.wires.values()) if (places.push(place) >= WIRES) break
    for (const [x, y, z] of places) this.wires.delete(x, y, z)
    // all of them first: what falls off carries nothing
    for (const [x, y, z] of places) {
      const block = this.at(x, y, z)
      if (block?.kind === 'wire' && !this.stands(x, y, z, block)) this.fall(x, y, z)
    }
    for (const [x, y, z] of places) {
      const block = this.at(x, y, z)
      if (block?.kind === 'wire' && !this.waits(x, y, z)) asked.push(wireAt(x, y, z)!)
    }

    /** wires that give power to this one (`into`) or get it from here. Up and down a full block, but not down from glass and the like */
    const linked = ({ x, y, z }: Wire, into: boolean, found: (wire: Wire) => void) => {
      const above = this.at(x, y + 1, z)?.conducts, below = this.at(x, y - 1, z)?.conducts
      for (const side of HORIZONTAL) {
        const nx = x + DX[side], nz = z + DZ[side], block = this.at(nx, y, nz)
        if (!block) continue
        if (block.kind === 'wire') found(wireAt(nx, y, nz)!)
        const up = !above && (!into || block.conducts) && wireAt(nx, y + 1, nz)
        if (up) found(up)
        const down = !block.conducts && (into || below) && wireAt(nx, y - 1, nz)
        if (down) found(down)
      }
    }
    const wanted = (wire: Wire) => {
      if (wire.external < 0) {
        this.quiet = true
        wire.external = this.power(wire.x, wire.y, wire.z)
        this.quiet = false
      }
      let power = wire.external
      if (power < 15) linked(wire, true, from => { power = Math.max(power, from.power - 1) })
      return power
    }

    for (const wire of asked) {
      if (!wire.power || wanted(wire) >= wire.power) continue
      const stack: Array<[Wire, number]> = [[wire, wire.power]]
      wire.power = 0
      dark.push(wire)
      while (stack.length) {
        const [from, had] = stack.pop()!
        linked(from, false, to => {
          if (!to.power || to.power >= had) return
          stack.push([to, to.power])
          to.power = 0
          dark.push(to)
        })
      }
    }
    const spread: Wire[][] = Array.from({ length: 16 }, () => [])
    for (const wire of [...dark, ...asked]) {
      const power = wanted(wire)
      if (power > wire.power) spread[power].push(wire)
    }
    for (let power = 15; power > 0; power--) {
      for (const wire of spread[power]) {
        if (wire.power >= power) continue
        wire.power = power
        linked(wire, false, to => { if (to.power < power - 1) spread[power - 1].push(to) })
      }
    }

    for (const wire of asked) wire.block = this.table(stateWith(wire.block, this.shape(wire)))
    this.wiresDone = true
    for (const wire of known.values()) {
      const { x, y, z, block, power } = wire!, state = power === block.power ? block.state : stateWith(block, { power })
      if (state !== this.at(x, y, z)!.state) this.set(x, y, z, state)
    }
    this.wiresDone = false
    return known.size
  }
  /** where a wire goes: `side`, `up` a wall or `none` */
  private shape ({ x, y, z, block }: Wire) {
    const covered = this.at(x, y + 1, z)?.conducts, ways: string[] = []
    for (const side of HORIZONTAL) {
      const nx = x + DX[side], nz = z + DZ[side], next = this.at(nx, y, nz)
      ways[side] = !next ? block.props[SIDES[side]] : !covered && (next.sturdy >> UP & 1 || next.name.endsWith('_trapdoor')) && this.at(nx, y + 1, nz)?.kind === 'wire'
        ? next.sturdy >> (side ^ 1) & 1 ? 'up' : 'side'
        : this.attracts(next, side) || !next.conducts && this.at(nx, y - 1, nz)?.kind === 'wire' ? 'side' : 'none'
    }
    const nowhere = HORIZONTAL.every(side => ways[side] === 'none')
    // alone it is a cross, or a dot if a player made one
    if (nowhere && HORIZONTAL.every(side => block.props[SIDES[side]] === 'none')) return {}
    const [north, south, west, east] = HORIZONTAL.map(side => ways[side] !== 'none')
    // with one end it is a line
    if (!north && !south) { if (!west) ways[WEST] = 'side'; if (!east) ways[EAST] = 'side' }
    if (!west && !east) { if (!north) ways[NORTH] = 'side'; if (!south) ways[SOUTH] = 'side' }
    return Object.fromEntries(HORIZONTAL.map(side => [SIDES[side], ways[side]]))
  }
  private attracts ({ kind, facing, name }: StateInfo, side: number) {
    switch (kind) {
      case 'wire': case 'torch': case 'comparator': case 'lever': case 'button': case 'plate': case 'daylight': case 'source': return true
      case 'repeater': return facing === side || facing === (side ^ 1)
      case 'observer': return facing === side
    }
    return name === 'target'
  }

  // ---------------------------------------------------------------- chunks and players
  /** a chunk was loaded: what was running in it goes on */
  loaded (cx: number, cz: number) {
    this.columnX = NaN
    const column = (this.world as any).getLoadedColumn(cx, cz)
    column?.sections?.forEach((section: any, i: number) => {
      const palette = section?.palette ?? section?.data?.palette
      const states: number[] | undefined = palette ?? (section?.data?.value !== undefined ? [section.data.value] : undefined)
      if (!section || states && !states.some(state => this.table(state).kind)) return
      const bottom = (i + ((column.minY ?? 0) >> 4)) * 16
      for (let y = bottom; y < bottom + 16; y++) {
        for (let z = cz * 16; z < cz * 16 + 16; z++) {
          for (let x = cx * 16; x < cx * 16 + 16; x++) {
            const block = this.at(x, y, z)!
            if (block.kind && block.kind !== 'wire' || this.handlers.has(block.name)) this.levels.delete(x, y, z)
            if (block.kind && block.kind !== 'wire') this.ask(x, y, z, block)
            else if (block.kind && ((x + 1 & 15) < 2 || (z + 1 & 15) < 2)) {
              for (const side of HORIZONTAL) for (const dy of [-1, 0, 1]) this.askWire(x + DX[side], y + dy, z + DZ[side])
              this.askWire(x, y, z)
            }
          }
        }
      }
    })
    const key = columnKey(cx, cz), places = this.waiting.get(key)
    if (!places) return
    this.waiting.delete(key)
    for (const [x, y, z] of places.values()) this.ask(x, y, z)
  }
  private askWire (x: number, y: number, z: number) { if (this.at(x, y, z)?.kind === 'wire') this.ask(x, y, z) }
  unloaded (cx: number, cz: number) {
    this.columnX = NaN
    this.shown.delete(columnKey(cx, cz))
  }

  /** the players see the block that is here at the end of the tick */
  show (x: number, y: number, z: number) {
    const cx = x >> 4, cz = z >> 4, key = columnKey(cx, cz)
    let column = this.shown.get(key)
    if (!column) this.shown.set(key, column = { cx, cz, places: new Places() })
    column.places.set(x, y, z, [x, y, z])
  }
  private flush () {
    if (!this.shown.size) return
    const { version } = this.serv.mcData, together = version['>=']('1.16.2'), players = this.serv.players.filter(player => player.world === this.world)
    for (const [key, { places }] of this.shown) {
      const near = players.filter(player => player.loadedChunks[key])
      if (!near.length) continue
      const sections = new Map<number, Place[]>()
      for (const place of places.values()) {
        const section = sections.get(place[1] >> 4)
        if (section) section.push(place)
        else sections.set(place[1] >> 4, [place])
      }
      for (const [sectionY, cells] of sections) {
        if (cells.length < 3 || !together) {
          for (const [x, y, z] of cells) {
            const type = this.at(x, y, z)?.state
            if (type !== undefined) for (const player of near) player.sendBlock(new Vec3(x, y, z), type)
          }
          continue
        }
        const records = cells.map(([x, y, z]) => (this.at(x, y, z)?.state ?? 0) * 4096 + ((x & 15) << 8 | (z & 15) << 4 | y & 15))
        const packet = { chunkCoordinates: { x: cells[0][0] >> 4, y: sectionY, z: cells[0][2] >> 4 }, notTrustEdges: true, records }
        for (const player of near) player._client.write('multi_block_change', packet)
      }
    }
    this.shown.clear()
  }
}
