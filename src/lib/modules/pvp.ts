import { placeOf } from '../command'
import { Vec3 } from 'vec3'

import chalk from 'chalk'
import { weaponDamage } from './mobs'
import UserError from '../user_error'
import { mobSound } from '../mobSounds'

const MAX_ATTACK_DISTANCE = 4 // Maximum reach in blocks
const ATTACK_COOLDOWN_MS = 250 // Minimum time between attacks
const DEFAULT_KNOCKBACK = new Vec3(0, 0.4, 0) // Base vertical knockback
const KNOCKBACK_MULTIPLIER = 8 // Horizontal knockback scaling

export const player = function (player: Player, serv: Server) {
  let lastAttackTime = 0

  function attackEntity (entityId: string | number) {
    const attackedEntity = serv.entities[entityId]
    if (!attackedEntity) return
    const attackedPlayer = attackedEntity.type === 'player' ? attackedEntity as Player : undefined
    // mobs (zombies, blazes, the ender dragon, end crystals, ...) can be hit too
    const attackedMob = attackedEntity.type === 'mob' || attackedEntity.name === 'end_crystal' ? attackedEntity : undefined
    if (!attackedPlayer && !attackedMob) return
    if (attackedMob && (attackedMob.dead || attackedMob.health === undefined)) return
    if (attackedPlayer && (attackedPlayer.gameMode === 1 || attackedPlayer.gameMode === 3 || attackedPlayer.invincible)) return

    // Anti-cheat: Distance check (big entities like the dragon are measured from their box, not their centre)
    const distance = player.position.distanceTo(attackedEntity.position) - (attackedMob ? Math.max(attackedMob.size?.x ?? 0, attackedMob.size?.y ?? 0) / 2 : 0)
    if (distance > MAX_ATTACK_DISTANCE) {
      return // Silently fail suspicious attacks
    }

    // Rate limiting
    const now = Date.now()
    if (now - lastAttackTime < ATTACK_COOLDOWN_MS) return
    lastAttackTime = now

    // Calculate knockback direction and strength
    const knockbackDir = attackedEntity.position.minus(player.position).normalize()
    const velocity = DEFAULT_KNOCKBACK.plus(knockbackDir.scaled(KNOCKBACK_MULTIPLIER))

    if (attackedMob) {
      // damage of the item in hand, a falling player hits critically
      const critical = !player.onGround && player.gameMode !== 1
      const damage = weaponDamage(player.inventory.slots[36 + player.heldItemSlot]?.name) * (critical ? 1.5 : 1)
      player.behavior('attack', { attackedEntity, velocity, damage }, (o) => {
        player.wearHeldItem('attack')
        attackedMob.attackedBy?.(player, o.damage ?? damage)
        serv.hurt(attackedMob, o.damage ?? damage, { source: player, from: player.position, knockback: 5 })
      })
      return
    }

    player.behavior('attack', {
      attackedEntity,
      velocity
    }, (o) => {
      player.wearHeldItem('attack')
      return o.attackedEntity.takeDamage(o)
    })
  }

  player._client.on('use_entity', ({ mouse, target } = {}) => {
    if (!serv.entities[target]) {
      let dragon = target - 1
      while (dragon >= target - 7 && !serv.entities[dragon]) {
        dragon--
      }
      if (serv.entities[dragon] && serv.entities[dragon].entityType === 63) { target = dragon }
    }
    if (mouse === 1) { attackEntity(target) }
  })
}

