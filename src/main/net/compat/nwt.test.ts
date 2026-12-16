import { createSocket } from 'node:dgram'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import iconv from 'iconv-lite'
import { IPMSG, readIpmsg, textEncodingError, writeIpmsg } from './ipmsg'
import { NwtSession } from './nwt'
import { nativePresenceId } from './native-discovery'
import { senderFeedback, vendorNotice } from './feedback'
import { bindLoopbackPeer } from './test/loopback-peer'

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

async function fixture(options: { manual?: boolean; onLink?: boolean; nativePort?: number } = {}) {
  const onNudge = vi.fn()
  const peer = await bindLoopbackPeer()
  close.push(() => new Promise<void>(resolve => peer.close(() => resolve())))
  const port = peer.address().port
  const packets: NonNullable<ReturnType<typeof readIpmsg>>[] = []
  peer.on('message', data => { const packet = readIpmsg(data); if (packet) packets.push(packet) })
  const session = new NwtSession({ identity: () => ({ nick: '茶馆', host: 'tea' }), changed: vi.fn(), onNudge, bindAddress: '127.0.0.1', port, nativePort: options.nativePort ?? 0,
    interfaces: () => options.onLink ? [{ address: '127.0.0.1', netmask: '255.255.255.252' }] : [], receiptTimeout: 180 })
  close.push(() => session.setEnabled(false))
  if (options.manual !== false) session.changeTarget('127.0.0.2', true)
  await session.setEnabled(true)
  const emit = (num: string, command: number, body: string, vendor = false, group = '测试组') => {
    const packet = writeIpmsg(num, 'test', 'pc', command, body, group)
    peer.send(vendor ? Buffer.concat([Buffer.from('1@shiyeline'), packet.subarray(1)]) : packet, port, '127.0.0.1')
  }
  return { session, packets, emit, port, onNudge }
}

describe('IP Messenger text session over loopback', () => {
  it('does not bind all interfaces for a missing selection', async () => {
    for (const address of ['', '127.0.0.3']) {
      const session = new NwtSession({
        identity: () => ({ nick: '茶馆', host: 'tea' }), changed: vi.fn(), port: 0, nativePort: 0,
        adapterAddress: () => address, interfaces: () => [{ address: '127.0.0.1', netmask: '255.0.0.0' }]
      })
      close.push(() => session.setEnabled(false))
      await session.setEnabled(true)
      expect(session.enableIssue()).toBe('compat-start-failed')
      expect(session.snapshot()).toMatchObject({ running: false, error: 'network' })
    }
  })

  it.runIf(process.platform === 'linux')('receives a directed broadcast and replies from the pinned IP', async () => {
    const peer = await bindLoopbackPeer()
    close.push(() => new Promise<void>(resolve => peer.close(() => resolve())))
    const native = await bindLoopbackPeer()
    close.push(() => new Promise<void>(resolve => native.close(() => resolve())))
    const nativePort = native.address().port
    const port = peer.address().port
    const interfaces = [
      { address: '127.0.1.1', netmask: '255.255.255.0' },
      { address: '127.0.0.1', netmask: '255.0.0.0' }
    ]
    const session = new NwtSession({
      identity: () => ({ nick: '茶馆', host: 'tea' }), changed: vi.fn(), port, nativePort,
      adapterAddress: () => '127.0.0.1', interfaces: () => interfaces
    })
    close.push(() => session.setEnabled(false))
    await session.setEnabled(true)
    expect(session.isRunning(), session.enableIssue()).toBe(true)
    native.setBroadcast(true)
    native.send(beacon(), nativePort, '127.255.255.255')
    await expect.poll(() => session.isNativeOnly('127.0.0.2')).toBe(true)
    const replies: string[] = []
    peer.on('message', (bytes, info) => {
      if (readIpmsg(bytes)?.command === IPMSG.answer) replies.push(info.address)
    })
    peer.setBroadcast(true)
    const packet = writeIpmsg('7', 'test', 'pc', IPMSG.entry, '同事')
    peer.send(Buffer.concat([Buffer.from('1@shiyeline'), packet.subarray(1)]), port, '127.255.255.255')
    await expect.poll(() => replies).toEqual(['127.0.0.1'])
    const selected = interfaces.pop()!
    session.refresh()
    expect(session.isRunning()).toBe(false)
    expect(session.enableIssue()).toBe('compat-start-failed')
    interfaces.push(selected)
    // Both UDP port pairs and the TCP listener must be reusable after failure.
    await session.setEnabled(true)
    expect(session.isRunning(), session.enableIssue()).toBe(true)
    await session.setEnabled(false)
    await session.setEnabled(true)
    expect(session.isRunning(), session.enableIssue()).toBe(true)
  })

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
    const other = new NwtSession({ identity: () => ({ nick: 'B', host: 'B' }), changed: vi.fn(), bindAddress: '127.0.0.1', port, nativePort: 0 })
    close.push(() => other.setEnabled(false))
    await other.setEnabled(true)
    expect(other.snapshot()).toMatchObject({ running: false, error: 'port-busy' })
    await session.setEnabled(false)
    await Promise.all([other.setEnabled(true), other.setEnabled(false), other.setEnabled(true)])
    expect(other.snapshot()).toMatchObject({ running: true, error: '' })
  })
})


