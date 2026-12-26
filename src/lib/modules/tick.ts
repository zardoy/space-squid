// setTimeout is at least 4 ms in browsers when it is repeated
const nextTask = () => new Promise<void>(resolve => { typeof setImmediate === 'function' ? setImmediate(resolve) : setTimeout(resolve, 0) })

export const server = function (serv: Server) {
  serv.tickCount = 0
  serv.lastTickTime = 0

  let ticksPerSecond = 20
  serv.setTickInterval = perSecond => {
    ticksPerSecond = perSecond
    serv.stopTickInterval()

    serv.tickInterval = serv.setInterval(() => {
      serv.tickCount++
      const t = Date.now()
      let time = (t - serv.lastTickTime) / 1000
      if (time > 100) time = 0
      serv.emit('tick', time, serv.tickCount)
      serv.lastTickTime = t
    }, 1000 / ticksPerSecond)
  }

  serv.stopTickInterval = () => {
    if (serv.tickInterval) clearInterval(serv.tickInterval)
    serv.tickInterval = null
  }

  let running: Promise<void> = Promise.resolve()
  serv.runTicks = count => {
    const run = async () => {
      const { tickInterval } = serv
      serv.stopTickInterval()
      for (let i = 0; i < count; i++) {
        serv.emit('tick', 1 / 20, ++serv.tickCount)
        // what the tick started (blocks, entities) is done before the next one
        await nextTask()
      }
      serv.lastTickTime = Date.now()
      if (tickInterval && !serv.tickInterval) serv.setTickInterval(ticksPerSecond)
    }
    running = running.then(run)
    return running
  }

  serv.setTickInterval(20)
}
declare global {
  interface Server {
    /** @internal */
    tickInterval: any
    /** Total number of ticks that have passed since the start of the world.
     * Best to use with modulo (e.g. Something every 10 seconds is `serv.tickCount % 20*10 === 0`)
     */
    'tickCount': number
    /** @internal */
    'lastTickTime': number
    /** Resets tick interval to occur `ticksPerSecond` times per second.
     *
     * Use {@link stopTickInterval `server.stopTickInterval()`} if you want but this method already calls that and you can use `serv.doDaylightCycle` to stop it anyway.
     */
    'setTickInterval': (ticksPerSecond: any) => void
    /** Stops the ticks until {@link setTickInterval `server.setTickInterval(20)`}. */
    "stopTickInterval": () => void
    /**
     * Runs this many ticks now, one after another, as fast as they go: time passes at once (tests, a skipped night). The interval, if there is one, waits meanwhile.
     * Only what counts ticks is faster, not what looks at the clock (`Date.now()`, timers).
     */
    "runTicks": (count: number) => Promise<void>
  }
}
