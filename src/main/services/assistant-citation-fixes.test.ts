import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Evidence } from './assistant-context'
import { checkChatAnswer } from './assistant-citations'

const now = new Date(2026, 0, 1, 12)
const yesterday = new Date(2025, 11, 31, 23, 58).getTime()
function row(text: string, fields: Partial<Evidence> = {}): Evidence {
  return { convId: 'single:lin', msgId: 'm1', conversation: '小林', sender: '小林', seq: 1,
    kind: 'text', mine: false, text, ts: yesterday, ...fields }
}
const check = (text: string, source: Evidence, raw: string) =>
  checkChatAnswer({ id: 'q', task: 'ask', text }, raw, [source], 'keyword')

describe('拆开引用同一条消息中的改期和地点', () => {
  const launch = row('星河项目正式环境调整到周五21:30上线，地点不变，还是西区302。')
  const ask = (raw: string) => check('星河项目正式环境最后几点上线，地点改了吗？', launch, raw)

  it.each([
    '星河项目正式环境最后定为周五21:30上线 [1]，地点不变，还是西区302 [1]。',
    '星河项目正式环境上线时间最后调整为周五21:30 [1]，地点不变，还是西区302 [1]。',
    '星河项目正式环境改成周五 21:30 上线 [1]；地点没有变，仍然是西区302 [1]。',
    '星河项目正式环境最后定在周五21:30上线 [1]。地点没有改，还是西区302 [1]。',
    '星河项目正式环境最后定在周五21:30上线，地点不变，仍是西区302 [1]。'
  ])('可复述明确调整的部分和保持不变的内容 %s', raw => expect(ask(raw).text).toBe(raw))

  it.each(['星河项目正式环境周五21:30不上线', '地点不在西区302', '周五21:00上线', '地点不变，还是东区302',
    '星河项目测试环境周五21:30上线', '大星河项目正式环境周五21:30上线', '星河项目正式环境演练时间最后调整为周五21:30'
  ])('拒绝反转否定或更换范围 %s', claim => expect(ask(claim + ' [1]。').sourceFallback).toEqual([1]))
})