describe('discovery and compatibility on an empty address book', () => {
  it('identifies the vendor from an on-link presence, retains the chat after unpinning, marks exit', async () => {
    const { session, emit, packets } = await fixture({ manual: false, onLink: true })
    emit('1', IPMSG.entry, 'ordinary ipmsg')
    emit('2', IPMSG.message | IPMSG.check, 'unsolicited text', true)
    emit('3', IPMSG.entry, '同事 A', true)
    await expect.poll(() => packets.filter(p => p.command === IPMSG.answer).length).toBe(1)
    expect(session.snapshot()).toMatchObject({ targets: [], peers: [{ name: '同事 A', client: 'nwt', online: true }], messages: [] })
    expect(await session.send('127.0.0.2', '自动发现 Hello :-)')).toBe('ok')
    session.changeTarget('127.0.0.2', true)
    session.changeTarget('127.0.0.2', false)
    expect(session.snapshot().messages).toHaveLength(1)
    emit('4', IPMSG.exit, '', true)
    await expect.poll(() => session.snapshot().peers[0]?.online).toBe(false)
  })

  it('accepts an off-link response only after an explicit probe; keeps the discovered peer contactable', async () => {
    const { session, emit, packets } = await fixture({ manual: false })
    emit('5', IPMSG.entry, 'not requested', true)
    await new Promise(resolve => setTimeout(resolve, 35))
    expect(session.snapshot().peers).toEqual([])
    session.probe('127.0.0.2')
    await expect.poll(() => packets[0]?.command).toBe(IPMSG.entry)
    emit('6', IPMSG.answer, '通联网段', true)
    await expect.poll(() => session.snapshot().peers[0]?.name).toBe('通联网段')
    expect(await session.send('127.0.0.2', 'Hello remote')).toBe('ok')
    expect(session.snapshot().targets).toEqual([])
  })

  it('maps the exact vendor nudge notice for an identified peer; retransmissions and the rate limit shake only once', async () => {
    const { session, emit, packets, onNudge } = await fixture({ manual: false, onLink: true })
    const notice = '您的好友正在使用升级版飞鸽发送振屏，您暂时无法接收，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】接收此振屏。'
    emit('10', IPMSG.entry, '官方内网通', true)
    emit('11', IPMSG.message | IPMSG.check, notice + ' 引用', true)
    emit('12', IPMSG.message | IPMSG.check, notice, true)
    emit('12', IPMSG.message | IPMSG.check, notice, true)
    emit('13', IPMSG.message | IPMSG.check, notice, true)
    await expect.poll(() => packets.filter(p => p.command === IPMSG.receipt).length).toBe(4)
    expect(onNudge).toHaveBeenCalledTimes(1)
    expect(session.snapshot().messages.map(m => [m.text, m.notice === 'nudge'])).toEqual([[notice + ' 引用', false], [notice, true], [notice, true]])
  })
})

const deviceId = '0123456789abcdedba9876543210fedc'
function beacon(id = deviceId): Buffer {
  const b = Buffer.alloc(304)
  b.writeUInt32BE(304); b.writeUInt32BE(1, 4); b.writeUInt32BE(1, 8); b.writeUInt32BE(0x5fc1d8ec, 12)
  b.writeUInt16BE(9011, 24); b.writeUInt16BE(9012, 26); b.writeUInt16BE(9012, 28)
  b.write(id, 30, 'ascii')
  return b
}

