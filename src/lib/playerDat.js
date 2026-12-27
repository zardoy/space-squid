//@ts-check
import { saveComponents } from './itemComponents'

import { promises } from 'fs'
import { Vec3 } from 'vec3'
import { parse, writeUncompressed } from 'prismarine-nbt'
import long from 'long'
import { gzip } from 'node-gzip'
import { promisify } from 'util'
import { toNBT } from './convertInventorySlotId'

// In-memory storage for player data when worldFolder is falsey
const inMemoryStorage = new Map()

const nbtParse = promisify(parse)

const playerDefaults = {
  health: 20,
  food: 20,
  heldItemSlot: 0
}

/**
 * @param {string} uuid
 * @param {() => Promise<Vec3>} getSpawnPoint
 * @param {string | false} worldFolder
 * @param {boolean} useInMemoryStorage
 */
async function read (uuid, getSpawnPoint, worldFolder, useInMemoryStorage) {
  const newPlayerData = async () => {
    return {
      player: { ...playerDefaults, ...{ position: (await getSpawnPoint()).clone() } },
      inventory: [],
      new: true
    }
  }

  if (!worldFolder) {
    const storedData = inMemoryStorage.get(uuid)
    if (storedData) {
      return {
        ...storedData,
        new: false
      }
    }
    return await newPlayerData()
  }

  await saving.get(uuid)?.catch(() => {})
  try {
    const data = await readFile(uuid, worldFolder)
    if (!data) return newPlayerData()
    /** @type {any} */
    const playerData = data.value
    return {
      player: {
        health: playerData.Health.value,
        food: playerData.foodLevel.value,
        gameMode: playerData.playerGameType.value,
        xp: playerData.XpTotal.value,
        heldItemSlot: playerData.SelectedItemSlot.value,
        dimension: playerData.Dimension.value,
        position: new Vec3(playerData.Pos.value.value[0], playerData.Pos.value.value[1], playerData.Pos.value.value[2]),
        yaw: playerData.Rotation.value.value[0],
        pitch: playerData.Rotation.value.value[1],
        onGround: Boolean(playerData.OnGround.value),
        flying: Boolean(playerData.abilities.value.flying.value),
        // bed (Java: SpawnX/Y/Z + SpawnDimension) set in the overworld
        ...(playerData.SpawnX && playerData.SpawnY && playerData.SpawnZ && (!playerData.SpawnDimension || /overworld$/.test(playerData.SpawnDimension.value))
          ? { bedSpawn: new Vec3(playerData.SpawnX.value, playerData.SpawnY.value, playerData.SpawnZ.value) }
          : {})
      },
      inventory: playerData.Inventory.value.value.map(nbtItem => {
        if (nbtItem?.tag && !nbtItem.tag.name) nbtItem.tag.name = ''
        return nbtItem
      }),
      enderItems: playerData.EnderItems?.value?.value ?? [],
      new: false
    }
  } catch (e) {
    console.warn(`The saved data of player ${uuid} cannot be used:`, e)
    return newPlayerData()
  }
}

/** the save of a player that is running, so that two never write the same file */
const saving = new Map()

/** the parsed file of a player, or the previous one when it is damaged (a save that was cut off); undefined when there is none */
async function readFile (uuid, worldFolder) {
  for (const suffix of ['.dat', '.dat_old']) {
    const file = `${worldFolder}/playerdata/${uuid}${suffix}`
    let content
    try {
      content = await promises.readFile(file)
    } catch (e) {
      continue
    }
    try {
      return await nbtParse(content)
    } catch (e) {
      console.warn(`${file} is damaged:`, e)
    }
  }
}

/** one of the two files is complete at any moment */
async function writeFile (uuid, worldFolder, data) {
  const content = await gzip(writeUncompressed(data))
  for (const suffix of ['.dat_old', '.dat']) await promises.writeFile(`${worldFolder}/playerdata/${uuid}${suffix}`, content)
}

