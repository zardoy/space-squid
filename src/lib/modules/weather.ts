// reasons of game_state_change
const START_RAINING = 1
const STOP_RAINING = 2
/** How strong it is, 0 to 1. Without it clients show no rain. */
const RAIN_LEVEL = 7

export const server = function (serv: Server) {
  serv.commands.add({
    base: 'weather',
    info: 'Sets the weather.',
    usage: '/weather <clear|rain>',
    tab: ['weather', 'number'],
    op: true,
    parse (str) {
      const args = str.split(' ')
      if (args.length !== 1) { return false }

      const condition = args[0]
      if (['clear', 'rain'].indexOf(condition) === -1) { return false }

      return { condition }
    },
    action ({ condition }) {
      const isRaining = condition === 'rain'
      serv.raining = isRaining
      serv._writeAll('game_state_change', { reason: isRaining ? START_RAINING : STOP_RAINING, gameMode: 0 })
      serv._writeAll('game_state_change', { reason: RAIN_LEVEL, gameMode: isRaining ? 1 : 0 })
    }
  })
}
declare global {
  interface Server { raining?: boolean }
}
