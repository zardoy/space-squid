const MAX_HEALTH = 20
/** Vanilla's speed for a fed player: half a heart every 4 seconds */
const REGENERATION_TICKS = 80

export const server = function (serv: Server) {
  const ticksHurt = new WeakMap<Player, number>()

  // Without hunger in the game health always regenerates. `/gamerule naturalRegeneration false` turns it off.
  serv.on('tick', () => {
    if ((serv.gamerules as any)?.naturalRegeneration === false) return
    for (const player of serv.players) {
      if (!(player.health > 0 && player.health < MAX_HEALTH)) {
        ticksHurt.delete(player)
        continue
      }
      const ticks = (ticksHurt.get(player) ?? 0) + 1
      if (ticks < REGENERATION_TICKS) {
        ticksHurt.set(player, ticks)
        continue
      }
      ticksHurt.delete(player)
      player.updateHealth(Math.min(MAX_HEALTH, player.health + 1))
    }
  })
}

export const player = function (player: Player, serv: Server) {
  function sendHealthPacket () {
    player._client.write('update_health', {
      food: player.food,
      foodSaturation: player.foodSaturation,
      health: player.health
    })
  }

  player.updateHealth = (health) => {
    player.health = health
    sendHealthPacket()
  }

  player.updateFood = (food) => {
    player.food = food
    sendHealthPacket()
  }

  player.updateFoodSaturation = (foodSaturation) => {
    player.foodSaturation = foodSaturation
    sendHealthPacket()
  }
}
declare global {
  interface Player {
    /** @internal */
    health: number
    /** @internal */
    food: number
    /** @internal */
    foodSaturation: number

    /** Updates the player's health and sends the relevant packet. */
    "updateHealth": (health: number) => void
    /** Updates the player's food and sends the relevant packet. */
    "updateFood": (food: number) => void
    /** Updates the player's food saturation and sends the relevant packet. */
    "updateFoodSaturation": (foodSaturation: number) => void
  }
}
