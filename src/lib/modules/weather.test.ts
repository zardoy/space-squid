import { expect, test } from 'vitest'
import { server } from './weather'

test('/weather starts and stops the rain, with how strong it is', () => {
  const sent: Array<[number, number]> = []
  let command: any
  const serv = {
    commands: { add (added) { command = added } },
    _writeAll (name: string, { reason, gameMode }) { sent.push([reason, gameMode]) }
  } as any
  server(serv)
  command.action(command.parse('rain'))
  expect(serv.raining).toBe(true)
  expect(sent.splice(0)).toEqual([[1, 0], [7, 1]])
  command.action(command.parse('clear'))
  expect(serv.raining).toBe(false)
  expect(sent).toEqual([[2, 0], [7, 0]])
  expect(command.parse('snow')).toBe(false)
})
