import { expect, test } from 'vitest'
import { EventEmitter } from 'events'
import MinecraftData from 'minecraft-data'
import Command from '../command'
import { player as tabCompletePlayer, server as tabCompleteServer } from './tabComplete'

const VERSION = '1.20.1'

function setup ({ op = true } = {}) {
  const commands = new Command({})
  commands.add({ base: 'setblock', info: '', usage: '', op: true, tab: ['blockX', 'blockY', 'blockZ', 'block', 'setblockMode'], action: () => {} })
  commands.add({ base: 'teleport', aliases: ['/tp'], info: '', usage: '', op: true, tab: ['playerOrX', 'tpArg1', 'tpArg2', 'blockZ'], action: () => {} })
  commands.add({ base: 'mv', info: '', usage: '', op: true, tab: ['mvAction', 'mvTarget', 'mvEnvironment'], action: () => {} })
  commands.add({ base: 'version', info: '', usage: '', tab: [], action: () => {} })
  commands.add({ base: 'gamemode', aliases: ['/gm'], info: '', usage: '', op: true, tab: ['gamemode', 'player'], action: () => {} })

  const client = new EventEmitter() as any
  const written: any[] = []
  client.write = (name: string, data: any) => written.push({ name, data })
  const player = { username: 'Steve', op, _client: client } as any
  const serv = {
    commands,
    mcData: MinecraftData(VERSION),
    players: [player],
    worlds: { overworld: {}, nether: {}, flat: {} },
    gamerules: {},
    supportFeature: (f: string) => f === 'tabCompleteHasAToolTip'
  } as any
  tabCompleteServer(serv)
  tabCompletePlayer(player, serv)

  const complete = (text: string, lookedAtBlock: any = null): string[] => {
    written.length = 0
    client.emit('tab_complete', { text, lookedAtBlock })
    expect(written, `one answer for "${text}"`).toHaveLength(1)
    return written[0].data.matches.map((m: any) => m.match ?? m)
  }
  return { complete }
}

test('command names include aliases and hide op commands from non ops', () => {
  const { complete } = setup()
  expect(complete('/t')).toEqual(expect.arrayContaining(['/teleport', '/tp']))
  expect(complete('/g')).toEqual(expect.arrayContaining(['/gamemode', '/gm']))
  expect(setup({ op: false }).complete('/')).toEqual(['/version'])
})

test('every argument gets an answer, even with nothing to suggest (no client timeout)', () => {
  const { complete } = setup()
  expect(complete('/version ')).toEqual([])
  expect(complete('/setblock 1 2 3 stone replace extra ')).toEqual([])
  expect(complete('/nosuchcommand ')).toEqual([])
})

test('setblock: coordinates, block names, block states, mode', () => {
  const { complete } = setup()
  expect(complete('/setblock ', { x: 5, y: 64, z: -3 })).toEqual(['5', '~'])
  expect(complete('/setblock 5 ', { x: 5, y: 64, z: -3 })).toEqual(['64', '~'])
  expect(complete('/setblock 5 64 -3 lad')).toEqual(['ladder'])
  expect(complete('/setblock 5 64 -3 ladder[')).toEqual(['ladder[facing=', 'ladder[waterlogged='])
  expect(complete('/setblock 5 64 -3 ladder[facing=w')).toEqual(['ladder[facing=west,', 'ladder[facing=west]'])
  expect(complete('/setblock 5 64 -3 ladder[facing=west] ')).toEqual(['replace', 'keep', 'destroy'])
})

test('aliases complete like their command (/tp, /gm)', () => {
  const { complete } = setup()
  expect(complete('/tp ')).toEqual(['Steve', '~'])
  expect(complete('/tp Steve ')).toEqual(['Steve', '~'])
  expect(complete('/tp 1 ')).toEqual(['~'])
  expect(complete('/gm ')).toEqual(['survival', 'creative', 'adventure', 'spectator'])
  expect(complete('/gm creative ')).toEqual(['Steve'])
})

test('/mv: action, then worlds or environments', () => {
  const { complete } = setup()
  expect(complete('/mv ')).toEqual(['create', 'list', 'info', 'who', 'tp', 'remove'])
  expect(complete('/mv tp ')).toEqual(['overworld', 'nether', 'flat'])
  expect(complete('/mv create ')).toEqual([])
  expect(complete('/mv create skyblock ')).toEqual(['normal', 'nether', 'end'])
})
