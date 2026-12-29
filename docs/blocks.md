# Blocks with data, and machines that work with blocks

For plugins that add tanks, machines, robots and the like.

## Blocks that own data

`serv.blockData.register` gives blocks their own data. The server creates it when the block comes, saves and loads it with the chunk, and forgets it when the block or the chunk goes. No matter how: placed, dug, `/fill`, another plugin.

```ts
interface Tank { fluid: string, amount: number }

const tanks = serv.blockData.register<Tank>({
  id: 'myplugin:tank',            // name in the save, never change it
  blocks: ['copper_grate'],       // vanilla blocks or those of `registerContent`
  create: (place, { item }) => ({ fluid: 'water', amount: 0, ...serv.itemData.get(item, 'tank') }),
  toItem: ({ fluid, amount }, item) => { if (amount) serv.itemData.set(item, 'tank', { fluid, amount }) }
})

serv.onBlockInteraction('copper_grate', ({ block, player }) => {
  const tank = tanks.at(player.world, block.position)!
  tank.amount += 1000
  tanks.changed(player.world, block.position)   // or it is not saved
  return true
})
```

- `at(world, position)` is the data itself, not a copy. Nothing in a chunk that is not loaded, or when another block is there.
- `changed(world, position)` costs nothing, call it after every change. The data is read when the chunk is really written.
- `all()` goes through all of them in loaded chunks: `{ world, position, block, data }`.

What else a type can have:

| | |
|---|---|
| `toItem(data, item)` | puts the data into the item of a block that is dug. `create` takes it out again. |
| `contents(data)` | items that fall out when the block goes, for example what is in its slots |
| `save(data)`, `load(saved, place)` | for data that is more than JSON: a `Map`, a class. Without them the data is saved as it is. |
| `upgrade(nbt, place)` | reads block entities with this `id` that something else has written |
| `added(data, place, how)` | `how` is `placed`, `loaded` or `moved` |
| `removed(data, place, how)` | `how` is `broken`, `unloaded` or `moved` |

A block that changes only its state (`lit`, `facing`) keeps its data. If `load` throws, the server warns, the block works without data and what is saved stays as it is.

## Data of items

`serv.itemData.set(item, name, data)` puts anything JSON can hold into an item, `serv.itemData.get(item, name)` reads it. It stays with the item in windows, in creative, on the ground and in the save. Only items with the same data share a stack, so leave the data out where it says nothing: an empty tank is a plain item.

`set` changes the item. The client can see the data, so do not put secrets into it.

## Machines that break, place and move

The same as a player does, with the same protection (`serv.isBlockAllowed`), but nobody has to be there. Give `player` if somebody is responsible.

```ts
// everything the block gave, with what was in it. Without `drop: false` it falls on the ground
const items = await serv.breakBlock(world, position, { tool: new serv.PrismarineItem(pickaxe.id, 1), drop: false })
if (!items) return // bedrock, air, protected

// false when something or somebody is in the way. The count of the item stays, that is yours
if (await serv.placeBlock(world, position, item, { facing: 'east' })) item.count--

// with its data and what is in it, at once
serv.moveBlock(world, from, to)
```

`moveBlock` returns false when the way is not free, protected or not loaded, and then nothing has changed. It also refuses half of a door, bed, tall plant, double chest or pushed out piston, because the other half would stay behind.

`breakBlock` leaves blocks alone that cannot be broken (hardness -1), `moveBlock` moves them too, bedrock as well. Check `serv.mcData.blocksByName[name].hardness` first if your machine should not.

## setBlock

In a loaded chunk the block is there right after the call, `await` is only needed for chunks that may not be loaded:

```ts
void serv.setBlock(world, position, stateId)
world.getLoadedColumnAt(position).getBlockStateId(local) // stateId
```

The world tells its listeners in the same moment (`world.on('blockUpdate', (before, after) => …)`). Blocks that a listener sets are written at once too, but their events come after the current one, so they can set off each other as long as they like.

## When a block or its neighbour changes

```ts
serv.onBlockUpdate('copper_grate', (world, block) => {
  // on the next tick after this block, or one of the six next to it, has changed. The chunk is loaded
})
```

Several changes at once are one call, so read the world as it is and do not count the calls. It is not called for blocks at the edge of the loaded area until the chunk next to them is loaded. See [redstone.md](redstone.md) for power.
