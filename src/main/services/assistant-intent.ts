type Intent = 'promised' | 'acknowledged' | 'taken' | 'cancelled' | 'done'

// 转述、询问和带前提的计划不能作为说话人的确定表态，哪怕引文里有「我来」。
const indirect = /[?「」“”"`>]|(?:^|[^\d]):|转述|转发|说(?!明)|问我|请问|能否|要不要|行不行|是不是|可不可以|(?:吗|么|嘛|呢|如何|好不好)(?:[。!]|$)/
const conditional = /如果|假[如设]|万一|要是|只要|除非|的话|前提|(?:等|待).{0,12}(?:后|再)|(?:通过|批准|确认|同意|结束|恢复)(?:了)?后/
const doubtful = /不|没|未|无法|无力|可能|也许|尽量|争取|应该|大概|看情况|试试|考虑|打算|希望|预计|建议|^请|帮我|麻烦|要求|让[你他她我]/
const reversed = /算了|撤回|发错|失败|退回|重新提交|重新发|作罢|暂缓|先等等|先别|还是不|又不/
const acknowledgement = /^(?:我?(?:已经?|确认)?收到[了啦]?|好的?|明白了?|知道了|了解了?|没问题|ok|我[先再来]?看[看下]|我还没确认|我?不行)$/i
const refusal = /不一定|不确定|不能保证|不敢保证|没法|无法|(?:发|交|做|处理)不[了出]|来不及|没空|不能发|不方便|我不(?:发|接|做|负责)/

const cancelled = /(?:已(?:经)?(?:取消|撤销|作废)|取消了|作废了)$|^(?:取消|撤销)(?:打印|会议|联调|任务|申请)了?$/
const subject = /^(?:这|那)?(?:个|次|件|份)?(?:验收|培训|访客|打印)?(?:清单|文件|材料|任务|会议|账号|合同|报告|表格|资料|事情|事)/
const action = /^(?:发(?!票|现|起|生|展|过|错|出的|的)|交付|提交|交稿|核对|确认|跟进|处理|打印|整理|检查|安排|完成|搞定|提供|同步|回复|答复|反馈|回你|通知|给(?:你|您|大家)?(?:个)?(?:准信|回复|答复|反馈|回音|发))/
const when = /(?:今天|明天|后天|明早|今晚|(?:本|下)?周[一二三四五六日]|上午|中午|下午|晚上|稍后|晚点|马上|[一二两三四五六七八九十\d]{1,3}点半?|\d{1,2}:\d\d)(?:之?前)?/g
const lead = new RegExp(`^(?:我(?:这边)?|${when.source})+`)

function released(clause: string): boolean {
  const match = /^(?:你|您)?(?:不用|无需|不必|不需要)(?:你|您)?(?:再)?(?:发|提交|做|交|打印|跟进|核对|处理|管|回复|负责)?(.*)$/.exec(clause)
  return !!match && /^了?$/.test(match[1].replace(subject, ''))
}

function finished(clause: string): boolean {
  const phrase = clause.replace(/^我(?:这边)?/, '')
  const body = phrase.replace(/^(?:已经?|刚刚?)?把/, '').replace(subject, '').replace(/^(?:已经?|刚刚?)/, '')
  if (/^(?:搞定|完成)了?$/.test(body)) return true
  // “我发了清单”有完成标志，“我发清单”没有。末尾另有动作或说明时不猜测。
  const match = /^(?:发(?:送|出|给你|到群里|群里)?|提交|回复|答复|反馈|交付|核对|处理|打印|做)(完|好|过|了)?(.*)$/.exec(body)
  if (!match || (!match[1] && !/已|刚/.test(phrase))) return false
  return /^了?$/.test(match[2].replace(subject, ''))
}

function takesOver(clause: string): boolean {
  if (/^(?:交给我|(?:改?由)?我(?:已(?:经)?)?(?:接手了?|来接手|来负责|自己来|来|负责))吧?$/.test(clause)) return true
  const body = clause.replace(/^(?:交给我|(?:改?由)?我(?:已(?:经)?)?(?:来|负责|接手|自己来|替你|帮你))/, '')
  return body !== clause && (action.test(body) || /^(?:接手|负责|做)/.test(body))
}

// 「我发你的清单」在描述清单。只去掉动作前的时间，保留「我发你今天的清单」中的「今天」。
function describesItem(clause: string): boolean {
  const phrase = clause.replace(lead, '')
  const verb = action.exec(phrase)?.[0]
  if (!verb) return false
  const rest = phrase.slice(verb.length)
  // 只在发送动作后识别收件人。「我处理你的工单」中的「你的」修饰工单。
  if (verb.endsWith('发')) return /^(?:送|出)?(?:给?(?:[你您他她]们?|大家)|到?群里)?的./.test(rest)
  return /^的./.test(rest)
}

function promised(clause: string): boolean {
  // 允许「十一点我发」「我十一点发」两种语序。省略主语时需有明确的时间和动作。
  const body = clause.replace(when, '')
  if (!body.startsWith('我') && body === clause) return false
  if (/了|过|正在|之前发的|中$|以前|昨天|上周|收到/.test(clause)) return false
  const verb = body.replace(/^我(?:这边)?/, '').replace(/^(?:会|来|先|负责|去|一定|保证|答应|在)/, '').replace(/^尽快/, '')
    .replace(/^把.{1,20}?(?=发|交|提交|打印)/, '')
  return action.test(verb)
}

/** 只判断这一条原话。承诺不推导交付对象或期限，是否同一件事另按会话和引用核对。 */
export function messageIntent(text: string, mine: boolean, use: 'history' | 'suggestion' = 'history'): Intent | undefined {
  const value = text.normalize('NFKC').trim().replace(/^@\S+?[\s,:]+/, '').replace(/[ \t]/g, '')
  if (!value || indirect.test(value) || conditional.test(value) || reversed.test(value)) return
  // 「访客账号我来核对」等宾语前置句。仅去掉明确的材料名，不能把人名当作宾语。
  const clauses = value.split(/[,。.!;\n]+/).filter(Boolean)
    .map(c => c.replace(subject, ''))
  const clear = clauses.filter(c => !doubtful.test(c))
  if (clear.some(c => cancelled.test(c))) return 'cancelled'
  if (clear.some(finished)) return 'done'
  // 「我来发，你不用发了」是转交；同一条中的免除要求不覆盖明确接手人。
  if (clear.some(takesOver)) return mine ? 'promised' : 'taken'
  if (!mine && clauses.some(released)) return 'cancelled'
  if (!mine) return
  // 模型拟稿即使只提到「我发你的」，也不能无依据地声称发过材料。
  if (clear.some(c => promised(c) && (use === 'suggestion' || !describesItem(c)))) return 'promised'
  if (clauses.some(c => acknowledgement.test(c) || refusal.test(c) || (c && !c.replace(when, '')))) return 'acknowledged'
}
