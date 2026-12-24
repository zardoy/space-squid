import MinecraftData from 'minecraft-data'
import { expect, test } from 'vitest'
import { mobSound } from '../../src/lib/mobSounds'

test('mobs are hurt and die with their own sound', () => {
  const known = MinecraftData('1.21.4').soundsByName as any
  expect(['cow', 'zombie', 'cave_spider', 'mooshroom', 'ender_dragon', 'pufferfish', 'armor_stand'].map(name => mobSound(name, 'hurt', known))).toEqual([
    'entity.cow.hurt', 'entity.zombie.hurt', 'entity.spider.hurt', 'entity.cow.hurt', 'entity.ender_dragon.hurt', 'entity.puffer_fish.hurt', 'entity.generic.hurt'
  ])
  expect(mobSound('cow', 'death', known)).toBe('entity.cow.death')
  expect(mobSound('cave_spider', 'death')).toBe('entity.spider.death')
})