function playerInventoryToNBT (player, theFlattening) {
  const nbtInventory = []
  const slots = player.slotsToSave?.() ?? player.inventory.slots
  slots.forEach((item, slot) => {
    if (item) {
      const nbtItem = {
        Slot: {
          type: 'byte',
          value: toNBT(slot)
        },
        id: {
          type: 'string',
          value: `minecraft:${item.name}`
        },
        Count: {
          type: 'byte',
          value: item.count
        }
      }
      if (!theFlattening) {
        Object.assign(nbtItem, {
          Damage: {
            type: 'short',
            value: item.metadata
          }
        })
      } else if (item.nbt) {
        Object.assign(nbtItem, {
          tag: item.nbt
        })
      }
      saveComponents(item, nbtItem)
      nbtInventory.push(nbtItem)
    }
  })

  return nbtInventory
}

/**
 * @param {Player} player
 * @param {string | undefined} worldFolder
 * @param {boolean} snakeCase
 * @param {boolean} theFlattening
 * @param {boolean} useInMemoryStorage
 */
/** Dimension tag of the world the player is in: vanilla ids, `flyingsquid:<name>` for extra worlds */
function dimensionOf (player) {
  const w = player.world
  if (!w || w.worldName === 'overworld' || !w.worldName) return 'minecraft:overworld'
  if (w.worldName === 'nether' && w.environment === 'nether') return 'minecraft:the_nether'
  if (w.worldName === 'end' && w.environment === 'end') return 'minecraft:the_end'
  return `flyingsquid:${w.worldName}`
}

async function save (player, ...args) {
  const previous = saving.get(player.uuid)
  const current = (async () => {
    await previous?.catch(() => {})
    return saveNow(player, ...args)
  })()
  saving.set(player.uuid, current)
  try {
    return await current
  } finally {
    if (saving.get(player.uuid) === current) saving.delete(player.uuid)
  }
}

/** waits for the saves that are being written */
const savesDone = () => Promise.allSettled([...saving.values()])

async function saveNow (player, worldFolder, snakeCase, theFlattening, useInMemoryStorage) {
  if (worldFolder === undefined) {
    if (useInMemoryStorage) {
      const playerData = {
        player: {
          health: player.health,
          food: player.food,
          gameMode: player.gameMode,
          xp: player.xp,
          heldItemSlot: player.heldItemSlot,
          dimension: dimensionOf(player),
          position: player.position,
          yaw: player.yaw,
          pitch: player.pitch,
          onGround: player.onGround,
          flying: player.flying ?? 0,
          ...(player.bedSpawn ? { bedSpawn: player.bedSpawn.clone() } : {})
        },
        inventory: playerInventoryToNBT(player, theFlattening),
        enderItems: player.enderChestToNbt?.() ?? []
      }
      inMemoryStorage.set(player.uuid, playerData)
    }
    return
  }

  try {
    /** @type {any} */
    const newUncompressedData = await readFile(player.uuid, worldFolder)

    // todo remove this block of code
    newUncompressedData.value.Health.value = player.health
    newUncompressedData.value.foodLevel.value = player.food
    newUncompressedData.value.playerGameType.value = player.gameMode
    newUncompressedData.value.XpTotal.value = player.xp
    newUncompressedData.value.SelectedItemSlot.value = player.heldItemSlot
    newUncompressedData.value.Dimension = { type: 'string', value: dimensionOf(player) }
    newUncompressedData.value.Pos.value.value = [player.position.x, player.position.y, player.position.z]
    newUncompressedData.value.Rotation.value.value = [player.yaw, player.pitch]
    newUncompressedData.value.OnGround.value = Number(player.onGround)
    newUncompressedData.value.Inventory.value.value = playerInventoryToNBT(player, theFlattening)
    const ender = player.enderChestToNbt?.() ?? []
    newUncompressedData.value.EnderItems = ender.length ? { type: 'list', value: { type: 'compound', value: ender } } : { type: 'list', value: { type: 'end', value: [] } }
    newUncompressedData.value.abilities.value.flying.value = player.flying ?? 0
    if (player.bedSpawn) {
      newUncompressedData.value.SpawnX = { type: 'int', value: player.bedSpawn.x }
      newUncompressedData.value.SpawnY = { type: 'int', value: player.bedSpawn.y }
      newUncompressedData.value.SpawnZ = { type: 'int', value: player.bedSpawn.z }
      newUncompressedData.value.SpawnDimension = { type: 'string', value: 'minecraft:overworld' }
    } else {
      delete newUncompressedData.value.SpawnX; delete newUncompressedData.value.SpawnY; delete newUncompressedData.value.SpawnZ; delete newUncompressedData.value.SpawnDimension
    }

    await writeFile(player.uuid, worldFolder, newUncompressedData)

    return newUncompressedData
  } catch (e) {
    /** @type {any} */
    const newUncompressedData = getNewPlayerData(player, snakeCase, theFlattening)

    try {
      await promises.mkdir(`${worldFolder}/playerdata/`, { recursive: true })
    } catch (err) {
      // todo fix browserfs behavior instead
    }
    await writeFile(player.uuid, worldFolder, newUncompressedData)

    return newUncompressedData
  }
}

