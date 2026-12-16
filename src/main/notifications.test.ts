import { describe, expect, it } from 'vitest'
import type { MessageView } from '../shared/ipc'
import {
  incomingNotificationOptions,
  messageNotificationPreview,
  nwtNotificationOptions,
  notificationIconPath
} from './notifications'

function makeMessage(patch: Partial<MessageView>): MessageView {
  return {
    id: 'm1',
    convId: 'single:p1',
    senderId: 'p1',
    isMine: false,
    kind: 'text',
    text: '你好',
    ts: 1,
    seq: 1,
    status: 'sent',
    ...patch
  }
}

describe('notification helpers', () => {
  const received = { id: 'm', ip: '192.0.2.2', text: '安排👍', at: 1, state: 'received' as const }
  it('内网通私聊使用联系人名，兼容飞鸽文件及无昵称的地址', () => {
    const input = { msg: received, hidePreview: false, silent: true }
    expect(nwtNotificationOptions({ ...input, contactName: '张敏' })).toEqual({
      title: '张敏', body: '安排[表情]', silent: true
    })
    const msg = { ...received, file: { name: '项目表.xlsx', state: 'offered' as const, size: 356 } }
    expect(nwtNotificationOptions({ ...input, msg })).toMatchObject({ title: received.ip, body: '[文件] 项目表.xlsx' })
    expect(nwtNotificationOptions({ ...input, msg, hidePreview: true }).body).toBe('收到一条新消息')
    expect(nwtNotificationOptions({ ...input, msg: { ...received, notice: 'protected' } }).body).toBe('无法读取加密或加锁的消息')
  })

  it('内网通群按可见顺序预览图文，隐藏预览后不泄露发送人、图片标识或文字', () => {
    const input = {
      contactName: '研发群', hidePreview: false, silent: false,
      msg: { ...received, conversation: 'group:g1', sender: '张敏', parts: [
        { kind: 'image' as const, key: 'private-id', state: 'loading' as const },
        { kind: 'text' as const, text: '请查收' }
      ] }
    }
    expect(nwtNotificationOptions(input)).toEqual({ title: '研发群', body: '张敏：[图片]请查收', silent: false })
    expect(nwtNotificationOptions({ ...input, hidePreview: true })).toEqual({
      title: '研发群', body: '收到一条新消息', silent: false
    })
  })

  it('把通知正文里的内置 emoji 降级为文本占位', () => {
    const msg = makeMessage({ text: '收到👍，安排❤️ OK' })

    expect(messageNotificationPreview(msg, false)).toBe('收到[表情]，安排[表情] OK')
    expect(messageNotificationPreview(makeMessage({ text: '👍👍' }), false)).toBe('[表情]')
  })

  it('长文本通知只截取原文，保留第 60 个字符的完整代理对', () => {
    const prefix = '**摘要**' + '茶'.repeat(53) + '𠮷'
    const msg = makeMessage({ text: prefix + '原文'.repeat(9000), format: 'markdown' })
    expect(messageNotificationPreview(msg, false)).toBe(prefix + '…')
    expect(messageNotificationPreview({ ...msg, text: prefix }, false)).toBe(prefix)
    expect(messageNotificationPreview(msg, true)).toBe('收到一条新消息')
  })

  it('表情包、图片和文件通知使用稳定摘要', () => {
    expect(messageNotificationPreview(makeMessage({ kind: 'sticker', text: '[表情]' }), false)).toBe(
      '[表情]'
    )
    expect(messageNotificationPreview(makeMessage({ kind: 'image', text: '[图片]' }), false)).toBe(
      '[图片]'
    )
    expect(
      messageNotificationPreview(
        makeMessage({
          kind: 'file',
          text: '[文件] old',
          fileRef: { transferId: 't1', name: '资料👍.pdf', size: 1, count: 1, dir: false }
        }),
        false
      )
    ).toBe('[文件] 资料[表情].pdf')
  })

  it('PK 通知只显示玩法，不暴露结果', () => {
    expect(
      messageNotificationPreview(
        makeMessage({
          kind: 'pk',
          text: '[PK] 骰子',
          pkRef: { game: 'dice', result: 6 }
        }),
        false
      )
    ).toBe('[PK] 骰子')
  })

  it('群通知隐藏预览时不泄露发送人，只保留会话级标题', () => {
    const msg = makeMessage({ convId: 'group:g1', text: '秘密👍' })
    const options = incomingNotificationOptions({
      msg,
      senderNick: '张三',
      groupName: '项目群',
      hidePreview: true,
      silent: true
    })

    expect(options).toEqual({ title: '项目群', body: '收到一条新消息', silent: true })
  })

  it('Linux/Windows 通知显式使用应用图标，macOS 交给系统 app 图标', () => {
    expect(
      notificationIconPath({
        platform: 'linux',
        isPackaged: true,
        resourcesPath: '/opt/Teahouse/resources',
        appPath: '/app'
      })
    ).toBe('/opt/Teahouse/resources/icons/pantry.png')
    expect(
      notificationIconPath({
        platform: 'win32',
        isPackaged: false,
        resourcesPath: 'C:\\Teahouse\\resources',
        appPath: 'C:\\repo'
      })
    ).toBe('C:\\repo\\build\\icons\\window-icon.png')
    expect(
      notificationIconPath({
        platform: 'darwin',
        isPackaged: true,
        resourcesPath: '/res',
        appPath: '/repo'
      })
    ).toBeUndefined()
  })
})