async function nativeFixture(onLink = true) {
  const sender = await bindLoopbackPeer()
  close.push(() => new Promise<void>(resolve => sender.close(() => resolve())))
  const port = sender.address().port
  const chat = await fixture({ nativePort: port, onLink, manual: false })
  expect(chat.session.enableIssue()).toBeUndefined()
  return { ...chat, announce: (b = beacon()) => sender.send(b, port, '127.0.0.1') }
}

describe('classic native discovery and the IP Messenger chat channel', () => {
  const ip = '127.0.0.2'

  it('requires the complete native signature and a public device ID', () => {
    expect(nativePresenceId(beacon())).toBe(deviceId)
    expect(nativePresenceId(beacon().subarray(0, 303))).toBeUndefined()
    for (const offset of [0, 4, 8, 12, 24, 26, 28, 30, 62]) {
      const invalid = beacon(); invalid[offset] = 0xff
      expect(nativePresenceId(invalid)).toBeUndefined()
    }
    const response = beacon(); response.writeUInt32BE(2, 4)
    expect(nativePresenceId(response)).toBe(deviceId)
  })

  it('shows a native peer, queries its chat channel once and upgrades the same row on a genuine entry', async () => {
    const { session, packets, emit, announce } = await nativeFixture()
    announce(); announce()
    await expect.poll(() => packets.filter(p => p.command === IPMSG.entry).length).toBe(1)
    expect(session.snapshot().peers).toMatchObject([{ ip, client: 'nwt', name: ip, nativeOnly: true, online: true }])
    session.changeTarget(ip, true)
    expect(await session.send(ip, '未开通')).toBe('native-only')
    expect(await session.offerFile(ip, '/missing')).toBe('native-only')
    expect(session.canSendImage(ip)).toBe(false)
    expect(session.snapshot().messages).toHaveLength(0)

    emit('17', IPMSG.answer, '原厂 B', true, '同事\0' + deviceId)
    await expect.poll(() => session.snapshot().peers[0].name).toBe('原厂 B')
    expect(session.snapshot().peers).toHaveLength(1)
    expect(session.snapshot().peers[0].nativeOnly).toBeUndefined()
    expect(session.canSendImage(ip)).toBe(true)
    expect(await session.send(ip, 'Hello')).toBe('ok')

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 150_000)
    try {
      session.refresh()
      expect(session.snapshot().peers[0]).toMatchObject({ name: '原厂 B', online: true, nativeOnly: true })
      expect(session.canSendImage(ip)).toBe(false)
      announce(beacon('f'.repeat(32)))
      await expect.poll(() => session.snapshot().peers[0].online).toBe(false)
      expect(await session.send(ip, '旧地址')).toBe('native-only')
      clock.mockReturnValue(Date.now() + 12 * 60_000)
      session.refresh()
      expect(session.isNativeOnly(ip)).toBe(false)
    } finally { clock.mockRestore() }
  })

  it('handles an incoming group fallback from a discovered device before its first legacy presence', async () => {
    const { session, packets, emit, announce } = await nativeFixture()
    announce()
    await expect.poll(() => session.isNativeOnly(ip)).toBe(true)
    const text = '您的好友正在使用升级版飞鸽与您建立群组，您暂时无法支持，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】使用此功能。'
    emit('63', IPMSG.message | IPMSG.check, text, true)
    emit('63', IPMSG.message | IPMSG.check, text, true)
    await expect.poll(() => packets.filter(p => p.command === IPMSG.receipt && p.body === '63').length).toBe(2)
    expect(packets.filter(p => p.command === (IPMSG.message | IPMSG.autoReply)).map(p => p.body)).toEqual([senderFeedback['group-invite']])
    expect(session.snapshot().messages).toMatchObject([{ text, notice: 'group-invite' }])
    expect(session.isNativeOnly(ip)).toBe(false)
    emit('64', IPMSG.exit, '', true)
    await expect.poll(() => session.snapshot().peers[0].online).toBe(false)
  })

  it('withdraws an attachment if the chat channel expires while opening the file', async () => {
    const { session, packets, emit, announce } = await nativeFixture()
    announce()
    await expect.poll(() => session.isNativeOnly(ip)).toBe(true)
    emit('20', IPMSG.answer, '原厂 B', true, '同事\0' + deviceId)
    await expect.poll(() => session.isNativeOnly(ip)).toBe(false)
    const preparing = session.offerFile(ip, fileURLToPath(import.meta.url))
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 150_000)
    try {
      session.refresh()
      expect(await preparing).toBe('native-only')
      expect(session.snapshot().messages).toEqual([])
      expect(packets.some(packet => packet.command & IPMSG.file)).toBe(false)
    } finally { clock.mockRestore() }
  })

  it('ignores native frames received from outside the local subnet', async () => {
    const { session, packets, announce } = await nativeFixture(false)
    announce()
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(session.snapshot().peers).toEqual([])
    expect(packets).toEqual([])
  })

  it('blocks activation when the native discovery port is busy, leaks no primary socket, and retries cleanly', async () => {
    const busy = createSocket('udp4')
    await new Promise<void>(resolve => busy.bind(0, '127.0.0.1', resolve))
    const { session, packets, port } = await fixture({ nativePort: busy.address().port })
    expect(session.snapshot()).toMatchObject({ running: false, error: 'port-busy' })
    expect(session.enableIssue()).toBe('udp-9011-busy')
    await new Promise(resolve => setTimeout(resolve, 40))
    expect(packets).toEqual([])

    const probe = createSocket('udp4')
    await new Promise<void>((resolve, reject) => {
      probe.once('error', reject)
      probe.bind(port, '127.0.0.1', () => resolve())
    })
    await new Promise<void>(resolve => probe.close(() => resolve()))

    await new Promise<void>(resolve => busy.close(() => resolve()))
    await session.setEnabled(true)
    expect(session.snapshot()).toMatchObject({ running: true, error: '' })
    expect(session.enableIssue()).toBeUndefined()
    await session.setEnabled(false)
    expect(session.snapshot()).toMatchObject({ running: false })
  })
})

