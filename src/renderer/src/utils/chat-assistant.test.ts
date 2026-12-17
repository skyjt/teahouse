import { describe, expect, it } from 'vitest'
import type { MessageView } from '../../../shared/ipc'
import { canInsertReply, mergeRewrite, offersReply, rewriteRange, type AssistantDraft } from './chat-assistant'

const original = '@王 小齐 明早出个草稿 https://example.org/d。\n再确认'
function draft(start = 0, end = start): AssistantDraft {
  return { text: original, start, end, mentions: ['@王 小齐'], version: 1 }
}

describe('整理普通聊天草稿', () => {
  it('仅发送选区，保留缩进、其他行、链接和带空格的提及', () => {
    const snapshot = draft(5, original.indexOf('http'))
    const range = rewriteRange(snapshot)!
    expect(range.text).toBe('明早出个草稿')
    const next = mergeRewrite(snapshot, range, ' 明天早上写一版。 ')!
    expect(next.text).toBe(original.replace(range.text, '明天早上写一版。'))
    expect(next.start).toBe(next.text.indexOf(' https'))
    expect(next.end).toBe(next.start)
    expect(snapshot.text).toBe(original)
  })

  it('不截断链接、提及或 emoji 组合', () => {
    expect(rewriteRange(draft(1, 9))).toBeNull()
    expect(rewriteRange(draft(0, 3))).toBeNull()
    expect(rewriteRange(draft(7, original.indexOf('org')))).toBeNull()
    expect(rewriteRange({ ...draft(2, 4), text: '🙂🧑🏽‍💻 123' })).toBeNull()
    expect(rewriteRange(draft(5, 6))).toBeNull()
    expect(rewriteRange(draft(6, 100))).toBeNull()
  })

  it.each([
    ['@张三', '@李四'], ['＠小李', '＠小林'], ['@Jane.Doe', '@Jane.Smith'],
    ['@dev-team_2', '@dev-team_3'], ['@Alice', '@Alice2']
  ])('保护手输的 %s，允许只选标点后的正文', (name, changed) => {
    const text = name + '，请确认一下。'
    const snapshot = { ...draft(), text, mentions: [] }
    expect(rewriteRange({ ...snapshot, start: 1, end: text.length })).toBeNull()
    expect(rewriteRange({ ...snapshot, end: name.length - 1 })).toBeNull()
    const whole = rewriteRange(snapshot)!
    expect(mergeRewrite(snapshot, whole, text.replace(name, changed))).toBeNull()
    expect(mergeRewrite(snapshot, whole, name + '，请确认。')?.text).toBe(name + '，请确认。')
    const body = rewriteRange({ ...snapshot, start: name.length + 1, end: text.length })!
    expect(body.text).toBe('请确认一下。')
    expect(mergeRewrite(snapshot, body, '请确认。')?.text).toBe(name + '，请确认。')
  })

  it('不允许在成员标签末尾追加姓名，完整选中标签仍可整理相邻正文', () => {
    const snapshot = draft(0, original.indexOf('http'))
    const range = rewriteRange(snapshot)!
    expect(mergeRewrite(snapshot, range, '@王 小齐甲 明早写一版。')).toBeNull()
    expect(mergeRewrite(snapshot, range, '@王 小齐，明早写一版。')?.text).toBe(
      '@王 小齐，明早写一版。 https://example.org/d。\n再确认'
    )
  })

  it('英文名内的点受保护，句尾的点和相邻空格仍能选中', () => {
    const text = 'Thanks @Jane.Doe.  Please help.'
    const snapshot = { ...draft(text.indexOf('.  '), text.length), text, mentions: [] }
    const range = rewriteRange(snapshot)!
    expect(range.text).toBe('.  Please help.')
    expect(mergeRewrite(snapshot, range, ', could you help?')?.text).toBe('Thanks @Jane.Doe, could you help?')
  })

  it('光标没有选区时处理全文，并拒绝替换后丢失或新增的提及、链接和换行', () => {
    const snapshot = draft(3)
    const range = rewriteRange(snapshot)!
    expect(range.text).toBe(original)
    for (const changed of [
      original.replace('小齐', '小钱'), original.replace('/d', '/draft'),
      original.replace('\n', ' '), original + ' @所有人', ''
    ]) expect(mergeRewrite(snapshot, range, changed)).toBeNull()
    expect(mergeRewrite(snapshot, range, original.replace('明早', '明天早上'))).toMatchObject({
      text: original.replace('明早', '明天早上')
    })
  })
})

