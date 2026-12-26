import { BUILTIN_RECIPES } from 'minecraft-worldgen/dist/recipe/builtin'

/** `preset` of the noise generator -> vanilla's noise settings */
export const PRESET_SETTINGS: Record<string, string> = {
  default: 'minecraft:overworld', amplified: 'minecraft:amplified', large_biomes: 'minecraft:large_biomes', caves: 'minecraft:caves', floating_islands: 'minecraft:floating_islands'
}
/** what `preset` can be: vanilla's settings and the built-in recipes */
export const NOISE_PRESETS = [...Object.keys(PRESET_SETTINGS), ...Object.keys(BUILTIN_RECIPES)]
/** a world type of its own, saved in level.dat by this name */
export const isNoisePreset = (name: string | undefined): name is string => !!name && name !== 'default' && NOISE_PRESETS.includes(name)