describe('引用消息发送日和事件日分别核对', () => {
  beforeEach(() => { vi.useFakeTimers().setSystemTime(now) })
  afterEach(() => { vi.useRealTimers() })
  const meeting = row('培训地点确认在南楼，明天九点半开始。')
  const ask = (raw: string) => check('培训几点开始？', meeting, raw)

  it('跨年仍按发言人当时的日期解释“明天”，允许直接使用绝对日期', () => {
    expect(ask('明天九点半开始 [1]。').text).toBe('今天（1月1日）九点半开始 [1]。')
    expect(ask('今天 9:30 开始 [1]。').text).toBe('今天 9:30 开始 [1]。')
    expect(ask('2026年1月1日 9:30 开始 [1]。').text).toBe('2026年1月1日 9:30 开始 [1]。')
  })

  it('跨日追问中括号标注的日期必须与原话的相对日期一致', () => {
    for (const date of ['（1月1日）', '(2026年1月1日)']) {
      expect(ask('明天' + date + '九点半开始 [1]。').text).toBe('今天（1月1日）九点半开始 [1]。')
    }
    for (const date of ['（1月2日）', '(2025年1月1日)']) {
      expect(ask('明天' + date + '九点半开始 [1]。').sourceFallback).toEqual([1])
    }
  })

  it('可以交代昨天发言，但不能把昨天说的明天用作今天以外的日期', () => {
    expect(ask('培训在南楼，昨天确认时说明明天九点半开始 [1]。').text).toContain('昨天确认时说明今天（1月1日）九点半开始')
    for (const text of ['昨天九点半开始', '后天九点半开始', '今天九点开始', '今天确认时说明明天九点半开始']) {
      expect(ask(text + ' [1]。').sourceFallback).toEqual([1])
    }
  })

  it('只省去换算后完全相同的钟点说明，保留有直接引用的日期和时间', () => {
    const lead = '明天九点半开始 [1]'
    expect(ask(lead + '，也就是今天九点半，这个时间已经过了。').text).toBe('今天（1月1日）九点半开始 [1]。')
    for (const note of ['也就是明天九点半', '也就是今天十点半', '也就是今天九点半，已经取消了']) {
      expect(ask(lead + '，' + note).sourceFallback).toEqual([1])
    }
  })

  it('原话逐字保留，相对日期在引号外解释', () => {
    const quote = '小林说：“' + meeting.text + '”'
    const answer = ask(quote + ' [1]。')
    expect(answer.text).toContain(quote)
    expect(answer.text.slice(quote.length)).toContain('1月1日')
    expect(answer.sources[0].text).toBe(meeting.text)
  })

  it('只有同群同日的发言才支持补充群名和日期', () => {
    const group = { ...meeting, convId: 'group:team', conversation: '运营群' }
    const text = '昨天运营群里提到，培训地点是南楼 [1]。'
    const ask = (raw: string) => check('昨天运营群里说的培训在哪里？', group, raw)
    expect(ask(text).text).toBe(text)
    for (const claim of [text.replace('运营群', '研发群'), text.replace('昨天', '前天'), text.replace('昨天', '今天')]) {
      expect(ask(claim).sourceFallback).toEqual([1])
    }
  })

  it('不能通过多个编号拼出错误发言日期', () => {
    const rows = [meeting, row('另一个话题。', { msgId: 'm2', seq: 2 })]
    const answer = checkChatAnswer({ id: 'q', task: 'ask', text: '培训在哪里？' },
      '今天小林说培训在南楼 [1][2]。', rows, 'keyword')
    expect(answer.sourceFallback).toEqual([1])
  })

  it.each(['昨天接班的是小林，他说机房正常', '昨天小林接班时说过机房正常', '小林昨天接班时说机房正常'])('核对实际动作、发言人、日期和状态 %s', phrase => {
    const ask = (raw: string) => check('昨天值班的人说机房还好吗？', row('我接班了，机房正常。'), raw)
    const raw = phrase + ' [1]。'
    expect(ask(raw).text).toBe(raw)
    for (const claim of [raw.replace('小林', '小周'), raw.replace('昨天', '今天'), raw.replace('正常', '异常'), raw.replace('接班', '交班')]) {
      expect(ask(claim).sourceFallback).toEqual([1])
    }
  })

  it('激活门禁不支持模型额外加上的否定结论', () => {
    const result = check('访客能否进楼？', row('外来人员临时门禁已激活。'), '访客现在不能进楼，门禁已激活 [1]。')
    expect(result.sourceFallback).toEqual([1])
  })

  it('逐字附上原话时核对同一编号的转述和收件人', () => {
    const sent = row('我发你的快递单号是YT3645，别忘记取件。', { sender: '本人', mine: true })
    const ask = (raw: string) => check('昨天我发给小林的快递单号是什么？', sent, raw)
    const answer = '昨天你发给小林的快递单号是 YT3645：“' + sent.text + '” [1]'
    expect(ask(answer).text).toBe(answer)
    const other = '你昨天发给小林的快递单号是 YT3645 [1]。'
    expect(ask(other).text).toBe(other)
    const reversed = '昨天你给小林发过快递单号：YT3645 [1]。'
    expect(ask(reversed).text).toBe(reversed)
    for (const raw of [answer.replace('小林', '小周'), answer.replace('YT3645', 'YT3646'),
      answer.replace('别忘记', '别着急'), answer.replace('昨天', '今天'), other.replace('昨天', '今天'),
      reversed.replace('小林', '小周'), '你未发出快递单号，小林发来的是“' + sent.text + '” [1]']) {
      expect(ask(raw).sourceFallback).toEqual([1])
    }
  })

  it.each(['昨天发给', '昨天你在茶话间发给', '你昨天通过茶话间发给'])('发件记录仍要核对收件人、渠道、时间和收发方向 %s', prefix => {
    const sent = row('我发你的快递单号是YT3645，别忘记取件。', { sender: '本人', mine: true })
    const ask = (raw: string, item = sent) => check('昨天我发给小林的快递单号是什么？', item, raw)
    const raw = prefix + '小林的快递单号是 YT3645 [1]。'
    expect(ask(raw).text).toBe(raw)
    expect(ask(raw, { ...sent, mine: false }).sourceFallback).toEqual([1])
    expect(ask(raw.replace('小林', '小周')).sourceFallback).toEqual([1])
    expect(ask(raw.replace('昨天', '今天')).sourceFallback).toEqual([1])
    if (prefix.includes('茶话间')) expect(ask(raw.replace('茶话间', '内网通')).sourceFallback).toEqual([1])
  })

  const file = row('[文件] 交接表V3.xlsx', { kind: 'file' })
  const sent = (raw: string) => check('昨天小林发来的交接表是哪一版？', file, raw)
  it.each([
    '昨天小林发给你的是交接表V3.xlsx [1]。',
    '小林昨天发给你的是交接表V3.xlsx（23:58）[1]。',
    '小林昨天发给你的交接表是 V3 版，即 23:58 发来的“交接表V3.xlsx” [1]。'
  ])('文件名和收发时间可共同核对 %s', raw => expect(sent(raw).text).toBe(raw))

  it.each(['今天小林发来了交接表V3.xlsx', '昨天小周发来了交接表V3.xlsx', '小林23:59发来了交接表V3.xlsx',
    '小林昨天发来了交接表V2.xlsx', '小林昨天发来的是验收表V3.xlsx', '小林昨天没有发来交接表V3.xlsx',
    '小林昨天发来交接表V3.xlsx，已读', '小林昨天发来交接表V3.xlsx，金额3万', '小林2月31日发来了交接表V3.xlsx'
  ])('不能为错误元数据或附件内容作证 %s', claim => expect(sent(claim + ' [1]。').sourceFallback).toEqual([1]))
})

