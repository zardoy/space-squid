import { expect, it } from 'vitest'
import { ChunkSender } from './chunkSender'

const tick = async () => new Promise(resolve => setTimeout(resolve, 0))

/** a sender with chunks that are ready when the test says so */
const setup = (atOnce = 3) => {
  const loading = new Map<string, { done: (column?: string) => void, fail: (err: Error) => void }>()
  const sent: string[] = []
  const released: string[] = []
  const gone = new Set<string>()
  const sender = new ChunkSender<string>({
    atOnce,
    load: async (x, z) => new Promise((resolve, reject) => { loading.set(`${x},${z}`, { done: (column = 'c') => resolve(column), fail: reject }) }),
    wanted: (x, z) => !sent.includes(`${x},${z}`) && !gone.has(`${x},${z}`),
    send: async (x, z) => { sent.push(`${x},${z}`) },
    release: (x, z) => { released.push(`${x},${z}`) },
  })
  return { sender, loading, sent, released, gone, finish: async (key: string) => { loading.get(key)!.done(); await tick() } }
}
const row = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i): [number, number] => [from + i, 0])

it('asks in order for a few at a time and sends what is ready first', async () => {
  const t = setup()
  let all = false
  const run = t.sender.sendAll(row(0, 4)).then(() => { all = true })
  await tick()
  expect([...t.loading.keys()]).toEqual(['0,0', '1,0', '2,0'])
  await t.finish('1,0')
  expect(t.sent).toEqual(['1,0'])
  expect([...t.loading.keys()]).toEqual(['0,0', '1,0', '2,0', '3,0'])
  for (const key of ['3,0', '0,0', '2,0']) await t.finish(key)
  expect(all).toBe(false)
  await t.finish('4,0')
  await run
  expect(t.sent).toEqual(['1,0', '3,0', '0,0', '2,0', '4,0'])
})

it('a new list more often than a chunk is ready: the chunks still arrive, once, and never more at once', async () => {
  const t = setup()
  let last: AbortController | undefined
  for (let step = 0; step < 6; step++) {
    last?.abort()
    last = new AbortController()
    void t.sender.sendAll(row(step, step + 5), 0, last.signal)
    await tick()
  }
  expect([...t.loading.keys()]).toEqual(['0,0', '1,0', '2,0'])
  t.gone.add('0,0')
  for (const key of ['0,0', '1,0', '2,0']) await t.finish(key)
  expect(t.sent).toEqual(['1,0', '2,0'])
  expect(t.released).toEqual(['0,0'])
  // then those of the newest list
  expect([...t.loading.keys()].slice(3)).toEqual(['5,0', '6,0', '7,0'])
})

it('a chunk that fails is reported, the others are sent', async () => {
  const t = setup()
  const run = t.sender.sendAll(row(0, 3))
  const failed = expect(run).rejects.toThrow('broken')
  await tick()
  t.loading.get('0,0')!.fail(new Error('broken'))
  await tick()
  for (const key of ['1,0', '2,0', '3,0']) await t.finish(key)
  await failed
  expect(t.sent).toEqual(['1,0', '2,0', '3,0'])
})
