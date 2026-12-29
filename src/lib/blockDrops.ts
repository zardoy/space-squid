import type { Block } from 'prismarine-block'
import type { Item } from 'prismarine-item'

/** How many items a block gives without silk touch, from the vanilla loot tables. Those of minecraft-data are wrong for everything random, and for slabs they are those of the double one. */
const DROP_COUNTS: Record<string, [least: number, most: number]> = {
  clay: [4, 4], snow_block: [4, 4], bookshelf: [3, 3], ender_chest: [8, 8], campfire: [2, 2], redstone_ore: [4, 5], lapis_ore: [4, 9], copper_ore: [2, 5], nether_gold_ore: [2, 6],
  glowstone: [2, 4], sea_lantern: [2, 3], melon: [3, 7]
}
function dropCount (block: string) {
  const [least, most] = DROP_COUNTS[block.replace(/^(deepslate|lit)_/, '')] ?? [1, 1]
  return least + Math.floor(Math.random() * (most - least + 1))
}

/** What a broken block gives: item ids and counts, random like in vanilla */
export function blockDrops (serv: Server, block: Block, tool?: Item | null): Array<{ id: number, count?: number }> {
  const { mcData } = serv
  if (typeof mcData.blockLoot === 'undefined') return [{ id: serv.supportFeature('theFlattening') ? block.drops?.[0] as number : block.type }]
  // signs, torches and heads on a wall, copper doors and others are not in that list
  if (!mcData.blockLoot[block.name]) return [...new Set((block.drops ?? []) as number[])].filter(id => id).map(id => ({ id, count: 1 }))
  let enchants: { name: string; lvl: number }[] | undefined
  try {
    enchants = tool?.enchants
  } catch (e) {
  }
  const silkTouch = enchants?.map(enchant => enchant.name).includes('silk_touch')
  const drops = (mcData.blockLoot?.[block.name]?.drops ?? []).filter(drop => !(drop[`${silkTouch ? 'noS' : 's'}ilkTouch`] ?? false))
  // the listed chances only count the entries of a table: leaves would give everything every time
  const leaves = /_leaves$/.test(block.name)
  const flint = Math.random() < 0.1
  const keep = (item: string) => {
    if (block.name === 'gravel' && !silkTouch) return (item === 'flint') === flint
    if (!leaves) return true
    if (silkTouch || tool?.name === 'shears') return /_leaves$/.test(item)
    if (/_leaves$/.test(item)) return false
    return Math.random() < (item === 'stick' ? 0.02 : item === 'apple' ? 0.005 : item === 'jungle_sapling' ? 0.025 : 0.05)
  }
  return drops.filter(drop => keep(drop.item)).map(drop => ({
    id: mcData.itemsByName[drop.item].id,
    count: drop.item === block.name ? 1 : dropCount(block.name)
  }))
}