const getNewPlayerData = (player, snakeCase, theFlattening) => {
  // Get UUIDMost & UUIDLeast. mc-uuid-converter Copyright (c) 2020 Sol Toder https://github.com/AjaxGb/mc-uuid-converter under MIT License.
  const uuidBytes = new Uint8Array(16)
  const uuid = new DataView(uuidBytes.buffer)

  const hexText = player.uuid.includes('-')
    ? player.uuid.trim()
      .split('-')
      .map((g, i) => g.padStart([8, 4, 4, 4, 12][i], '0'))
      .join('')
    : player.uuid.trim().padStart(32, '0')
  uuid.setBigUint64(0, BigInt('0x' + hexText.substring(0, 16)), false)
  uuid.setBigUint64(8, BigInt('0x' + hexText.substring(16)), false)

  const UUIDMostLong = long.fromString(uuid.getBigInt64(0, false).toString(), false)
  const UUIDLeastLong = long.fromString(uuid.getBigInt64(8, false).toString(), false)

  const newUncompressedData = {
    type: 'compound',
    name: '',
    value: {
      HurtByTimestamp: {
        type: 'int',
        value: 0
      },
      SleepTimer: {
        type: 'short',
        value: 0
      },
      Attributes: {
        type: 'list',
        value: {
          type: 'compound',
          value: [
            {
              Base: {
                type: 'double',
                value: 20
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.max_health' : 'generic.maxHealth'
              }
            },
            {
              Base: {
                type: 'double',
                value: 0
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.knockback_resistance' : 'generic.knockbackResistance'
              }
            },
            {
              Base: {
                type: 'double',
                value: 0.10000000149011612
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.movement_speed' : 'generic.movementSpeed'
              }
            },
            {
              Base: {
                type: 'double',
                value: 0
              },
              Name: {
                type: 'string',
                value: 'generic.armor'
              }
            },
            {
              Base: {
                type: 'double',
                value: 0
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.armor_toughness' : 'generic.armorToughness'
              }
            },
            {
              Base: {
                type: 'double',
                value: 1
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.attack_damage' : 'generic.attackDamage'
              }
            },
            {
              Base: {
                type: 'double',
                value: 4
              },
              Name: {
                type: 'string',
                value: snakeCase ? 'generic.attack_speed' : 'generic.attackSpeed'
              }
            },
            {
              Base: {
                type: 'double',
                value: 0
              },
              Name: {
                type: 'string',
                value: 'generic.luck'
              }
            }
          ]
        }
      },
      Invulnerable: {
        type: 'byte',
        value: 0
      },
      FallFlying: {
        type: 'byte',
        value: 0
      },
      PortalCooldown: {
        type: 'int',
        value: 0
      },
      AbsorptionAmount: {
        type: 'float',
        value: 0
      },
      abilities: {
        type: 'compound',
        value: {
          invulnerable: {
            type: 'byte',
            value: 0
          },
          mayfly: {
            type: 'byte',
            value: 0
          },
          instabuild: {
            type: 'byte',
            value: 0
          },
          walkSpeed: {
            type: 'float',
            value: 0.10000000149011612
          },
          mayBuild: {
            type: 'byte',
            value: 1
          },
          flying: {
            type: 'byte',
            value: player.flying ?? 0
          },
          flySpeed: {
            type: 'float',
            value: 0.05000000074505806
          }
        }
      },
      FallDistance: {
        type: 'float',
        value: 0
      },
      recipeBook: {
        type: 'compound',
        value: {
          recipes: {
            type: 'list',
            value: {
              type: 'end',
              value: []
            }
          },
          isFilteringCraftable: {
            type: 'byte',
            value: 0
          },
          toBeDisplayed: {
            type: 'list',
            value: {
              type: 'end',
              value: []
            }
          },
          isGuiOpen: {
            type: 'byte',
            value: 0
          }
        }
      },
      DeathTime: {
        type: 'short',
        value: 0
      },
      XpSeed: {
        type: 'int',
        value: 0
      },
      XpTotal: {
        type: 'int',
        value: player.xp
      },
      playerGameType: {
        type: 'int',
        value: player.gameMode
      },
      seenCredits: {
        type: 'byte',
        value: 0
      },
      Motion: {
        type: 'list',
        value: {
          type: 'double',
          value: [
            0,
            -0.0784000015258789,
            0
          ]
        }
      },
      UUIDLeast: {
        type: 'long',
        value: [
          UUIDLeastLong.high,
          UUIDLeastLong.low
        ]
      },
      Health: {
        type: 'float',
        value: player.health
      },
      foodSaturationLevel: {
        type: 'float',
        value: 5
      },
      Air: {
        type: 'short',
        value: 300
      },
      OnGround: {
        type: 'byte',
        value: Number(player.onGround)
      },
      Dimension: {
        type: 'int',
        value: 0
      },
      Rotation: {
        type: 'list',
        value: {
          type: 'float',
          value: [
            player.yaw,
            player.pitch
          ]
        }
      },
      XpLevel: {
        type: 'int',
        value: 0
      },
      Score: {
        type: 'int',
        value: 0
      },
      UUIDMost: {
        type: 'long',
        value: [
          UUIDMostLong.high,
          UUIDMostLong.low
        ]
      },
      Sleeping: {
        type: 'byte',
        value: 0
      },
      Pos: {
        type: 'list',
        value: {
          type: 'double',
          value: [
            player.position.x,
            player.position.y,
            player.position.z
          ]
        }
      },
      Fire: {
        type: 'short',
        value: -20
      },
      XpP: {
        type: 'float',
        value: 0
      },
      EnderItems: {
        type: 'list',
        value: {
          type: 'end',
          value: []
        }
      },
      DataVersion: {
        type: 'int',
        value: 1343
      },
      foodLevel: {
        type: 'int',
        value: player.food
      },
      foodExhaustionLevel: {
        type: 'float',
        value: 0
      },
      HurtTime: {
        type: 'short',
        value: 0
      },
      SelectedItemSlot: {
        type: 'int',
        value: player.heldItemSlot
      },
      Inventory: {
        type: 'list',
        value: {
          type: 'compound',
          value: playerInventoryToNBT(player, theFlattening)
        }
      },
      foodTickTimer: {
        type: 'int',
        value: 0
      }
    }
  }

  return newUncompressedData
}

export { read, save, savesDone, playerDefaults, getNewPlayerData }

/** players of servers without a world folder are remembered as long as the process runs */
export const forgetPlayers = () => inMemoryStorage.clear()
