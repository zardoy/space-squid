interface Options<Column> {
  /** How many chunks are loaded or generated at the same time. */
  atOnce: number
  load: (x: number, z: number) => Promise<Column | undefined>
  /** false when the player has the chunk or went on meanwhile */
  wanted: (x: number, z: number) => boolean
  send: (x: number, z: number, column: Column) => Promise<unknown>
  /** for a chunk that is no longer wanted when it is there */
  release?: (x: number, z: number) => void
}

/**
 * Loads the chunks of a player in the given order and sends each one as soon as it is there, one at a time. A new list replaces the rest
 * of the last one, but what is on the way still arrives: a fast player gets a new list more often than a busy generator makes a chunk, and
 * got no chunks at all when every list waited for its own first chunk.
 */
export class ChunkSender<Column> {
  /** they never reject */
  private readonly onTheWay = new Map<string, Promise<unknown>>()
  private lastSend: Promise<unknown> = Promise.resolve()

  constructor (private readonly options: Options<Column>) {}

  /** Resolves when all are sent, or soon after `signal` was aborted. `pause`: ms after each chunk. */
  async sendAll (chunks: Array<[number, number]>, pause = 0, signal?: AbortSignal) {
    const all: Array<Promise<void>> = []
    for (const [x, z] of chunks) {
      while (this.onTheWay.size >= this.options.atOnce) await Promise.race(this.onTheWay.values())
      if (signal?.aborted) return
      const key = `${x},${z}`
      if (this.onTheWay.has(key) || !this.options.wanted(x, z)) continue
      const chunk = this.deliver(x, z, pause)
      this.onTheWay.set(key, chunk.catch(() => {}).then(() => this.onTheWay.delete(key)))
      all.push(chunk)
    }
    // those of the list before too: the caller wants to know when the player has everything
    await Promise.all([...all, ...this.onTheWay.values()])
  }

  private async deliver (x: number, z: number, pause: number) {
    const column = await this.options.load(x, z)
    if (!column) return
    const turn = this.lastSend.then(async () => {
      if (!this.options.wanted(x, z)) {
        this.options.release?.(x, z)
        return
      }
      await this.options.send(x, z, column)
      if (pause) await new Promise(resolve => setTimeout(resolve, pause))
    })
    this.lastSend = turn.catch(() => {})
    await turn
  }
}
