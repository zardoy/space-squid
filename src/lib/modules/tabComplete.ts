import { snakeCase } from 'change-case'
import { completeBlockArgument } from '../blockArgument'

/** What a completion type gets besides the looked at block: the word being typed and the arguments before it. */
export type TabCompleteContext = {
  player?: Player
  lookedAtBlock?: { x: number, y: number, z: number } | null
  /** the word being completed (matches are filtered by it, and replace it in the client) */
  typed: string
  /** the arguments typed before it (the command name not included) */
  args: string[]
}

export type TabCompleteType = (lookedAtBlock: any, typed: string, ctx: TabCompleteContext) => string[] | undefined | null

/** Vanilla game rules, offered next to the ones the world has stored. */
const VANILLA_GAMERULES = [
  'announceAdvancements', 'commandBlockOutput', 'disableElytraMovementCheck', 'disableRaids', 'doDaylightCycle', 'doEntityDrops',
  'doFireTick', 'doImmediateRespawn', 'doInsomnia', 'doLimitedCrafting', 'doMobLoot', 'doMobSpawning', 'doPatrolSpawning',
  'doTileDrops', 'doTraderSpawning', 'doWeatherCycle', 'drowningDamage', 'fallDamage', 'fireDamage', 'forgiveDeadPlayers',
  'keepInventory', 'logAdminCommands', 'maxCommandChainLength', 'maxEntityCramming', 'mobGriefing', 'naturalRegeneration',
  'randomTickSpeed', 'reducedDebugInfo', 'sendCommandFeedback', 'showDeathMessages', 'spawnRadius', 'spectatorsGenerateChunks',
  'universalAnger'
]

/** Commands the player may run (op commands only for ops), by every name they answer to (aliases included). */
export function commandNamesFor (serv: Server, player?: Player): string[] {
  const names = new Set<string>()
  for (const [path, command] of Object.entries<any>(serv.commands.hash)) {
    if (path.includes(' ') || !command?.params?.base) continue
    if (command.params.op && player && !player.op) continue
    names.add(path)
  }
  return [...names]
}