describe('编号和预算来源', () => {
  it.each([
    ['快递单号是YT3645，别忘记取件。', '快递单号是 YT3645'],
    ['快递单号是YT3645，别忘记取件。', 'YT3645'],
    ['仓库的提货码是HC426，别记错。', '提货码是 HC426']
  ])('允许省略编号之后的独立提醒 %s', (text, claim) => {
    const raw = claim + ' [1]。'
    expect(check('之前说的号码是什么？', row(text), raw).text).toBe(raw)
  })

  it.each([
    ['单号不是YT3645，别忘记取件。', 'YT3645'],
    ['单号可能是YT3645，别忘记取件。', 'YT3645'],
    ['单号是YT3645，别忘记取消。', 'YT3645'],
    ['单号是YT3645，别忘记取件。', 'YT3646'],
    ['单号是YT3645。', 'AB3645'],
    ['单号是YT3645，别忘记取件。', '3645']
  ])('不能只匹配部分号码或移除重要否定 %s', (text, claim) => {
    expect(check('之前说的号码是什么？', row(text), claim + ' [1]。').sourceFallback).toEqual([1])
  })

  const budget = row('星河项目实际批复预算为28万元，分两期拨款。')
  it('省略“项目”仍不展示其他项目的批复或候选原话', () => {
    for (const question of ['远洋预算批了多少？', '大星河的预算批了多少？']) {
      for (const raw of ['批了28万元 [1]。', '未找到']) {
        const answer = check(question, budget, raw)
        expect(answer.sources).toEqual([])
        expect(answer.text).not.toContain('28万')
      }
    }
  })

  it('丢弃无法证实的检索范围附注，其他无引用事实仍需回退', () => {
    const ask = (tail: string) => check('星河项目批了多少预算？', budget, '星河项目实际批复预算为28万元 [1]' + tail)
    expect(ask('；其余关于审批的检索结果没有提供审批金额依据。').text).toBe('星河项目实际批复预算为28万元 [1]。')
    expect(ask('；其他部门另拨款30万元。').sourceFallback).toEqual([1])
  })
})
