import { describe, expect, it } from 'vitest'
import type { Evidence } from './assistant-context'
import { workIntent } from './assistant-work-intent'

function message(text: string, fields: Partial<Evidence> = {}): Evidence {
  return {
    convId: 'group:team', msgId: 'a', seq: 1, ts: 1000, sender: '小李', mine: false,
    conversation: '项目组', kind: 'text', text, ...fields
  }
}

describe('单条工作原话', () => {
  it('只有已核对的本人问题才算待答，提问优先于正文中的状态词', () => {
    const question = '星河项目的验收通过了吗？'
    expect(workIntent(message(question, { addressed: true }))).toBe('waiting')
    expect(workIntent(message(question))).toBeUndefined()
    expect(workIntent(message(question, { mine: true }))).toBeUndefined()
    expect(workIntent(message('已经完成', { kind: 'file' }))).toBeUndefined()
    expect(workIntent(message('已经完成', { truncated: true, addressed: true }))).toBeUndefined()
    expect(workIntent(message('@李 宁 我来接手', { directText: ' 我来接手' }))).toBe('taken')
  })

  it('收到、只给答复或回复了都不能变成交付承诺或完成', () => {
    for (const text of [
      '收到。', '我确认收到', '收到，晚点给答复。', '我下午两点前给你准信。', '我先看看。', '已回复。',
      '好的，晚点给你答复。', '下午三点半。', '我还没确认', '中午前不一定能发，下午两点前给答复。'
    ]) {
      expect(workIntent(message(text, { mine: true })), text).toBe('acknowledged')
      expect(workIntent(message(text)), text).toBeUndefined()
    }
  })

  it('明确的本人承诺和同事接手按发言方向区分', () => {
    for (const text of ['收到，我来跟进。', '我来发。', '我来接手。', '交给我吧。']) {
      expect(workIntent(message(text, { mine: true })), text).toBe('promised')
      expect(workIntent(message(text)), text).toBe('taken')
    }
    for (const text of ['我明天把验收清单发到群里。', '我周五前提交材料。', '明天 11:00 前提交。']) {
      expect(workIntent(message(text, { mine: true })), text).toBe('promised')
    }
    expect(workIntent(message('我会发清单。'))).toBeUndefined()
    for (const text of ['我来接手，你不用跟了。', '星河项目我来接手。', '星河项目改由王工负责。', '已转交给小陈。']) {
      expect(workIntent(message(text)), text).toBe('taken')
    }
    for (const text of ['星河项目联调已取消。', '不用打印了。', '你不用再发清单了。']) {
      expect(workIntent(message(text)), text).toBe('cancelled')
    }
  })

  it('明确活动和时间识别为排期，更正需明确新安排', () => {
    for (const text of ['星河项目周三下午两点联调。', '周五 １４：３０ 开会', '复盘定在明天上午。']) {
      expect(workIntent(message(text)), text).toBe('scheduled')
    }
    for (const text of ['改到周五下午三点，地点不变。', '更正：改为周六上午。', '联调推迟到下周一。']) {
      expect(workIntent(message(text)), text).toBe('rescheduled')
    }
  })

  it('区分提交、退回、等待审批及明确验收结果，保留同条中的最新结果', () => {
    const examples = {
      submitted: [
        '材料已经提交，等审批。', '我发了清单。', '已发出。', '我已把验收清单发到群里了。', '被退回了，已经重新提交。',
        '申请提交成功。', '材料已提交等待审批。', '我已将资料发给王工。'
      ],
      pending: ['等审批通过后我再通知你。', '材料还在审批中。', '等王工回复。', '正在等客户确认。', '初审已通过，等复审确认。'],
      returned: ['审批退回了，需要补材料。', '材料被驳回了。', '我已经发了，结果又被退回。'],
      done: ['星河项目已完成验收。', '验收通过了。', '审批已通过。', '已完成。', '我已经处理了。', '已提交，验收通过了。']
    }
    for (const [kind, texts] of Object.entries(examples)) {
      for (const text of texts) {
        expect(workIntent(message(text)), text).toBe(kind)
        expect(workIntent(message(text, { mine: true })), text).toBe(kind)
      }
    }
  })

  it('忽略转述、试探、提议、请求和附条件的结果', () => {
    for (const text of [
      '星河项目的方案在这里。', '会议改到周五吗', '周三下午两点联调可以吗？', '能否改到周五', '请改到周五。',
      '明天再确认是否改到周五。', '原定周三下午两点联调。', '如果验收通过，周五上线。', '审批通过后我再通知你。',
      '若审批通过，周五上线。', '周三的会议。', '周三联调地点改到二楼。', '改到周五吧。', '星河项目请改到周五。',
      '他说审批通过了。', '小王：我来接手。', '转发：已完成。', '“验收通过了”', '如果材料已经提交，请通知我。',
      '预计周三完成验收。', '计划周五开会。', '我可能来接手。', '我来发，算了。', '我会发，前提是审批通过。',
      '我已经收到材料。', '材料还没有提交。', '审批尚未通过。', '星河项目未完成验收。', '这事还没取消。',
      '我提交了申请但系统提示失败。', '已发起申请。', '我发现问题了。', '我已经发了，发错了。', '已提交，但是没成功。',
      '我提交的材料还有问题。', '审批通过之前先不要通知。', '我已经提交了，实际上没有提交成功。'
    ]) {
      expect(workIntent(message(text)), text).toBeUndefined()
      expect(workIntent(message(text, { mine: true })), text).toBeUndefined()
    }
  })
})
