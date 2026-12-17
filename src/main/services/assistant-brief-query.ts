import type { AssistantRequest } from '../../shared/assistant'

const pending = /^(?:待办(?:事项|清单)?|(?:待跟进|待处理|遗留|未处理|未完(?:成)?)的?(?:事项|事情?|工作|任务))$/

// 整句匹配。保留人名、项目名等额外限定，让原有查找流程处理这些问题。
function asksForBrief(text: string): boolean {
  if (/^(?:工作)?简报$/.test(text)) return true
  if (pending.test(text.replace(/(?:有哪些|有什么)$/, ''))) return true
  if (/^还?(?:需要|应该|该|要|得)(?:跟进|处理|完成|做|办)(?:什么|哪些|啥)(?:事项|事情?|工作|任务)?$/.test(text)) return true

  // 「哪些事还没处理」和「有什么还没处理的事」共用同一组动作。
  const rest = text.replace(/^还?(?:有没有|(?:都有|有)?(?:哪些|什么|啥)(?:事项|事情?|工作|任务)?)/, '')
  if (rest === text) return false
  const action = rest.replace(/的(?:事项|事情?|工作|任务)?$/, '')
  return pending.test(action) || /^(?:待处理|待跟进)$/.test(action) ||
    /^我?还?(?:需要|应该|该|要|得)我?(?:跟进|处理|完成|做|办)$/.test(action) ||
    /^(?:还|仍|尚)?(?:没有?|未)(?:处理[完好]?|完成|做完?|办完?|解决|跟进|下文|后续|结果)$/.test(action)
}

export function briefQuery(text: string, history: AssistantRequest['history'] = []): 'today' | 'yesterday' | undefined {
  if (text.length > 100) return
  const normalized = text.normalize('NFKC').toLowerCase().trim().replace(/[?。.!]+$/, '').replace(/\s+/g, ' ')
  if (/^(?:what (?:should i|do i need to) follow up on today|today['’]s (?:work )?brief(?:ing)?)$/.test(normalized)) return 'today'
  if (/^what (?:was left|did i leave) (?:unfinished|unresolved) yesterday$/.test(normalized)) return 'yesterday'

  const q = normalized.replace(/\s/g, '').replace(/^(?:请问|请|麻烦)?(?:帮我|给我)?(?:看一下|看看|看下|查一下|查查|查下|列一下|列出|盘点一下)?,?/, '')
  const day = /^(?:我的?)?([今昨])[天日],?的?(?:我的?)?/.exec(q)
  if (day && asksForBrief(q.slice(day[0].length).replace(/[吗呢呀吧]$/, ''))) return day[1] === '今' ? 'today' : 'yesterday'

  // 追问只沿连续的用户问句继承日期，忽略助手回答里提到的时间。
  const change = /^那?([今昨])[天日]的?呢$/.exec(q) ?? /^(?:what|how) about (today|yesterday)$/.exec(normalized)
  if (!change && !/^(?:再看看|再看一下|再查一下|刷新一下|刷新|refresh|checkagain)$/.test(q)) return
  const previous = history.at(-2)
  if (previous?.role !== 'user' || history.at(-1)?.role !== 'assistant') return
  const prior = briefQuery(previous.content, history.slice(0, -2))
  if (!prior || !change) return prior
  return change[1] === '今' || change[1] === 'today' ? 'today' : 'yesterday'
}
