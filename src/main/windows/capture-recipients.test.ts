import { describe, expect, it, vi } from 'vitest'
import { nwtCaptureId, type NwtGroup, type NwtPeer, type NwtResult, type NwtView } from '../../shared/nwt'
import { compatCaptureRecipients, sendCompatCapture } from './capture-recipients'

const peer: NwtPeer = {
  name: '王宁', uid: 'abc', ip: '192.0.2.10', group: '', client: 'nwt', online: true, supportsFile: true, seen: 1
}
const group: NwtGroup = {
  kind: 'group', id: 'team', name: '项目组', state: 'joined', owner: 'abc', members: [], online: true, seen: 1
}

function session(peers = [peer], groups = [group]) {
  return {
    isRunning: vi.fn(() => true),
    snapshot: vi.fn((): NwtView => ({ peers, groups, running: true, error: '', targets: [], messages: [] })),
    canSendImage: vi.fn((key: string) => ['nwt:abc', 'group:team', peer.ip].includes(key)),
    offerImageBytes: vi.fn(async (_key: string, _bytes: ArrayBuffer): Promise<NwtResult> => 'ok')
  }
}

describe('截图窗口的兼容会话收件人', () => {
  it('私聊和群聊只显示发起会话，同 ID 普通群不会命中', () => {
    const chat = session()
    for (const [key, name] of [['nwt:abc', peer.name], ['group:team', group.name]]) {
      const convId = nwtCaptureId('native', key)
      expect(compatCaptureRecipients(chat, 'native', convId)).toEqual([{ convId, name }])
    }
    expect(compatCaptureRecipients(chat, 'native', 'group:team')).toEqual([])
    expect(compatCaptureRecipients(chat, 'native', nwtCaptureId('native', 'group:gone'))).toEqual([])
    chat.canSendImage.mockReturnValue(false)
    expect(compatCaptureRecipients(chat, 'native', nwtCaptureId('native', 'nwt:abc'))).toEqual([])
  })

  it('全局快捷键只列可发图的在线成员和群，标明同名联系人的地址', () => {
    const second = { ...peer, uid: 'xyz', ip: '192.0.2.11' }
    const chat = session([peer, second, { ...peer, uid: 'old', online: false }, { ...peer, uid: 'text' }])
    chat.canSendImage.mockImplementation(key => key !== 'nwt:text')
    const list = compatCaptureRecipients(chat, 'native', null)
    expect(list.map(r => r.convId)).toEqual(['compat:native:nwt:abc', 'compat:native:nwt:xyz', 'compat:native:group:team'])
    expect(list[0].name).toContain(peer.ip)
    expect(list[1].name).toContain(second.ip)
    expect(compatCaptureRecipients(chat, 'native', 'compat:native:nwt:old')).toHaveLength(1)
    chat.isRunning.mockReturnValue(false)
    expect(compatCaptureRecipients(chat, 'native', null)).toEqual([])
  })

  it('飞鸽按 IP 发附件，框选期间切换协议或失去发图能力都不能错发', async () => {
    const chat = session([{ ...peer, client: 'ipmsg', uid: undefined }], [])
    const convId = nwtCaptureId('ipmsg', peer.ip)
    const bytes = new ArrayBuffer(1)
    expect(compatCaptureRecipients(chat, 'ipmsg', convId)).toEqual([{ convId, name: peer.name }])
    expect(await sendCompatCapture(chat, 'native', convId, bytes)).toBe(false)
    expect(await sendCompatCapture(chat, 'ipmsg', 'group:team', bytes)).toBe(false)
    chat.canSendImage.mockReturnValueOnce(false)
    expect(await sendCompatCapture(chat, 'ipmsg', convId, bytes)).toBe(false)
    expect(chat.offerImageBytes).not.toHaveBeenCalled()
    expect(await sendCompatCapture(chat, 'ipmsg', convId, bytes)).toBe(true)
    expect(chat.offerImageBytes).toHaveBeenCalledWith(peer.ip, bytes)
  })

  it('原生协议透传截图和会话键，群部分送达无需重发，失败保留截图窗', async () => {
    const chat = session()
    const bytes = new ArrayBuffer(1)
    expect(await sendCompatCapture(chat, 'native', 'compat:native:nwt:abc', bytes)).toBe(true)
    expect(chat.offerImageBytes).toHaveBeenCalledWith('nwt:abc', bytes)
    chat.offerImageBytes.mockResolvedValueOnce('partial-group').mockResolvedValueOnce('members-offline')
    expect(await sendCompatCapture(chat, 'native', 'compat:native:group:team', bytes)).toBe(true)
    expect(chat.offerImageBytes).toHaveBeenLastCalledWith('group:team', bytes)
    expect(await sendCompatCapture(chat, 'native', 'compat:native:group:team', bytes)).toBe(false)
  })
})
