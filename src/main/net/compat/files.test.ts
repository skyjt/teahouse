import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { downloadOfferedFile, inspectFileOffers } from './files'

it('reads actual legacy hex file sizes, escaped filenames and only ordinary local basenames', () => {
  expect(inspectFileOffers('0:nwt-lab-61.txt:00000001f:60fe:1:\x07').files).toEqual([{ id: 0, name: 'nwt-lab-61.txt', size: 31 }])
  expect(inspectFileOffers('1:letter::part:12:0:1:\x072:../blocked:1:0:1:\x073:folder:0:0:2:\x074:clip:20:0:20:\x07').files).toEqual([{ id: 1, name: 'letterpart', size: 18 }])
})

async function transfer(reply: (socket: Socket) => void, test: (port: number, path: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'teahouse-nwt-file-'))
  const server = createServer(socket => { socket.on('error', () => {}); socket.once('data', () => reply(socket)) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('missing listener')
    await test(address.port, join(root, 'test.bin'))
    expect(await readdir(root)).toEqual(['test.bin'])
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }) }
}

it('streams the complete offered file, including zero bytes', async () => {
  for (const bytes of [Buffer.from([0, 0xff, 1]), Buffer.alloc(0)]) {
    await transfer(s => s.end(bytes), async (port, path) => {
      await downloadOfferedFile('127.0.0.1', port, Buffer.from('request'), bytes.length, path, new AbortController().signal)
      expect(await readFile(path)).toEqual(bytes)
    })
  }
})

it('preserves the chosen destination on short data, excess data and cancellation', async () => {
  for (const scenario of ['short', 'long', 'cancel']) {
    const controller = new AbortController()
    await transfer(s => { if (scenario === 'cancel') { controller.abort(); s.end(); } else s.end(scenario === 'short' ? 'x' : 'xxxx') }, async (port, path) => {
      await writeFile(path, 'previous')
      await expect(downloadOfferedFile('127.0.0.1', port, Buffer.from('request'), 3, path, controller.signal)).rejects.toThrow()
      expect(await readFile(path, 'utf8')).toBe('previous')
    })
  }
})

it('keeps distinct saved paths for concurrent default receives with the same name', async () => {
  await transfer(s => s.end('new'), async (port, path) => {
    await writeFile(path, 'original')
    const receive = () => downloadOfferedFile('127.0.0.1', port, Buffer.from('request'), 3, path, new AbortController().signal, true)
    const paths = await Promise.all([receive(), receive()])
    expect(new Set(paths).size).toBe(2)
    expect(await readFile(path, 'utf8')).toBe('original')
    for (const saved of paths) {
      expect(await readFile(saved, 'utf8')).toBe('new')
      await rm(saved)
    }
  })
})
