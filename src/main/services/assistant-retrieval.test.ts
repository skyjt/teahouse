import { describe, expect, it } from 'vitest'
import { asksAboutSchedule, type Evidence } from './assistant-context'
import { literalScore, retrievalHints } from './assistant-retrieval'

function source(text: string): Evidence {
  return {
    convId: 'group:1', msgId: '1', sender: '周宁', mine: false, ts: 0, seq: 1,
    kind: 'text', conversation: '产品验收组', text
  }
}

describe('办公问法与干扰项', () => {
  it.each([
    ['同事说差旅报销的车票交到哪里？', '出差发票和行程单先送财务报账。', '差旅培训资料下周发。'],
    ['群里通知的接口对接定在什么时候？', '周二与服务端联合调试。', '采购对接人是顾明。'],
    ['群里说入职后门禁卡去哪领？', '新员工到前台领取门卡。', '新员工先去体检。'],
    ['同事说外协人员现在能登录了吗？', '访客账号的权限还在审批。', '外部人员登记车牌。'],
    ['群里说漏打卡怎么处理？', '请在系统发起补签。', '补发了新门禁卡。'],
    ['群里的合同审查由谁负责？', '合同交给法务审核。', '合同副本在复印机旁。']
  ])('主题匹配压过局部字词 %s', (question, expected, noise) => {
    const { rank } = retrievalHints(question)
    expect(rank(source(expected))).toBeGreaterThan(rank(source(noise)))
  })

  it('不把新闻发布、网络协议和财务票据扩大到无关主题', () => {
    expect(retrievalHints('群里什么时候发布新闻？').aliases).not.toContain('部署')
    expect(retrievalHints('网络协议升级了吗？').aliases).not.toContain('合同')
    expect(retrievalHints('门票的票据在哪里？').aliases).not.toContain('车票')
    expect(retrievalHints('打印材料送到哪里？').aliases).not.toContain('盖章')
    expect(literalScore(source('合同已经盖章'), ['验收', '几点'], true)).toBe(0)
  })

  it('命名项目和环境明确冲突时不能用另一个项目凑答案', () => {
    const { rank } = retrievalHints('群里说星河项目的正式环境哪天上线？')
    expect(rank(source('大星河项目正式环境周五上线。'))).toBeLessThan(0)
    expect(rank(source('星河项目测试服周五部署。'))).toBeLessThan(0)
    expect(rank(source('星河项目生产环境周三发版。'))).toBeGreaterThan(0)
  })

  it('没有群聊前缀也能辨认具体日程问题', () => {
    expect(asksAboutSchedule('接口对接改到几点？')).toBe(true)
    expect(asksAboutSchedule('什么是接口对接？')).toBe(false)
  })
})
