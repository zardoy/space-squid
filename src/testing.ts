import './lib/noConsole'
import { EventEmitter } from 'events'
import { Vec3 } from 'vec3'
import { forgetPlayers } from './lib/playerDat'
import { createMCServer, type FullPlayer, type FullServer, type InputOptions } from './index'

/** The protocol server without a socket: test clients are connected to the game directly. */
class MemoryServer extends EventEmitter {
  clients = {}
  constructor (public version: string) { super() }
  listen () { }
  close () { setImmediate(() => this.emit('close')) }
}
const settle = async () => { for (let i = 0; i < 3; i++) await new Promise(resolve => { setImmediate(resolve) }) }
const FACE_UP = 1
/** ms, the server ignores clicks that come faster than a mouse can */
const CLICK_PAUSE = 20

/** `Date.now()` is ahead of the real clock by the ticks that were run (50 ms each): what the server times with it (picking up items, digging, clicks) goes on too */
const clock = { now: Date.now, ahead: 0, users: 0 }
const useClock = () => { if (!clock.users++) Date.now = () => clock.now.call(Date) + clock.ahead }
const leaveClock = () => { if (!--clock.users) Date.now = clock.now }

/** A player as the server sees it. What a real client would send is sent with the methods, what it would receive is in `received`. */
export class TestClient {
  received: Array<{ name: string, params: any }> = []
  private sequence = 0
  /** @internal */
  connection: any
  player!: FullPlayer

  constructor (public serv: FullServer, username: string) {
    this.connection = Object.assign(new EventEmitter(), {
      version: serv.mcData.version.version,
      protocolVersion: serv.mcData.version.version,
      supportFeature: (name: any) => serv.mcData.supportFeature(name),
      isServer: true,
      username,
      uuid: `00000000-0000-0000-0000-${Buffer.from(username).toString('hex').slice(-12).padStart(12, '0')}`,
      latency: 0,
      state: 'play',
      socket: { remoteAddress: '127.0.0.1', remotePort: 0, listeners: () => [() => { }] },
      profile: { properties: [] },
      registerChannel () { },
      writeChannel () { },
      write: (name: string, params: any) => { this.received.push({ name, params }) },
      writeRaw () { },
      writeBundle () { },
      end: (reason?: string) => { this.connection.emit('end', reason) }
    })
  }

  /** A packet of the client. Resolves when the server has handled it, unless it waits for time or files. */
  async send (name: string, params: any = {}) {
    this.connection.emit(name, params, { name, params })
    await settle()
  }
  /** the newest packet of this name the server sent */
  last (name: string) { return this.received.findLast(packet => packet.name === name)?.params }

  /** walks there at once and tells the server, like a client does */
  async move (position: Vec3, onGround = true) {
    await this.confirmTeleport()
    await this.send('position', { x: position.x, y: position.y, z: position.z, onGround, flags: { onGround, hasHorizontalCollision: false } })
  }
  /** a client answers every teleport, the server ignores where it moves until then */
  async confirmTeleport () {
    const teleport = this.last('position')
    if (teleport && this.player.pendingTeleport) {
      await this.send('teleport_confirm', { teleportId: teleport.teleportId })
      const { x, y, z } = teleport
      await this.send('position', { x, y, z, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } })
    }
  }
  /** right click on a side of a block: opens it, or places what is in the hand */
  async clickBlock (position: Vec3, face = FACE_UP, cursor = new Vec3(0.5, 0.5, 0.5)) {
    clock.ahead += CLICK_PAUSE
    await this.send('block_place', {
      hand: 0, location: position.floored(), direction: face, cursorX: cursor.x, cursorY: cursor.y, cursorZ: cursor.z, insideBlock: false, worldBorderHit: false, sequence: ++this.sequence
    })
  }
  /** right click with the item in the hand */
  async useItem () {
    clock.ahead += CLICK_PAUSE
    await this.send('use_item', { hand: 0, sequence: ++this.sequence, rotation: { x: 0, y: 0 } })
  }
  /** breaks a block, without waiting as long as it takes */
  async dig (position: Vec3, face = FACE_UP) {
    const location = position.floored()
    for (const status of this.player.gameMode === 1 ? [0] : [0, 2]) await this.send('block_dig', { status, location, face, sequence: ++this.sequence })
  }
  /** a click in the open window, or in the inventory. mode 0 = click, 1 = with shift, 2 = number key, 4 = drop, 5 = drag, 6 = double click */
  async clickSlot (slot: number, mouseButton = 0, mode = 0) {
    await this.send('window_click', { windowId: this.windowId(), stateId: 0, slot, mouseButton, mode })
  }
  /** a button of the open window: a recipe of the stonecutter, an enchantment */
  async clickButton (button: number) {
    await this.send('enchant_item', { windowId: this.windowId(), enchantment: button })
  }
  async closeWindow () {
    await this.send('close_window', { windowId: this.windowId() })
  }
  async leave () {
    this.connection.end('left')
    await settle()
  }
  private windowId () { return this.player.windowId ?? 0 }
}

