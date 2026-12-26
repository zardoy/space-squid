# Testing with a real server

`@zardoy/flying-squid/dist/testing` starts a complete server inside a test: no network, a flat world, and time that only passes when you say so. It is ready in under a second.

```ts
import { createTestServer } from '@zardoy/flying-squid/dist/testing'

const serv = await createTestServer({ version: '1.21.4' }) // any server option
const client = await serv.join('someone')
const { player } = client

player.inventory.updateSlot(36, new serv.PrismarineItem(serv.mcData.itemsByName.furnace.id, 1))
const ground = player.position.floored().offset(2, -1, 0)
await client.clickBlock(ground)               // places it
await client.clickBlock(ground.offset(0, 1, 0)) // opens it
await client.clickSlot(31)
await serv.runTicks(200)                      // 10 seconds of the game, a few milliseconds here
await client.closeWindow()
await serv.stop()                             // saves with a `worldFolder`, throws if the server reported an error
```

- `client.send(name, params)` sends any packet, `client.received` and `client.last(name)` are what the server sent.
- `client.move`, `clickBlock`, `useItem`, `dig`, `clickSlot`, `closeWindow`, `leave` send what a real client would.
- `Date.now()` goes ahead 50 ms with every tick while a test server runs, so that items can be picked up and so on. Timers are not faster.
- `serv.runTicks(n)` also works on a normal server: the interval waits meanwhile. `Date.now()` stays as it is there.
- The same `worldFolder` in a second `createTestServer` opens the saved world again.

The tests of this repo use it from source, see `test/common/testServer.ts` and `test/modules/testServer.test.ts`.
