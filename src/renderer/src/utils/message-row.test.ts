import { describe, expect, it } from 'vitest'
import { setLanguage, tr } from '../../../i18n'
import type { MessageView } from '../../../shared/ipc'
import { messageTime } from './time'
import { continuesText, messageStatusHint, shouldShowSeparator, textParts } from './message-row'

describe('消息行显示逻辑', () => {
  it('历史回执始终使用本地时分，未知时间不显示虚构的午夜时间', () => {
    expect(messageTime(new Date(2020, 11, 31, 7, 3).getTime())).toBe('07:03')
    expect(messageTime(0)).toBe('')
    expect(messageTime(NaN)).toBe('')
  })
  it('按上一条时间决定是否显示时间分隔线', () => {
    expect(shouldShowSeparator(1000, null)).toBe(true)
    expect(shouldShowSeparator(1000 + 5 * 60_000, 1000)).toBe(false)
    expect(shouldShowSeparator(1001 + 5 * 60_000, 1000)).toBe(true)
  })

  const sent: MessageView = {
    id: 'a', convId: 'single:peer', senderId: 'self', isMine: true, kind: 'text', text: '你好',
    ts: new Date(2026, 0, 1, 12).getTime(), seq: 1, status: 'sent'
  }
  const next: MessageView = { ...sent, id: 'b', seq: 2, ts: sent.ts + 120_000 }

  it('两分钟内同一人相邻成功文本才收紧，最后一条保留回执', () => {
    expect(continuesText(sent, next)).toBe(true)
    expect(continuesText(next)).toBe(false)
    expect(continuesText(sent, { ...next, ts: next.ts + 1 })).toBe(false)
    const group = { ...sent, convId: 'group:1', isMine: false, senderId: 'a' }
    expect(continuesText(group, { ...group, id: 'b' })).toBe(true)
    expect(continuesText(group, { ...group, id: 'b', senderId: 'other' })).toBe(false)
    expect(continuesText(sent, { ...next, convId: 'single:other' })).toBe(false)
    expect(continuesText(sent, { ...next, isMine: false })).toBe(false)
  })

  it('跨午夜和时间倒序的消息重新显示时间与回执', () => {
    const ts = new Date(2026, 0, 1, 23, 59, 59).getTime()
    for (const later of [ts + 1000, ts - 1]) {
      expect(shouldShowSeparator(later, ts)).toBe(true)
      expect(continuesText({ ...sent, ts }, { ...next, ts: later })).toBe(false)
    }
  })

  it('引用、系统、附件及所有非成功状态均截断前后分组', () => {
    const boundaries: Partial<MessageView>[] = [
      { replyTo: 'quoted' }, { kind: 'system' }, { kind: 'file' }, { kind: 'pk' }, { kind: 'image' },
      { kind: 'sticker' }, { status: 'sending' }, { status: 'queued' }, { status: 'recalled' },
      { status: 'unconfirmed' }, { status: 'canceled' }, { status: 'failed' }
    ]
    for (const boundary of boundaries) {
      expect(continuesText(sent, { ...next, ...boundary })).toBe(false)
      expect(continuesText({ ...sent, ...boundary }, next)).toBe(false)
      expect(continuesText({ ...sent, ...boundary }, { ...next, ...boundary })).toBe(false)
    }
  })

  it('只给文本类发送状态显示行外提示', () => {
    expect(messageStatusHint('text', 'queued')).toBe('对方上线后自动送达')
    expect(messageStatusHint('image', 'failed')).toBe('发送失败，点击重发')
    expect(messageStatusHint('file', 'failed')).toBe('')
    expect(messageStatusHint('text', 'canceled')).toBe('')
    expect(messageStatusHint('text', 'recalled')).toBe('')
  })

  it('从备份恢复的未确认私聊文本与自动补发、失败和已送达状态区分开', async () => {
    expect(messageStatusHint('text', 'unconfirmed')).toBe('送达未确认，不会自动重发')
    expect(messageStatusHint('text', 'unconfirmed', true)).toBe('')
    expect(messageStatusHint('image', 'unconfirmed')).toBe('')
    expect(messageStatusHint('text', 'sent')).toBe('')
    expect(messageStatusHint('text', 'failed')).toBe('发送失败，点击重发')
    try {
      await setLanguage('en')
      expect(messageStatusHint('text', 'unconfirmed')).toBe("Delivery unconfirmed. This message won't be resent automatically.")
      expect(tr('手动重发')).toBe('Resend')
    } finally {
      await setLanguage('zh-CN')
    }
  })

  it('切分文本链接并保留尾随标点', () => {
    expect(textParts('看 https://example.com/a，')).toEqual([
      { text: '看 ', url: '' },
      { text: 'https://example.com/a', url: 'https://example.com/a' },
      { text: '，', url: '' }
    ])
    expect(textParts('纯文本')).toEqual([{ text: '纯文本', url: '' }])
  })

  it('链接保留配对括号和英文名中的单引号，不包含引用标点', () => {
    const wiki = 'https://example.org/wiki/Tea_(drink)'
    const author = "https://example.org/O'Connor?a=1&b=2#page"
    const line = "参考 (" + wiki + ")，作者 '" + author + "'。"
    const parts = textParts(line)
    expect(parts.map(part => part.text).join('')).toBe(line)
    expect(parts.filter(part => part.url).map(part => part.url)).toEqual([wiki, author])
  })

  it('区分地址路径末尾的冒号与域名后的说明标点', () => {
    const path = 'http://intranet:8080/docs/part:'
    const links = textParts('https://example.org: 见 ' + path + '。').filter(part => part.url)
    expect(links.map(part => part.url)).toEqual(['https://example.org', path])
  })
})

it('retains the original group text, URL and emoji on either side of a private-chat link', () => {
  const text = '见 https://example.com 🙂 @小陈，谢谢'
  const start = text.indexOf('@')
  const parts = textParts(text, [{ start, end: start + 3, memberId: 'chen' }])
  expect(parts.map(p => p.text).join('')).toBe(text)
  expect(parts.filter(p => p.memberId)).toEqual([{ text: '@小陈', url: '', memberId: 'chen' }])
  expect(parts.filter(p => p.url).map(p => p.url)).toEqual(['https://example.com'])
})
