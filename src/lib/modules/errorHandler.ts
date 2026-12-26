const watched = new WeakSet<Server>()

export const player = function (_player: Player, serv: Server) {
  // once for the server, not for everyone who joins
  if (watched.has(serv)) return
  watched.add(serv)

  function unhandledRejection (promise) {
    serv.warn('-------------------------------')
    serv.warn('Please report this flying-squid! This is bug (mabye)')
    serv.warn('Unhandled rejection warning!')
    serv.warn('Error: ' + (promise.stack ?? promise))
    serv.warn('Report this error here: https://github.com/PrismarineJS/flying-squid/issues')
    serv.warn('-------------------------------')
    serv.emit('unhandledRejectionWarning')
  }

  function uncaughtException (err) {
    serv.err('-------------------------------')
    serv.err('Please report this flying-squid! This is bug (mabye)')
    serv.err('Something went wrong!')
    serv.err('Error: ' + (err.stack ?? err))
    serv.err('Report this error here: https://github.com/PrismarineJS/flying-squid/issues')
    serv.err('-------------------------------')
    serv.emit('crash')
    serv.quit(`Internal server error. ${err}`)
  }

  process.on('unhandledRejection', unhandledRejection)
  process.on('uncaughtException', uncaughtException)
  // a server that has ended would stay in memory with its worlds
  serv.cleanupFunctions.push(() => {
    process.removeListener('unhandledRejection', unhandledRejection)
    process.removeListener('uncaughtException', uncaughtException)
  })
}
