import { Vec3 } from 'vec3'

export const player = function (player: Player, serv: Server) {
  player._client.on('client_command', async (data) => {
    let actionId

    if (serv.supportFeature('respawnIsPayload')) {
      actionId = data.payload
    } else if (serv.supportFeature('respawnIsActionId')) {
      actionId = data.actionId
    }

    if (actionId === 0) {
      player.position = await player.respawnPosition()
      player.behavior('requestRespawn', {}, () => {
        // the respawn point is in the overworld: a player who died in another world (nether, end, /mv world) really changes the world, not only the client's dimension
        const switchingWorld = player.world !== serv.overworld
        if (switchingWorld) {
          player._unloadAllChunks()
          player.world = serv.overworld
        }
        player._client.write('respawn', serv.supportFeature('spawnRespawnWorldDataField') ? { worldState: serv.worldState(serv.overworld, player.gameMode, player.prevGameMode, 0), copyMetadata: 0 } : {
          previousGameMode: player.prevGameMode,
          dimension: serv.supportFeature('dimensionIsAWorld') ? {
            type: 'compound',
            name: '',
            value: {
              name: {
                type: 'string',
                value: 'minecraft:overworld'
              },
              bed_works: {
                type: 'byte',
                value: 1
              },
              shrunk: {
                type: 'byte',
                value: 0
              },
              piglin_safe: {
                type: 'byte',
                value: 0
              },
              has_ceiling: {
                type: 'byte',
                value: 0
              },
              has_skylight: {
                type: 'byte',
                value: 1
              },
              infiniburn: {
                type: 'string',
                value: 'minecraft:infiniburn_overworld'
              },
              ultrawarm: {
                type: 'byte',
                value: 0
              },
              ambient_light: {
                type: 'float',
                value: 0
              },
              logical_height: {
                type: 'int',
                value: player.world['height'] ?? 256
              },
              min_y: {
                type: 'int',
                value: player.world['min_y'] ?? 0
              },
              height: {
                type: 'int',
                value: player.world['height'] ?? 256
              },
              has_raids: {
                type: 'byte',
                value: 1
              },
              natural: {
                type: 'byte',
                value: 1
              },
              respawn_anchor_works: {
                type: 'byte',
                value: 0
              }
            }
          } : serv.supportFeature('dimensionIsAString') ? serv.dimensionNames[0] : 0,
          worldName: serv.dimensionNames[0],
          difficulty: serv.difficulty,
          hashedSeed: serv.hashedSeed,
          gamemode: player.gameMode,
          levelType: 'default',
          isDebug: false,
          isFlat: false,
          copyMetadata: false
        })
        player.sendSelfPosition()
        player.food = 20
        player.foodSaturation = 5.0
        player.updateHealth(20)
        player.nearbyEntities = []
        player.updateAndSpawn()
        if (switchingWorld) player.sendMap().catch((err) => setTimeout(() => { throw err }))
      })
    }
  })
}
declare global {
  interface PlayerBehaviorInputMap {
    'requestRespawn': {
      _input: {
        previousGameMode: number
        dimension: number
      }
    }
  }
}