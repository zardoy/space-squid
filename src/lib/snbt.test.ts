import { expect, test } from 'vitest'
import { parseSnbt } from './snbt'

test('data in commands', () => {
  expect(parseSnbt('{Command:"say \\"hi\\"", auto:1b, list:[1,2.5d], \'a b\': {c: true}}')).toEqual({ Command: 'say "hi"', auto: 1, list: [1, 2.5], 'a b': { c: 1 } })
  for (const bad of ['{', '{a}', '{a:}', '{a:"x}', '{a:1} b', '[1 2]', '{a:'.repeat(60)]) expect(() => parseSnbt(bad), bad).toThrow(/Invalid data/)
})
