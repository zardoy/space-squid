import once from '@tootallnate/once'
import { savesDone } from '../playerDat'

export const server = function (serv: Server) {
  serv.quit = async (reason = 'Server closed') => {
    serv.cleanupFunctions.forEach(fn => {
      try {
        fn?.()
      } catch (err) {
        serv.err('[quit] Error in cleanup function: ' + err)
      }
    })
    // listen first: a connection without a network ends at once
    await Promise.all([...serv.players].map((player) => {
      const disconnected = once(player, 'disconnected')
      player.kick(reason)
      return disconnected
    }))
    const closed = once(serv._server, 'close' as any)
    serv._server.close()
    await closed
    // players are saved when they leave
    await savesDone()
  }
}

export const player = function (player: Player, serv: Server, { worldFolder }: Options) {
  player.despawnEntities = entities => player._client.write('entity_destroy', {
    entityIds: entities.map(e => e.id)
  })

  player._client.on('end', async (endReason) => {
    if (!player.disconnected) {
      player._unloadAllChunks?.()
      if (player.username) {
        serv.broadcast(serv.color.yellow + player.username + ' left the game.')
        player.bridge.player_info({
          action: {
            remove_player: true,
          },
          data: [{
            uuid: player.uuid
          }]
        })
        player.nearbyPlayers().forEach(otherPlayer => otherPlayer.despawnEntities([player]))
        player.emit('disconnected', endReason)
      }

      delete serv.entities[player.id]
      const index = serv.players.indexOf(player)
      if (index > -1) {
        serv.players.splice(index, 1)
      }
      delete serv.uuidToPlayer[player.uuid]
      player.disconnected = true
    }

    player.save?.()
  })
}
declare global {
  interface Server {
    /**
     * Stop and dispose the server
     */
    "quit": (reason?: string) => Promise<void>
  }
  interface Player {
    /** @internal */
    "despawnEntities": (entities: any) => void
  }
}
