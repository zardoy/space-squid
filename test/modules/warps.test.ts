import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { server as serverModule } from '../../src/lib/modules/warps'

const start = async (worldFolder?: string) => {
  const serv: any = Object.assign(new EventEmitter(), { commands: { add () {} } })
  let updates = 0
  serv.on('warpsUpdated', () => { updates++ })
  await serverModule(serv, { worldFolder } as any)
  return { serv, updates: () => updates }
}

test('a removed warp is gone from the list and from the disk, also from a file with another name', async () => {
  const world = fs.mkdtempSync(path.join(os.tmpdir(), 'warps-'))
  const folder = path.join(world, 'Warp files')
  const { serv, updates } = await start(world)
  await serv.setWarp({ name: 'mine', x: 1, y: 2, z: 3 })
  await serv.setWarp({ name: 'farm', x: 4, y: 5, z: 6 })
  fs.renameSync(path.join(folder, 'mine.yml'), path.join(folder, 'old.yml'))
  await serv.removeWarp('mine')
  expect(serv.warps.map(w => w.name)).toEqual(['farm'])
  expect(fs.readdirSync(folder)).toEqual(['farm.yml'])
  expect(updates()).toBe(3)
  await serv.removeWarp('nothing')
  expect(updates()).toBe(3)
  fs.rmSync(world, { recursive: true })
})

test('a server without a world folder keeps warps in memory', async () => {
  const { serv } = await start()
  await serv.setWarp({ name: 'mine', x: 1, y: 2, z: 3 })
  expect(serv.warps).toHaveLength(1)
  await serv.removeWarp('mine')
  expect(serv.warps).toHaveLength(0)
})
