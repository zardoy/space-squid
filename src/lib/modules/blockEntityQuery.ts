import { Vec3 } from 'vec3'

/** Operators may read the data of any block in a loaded chunk, like in vanilla (F3 + I there). Others get no answer. */
export const player = (player: Player, serv: Server) => {
  player._client.on('query_block_nbt', ({ transactionId, location }: any) => {
    if (!player.op) return
    const pos = new Vec3(location.x, location.y, location.z), { world } = player
    // data of plugins is not for the client
    const entity = serv.blockData.has(world, pos) ? undefined : (world.getLoadedColumnAt(pos) as any)?.blockEntities?.[`${pos.x},${pos.y},${pos.z}`]
    player._client.write('nbt_query_response', { transactionId, nbt: entity && { type: 'compound', name: '', value: entity } })
  })
}
