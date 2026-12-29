import { expect, it } from 'vitest'
import type { NwtMessage } from '../../../shared/nwt'
import { continuesNwtText, createNwtBubbles } from './nwt-bubbles'
import { nwtHitBubbleId } from './nwt-search-position'

const text: NwtMessage = { id: '8', ip: '192.0.2.4', at: 1, state: 'received', text: '项目组😄 https://example.org/。' }

it('兼容回执按相邻同状态收紧，失败、部分发送和待确认始终保留', () => {
  for (const state of ['acknowledged', 'sent', 'received', 'failed', 'pending', 'partial', 'unconfirmed'] as const) {
    const current = { ...text, state }
    const next = { ...current, id: '9' }
    expect(continuesNwtText(current, next)).toBe(['acknowledged', 'sent', 'received'].includes(state))
    expect(continuesNwtText(current)).toBe(false)
    expect(continuesNwtText(current, { ...next, state: state === 'sent' ? 'acknowledged' : 'sent' })).toBe(false)
    expect(continuesNwtText(current, { ...next, at: current.at + 120_001 })).toBe(false)
  }
})

it('群聊必须有稳定的成员标识，换人与跨会话时断开', () => {
  const group = { ...text, conversation: 'group:1', sender: '同名' }
  expect(continuesNwtText(group, { ...group, id: '9' })).toBe(false)
  const member = { ...group, senderUid: 'a' }
  expect(continuesNwtText(member, { ...member, id: '9' })).toBe(true)
  expect(continuesNwtText(member, { ...member, id: '9', senderUid: 'b' })).toBe(false)
  expect(continuesNwtText(member, { ...member, id: '9', conversation: 'group:2' })).toBe(false)
  expect(continuesNwtText(text, { ...text, id: '9', ip: '192.0.2.5' })).toBe(false)
})

it('附件、通知与图文中的文字片段独立显示，原生单段文字可收紧', () => {
  const split = createNwtBubbles(false)
  const part = { kind: 'text', text: '正文' } as const
  const plain = split({ ...text, id: '9', parts: [part] })[0]
  expect(continuesNwtText(text, plain)).toBe(true)
  const mixed = split({ ...text, id: '10', parts: [part, { kind: 'image', key: 'k', state: 'loading' }] })
  const file: NwtMessage = { ...text, id: '11', file: { name: 'a', size: 2, state: 'offered' } }
  const notice: NwtMessage = { ...text, id: '12', notice: 'nudge' }
  for (const item of [file, notice, ...mixed]) {
    expect(continuesNwtText(text, item)).toBe(false)
    expect(continuesNwtText(item, text)).toBe(false)
  }
})

it('上翻只解析新增消息，原来的链接、表情及图文定位保持不变', () => {
  const split = createNwtBubbles(false)
  const mixed: NwtMessage = { ...text, id: '9', parts: [
    { kind: 'image', key: 'k', state: 'ready', viewerId: 'pic' },
    { kind: 'text', text: text.text }
  ] }
  const page = [text, mixed].flatMap(split)
  const expanded = [{ ...text, id: '7' }, text, mixed].flatMap(split)
  expect(expanded[1]).toBe(page[0])
  expect(expanded[3]).toBe(page[2])
  expect(page[0].segments).toEqual(page[2].segments)
  expect(page[0].segments?.find(s => s.emoji)?.text).toBe('😄')
  expect(page[0].segments?.find(s => s.url)?.url).toBe('https://example.org/')
  expect(nwtHitBubbleId(expanded, '9', '项目组')).toBe('9/1')
})

it('私聊和群聊的混合消息只给可打开的网址加链接，原文和未知附件各自保留', () => {
  const limit = 'https://example.org/'.padEnd(2048, 'a')
  const url = 'http://10.0.0.8:8080/文档?name=test'
  const body = `项目地址\n${url}，请查收😀\nwww.example.org 10.0.0.8:8080 https://office:99999/ ${limit}b`
  for (const group of [false, true]) {
    const split = createNwtBubbles(group)
    const bubbles = split({
      ...text, text: body, parts: [{ kind: 'text', text: body }, { kind: 'unavailable' }]
    })
    expect(bubbles.map(b => b.notice)).toEqual([undefined, 'native-media'])
    const segments = bubbles[0].segments!
    expect(segments.map(s => s.text).join('')).toBe(body)
    expect(segments.filter(s => s.url).map(s => s.url)).toEqual([url])
    expect(split({ ...text, text: limit })[0].segments?.[0].url).toBe(limit)
  }
})

it('内网通链接紧贴 SQL、中文和另一条网址时保留原文，表情不影响链接位置', () => {
  const first = 'https://example.org/甲?a=1&b=2'
  const second = 'http://10.0.0.8:8080/docs'
  const prefix = "-- 😀\nSELECT t.id,  t.name\n\tFROM t WHERE t.ip='10.0.0.8';\n-- Docs"
  const start = [...prefix].length, mid = start + first.length
  const body = prefix + first + second + '请查收\n'
  for (const group of [false, true]) {
    const [bubble] = createNwtBubbles(group)({
      ...text, text: body, parts: [{ kind: 'text', text: body, linkRanges: [[start, mid], [mid, mid + second.length]] }]
    })
    expect(bubble.segments?.map(part => part.text).join('')).toBe(body)
    expect(bubble.segments?.filter(part => part.url).map(part => part.url)).toEqual([first, second])
  }
})

it('同一 ID 的图片和文字状态更新立即生效，仅单聊纯图需要图片已读标记', () => {
  const split = createNwtBubbles(false)
  const image: NwtMessage = { ...text, text: '', parts: [{ kind: 'image', key: 'k', state: 'loading' }] }
  expect(split(image)[0].loadingImage).toBe(true)
  const ready: NwtMessage = { ...image, parts: [{ kind: 'image', key: 'k', state: 'ready', viewerId: 'pic' }] }
  expect(split(ready)[0]).toMatchObject({ imageKey: 'k', viewerId: 'pic', imageReadId: image.id, loadingImage: false })
  expect(createNwtBubbles(true)(ready)[0].imageReadId).toBeUndefined()
  expect(split({ ...text, text: '变更' })[0].segments?.[0].text).toBe('变更')
})
