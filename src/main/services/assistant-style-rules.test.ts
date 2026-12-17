import { describe, expect, it } from 'vitest'
import { inferStyle, styleInstruction, styleSampleKey } from './assistant-style-rules'

describe('本人日常表达样本', () => {
  it('排除链接、账号、代码、引文和没有文字的消息', () => {
    for (const text of [
      '', ' ！……？', '👍🏻😂', '[微笑]', '１２３４', 'abc123', 'user_01', '账号：张三', '验证码是 456789',
      'Password: abc', '联系电话 13800138000', 'name@example.com', '看 https://example.com/a', 'docs.example.org', '192.168.1.10',
      'C:\\work\\file', 'const a = 1', 'console.log(42)', 'SELECT * FROM people', '`hello`', '{"x":1}',
      '> 收到', '“麻烦您了”', '第一行\n第二行', '一'.repeat(1000)
    ]) expect(styleSampleKey(text), text).toBeUndefined()
  })

  it('大小写、空白、表情、标点和只变数字的模板不增加例子', () => {
    for (const group of [
      ['收到', ' 收 到！', '收到👍'], ['ＧＯＴ　ＩＴ', 'Got it.', 'got it!'],
      ['我三点发', '我12点发', '我９点发'], ['周五见', '星期三见'], ['工单 123 已处理', '工单 789 已处理'],
      ['A组已确认', 'B组已确认', 'C组已确认']
    ]) {
      expect(styleSampleKey(group[0])).toBeTruthy()
      expect(new Set(group.map(styleSampleKey)).size).toBe(1)
    }
    expect(inferStyle(['收到', '收到。', '收 到👍', '好的', 'https://example.com'])).toBeUndefined()
  })
})

describe('同一会话的表达习惯', () => {
  it('先看稳定的礼貌或口语特征，避免把短回复一律判断成简短直接', () => {
    expect(inferStyle(['谢谢您', '麻烦您看一下', '辛苦您了'])).toBe('polite')
    expect(inferStyle(['好的呀', '收到啦', '行，那就这样吧'])).toBe('casual')
    expect(inferStyle(['好嘞！', '可以啊', '收到啦👍'])).toBe('casual')
    expect(inferStyle(['收到', '好的', '明白了'])).toBe('concise')
    expect(inferStyle(['我把最新版发到群里了', '下午的会改在小会议室', '这个我还需要再确认一下'])).toBe('plain')
  })

  it('按英文单词和惯用表达判断', () => {
    expect(inferStyle(['Got it.', 'OK', 'Let me check'])).toBe('concise')
    expect(inferStyle(['Please check', 'Thank you!', 'Much appreciated'])).toBe('polite')
    expect(inferStyle(['Yep!', 'Cool', 'No worries'])).toBe('casual')
    expect(inferStyle(['We moved the meeting', 'I need more time', 'The update is ready'])).toBe('plain')
  })

  it('省略问号不作为省略句号的证据', () => {
    expect(inferStyle(['我们几点开始开会', '可以确认一下时间吗', 'Where is the meeting'])).toBeUndefined()
  })

  it('至少有三个独立例子且同类占四分之三，混用或没有明确特征时不建议', () => {
    const brief = ['收到', '好的', '明白了']
    expect(inferStyle(brief.slice(0, 2))).toBeUndefined()
    expect(inferStyle([...brief, '麻烦您看一下'])).toBe('concise')
    expect(inferStyle([...brief, '麻烦您看一下', '今天的会议改时间了。'])).toBeUndefined()
    expect(inferStyle(['好的呀', '谢谢您', '收到'])).toBeUndefined()
    expect(inferStyle(['谢谢啦', '麻烦您啦', '辛苦您了呀'])).toBeUndefined()
    expect(inferStyle(['下午会有新的安排。', '我们一起核对一下！', '可以确认一下时间吗？'])).toBeUndefined()
  })

  it('只取从新到旧的十二条，旧消息不能补足新例子', () => {
    const recent = ['收到', ...Array<string>(11).fill('好的')]
    expect(inferStyle([...recent, '明白了'])).toBeUndefined()
    expect(inferStyle(['明白了', ...recent])).toBe('concise')
  })

  it('固定指令只调整表达，不拼接样本或改动立场和承诺', () => {
    const style = inferStyle(['好的呀', '收到啦', '先核对验收单吧'])
    expect(style).toBe('casual')
    expect(styleInstruction(style!)).not.toContain('验收单')
    for (const [key, label] of [
      ['casual', '轻松自然'], ['polite', '礼貌周到'], ['concise', '简短直接'], ['plain', '省略句号']
    ] as const) {
      const instruction = styleInstruction(key)
      expect(instruction).toContain(label)
      expect(instruction).toContain('保留立场、事实和不确定性')
      expect(instruction).toContain('不添加称呼，不代答承诺或保证期限')
    }
  })
})
