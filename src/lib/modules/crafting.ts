/** The crafting table. The crafting itself (also of the 2x2 grid in the inventory) is in `windowClicks.ts`. */
export const server = (serv: Server) => {
  serv.once('asap', () => {
    serv.onBlockInteraction(serv.mcData.blocksByName.crafting_table.name, ({ player }) => {
      player.openCustomWindow({
        inventoryType: serv.supportFeature('village&pillageInventoryWindows') ? 'minecraft:crafting' : 'minecraft:crafting_table',
        title: { translate: 'container.crafting' },
        windowSlots: {},
        rules: { crafting: { start: 1, width: 3 } }
      })
      return true
    })
  })
}
