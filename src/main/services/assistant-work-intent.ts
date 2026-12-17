import type { AssistantWorkKind } from '../../shared/assistant'
import type { Evidence } from './assistant-context'
import { messageIntent } from './assistant-intent'

// 整句话可能是引述、试探或附条件的安排，不能拆掉前提后单独采信「已通过」「我来」。
const indirect = /[?「」“”‘’"'>]|(?:^|[^\d]):|转述|转发|说(?!明)|据称|问我|请问|能否|能不能|要不要|行不行|是不是|可不可以|是否|有没有|什么时候|几点|哪天|怎么|哪里|(?:吗|么|嘛|呢|如何|好不好|了没)(?:[,。.!]|$)/
const uncertain = /如果|若|一旦|假[如设使]|万一|要是|只要|除非|的话|前提|可能|也许|尽量|争取|应该|大概|看情况|试试|考虑|打算|希望|预计|建议|暂定|拟定|计划/
const reversed = /算了|撤回|发错|作罢|先别|先等等|失败|(?:没有?|未)(?:提交|发送?)?成功/
const conditional = /(?:等|待).{0,16}(?:后|再)|(?:通过|批准|确认|同意|提交|完成|验收|结束|收到|恢复)(?:了)?(?:之?[前后]|再)/
const pending = /(?:等|待).{0,12}(?:审批|审核|验收|批准|确认|回复|答复|反馈|签字)|(?:审批|审核|验收)(?:中|还?在进行)|在(?:走)?(?:审批|审核|等人)/

const time = /今天|明天|后天|明早|今晚|明晚|(?:本|下)?(?:周|星期|礼拜)[一二三四五六日天]|上午|中午|下午|晚上|[一二两三四五六七八九十\d]{1,3}(?:点半?|日|号)|\d{1,2}:\d\d/g
const event = /(?:联调|开会|会议|例会|评审|培训|验收|演示|上线|发布会|面试|开工)(?:开始|举行|进行)?$/
function schedule(clause: string): AssistantWorkKind | undefined {
  if (/原定|之前|原来|上次|昨天|上周|定了再|到时再/.test(clause)) return
  const changed = /改到|改为|改成|改至|改在|(?:调整|延期|顺延|改期|推迟|延后|挪|提前)(?:到|至|为)/.exec(clause)
  if (changed) return clause.slice(changed.index).match(time) ? 'rescheduled' : undefined
  const subject = clause.replace(time, '')
  if (subject === clause) return
  if (/定在|定于|约在|安排在|排在|时间[为是]/.test(subject)) return 'scheduled'
  // 时间本身可能只是在回答「几点」，要有明确活动，不能把答复或交付的期限算成排期。
  if (event.test(subject) && !/的|前|之后|答复|反馈|通知|发给|提交|参加|确认|讨论|关于/.test(subject)) return 'scheduled'
}

const returned = /(?:已(?:经)?|被|审批|审核|验收)(?:退回|驳回)|(?:退回|驳回)了/
const sent = /(?:已经?|刚刚?)(?:[把将].{1,24}?)?(?:重新)?(?:提交|交付|递交|送审|上报|报送|发(?:送|出|给|到|群里|了|$))/
const submitted = /(?:提交|交付|递交|送审|上报|报送|发(?:送|出|给你|到群里|群里)?)(?:成功|完了?|好了?|了)/
const passed = /(?:审批|审核|验收|评审|测试|检查)(?:已经?)?通过了?$|(?:已(?:经)?通过|通过了)(?:审批|审核|验收|评审|测试|检查)?$|已(?:经)?(?:获批|批准)了?$/
const completed = /(?:已经?|刚刚?)(?:完成|搞定|办结|结束|解决|处理完毕)|(?:完成|搞定|办结|结束|解决|处理完)了$|(?:验收|联调|测试|评审|任务|项目)(?:完成|结束)$/
const transferred = /(?:已(?:经)?(?:转交|移交|交给)|改由|交由).{1,12}(?:负责|接手|处理|跟进|办理)了?$|(?:已(?:经)?(?:转交|移交)给|改由)[^我你您]{1,8}$/
const response = /回复|答复|准信|反馈|回你|通知|回音/

/** 「材料已提交，等审批」同时具有提交和等待两层含义，供简报区分。 */
export function awaitsFeedback(text: string): boolean {
  return text.split(/[，,。.!！;；\n]+/).some(part => !/不用|无需|不必|不再|别等/.test(part) && pending.test(part))
}

/** 只判断一条完整原话的含义。是否指向同一件事、说话人能否更新进展，由会话关联另行核对。 */
export function workIntent(row: Evidence): AssistantWorkKind | undefined {
  if (row.kind !== 'text' || row.truncated) return
  // 判意时避免把「周五前提交」中的「前提」当作附加条件。显示与引用始终使用原文。
  const text = (row.directText ?? row.text).normalize('NFKC').trim().replace(/[ \t]/g, '')
    .replace(/^更正(?:一下)?:/, '').replace(/^[,:]+/, '')
    .replace(/(?<=[一二三四五六日天早午晚点半\d])之?前(?=提交)/g, '')
  if (!text) return
  if (!row.mine && row.addressed) return 'waiting'
  if (indirect.test(text) || uncertain.test(text) || reversed.test(text)) return

  const clauses = text.split(/[,。.!;\n]+/).filter(Boolean)
  const clear = clauses.filter(c => !/不|没|未|无法|(?<!申)请|麻烦|帮我|要求|让[你他她我]|需要|准备|即将|将要|吧$/.test(c))
  // 「等审批通过后再通知」只有等待的证据。不要把依赖的结果当作已经发生。
  if (conditional.test(text)) return clear.some(c => pending.test(c)) ? 'pending' : undefined

  // 后说的明确结果优先，例如「已提交，又被退回」。提交后等待审批仍保留提交记录。
  let waiting = false
  for (const clause of clear.reverse()) {
    if (returned.test(clause)) return 'returned'
    if (sent.test(clause) || submitted.test(clause)) return 'submitted'
    if (pending.test(clause)) waiting = true
    if (waiting) continue
    if (passed.test(clause) || completed.test(clause)) return 'done'
    if (/(?:项目|工程)(?:由)?我(?:来|已经?)?(?:接手|负责)了?$/.test(clause)) return row.mine ? 'promised' : 'taken'
    if (transferred.test(clause) && !/(?:给|由)[你您我]/.test(clause)) return 'taken'
  }
  if (waiting) return 'pending'

  const intent = messageIntent(text, row.mine)
  if (intent === 'done') {
    if (response.test(text)) return row.mine ? 'acknowledged' : undefined
    if (/发|提交|交付/.test(text)) return 'submitted'
    return 'done'
  }
  if ((intent === 'promised' || intent === 'taken') && /(?:提交|发送?|处理|负责|接手)的/.test(text)) return
  if (intent === 'promised' && response.test(text) &&
      !clear.some(c => !response.test(c) && messageIntent(c, true) === 'promised')) return 'acknowledged'
  if (intent && intent !== 'acknowledged') return intent
  for (const clause of clear) {
    const arrangement = schedule(clause)
    if (arrangement) return arrangement
  }
  return intent
}
