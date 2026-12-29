# Redstone, hoppers and command blocks

It works without any setup in every world, from 1.13 on. Older versions have no redstone.

## What works

| | |
|---|---|
| Power | wire, torches (they burn out), repeaters (delay, lock), comparators (compare, subtract, containers), observers, blocks of redstone |
| Switches | levers, buttons, pressure plates (weighted ones too), daylight detectors |
| Powered | lamps, copper bulbs, doors, trapdoors, fence gates, note blocks, pistons with slime and honey, dispensers, droppers |
| Items | hoppers, droppers into containers, comparators that read containers, cakes, cauldrons and the like |
| Commands | impulse, chain and repeating command blocks, conditional, always active |

Not there yet: TNT, powered and activator rails, tripwire, target blocks that are hit, trapped chests as a source, the crafter. Dispensers only throw items: no arrows, buckets or fire.

Different from vanilla: pistons move at once, one tick after they get power. They do not push containers, blocks with data (`serv.blockData`) and land that `serv.isBlockAllowed` protects.

## It stays fast

- Nothing runs where nothing changes. A floor of 6400 wires costs nothing until one of them gets power.
- Wire is computed like light: every wire that changes is written once, whatever the order.
- Players get all changes of a tick in one packet for each part of a chunk.
- A tick has a limit. What does not fit comes in the next ticks, in the same order: a machine that is too big gets slow, the server does not.

```ts
serv.blockUpdates.limits = { ms: 15, blocks: 50_000 }   // the default
```

`ms` is for all worlds together, `blocks` for each world.

Redstone never loads chunks. A block within 2 blocks of a chunk that is not loaded waits for it and stays as it is. After a restart, buttons come up and clocks go on.

## Command blocks

Operators in creative can place, change and dig them. Change the rule with `serv.mayUseCommandBlocks = player => …`.

```
/setblock ~ ~ ~2 repeating_command_block[facing=up]{Command:"fill ~1 ~ ~ ~5 ~ ~ stone",auto:1b}
/setdata <x> <y> <z> <command>
```

A click opens the window of the client, in vanilla and in the web client. Commands are not sent with the chunks: only operators can read them, with a click or with `query_block_nbt`.

- `~ ~ ~` and `@p` count from the block.
- The rule `commandBlocksEnabled` turns all of them off.
- Commands run after the redstone of the tick, 10 ms for each tick on average. A repeating `/fill` that takes 100 ms runs every 10 ticks.
- A chain ends after 1000 blocks and never runs a block twice.
- Commands for administrators (`op`, `ban`, `stop`, `mv`, …) do not work in them.

For your own commands:

```ts
import { placeOf } from 'flying-squid/dist/lib/command'

serv.commands.add({
  base: 'boom',
  op: true,
  commandBlock: false,        // leave it out if command blocks may use it
  action (args, ctx) {
    const place = placeOf(ctx) // { world, position }: the player or the command block, nothing for the console
  }
})
```

`ctx.player` is empty in a command block. A command failed when it throws a `UserError` or returns `{ error }`: then conditional blocks behind it do not run and a comparator reads 0.

From code: `serv.commandBlocks.get(world, position)` and `serv.commandBlocks.set(world, position, { command, auto, trackOutput })`. Without `trackOutput` it does not keep what its command says.

## For plugins

- `serv.onBlockUpdate(name, (world, block) => …)`, see [blocks.md](blocks.md).
- `serv.blockUpdates.in(world)?.power(x, y, z)`: the power that a block gets, 0 to 15.
- `serv.blockUpdates.contents(world, position)`: call it when you change `Items` of a container yourself. `serv.containerAt(…).set` does it for you.
- Blocks that are written with `serv.setBlock` or `serv.writeBlock` work with redstone. Those written straight into the chunk do not.