export const entity = function (entity: Entity, serv: Server) {
  entity.invincible = false

  entity.takeDamage = ({ sound, damage = 1, velocity = new Vec3(0, 0, 0), maxVelocity = new Vec3(4, 4, 4), animation = true, source }) => {
    if (entity.invincible) return
    entity.updateHealth(entity.health - damage)
    // (1.8 has no resource sounds, its clients get the old name)
    const hitSound = entity.type === 'player' || !entity.name || !serv.supportFeature('playsoundUsesResourceLocation')
      ? 'game.player.hurt'
      : mobSound(entity.name, entity.health <= 0 ? 'death' : 'hurt', (serv.mcData as any).soundsByName)
    serv.playSound(sound ?? hitSound, entity.world, entity.position)

    // Track last damage time for anti-cheat movement checks
    if (entity.type === 'player') {
      (entity as Player).lastDamageTime = Date.now()
    }

    entity.sendVelocity(velocity, maxVelocity)

    if (entity.health <= 0) {
      if (animation) {
        entity._writeOthers('entity_status', {
          entityId: entity.id,
          entityStatus: 3
        })
      }
      // mobs play their death animation, drop their loot and are removed a moment later (`die` in mobs.ts)
      if (entity.type !== 'player') { if (entity.die) entity.die(source); else delete serv.entities[entity.id] }
    } else if (animation) {
      entity._writeOthers('animation', {
        entityId: entity.id,
        animation: 1
      })
    }
  }
  entity.kill = (options = {}) => {
    entity.takeDamage({ damage: entity.health, ...options })
  }

  if (entity.type !== 'player') {
    entity.updateHealth = (health) => {
      entity.health = health
    }
  }
}

export const server = function (serv: Server) {
  serv.commands.add({
    base: 'kill',
    info: 'Kill entities',
    usage: '/kill <selector>|<player>',
    tab: ['selector'],
    op: true,
    parse (str) {
      return str || false
    },
    action (sel, ctx) {
      if (sel !== '') {
        if (serv.getPlayer(sel) !== null) {
          serv.getPlayer(sel).kill()
          serv.info(`Killed ${chalk.bold(sel)}`)
        } else {
          const place = placeOf(ctx), arr = serv.selectorString(sel, place?.position, place?.world)
          if (arr.length === 0) throw new UserError('Could not find player')
          arr.forEach(entity => {
            entity.kill()
            serv.info(`Killed ${chalk.bold(entity.type === 'player' ? (entity as Player).username : entity.name ?? '<unknown>')}`)
          })
        }
      } else {
        if (ctx.player) ctx.player.kill()
        else serv.err('Can\'t kill console')
      }
    }
  })

  serv.commands.add({
    base: 'damage',
    info: 'Applies damage to the specified entities',
    usage: '/damage',
    tab: ['player', 'number'],
    op: true,
    parse (string, ctx) {
      return string.split(' ') // todo validate
    },
    action (data, ctx) {
      const players = serv.getPlayers(data[0], placeOf(ctx))
      for (const player of players) {
        player.takeDamage({ damage: +data[1], })
      }
    },
  })
}
declare global {
  interface Player {
    /** Timestamp of last damage taken, used for movement anti-cheat */
    lastDamageTime?: number
  }

  interface Entity {
    /** Whether the entity is invincible to all damage */
    invincible: boolean
    /** How many half-hearts an entity has of health (e.g. Player has 20). Not really used for objects, only players and mobs. */
    health: number
    /** @internal */
    updateHealth: (health: number) => void
    /** * sound: Sound to play (default is game.player.hurt)
     * * damage: Damage to deal (default is based off player's weapon, player's potions, attackEntity's potions, and attackedEntity armor)
     * * velocity: Which way should attackedEntity move when hit
     * * maxVelocity: maxVelocity from consecutive hits
     * * animation: Play death/hit animation
     */
    'takeDamage': ({ sound, damage, velocity, maxVelocity, animation, source }: { sound?: string | undefined, damage?: number | undefined, velocity?: any, maxVelocity?: any, animation?: boolean | undefined, source?: Entity }) => void
    /** mobs: called when a player hits it, before the damage is applied */
    attackedBy?: (attacker: Player, damage: number) => void
    /** @internal */
    "kill": (options?: {}) => void
  }

  interface PlayerBehaviorInputMap {
    'attack': {
      _input: {
        attackedEntity: Entity
        velocity: Vec3

        sound?: string
        damage?: number
        maxVelocity?: Vec3
        animation?: boolean
      }
    }
  }
}