export interface TestServer extends FullServer {
  /** A player who has joined and stands at the spawn point. `client.player` is the player of the server. */
  join (username?: string): Promise<TestClient>
  /** Saves (with a `worldFolder`) and stops. */
  stop (): Promise<void>
  /** Errors the server has reported. `stop` throws the first one, empty the list if they are expected. */
  errors: Error[]
}

/**
 * A complete server in this process for tests: no network, a flat world, and time that only passes with `runTicks` (`Date.now()` too, timers do not).
 *
 * ```ts
 * const serv = await createTestServer({ version: '1.21.4' })
 * const { player, clickBlock } = await serv.join()
 * await serv.runTicks(200)
 * await serv.stop()
 * ```
 */
export async function createTestServer (options: InputOptions, prepare?: (serv: FullServer) => void): Promise<TestServer> {
  useClock()
  // what players of the server before had
  forgetPlayers()
  const serv = createMCServer({
    'online-mode': false,
    motd: 'test',
    'max-players': 20,
    'view-distance': 2,
    gameMode: 0,
    generation: { name: 'superflat', options: { seed: 1 } },
    startingPearls: false,
    noConsoleOutput: true,
    savingInterval: 0,
    ...options,
    Server: MemoryServer
  } as any) as TestServer
  serv.errors = []
  serv.on('error', (err: any) => { serv.errors.push(err) })
  serv.on('tick', () => { clock.ahead += 50 })
  prepare?.(serv)
  if (!serv.pluginsReady) await new Promise<void>(resolve => { serv.once('pluginsReady', () => resolve()) })
  serv.stopTickInterval()
  serv.join = async (username = 'player') => {
    const client = new TestClient(serv, username)
    const spawned = new Promise<void>(resolve => { serv.on('newPlayer' as any, (player: FullPlayer) => { if (player._client === client.connection) { client.player = player; player.once('spawned' as any, () => resolve()) } }) })
    const joining = serv._addPlayer(client.connection)
    await Promise.race([spawned, joining.then(() => { if (!client.player) throw serv.errors.at(-1) ?? new Error('Could not join') })])
    // the server waits for the first packet before it sends more of the world
    await client.send('position', { ...client.player.position, onGround: true, flags: { onGround: true, hasHorizontalCollision: false } })
    await joining
    return client
  }
  serv.stop = async () => {
    await Promise.all(serv.players.map(async player => player.save?.()))
    if (options.worldFolder) await serv.writeLevelDat()
    for (const world of Object.values(serv.worlds)) {
      world.stopSaving()
      await world.saveNow?.()
    }
    await serv.quit()
    leaveClock()
    if (serv.errors.length) throw serv.errors[0]
  }
  return serv
}