it('recognizes full FeiQ and IP Messenger fallback notices without acting on quotations', () => {
  for (const [variant, page] of [['飞鸽', 'feige'], ['飞秋', 'feiq']]) {
    const prefix = '您的好友正在使用升级版' + variant
    const suffix = '，您暂时无法支持，建议您点击 www.51nwt.com/' + page + '.htm 升级到【内网通】使用此功能。'
    for (const [action, notice] of [['与您建立群组', 'group-invite'], ['查看您的文件共享', 'shared-files'],
      ['与您开启密聊模式', 'private-mode'], ['发送截图', 'screenshot']]) {
      expect(vendorNotice(prefix + action + suffix)).toBe(notice)
      expect(vendorNotice('转发：' + prefix + action + suffix)).toBeUndefined()
    }
    expect(vendorNotice(prefix + '远程协助，您暂时无法接收，建议您点击 www.51nwt.com/' + page + '.htm 升级到【内网通】进行远程协助。')).toBe('remote-help')
  }
})


it('answers official image/face notices once per action without automatic-return loops, and never acknowledges a broadcast', async () => {
  const { session, emit, packets } = await fixture({ manual: false, onLink: true })
  emit('20', IPMSG.entry, '同事', true)
  const body = (kind: string) => `您的好友正在使用升级版飞鸽发送${kind}，您暂时无法接收，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】接收此${kind}。`
  for (let i = 0; i < 2; i++) emit('21', IPMSG.message | IPMSG.check, body('图片'), true)
  emit('22', IPMSG.message | IPMSG.autoReply | IPMSG.check, body('表情'), true)
  emit('23', IPMSG.message | IPMSG.broadcast | IPMSG.check, body('表情'), true)
  emit('24', IPMSG.message | IPMSG.check, body('表情'), true)
  emit('25', IPMSG.message | IPMSG.check, '您的好友正在使用升级版飞鸽传输文件夹，您暂时无法接收，建议您点击 www.51nwt.com/feige.htm 升级到【内网通】接收此文件夹。', true)
  await expect.poll(() => packets.filter(p => p.command === (IPMSG.message | IPMSG.autoReply)).length).toBe(3)
  expect(packets.filter(p => p.command === IPMSG.receipt).map(p => p.body)).toEqual(['21', '21', '24', '25'])
  expect(session.snapshot().messages.map(m => m.notice)).toEqual(['image', undefined, 'face', 'folder'])
})

