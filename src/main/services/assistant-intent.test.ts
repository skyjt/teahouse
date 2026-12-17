import { describe, expect, it } from 'vitest'
import { messageIntent } from './assistant-intent'

describe('本人发出的承诺和答复', () => {
  it('明确本人承担动作，时间可以在主语前后', () => {
    for (const text of [
      '十一点我发', '我明天上午发验收清单。', '我下午三点前把验收清单发群里。', '我来核对',
      '好的，我会跟进。', '我来发。', '我会发清单', '我会尽快发清单。', '我 11:00 前发给你', '@小李 我先核对一下。'
    ]) expect(messageIntent(text, true), text).toBe('promised')
  })

  it('区分说明已发材料和答应发送，另一分句的明确承诺仍有效', () => {
    for (const text of [
      '我发你的快递单号是YT923456，别忘记取件。', '我上午发给您的文件是旧版。', '我给你发的地址在楼下。',
      '我发送给大家的附件有误。', '我发到群里的清单有两页。', '我提交的材料还有问题。'
    ]) expect(messageIntent(text, true), text).toBeUndefined()
    for (const text of [
      '我明天发你快递单号。', '我发给你今天的清单。', '我会发给你的。', '我发你要的资料。',
      '我处理你的工单。', '我明天整理大家的意见。', '我发你的文件是旧版，我下午发新版。'
    ]) expect(messageIntent(text, true), text).toBe('promised')
  })

  it('可以明确答应给准信，不能由此推断答应交付', () => {
    for (const text of [
      '我两点前给你答复。', '下午两点前给你准信', '明天下午两点前给你反馈',
      '中午前不一定能发，下午两点前给准信。', '明天 10:30 前给你反馈进展，不能保证上线。'
    ]) expect(messageIntent(text, true), text).toBe('promised')
  })

  it('收到、报时间、拒绝和保留态度只算回应', () => {
    for (const text of [
      '收到', '收到，我先看看。', '三点半。', '明天下午 ３：３０', '已收到。', '好的', 'OK',
      '我还没确认', '中午前不一定能发', '暂时无法提交', '今天发不了。', '不能保证周五发',
      '我确认收到', '我已经收到了。', '这件事我不接。'
    ]) {
      expect(messageIntent(text, true), text).toBe('acknowledged')
      expect(messageIntent(text, false), text).toBeUndefined()
    }
  })
})

describe('明确转交或结束', () => {
  it('对方主动接替，或说明本人不用再处理', () => {
    for (const text of [
      '我来发，你不用发了', '访客账号我来核对，你不用管了。', '我来接手打印。', '我来发清单。',
      '交给我吧。', '@周宁，你不用发了，我来处理。', '交给我处理', '我替你发。', '我自己来打印'
    ]) expect(messageIntent(text, false), text).toBe('taken')
    for (const text of [
      '这份清单不用发了。', '不用打印了。', '打印任务已取消。', '已取消', '你不必再发了',
      '你不用再发验收清单了。', '无需再核对访客账号。'
    ]) expect(messageIntent(text, false), text).toBe('cancelled')
  })

  it('明确完成和已经发送', () => {
    for (const text of [
      '清单已发到群里。', '我发完了', '已发送。', '已完成', '我已经处理了。', '验收清单已提交。',
      '我发了清单。', '我已经把验收清单发到群里了。', '我把清单发群里了。', '我已发了', '清单核对完了'
    ]) {
      expect(messageIntent(text, true), text).toBe('done')
      expect(messageIntent(text, false), text).toBe('done')
    }
  })

  it('对方的一般陈述和自我承诺不当作转交', () => {
    for (const text of [
      '我有一份清单。', '我也有一份', '我会发清单', '十一点我发', '我明天上午发验收清单。',
      '我两点前给你答复。', '我来了', '我来参加会议', '我也能做', '你来接手', '我去打印'
    ]) expect(messageIntent(text, false), text).toBeUndefined()
  })
})

it('忽略问句、引文、条件、尝试、否定和含糊表达', () => {
  for (const text of [
    '培训改到三点，能来吗？', '我来发可以吗', '我来发？', '我来发，行不行', '已经完成了吗',
    '他说我来发', '客户说：“我来发，你不用发了”。', '转发：我来接手打印。', '> 我明天发。',
    '如果通过，下午两点我发。', '我来发的话还得审核。', '等环境恢复后我会提交', '我尽量处理',
    '我可能来发', '这事还没取消', '尚未完成', '发送失败', '我发现清单有误', '我来了', '👍', '...',
    '我来发，算了。', '我已经发了，结果又被退回。', '我会发，前提是审批通过。', '我核对了别的表。',
    '我提交了申请但系统提示失败', '我发票还没拿到', '已发起申请。'
  ]) {
    expect(messageIntent(text, false), text).toBeUndefined()
    expect(messageIntent(text, true), text).toBeUndefined()
  }
})
