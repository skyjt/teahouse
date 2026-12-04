import { createSocket } from 'node:dgram'
import { afterEach, describe, expect, it, vi } from 'vitest'
import iconv from 'iconv-lite'
import { IPMSG, readIpmsg, textEncodingError, writeIpmsg } from './ipmsg'
import { NwtSession } from './nwt'

const close: Array<() => Promise<void>> = []
afterEach(async () => { for (const fn of close.splice(0).reverse()) await fn() })

it('reads shiyeline GBK fields, ordinary text containing colons and UTF-8 peers', () => {
  const fixture = iconv.encode('1@shiyeline:19538:SYSTEM:PC:3:测试机\0内网通联系人\0org\0', 'gbk')
  expect(readIpmsg(fixture)).toMatchObject({ version: '1@shiyeline', number: '19538', command: 3, body: '测试机', group: '内网通联系人' })
  expect(readIpmsg(writeIpmsg('42', 'tea', 'pc', IPMSG.message | IPMSG.utf8, '甲:乙🙂'))?.body).toBe('甲:乙🙂')
  expect(readIpmsg(Buffer.from('1:3:a:b:1e2:x'))).toBeNull()
  expect(readIpmsg(Buffer.alloc(33000))).toBeNull()
  expect(textEncodingError('🙂', false)).toBe('encoding')
  expect(textEncodingError('文'.repeat(2050), false)).toBe('invalid-text')
})

async function fixture() {
  const peer = createSocket('udp4')
  await new Promise<void>(resolve => peer.bind(0, '127.0.0.2', resolve))
  close.push(() => new Promise<void>(resolve => peer.close(() => resolve())))
  const port = peer.address().port
  const packets: NonNullable<ReturnType<typeof readIpmsg>>[] = []
  peer.on('message', data => { const packet = readIpmsg(data); if (packet) packets.push(packet) })
  const session = new NwtSession({ identity: () => ({ nick: '茶馆', host: 'tea' }), changed: vi.fn(), bindAddress: '127.0.0.1', port, receiptTimeout: 180 })
  close.push(() => session.setEnabled(false))
  session.changeTarget('127.0.0.2', true)
  await session.setEnabled(true)
  const emit = (num: string, command: number, body: string) => peer.send(writeIpmsg(num, 'test', 'pc', command, body, '测试组'), port, '127.0.0.1')
  return { session, packets, emit, port }
}

describe('IP Messenger text session over loopback', () => {
  it('announces without capability flags, processes the peer, matches receipts to the original packet', async () => {
    const { session, packets, emit } = await fixture()
    await expect.poll(() => packets[0]?.command).toBe(IPMSG.entry)
    emit('7', IPMSG.entry, '测试对端')
    await expect.poll(() => packets.some(p => p.command === IPMSG.answer)).toBe(true)
    expect(session.snapshot().peers[0]).toMatchObject({ name: '测试对端', online: true, group: '测试组' })
    expect(await session.send('127.0.0.2', '中文:回执')).toBe('ok')
    await expect.poll(() => packets.some(p => p.command === (IPMSG.message | IPMSG.check))).toBe(true)
    const sent = packets.find(p => p.body === '中文:回执')!
    emit('8', IPMSG.receipt, '9876543210')
    await expect.poll(() => session.snapshot().messages[0]?.state).toBe('unconfirmed')
    emit('9', IPMSG.receipt, sent.number)
    await expect.poll(() => session.snapshot().messages[0]?.state).toBe('acknowledged')
    emit('10', IPMSG.exit, '')
    await expect.poll(() => session.snapshot().peers[0].online).toBe(false)
  })

  it('acknowledges duplicate inbound text each time but displays it once, skips unsupported offers', async () => {
    const { session, packets, emit } = await fixture()
    for (let i = 0; i < 2; i++) emit('13', IPMSG.message | IPMSG.check, '双向消息')
    emit('14', IPMSG.message | IPMSG.file | IPMSG.check, 'file')
    emit('15', IPMSG.message | IPMSG.encrypted | IPMSG.check, 'ciphertext')
    emit('16', IPMSG.message | IPMSG.multicast | IPMSG.check, '群聊测试')
    emit('17', IPMSG.message | IPMSG.broadcast | IPMSG.check, '广播测试')
    await expect.poll(() => packets.filter(p => p.command === IPMSG.receipt).map(p => p.body)).toEqual(['13', '13'])
    expect(session.snapshot().messages.map(m => [m.text, m.state])).toEqual([['双向消息', 'received']])
    expect(await session.send('127.0.0.2', '🙂')).toBe('encoding')
    expect(await session.send('127.0.0.3', '未配置')).toBe('invalid-target')
    expect(session.changeTarget('127.0.0.1', true)).toBe('invalid-target')
    session.changeTarget('127.0.0.2', false)
    expect(session.snapshot().messages).toHaveLength(0)
  })

  it('displays an attachment offer once and leaves it available if the native Save dialog is cancelled', async () => {
    const { session, packets, emit } = await fixture()
    for (let i = 0; i < 2; i++) emit('81', IPMSG.message | IPMSG.check | IPMSG.file, '\0' + '0:实测.txt:1f:60fe:1:\x07')
    await expect.poll(() => packets.filter(p => p.command === IPMSG.receipt && p.body === '81').length).toBe(2)
    const [message] = session.snapshot().messages
    expect(session.snapshot().messages).toHaveLength(1)
    expect(message.file).toEqual({ name: '实测.txt', size: 31, state: 'offered' })
    const choose = vi.fn(async () => null)
    expect(await session.saveFile(message.id, choose)).toBe('ok')
    expect(choose).toHaveBeenCalledWith('实测.txt')
    expect(session.snapshot().messages[0].file?.state).toBe('offered')
  })

  it('preserves English, GBK text emoticons and emoji only when the peer declares UTF-8', async () => {
    const { session, packets, emit } = await fixture()
    expect(await session.send('127.0.0.2', 'English: hello! :-) ^_^')).toBe('ok')
    await expect.poll(() => packets.some(p => p.body === 'English: hello! :-) ^_^')).toBe(true)
    expect(await session.send('127.0.0.2', '🙂👍')).toBe('encoding')
    emit('83', IPMSG.answer | IPMSG.supportsUtf8, 'Peer')
    await expect.poll(() => session.snapshot().peers[0]?.online).toBe(true)
    expect(await session.send('127.0.0.2', '中文 English 🙂👍')).toBe('ok')
    await expect.poll(() => packets.some(p => p.body === '中文 English 🙂👍' && (p.command & IPMSG.utf8))).toBe(true)
    emit('84', IPMSG.message | IPMSG.utf8, '收到🙂')
    await expect.poll(() => session.snapshot().messages.some(m => m.text === '收到🙂')).toBe(true)
  })

  it('reports port conflict and recovers on retry, repeated toggles release the listener', async () => {
    const { session, port } = await fixture()
    const other = new NwtSession({ identity: () => ({ nick: 'B', host: 'B' }), changed: vi.fn(), bindAddress: '127.0.0.1', port })
    close.push(() => other.setEnabled(false))
    await other.setEnabled(true)
    expect(other.snapshot()).toMatchObject({ running: false, error: 'port-busy' })
    await session.setEnabled(false)
    await Promise.all([other.setEnabled(true), other.setEnabled(false), other.setEnabled(true)])
    expect(other.snapshot()).toMatchObject({ running: true, error: '' })
  })
})
