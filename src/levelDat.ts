import fs from 'fs'
import { LevelDatWrite } from 'prismarine-provider-anvil/src/level'
import nbtModule from 'prismarine-nbt'
import { promisify } from 'util'
import zlib from 'zlib'

async function write (nbtData) {
  const data: any = await nbtModule.writeUncompressed(nbtData)
  return await promisify(zlib.gzip)(data)
}

/** NBT long as prismarine-nbt gives it: [high, low] signed int32s (low is read as signed, so it must be unsigned before combining) */
export function longArrayToNumberBigint (longArray: number[]): bigint {
  const [high, low] = longArray
  return BigInt.asIntN(64, (BigInt(high | 0) << 32n) | BigInt(low >>> 0))
}

export function longArrayToNumber (longArray: number[]) {
  return Number(longArrayToNumberBigint(longArray))
}

/** [high, low] signed int32s for an NBT long. An unsigned low (>= 2^31) can't be written and failed saving level.dat for about half of random seeds */
export const numberToLongArray = (num: bigint | number): [number, number] => {
  if (typeof num === 'number') num = BigInt(Math.trunc(num))
  return [Number(BigInt.asIntN(32, num >> 32n)), Number(BigInt.asIntN(32, num))]
}

export async function writeLevelDat (path: string, value: LevelDatWrite & { time?: number } & { GameRules }, oldLevelRaw?) {
  const nbt = {
    type: 'compound',
    name: '',
    value: {
      Data: {
        type: 'compound',
        value: {
          ...oldLevelRaw?.value?.Data?.value,
          GameRules: {
            type: 'compound',
            value: {
              ...oldLevelRaw?.value?.Data?.value.GameRules?.value,
              ...Object.fromEntries(Object.entries(value.GameRules ?? {}).map(([key, val]) => {
                return [key, {
                  type: 'string',
                  value: val ? 'true' : 'false'
                }]
              })),
            }
          },
          Version: {
            type: 'compound',
            value: {
              Name: {
                type: 'string',
                value: value.Version?.Name
              }
            }
          },
          LevelName: {
            type: 'string',
            value: value.LevelName ?? 'prismarine-world'
          },
          generatorName: {
            type: 'string',
            value: value.generatorName
          },
          version: {
            type: 'int',
            value: 19133
          },
          RandomSeed: {
            type: 'long',
            value: value.RandomSeed
          },
          allowCommands: {
            type: 'byte',
            value: (value.allowCommands ?? true) ? 1 : 0
          },
          DayTime: {
            type: 'long',
            value: numberToLongArray(value.time ?? 0)
          }
        }
      }
    }
  }
  const data = await write(nbt)
  await fs.promises.writeFile(path, data)
}
