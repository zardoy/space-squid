import { expect, test } from 'vitest'
import MinecraftData from 'minecraft-data'
import PrismarineBlock from 'prismarine-block'
import UserError from './user_error'
import { blockMatchesArgument, blockStateProperties, completeBlockArgument, parseBlockArgument } from './blockArgument'

const VERSION = '1.20.1'
const registry = MinecraftData(VERSION) as any
const Block = (PrismarineBlock as any)(VERSION)

test('a bare name gives the default state', () => {
  expect(parseBlockArgument(registry, 'stone').stateId).toBe(registry.blocksByName.stone.defaultState)
  expect(parseBlockArgument(registry, 'minecraft:ladder').stateId).toBe(registry.blocksByName.ladder.defaultState)
  expect(parseBlockArgument(registry, 'ladder[]').stateId).toBe(registry.blocksByName.ladder.defaultState)
})

test('properties give the same state id as prismarine-block', () => {
  const cases: Array<[string, Record<string, any>]> = [
    ['ladder[facing=west]', { facing: 'west', waterlogged: false }],
    ['ladder[facing=east,waterlogged=true]', { facing: 'east', waterlogged: true }],
    ['redstone_wire[power=15,east=side]', { power: 15, east: 'side', north: 'none', south: 'none', west: 'none' }],
    ['oak_log[axis=x]', { axis: 'x' }],
    ['candle[lit=true,candles=3]', { lit: true, candles: 3, waterlogged: false }],
    ['minecraft:furnace[ lit = true , facing = south ]', { lit: true, facing: 'south' }]
  ]
  for (const [arg, props] of cases) {
    const name = arg.replace(/^minecraft:/, '').split('[')[0]!
    expect(parseBlockArgument(registry, arg).stateId, arg).toBe(Block.fromProperties(registry.blocksByName[name].id, props, 0).stateId)
  }
})

test('state ids decode back to their properties', () => {
  const { stateId } = parseBlockArgument(registry, 'ladder[facing=west]')
  expect(blockStateProperties(registry.blocksByName.ladder, stateId)).toEqual({ facing: 'west', waterlogged: 'false' })
})

test('wrong blocks, properties and values are user errors naming what is allowed', () => {
  expect(() => parseBlockArgument(registry, 'not_a_block')).toThrow(UserError)
  expect(() => parseBlockArgument(registry, 'ladder[color=red]')).toThrow(/has no property "color" \(it has facing, waterlogged\)/)
  expect(() => parseBlockArgument(registry, 'ladder[facing=up]')).toThrow(/allowed: north, south, west, east/)
  expect(() => parseBlockArgument(registry, 'ladder[facing]')).toThrow(UserError)
  expect(() => parseBlockArgument(registry, 'ladder[facing=west,facing=east]')).toThrow(/twice/)
  expect(() => parseBlockArgument(registry, 'stone[axis=x]')).toThrow(/stone has no property "axis"$/)
})

test('blockMatchesArgument compares the block and only the written properties', () => {
  const westLadder = parseBlockArgument(registry, 'ladder[facing=west]').stateId
  expect(blockMatchesArgument(registry, parseBlockArgument(registry, 'ladder'), westLadder)).toBe(true)
  expect(blockMatchesArgument(registry, parseBlockArgument(registry, 'ladder[facing=west]'), westLadder)).toBe(true)
  expect(blockMatchesArgument(registry, parseBlockArgument(registry, 'ladder[facing=east]'), westLadder)).toBe(false)
  expect(blockMatchesArgument(registry, parseBlockArgument(registry, 'stone'), westLadder)).toBe(false)
})

test('completion walks name -> [ -> property= -> value , or ]', () => {
  expect(completeBlockArgument(registry, 'lad')).toContain('ladder')
  expect(completeBlockArgument(registry, 'ladder')).toContain('ladder[')
  expect(completeBlockArgument(registry, 'stone')).not.toContain('stone[')
  expect(completeBlockArgument(registry, 'ladder[')).toEqual(['ladder[facing=', 'ladder[waterlogged='])
  expect(completeBlockArgument(registry, 'ladder[facing=')).toEqual([
    'ladder[facing=north,', 'ladder[facing=north]',
    'ladder[facing=south,', 'ladder[facing=south]',
    'ladder[facing=west,', 'ladder[facing=west]',
    'ladder[facing=east,', 'ladder[facing=east]'
  ])
  expect(completeBlockArgument(registry, 'ladder[facing=west,')).toEqual(['ladder[facing=west,waterlogged='])
  expect(completeBlockArgument(registry, 'ladder[facing=west,waterlogged=')).toEqual(['ladder[facing=west,waterlogged=true]', 'ladder[facing=west,waterlogged=false]'])
})