it('rejects the complete mixed offer with a per-file vendor refusal and cannot save discarded contents', async () => {
  const { session, emit, packets } = await fixture({ manual: false, onLink: true })
  emit('30', IPMSG.entry, '同事', true)
  const ext = '0:file.txt:1:1:1:\x071:folder:0:1:2:\x07'
  emit('31', IPMSG.message | IPMSG.check | IPMSG.file, '', true, ext)
  emit('31', IPMSG.message | IPMSG.check | IPMSG.file, '', true, ext)
  emit('32', IPMSG.message | IPMSG.check | IPMSG.file, '', true, '0:资料:2:1:1:\x07')
  await expect.poll(() => session.snapshot().messages.length).toBe(2)
  expect(session.snapshot().messages[0]).toMatchObject({ notice: 'attachment' })
  // 本地记录更新后，回环对端可能尚未收到全部拒收回包。
  await expect.poll(() => packets.filter(p => p.command === IPMSG.vendorDecline).map(p => p.body))
    .toEqual(['310:', '311:', '310:', '311:'])
  const file = session.snapshot().messages[1]
  await session.saveFile(file.id, async () => null)
  expect(session.snapshot().messages[1].file?.state).toBe('offered')
  expect(await session.declineFile(file.id)).toBe('ok')
  expect(await session.saveFile(file.id, async () => 'unused')).toBe('disabled')
  await expect.poll(() => packets.some(p => p.command === IPMSG.vendorDecline && p.body === '320:')).toBe(true)
  emit('32', IPMSG.message | IPMSG.check | IPMSG.file, '', true, '0:资料:2:1:1:\x07')
  await expect.poll(() => packets.filter(p => p.command === IPMSG.vendorDecline && p.body === '320:').length).toBe(2)
})

it('discards a locked direct message without exposing its body, opening it, or replying to automatic traffic', async () => {
  const { session, emit, packets } = await fixture({ manual: false, onLink: true })
  emit('40', IPMSG.entry, '同事', true)
  emit('41', IPMSG.message | IPMSG.check | IPMSG.secret, 'contents', true)
  emit('42', IPMSG.message | IPMSG.autoReply | IPMSG.secret, 'automatic', true)
  await expect.poll(() => packets.some(p => p.command === IPMSG.discard && p.body === '41')).toBe(true)
  expect(session.snapshot().messages.map(m => [m.notice, m.text])).toEqual([['protected', '']])
  expect(packets.filter(p => p.command === (IPMSG.message | IPMSG.autoReply))).toHaveLength(1)
})

it('uses the standard release response to decline a regular IP Messenger offer', async () => {
  const { session, emit, packets } = await fixture()
  emit('43', IPMSG.answer, '普通飞鸽')
  emit('44', IPMSG.message | IPMSG.file | IPMSG.check, '', false, '1:a.txt:3:1:1:\x07')
  await expect.poll(() => session.snapshot().messages.length).toBe(1)
  expect(await session.declineFile(session.snapshot().messages[0].id)).toBe('ok')
  await expect.poll(() => packets.some(p => p.command === IPMSG.releaseFiles && p.body === '44')).toBe(true)
})


it('honours an official sender cancellation while the save dialog is open and keeps it terminal on retry', async () => {
  const { session, emit } = await fixture({ manual: false, onLink: true })
  emit('51', IPMSG.entry, '同事', true)
  emit('52', IPMSG.message | IPMSG.file | IPMSG.check, '', true, '0:a.txt:3:1:1:\x07')
  await expect.poll(() => session.snapshot().messages.length).toBe(1)
  const { id } = session.snapshot().messages[0]
  let release!: () => void
  const saving = session.saveFile(id, () => new Promise(resolve => { release = () => resolve(null) }))
  emit('53', IPMSG.vendorCancel, '9990:', true)
  emit('54', IPMSG.vendorCancel, '520:', true)
  await expect.poll(() => session.snapshot().messages[0].file?.state).toBe('cancelled')
  release()
  expect(await saving).toBe('ok')
  expect(session.snapshot().messages[0].file?.state).toBe('cancelled')
  expect(await session.saveFile(id, async () => 'unused')).toBe('disabled')
})
