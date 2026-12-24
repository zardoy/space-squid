/** mobs with the sounds of another one */
const SAME_AS: Record<string, string> = { cave_spider: 'spider', mooshroom: 'cow', giant: 'zombie', trader_llama: 'llama', pufferfish: 'puffer_fish' }
/** 1.12 and older: other names for the same mob (`irongolem`, `magmacube`: only the underscore is missing) */
const OLD_NAMES: Record<string, string> = { enderman: 'endermen', zombie_pigman: 'zombie_pig', villager_golem: 'irongolem', ocelot: 'cat' }

/** The sound of a mob that is hurt or dies: `entity.cow.hurt`. `known`: the sounds of the version, a generic sound is taken for a mob without its own. */
export const mobSound = (mob: string, what: 'hurt' | 'death', known?: Record<string, unknown>) => {
  const names = [SAME_AS[mob] ?? mob, mob.replace(/_/g, ''), OLD_NAMES[mob]].filter(Boolean).map(name => `entity.${name}.${what}`)
  if (!known) return names[0]
  return names.find(name => name in known) ?? `entity.generic.${what}`
}