it('候选不能重新激活已删的成员和全员提醒，沿用发送时的全员判定', () => {
  const labels = ['@周宁', '@所有人', '@Everyone']
  for (const text of ['@', '＠', '谢谢 @周宁', '@所有人 开会', '请（@eVeRyOnE）查收', '@everyone, thanks']) {
    expect(canInsertReply(text, labels)).toBe(false)
  }
  expect(canInsertReply('@everyone 开会', [])).toBe(false)
  for (const text of ['我先确认。', 'mail@everyone.com', '@everyone_else 可以吗？']) {
    expect(canInsertReply(text, labels)).toBe(true)
  }
})

const message: MessageView = {
  id: 'm', convId: 'group:demo', senderId: 'peer', kind: 'text', ts: 1,
  isMine: false, status: 'sent', seq: 1, text: '@周宁 下午能发吗？'
}
describe('自动拟回复只认当前明确问题', () => {
  it('保留明确问句，跳过语气词、转述和纯链接', () => {
    for (const text of ['在吗', '明天方便么。', '你呢', '请问：这周可以吗？', 'Any update?', 'https://example.org/ 能打开吗？']) {
      expect(offersReply({ ...message, text }, false, 'me'), text).toBe(true)
    }
    for (const text of [
      '就这样吧。', '我在写呢。', '我也不知道为什么。', '同事问我：今天能发吗？',
      '客户问我们，什么时候发货？', 'https://example.org/?'
    ]) {
      expect(offersReply({ ...message, text }, false, 'me'), text).toBe(false)
    }
    const mentionLinks = [{ start: 0, end: 3, memberId: 'me' }]
    for (const text of ['@周宁 转发：今天能发吗？', '@周宁 [转发] 今天能发吗？', '@周宁 Fwd: Any updates?']) {
      expect(offersReply({ ...message, text, mentionLinks }, true, 'me'), text).toBe(false)
    }
  })

  it('私聊问题、群里实名提及和追问本人原话', () => {
    expect(offersReply(message, false, 'me')).toBe(true)
    expect(offersReply({ ...message, mentionLinks: [{ start: 0, end: 3, memberId: 'me' }] }, true, 'me')).toBe(true)
    const quoted = { ...message, id: 'origin', senderId: 'me', isMine: true }
    expect(offersReply({ ...message, replyTo: 'origin', text: '几号发？' }, true, 'me', quoted)).toBe(true)
    expect(offersReply({ ...message, replyTo: 'origin', text: '几号发？' }, true, 'me', { ...quoted, status: 'recalled' })).toBe(false)
  })
  it('省略问号的直接询问和具体请求，先按真实范围去掉点名称呼', () => {
    for (const text of [
      '几点开会', '你什么时候方便', '请问，明天上午能不能联调', '你这边有没有新进展',
      '在不在', '合同收到没', '报告确认了没有', '能否发个链接', '方便帮我核对一下金额',
      '麻烦你帮我确认一下时间。', '请把验收清单发我一下', '帮我核对一下金额'
    ]) {
      expect(offersReply({ ...message, text }, false, 'me'), text).toBe(true)
      const prefix = '  ＠周 宁'
      const addressed = {
        ...message, text: prefix + '，' + text, mentionLinks: [{ start: 2, end: prefix.length, memberId: 'me' }]
      }
      expect(offersReply(addressed, true, 'me'), text).toBe(true)
      expect(offersReply({ ...addressed, mentionLinks: [] }, true, 'me'), text).toBe(false)
    }
  })

  it('反问、引文、转述、没有对象的标点和已撤销的请求保持安静', () => {
    for (const text of [
      '这不是已经发过了吗？', '难道还要再做一次吗？', '不是说好明天发的吗？', '我怎么知道？',
      '> 请问今天可以发吗？', '“什么时候能交？”', '客户问今天能发吗？', '小王问我今天能发吗？', '小李问：几点开会？',
      '？？', '我还不知道几点开会', '我帮你核对一下。', '请查收', '麻烦确认一下，算了，不用了',
      '什么时候都可以。', '几点开会还没定', '要不要改明天再说', '收到，没有问题。',
      '文'.repeat(1400) + '能发吗？'
    ]) {
      expect(offersReply({ ...message, text }, false, 'me'), text).toBe(false)
      expect(offersReply({
        ...message, text: '@周宁 ' + text, mentionLinks: [{ start: 0, end: 3, memberId: 'me' }]
      }, true, 'me'), text).toBe(false)
    }
  })

  it('群里同名、多位收件人、引用我却另点名或面向大家的问题交给手动处理', () => {
    const quoted = { ...message, id: 'origin', senderId: 'me', isMine: true }
    const followUp = { ...message, replyTo: quoted.id }
    const me = { start: 0, end: 3, memberId: 'me' }
    const other = { ...me, memberId: 'other' }
    expect(offersReply({ ...followUp, mentionLinks: [other] }, true, 'me', quoted)).toBe(false)
    expect(offersReply({
      ...followUp, text: '@周宁 @李四 今天能发吗？', mentionLinks: [me, { ...other, start: 4, end: 7 }]
    }, true, 'me', quoted)).toBe(false)
    for (const text of ['@周宁 @所有人 今天能发吗？', '@周宁 ＠小王 能发吗？', '@周宁 大家都同意吗？']) {
      expect(offersReply({ ...followUp, text, mentionLinks: [me] }, true, 'me', quoted), text).toBe(false)
    }
    for (const text of ['@李四 今天能发吗？', '＠所有人 能参加吗？', '有没有人愿意？', '谁能发？']) {
      expect(offersReply({ ...followUp, text }, true, 'me', quoted), text).toBe(false)
    }
    const direct = { ...followUp, text: '请确认一下时间' }
    expect(offersReply(direct, true, 'me', quoted)).toBe(true)
    expect(offersReply(direct, true, 'me', { ...quoted, convId: 'group:other' })).toBe(false)
    expect(offersReply(direct, true, 'me', { ...quoted, id: 'some-id' })).toBe(false)
    expect(offersReply(direct, true, 'me', { ...quoted, senderId: 'other' })).toBe(false)
  })

  it('群昵称、全员、转述、撤回、自问或后续更正不提示', () => {
    expect(offersReply({ ...message, mentioned: true }, true, 'me')).toBe(false)
    expect(offersReply({ ...message, text: '@所有人 有没有人愿意？', mentioned: true }, true, 'me')).toBe(false)
    for (const change of [
      { text: '转发：今天可以吗？' }, { isMine: true }, { text: '不用发了，我来。' },
      { status: 'recalled' as const }, { kind: 'system' as const }
    ]) expect(offersReply({ ...message, ...change }, false, 'me')).toBe(false)
  })

  it('导入的提及范围有误、引用非文本或尚未送达时不认领问题', () => {
    const link = { start: 0, end: 3, memberId: 'me' }
    for (const malformed of [{ ...link, end: 2 }, { ...link, start: 1 }, { ...link, end: 80 }]) {
      expect(offersReply({ ...message, mentionLinks: [malformed] }, true, 'me')).toBe(false)
    }
    for (const text of ['＠全体 能帮忙吗？', '@All 可以吗？', '@Everyone 收到没']) {
      expect(offersReply({ ...message, text }, false, 'me')).toBe(false)
    }
    const quoted = { ...message, id: 'origin', senderId: 'me', isMine: true }
    const follow = { ...message, replyTo: quoted.id, text: '能帮忙吗？' }
    expect(offersReply(follow, true, 'me', { ...quoted, status: 'queued' })).toBe(false)
    expect(offersReply(follow, true, 'me', { ...quoted, kind: 'system' })).toBe(false)
    expect(offersReply(follow, true, 'me', { ...quoted, kind: 'file' })).toBe(false)
  })
})
