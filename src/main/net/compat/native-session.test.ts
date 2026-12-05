import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NativeSession } from './native-session'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))

const uid = 'b'.repeat(32)
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEkAAAAAASUVORK5CYII=', 'base64')
const md5 = (data: Buffer) => createHash('md5').update(data).digest('hex')
let cleanup: (() => void) | undefined
afterEach(() => cleanup?.())

async function start() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()
  })
  vi.mocked(spawn).mockReturnValue(child as unknown as ReturnType<typeof spawn>)
  const session = new NativeSession({
    root: '.', groupFile: 'groups', identity: () => ({ uid: 'a'.repeat(32), nick: 'Test' }),
    interfaces: () => [], changed: vi.fn(), onNudge: vi.fn()
  })
  const commands: Record<string, unknown>[] = []
  child.stdin.on('data', chunk => commands.push(JSON.parse(chunk.toString())))
  const event = (data: object) => child.stdout.write(JSON.stringify(data) + '\n')
  const opening = session.setEnabled(true)
  await Promise.resolve()
  event({ event: 'ready' })
  await opening
  event({ event: 'peer', uid, ip: '192.0.2.1', name: 'NWT' })
  cleanup = () => child.emit('close')
  return { session, event, commands, close: cleanup }
}

describe('native inline pictures', () => {
  it('keeps one message and one load for repeated images, including after delivery', async () => {
    const { session, event, commands } = await start()
    const digest = md5(png), key = uid + '/' + digest
    const parts = [{ kind: 'text', text: '中 A' }, { kind: 'image', key: digest }, { kind: 'image', key: digest }]
    const incoming = (num: string) => event({ event: 'message', uid, gid: null, num, stamp: num, text: '中 A', parts })
    incoming('10')
    const [m] = session.snapshot().messages
    expect(m.parts?.map(p => p.kind)).toEqual(['text', 'image', 'image'])
    expect(m.parts?.[1]).toEqual({ kind: 'image', state: 'loading', key })
    expect(session.readImage(key)).toBeNull()
    event({ event: 'image', uid, key: digest, data: png.toString('base64') })
    incoming('11')
    expect(session.snapshot().messages).toHaveLength(2)
    expect(commands.filter(c => c.op === 'loadImage')).toEqual([{ op: 'loadImage', uid, key: digest }])
    expect(m.parts?.slice(1)).toEqual(Array(2).fill({ kind: 'image', state: 'ready', key }))
    expect(Buffer.from(session.readImage(key)!.bytes)).toEqual(png)
    expect(session.readImage(key)?.mime).toBe('image/png')
    session.markRead('nwt:' + uid, m.id)
    expect(commands.at(-1)).toEqual({ op: 'read', uid, nums: ['10'] })
  })

  it('defers a picture-only read receipt until an image is available', async () => {
    const { session, event, commands } = await start()
    const key = md5(png)
    event({ event: 'message', uid, num: '18', stamp: '2', text: '', parts: [{ kind: 'image', key }] })
    const [m] = session.snapshot().messages
    session.markRead('nwt:' + uid, m.id)
    expect(commands.some(c => c.op === 'read')).toBe(false)
    event({ event: 'image', uid, key, data: png.toString('base64') })
    session.markRead('nwt:' + uid, m.id)
    expect(commands.at(-1)).toEqual({ op: 'read', uid, nums: ['18'] })
  })

  it('preserves captions on invalid image bytes and terminates outstanding loads when the helper closes', async () => {
    const { session, event, commands, close } = await start()
    const first = md5(png), second = '2'.repeat(32)
    event({ event: 'message', uid, num: '20', stamp: '1', text: 'beforeafter', parts: [
      { kind: 'text', text: 'before' }, { kind: 'image', key: first }, { kind: 'image', key: second }, { kind: 'text', text: 'after' }
    ] })
    event({ event: 'image', uid, key: first, data: Buffer.from('not this picture').toString('base64') })
    expect(commands.at(-1)).toEqual({ op: 'imageUnsupported', uid, key: first })
    close()
    expect(session.snapshot().messages[0].parts).toEqual([
      { kind: 'text', text: 'before' }, { kind: 'image', key: uid + '/' + first, state: 'failed' },
      { kind: 'image', key: uid + '/' + second, state: 'failed' }, { kind: 'text', text: 'after' }
    ])
    expect(session.readImage(uid + '/' + first)).toBeNull()
  })
})