export const server = function (serv: Server) {
  const types: Record<string, TabCompleteType> = {}

  serv.tabComplete = {
    types,
    add (id, cb) {
      types[id] = cb
    },
    matches (id, lookedAtBlock = null, typed = '', ctx = {}) {
      if (!id || !types[id]) return []
      const all = types[id]!(lookedAtBlock, typed, { typed, args: [], ...ctx }) ?? []
      return [...new Set(all.filter(match => typeof match === 'string' && match.startsWith(typed)))]
    },
    use () {
      // the old API answered the player that logged in last; completions are answered per player now (see `player` below)
    }
  }

  const add = (id: string, cb: TabCompleteType) => serv.tabComplete.add(id, cb)
  const mcData = () => serv.mcData as any

  add('player', () => serv.players.map(p => p.username))
  add('selector', () => ['@p', '@a', '@e', '@r', '@s', ...serv.players.map(p => p.username)])
  add('item', () => mcData().itemsArray.map(item => item.name))
  add('block', (_, typed) => completeBlockArgument(mcData(), typed))
  add('entity', () => mcData().entitiesArray.map(item => item.name))
  add('effect', () => mcData().effectsArray.map(item => snakeCase(item.name)))
  add('item_enchantment', () => (mcData().enchantmentsArray ?? []).map(e => e.name))
  add('sound', () => (mcData().soundsArray ?? Object.values(mcData().sounds ?? {})).map((s: any) => s.name).filter(Boolean))
  add('particle', () => (mcData().particlesArray ?? []).map((p: any) => String(p.id)))
  add('number', () => ['1'])
  add('boolean', () => ['true', 'false'])
  // free text (messages, reasons, new names): nothing to suggest, but the client gets an answer instead of a timeout
  add('text', () => [])
  add('command', (_, __, ctx) => commandNamesFor(serv, ctx.player))
  add('time', () => ['add', 'set', 'query'])
  add('timeValue', (_, __, ctx) => {
    if (ctx.args[0] === 'query') return ['daytime', 'gametime', 'day']
    if (ctx.args[0] === 'set') return ['day', 'noon', 'night', 'midnight', '1000', '6000', '13000', '18000']
    return ['100', '1000', '12000']
  })
  add('gamemode', () => ['survival', 'creative', 'adventure', 'spectator'])
  add('difficulty', () => ['peaceful', 'easy', 'normal', 'hard'])
  add('weather', () => ['clear', 'rain'])
  add('gamerule', () => [...new Set([...VANILLA_GAMERULES, ...Object.keys(serv.gamerules ?? {})])])
  add('setblockMode', () => ['replace', 'keep', 'destroy'])
  add('fillMode', () => ['replace', 'keep', 'hollow', 'outline', 'destroy'])
  // /fill ... replace <filter>
  add('fillFilter', (_, typed, ctx) => ctx.args[7] === 'replace' ? completeBlockArgument(mcData(), typed) : [])
  add('titleAction', () => ['title', 'subtitle', 'actionbar', 'times', 'clear', 'reset'])
  add('enderfight', () => ['start', 'reset', 'state'])
  add('axis', () => ['x', 'z'])
  add('world', () => Object.keys(serv.worlds ?? {}))
  add('mvAction', () => ['create', 'list', 'info', 'who', 'tp', 'remove'])
  // after /mv <action>: create takes a new name, list nothing, the others an existing world
  add('mvTarget', (_, __, ctx) => ['create', 'list'].includes(ctx.args[0]!) ? [] : Object.keys(serv.worlds ?? {}))
  add('mvEnvironment', (_, __, ctx) => ctx.args[0] === 'create' ? ['normal', 'nether', 'end'] : [])
  add('worldEnvironment', () => ['normal', 'nether', 'end'])
  add('recipeAction', () => ['list', 'info', 'new', 'set', 'regen', 'apply', 'edit', 'editor'])
  add('lootTable', () => (serv.containers?.gameData?.lootTableIds?.() ?? []).map(id => id.replace(/^minecraft:/, '')))
  add('xp', () => ['1', '10', '1L', '10L'])

  // coordinates: the looked at block's, or relative to the player
  const coordinate = (axis: 'x' | 'y' | 'z'): TabCompleteType => blockInfo => blockInfo ? [String(blockInfo[axis]), '~'] : ['~']
  add('blockX', coordinate('x'))
  add('blockY', coordinate('y'))
  add('blockZ', coordinate('z'))
  // /tp <player> | <x> <y> <z>
  add('playerOrX', blockInfo => [...serv.players.map(p => p.username), ...(blockInfo ? [String(blockInfo.x)] : []), '~'])
  const isCoordinate = (arg?: string) => !!arg && /^~?-?[\d.]*$/.test(arg)
  // /tp <x> <y> <z> | <target> <destination player | x y z>
  add('tpArg1', (blockInfo, typed, ctx) => isCoordinate(ctx.args[0]) ? types.blockY!(blockInfo, typed, ctx) : types.playerOrX!(blockInfo, typed, ctx))
  add('tpArg2', (blockInfo, typed, ctx) => {
    if (isCoordinate(ctx.args[0])) return types.blockZ!(blockInfo, typed, ctx)
    return isCoordinate(ctx.args[1]) ? types.blockY!(blockInfo, typed, ctx) : []
  })
  add('warps', () => (serv.warps ?? []).map(w => w.name))
}

export const player = function (player: Player, serv: Server) {
  const send = (matches: string[]) => {
    player._client.write('tab_complete', {
      matches: !serv.supportFeature('tabCompleteHasAToolTip') ? matches : matches.map(match => ({ match, tooltip: '' }))
    })
  }

  player._client.on('tab_complete', function (data) {
    const text: string = data.text ?? ''
    const words = text.split(' ')
    const typed = words[words.length - 1]!
    const lookedAtBlock = data.lookedAtBlock || data.block || null
    if (!text.startsWith('/')) {
      send(serv.tabComplete.matches('player', null, typed, { player }))
      return
    }

    const name = words[0]!.slice(1)
    if (words.length === 1) {
      send(commandNamesFor(serv, player).map(cmd => `/${cmd}`).filter(cmd => cmd.startsWith(text)))
      return
    }

    const found = serv.commands.find(name)
    if (!found || (found[0].params.op && !player.op)) {
      send([])
      return
    }
    const args = words.slice(1, -1)
    send(serv.tabComplete.matches(serv.commands.tab(name, args.length), lookedAtBlock, typed, { player, lookedAtBlock, args }))
  })
}

declare global {
  interface Server {
    /** `serv.tabComplete` holds the argument types commands complete with (`tab: ['blockX', 'block', ...]` in `serv.commands.add`)
     *
     * You can provide your types:
     * ```js
     * serv.tabComplete.add('tabId', (lookedAtBlock, typed, { args, player }) => {
     *   return ['some', 'values', 'in array', 'ONLY STRINGS!']
     * })
     * ```
     */
    'tabComplete': {
      types: Record<string, TabCompleteType>
      add: (id: string, cb: TabCompleteType) => void
      /** the completions of a type for the word being typed */
      matches: (id: string | undefined, lookedAtBlock?: any, typed?: string, ctx?: Partial<TabCompleteContext>) => string[]
      /** @deprecated does nothing; completions are answered per player */
      use: (id?: any, otherData?: any, existingContent?: string) => void
    }
  }
}
