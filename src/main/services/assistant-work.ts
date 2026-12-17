import type { AssistantAnswer, AssistantRequest, AssistantWorkEvent, AssistantWorkThread } from '../../shared/assistant'
import { tr } from '../../i18n'
import type { AssistantContext, Evidence } from './assistant-context'
import { sourceOf } from './assistant-progress'
import { workIntent } from './assistant-work-intent'

interface WorkQuery { subject: string }

// 只接管明确的进展问句。带日期、写作要求或其他限制的问题保留给原有查找流程。
export function workQuery(text: string, history: AssistantRequest['history'] = []): WorkQuery | undefined {
  if (text.length > 100) return
  const q = text.normalize('NFKC').toLowerCase().trim().replace(/[?。.!]+$/, '')
    .replace(/^(?:请问|请|帮我|查一下|查查|看一下|看看|跟进一下|关于)+/, '').trim()
  if (/^(?:最近|目前|现在)?(?:有哪(?:些|几个))?(?:项目|工程)(?:的)?(?:最新)?进展(?:怎么样|如何|有哪些)?$|^recent project updates$/.test(q)) return { subject: '' }

  // 只继承相邻用户问句里的对象。历史回答不能当成新证据。
  const previous = history.at(-2)
  const follow = () => previous?.role === 'user' ? workQuery(previous.content, history.slice(0, -2)) : undefined
  if (/^(?:那|所以)?(?:后来呢|然后呢|有新进展吗|有进展了吗|现在怎么样了?|进展如何|最新进展呢|最后怎么样了?)$/.test(q)) return follow()
  const match = /^(.+?)(?:[,\s]*(?:的|现在|目前|最近|后来|最新|最后|又|有了什么))*[,\s]*(?:进展(?:怎么样|如何|到哪一步)?|怎么样|进度如何|到哪一步|有进展|有新进展|有啥进展|有什么进展|有什么变化|进度|情况如何)(?:了)?(?:吗|呢)?$/.exec(q)
  if (!match) return
  const subject = match[1].replace(/^(?:上次|之前|前面|刚才)(?:说的|提到的|聊的|讨论的)/, '').replace(/^[「“"]|[」”"]$/g, '').trim()
  if (/^(?:这|那)个(?:项目|工程)$/.test(subject)) return follow() ?? { subject: '' }
  if (/^(?:项目|工程)$/.test(subject)) return { subject: '' }
  if (!/^[\u3400-\u9fffa-z0-9_][\u3400-\u9fffa-z0-9_ -]{1,31}$/.test(subject)) return
  if (/昨天|今天|昨日|今日|[上下本这]周|[上本这]月|前天|明天|(?:周|星期)[一二三四五六日]|[0-9]+[年月日号]|群里|部门|写|总结|介绍|分析|生成|解释|翻译|整理|怎么|什么|哪些|几个|有没有|最近|现在|^(?:我|你|他|她|大家|这个|那个|事情|工作|目前|最新|情况|身体)/.test(subject)) return
  if (!/项目|工程|进展|进度|审批|验收|上线|联调|交付|评审|清单|合同|申请|工单|方案|排期|报价|报销/.test(q)) return
  return { subject }
}

function plain(row: Evidence): string {
  return (row.directText ?? row.text).normalize('NFKC').toLowerCase().trim()
}

// 不靠“清单”“项目”这类共同后缀跨事项归并。一句话明确提到多个项目时不猜归属。
export function projects(text: string): string[] {
  const words = text.replace(/@[^,:\s]+/g, ' ').replace(/(?:项目|工程)(?=和|以及|还有)/g, '$& ')
  const names: string[] = []
  for (const [word] of words.matchAll(/[\u3400-\u9fffa-z0-9_-]{1,24}?(?:项目|工程)(?!师)/g)) {
    const name = word.replace(/^(?:和|以及|还有|关于|跟进|说下|通知|确认|负责|更正|我们|本次|之前|今天|昨天|另外|目前|至于|我|已经?|刚刚?|把|提交|完成|取消|接手|转交|处理|收到|请|帮忙|麻烦)+(?=.+(?:项目|工程))/, '')
    if (!/^(?:这个|那个|一个|有个|各个|哪个|这次|该|新|老|其他|其它|所有|各|做|看)(?:项目|工程)$/.test(name)) names.push(name)
  }
  return names
}

function titleOf(row: Evidence, subject = ''): string | undefined {
  if (row.kind !== 'text' || row.truncated || row.orphanReply) return
  const text = plain(row)
  if (/[@＠]/.test(text)) return
  const names = projects(text)
  if (names.length > 1) return
  if (!subject) return names[0]
  if (!text.includes(subject)) return
  if (/(?:项目|工程)$/.test(subject)) return names[0] === subject ? subject : undefined
  if (names.length && names[0].includes(subject)) {
    return names[0] === subject + '项目' || names[0] === subject + '工程' ? names[0] : undefined
  }
  const at = text.indexOf(subject)
  if (/[a-z0-9_]$/.test(text.slice(0, at)) && /^[a-z0-9_]/.test(subject)) return
  if (/[a-z0-9_]$/.test(subject) && /^[a-z0-9_]/.test(text.slice(at + subject.length))) return
  return names[0] ?? subject
}

type Track = { title?: string; events: AssistantWorkEvent[]; activity?: string; schedule?: string; owner?: string }

// 只比较同一类明确时间。补充“下午三点”不与“周三”冲突，不以发言顺序猜哪一种说法正确。
function differs(before: string, after: string): boolean {
  const normalize = (text: string) => text.replace(/星期|礼拜/g, '周').replace(/周天/g, '周日').replace(/号/g, '日')
    .replace(/十一|十二|十|[一二两三四五六七八九]/g, n => String(n === '两' ? 2 : ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'].indexOf(n)))
    .replace(/(下午|晚上)(\d{1,2})(?=点|:)/g, (_, __, h) => String(+h % 12 + 12))
    .replace(/点半/g, ':30').replace(/点/g, ':00')
  const a = normalize(before), b = normalize(after)
  for (const field of [/周[1-6日]/, /\d{1,2}月\d{1,2}日/, /\d{1,2}:\d\d/]) {
    const left = field.exec(a)?.[0], right = field.exec(b)?.[0]
    if (left && right && left !== right) return true
  }
  return false
}

function add(track: Track, row: Evidence, initial: boolean): void {
  let kind = workIntent(row)
  if (!kind && !initial) return
  const text = plain(row)
  if (kind === 'scheduled' && track.schedule && differs(track.schedule, text)) kind = 'conflict'
  if (kind === 'scheduled' || kind === 'rescheduled') track.schedule = text
  if (kind === 'taken') track.owner = /转交给|移交给|改由|交由/.test(text) ? undefined : row.authorId
  // 「已完成」省略主语，不能替同名的接手人结案。明确的审批结果可由审核人告知。
  if ((kind === 'done' || kind === 'submitted') && track.owner && row.authorId !== track.owner &&
      !/(?:审批|验收|审核|评审)(?:已经?)?通过/.test(text)) kind = 'conflict'
  track.events.push({ kind: kind ?? 'topic', source: sourceOf(row) })
}

/** 根消息已通过范围检查。引用优先，无引用时只合并会话内唯一的同名事项。 */
function tracksFor(context: AssistantContext, roots: Evidence[], subject = '') {
  const { rows, incomplete } = context.workReplies(roots)
  return { tracks: groupWork(roots, rows, subject), incomplete }
}

/** 日期简报已经读过范围内的后续消息，复用相同的引用、同名事项和负责人核对规则。 */
export function groupWork(roots: Evidence[], rows: Evidence[], subject = ''): Track[] {
  const titles = new Map<string, Track[]>()
  const tracks: Track[] = []
  const byMessage = new Map<string, Track>()
  const seeds = new Set(roots.map(row => row.msgId))
  for (const row of [...roots, ...rows].sort((a, b) => a.seq - b.seq)) {
    if (row.orphanReply || row.truncated || row.kind !== 'text') continue
    const text = plain(row)
    const title = titleOf(row, subject)
    const key = title && row.convId + '\n' + title
    const activity = /联调|会议|例会|评审|培训|验收|演示|上线|发布会|面试|开工/.exec(text)?.[0]
    let track = row.replyTo ? byMessage.get(row.replyTo) : undefined
    if (track) {
      if (track.events[0].source.convId !== row.convId || /[@＠]/.test(text)) continue
      const names = projects(text)
      if (names.length && (names.length !== 1 || names[0] !== track.title)) track = undefined
    } else if (key && !row.replyTo && !row.addressed && !/[?？]/.test(text) && workIntent(row)) {
      const matches = (titles.get(key) ?? []).filter(t => !activity || !t.activity || t.activity === activity)
      if (matches.length === 1) track = matches[0]
    }
    if (!track) {
      if (!seeds.has(row.msgId)) continue
      track = { title, activity, events: [] }
      tracks.push(track)
      if (key) titles.set(key, [...(titles.get(key) ?? []), track])
    }
    byMessage.set(row.msgId, track)
    add(track, row, !track.events.length)
  }
  return tracks
}

function visible(track: Track, incomplete: boolean, start = 0): AssistantWorkThread {
  const events = track.events.slice(start)
  const clipped = events.length > 10
  const title = track.title
  const text = events[0].source.text
  const at = title ? text.toLowerCase().indexOf(title) : -1
  return {
    title: title && at >= 0 ? text.slice(at, at + title.length) : undefined,
    events: clipped ? [events[0], ...events.slice(-9)] : events,
    ...(clipped || incomplete ? { incomplete: true } : {})
  }
}

// 每个会话共享一个连续窗口。较早的同名待办最多补查一次全文索引，跨窗口的引用单独跟进。
export function todoWorkThreads(context: AssistantContext, anchors: Evidence[], window: Evidence[]): AssistantWorkThread[] {
  const saved = new Set(anchors.map(row => row.msgId))
  const roots = new Map(anchors.map(row => [row.msgId, row]))
  const titles = new Map<string, number>()
  for (const row of anchors) {
    const title = titleOf(row)
    if (title) titles.set(title, Math.min(titles.get(title) ?? Infinity, row.seq))
  }
  const older = [...titles].filter(([, seq]) => seq < window[0].seq).map(([title]) => title)
  const indexed = older.length ? context.indexedWork(anchors[0].convId, [], older.slice(0, 24)) : []
  if (titles.size) {
    for (const row of [...window, ...indexed]) {
      const title = titleOf(row)
      if (title && row.seq > (titles.get(title) ?? Infinity)) roots.set(row.msgId, row)
    }
  }
  const { tracks, incomplete } = tracksFor(context, [...roots.values()])
  const result: AssistantWorkThread[] = []
  for (const track of tracks) {
    track.events.forEach(({ source }, index) => {
      if (saved.has(source.msgId) && index < track.events.length - 1) result.push(visible(track, incomplete, index))
    })
  }
  return result
}

export function workAnswer(
  query: WorkQuery, context: AssistantContext, convId: string | undefined, excluded: string[], remembered: Evidence[]
): AssistantAnswer {
  const indexed = context.indexedWork(convId, excluded, query.subject ? [query.subject] : ['项目', '工程'])
  const roots = new Map<string, Evidence>()
  for (const row of [...context.recentWork(convId, excluded), ...indexed, ...remembered]) {
    if (titleOf(row, query.subject)) roots.set(row.msgId, row)
  }
  const { tracks, incomplete } = tracksFor(context, [...roots.values()], query.subject)
  // 泛问优先列出有具体进展的事项，避免“某某项目组通知”淹没有后续的原话。
  const updates = tracks.filter(track => track.events.some(event => event.kind !== 'topic'))
  const matches = !query.subject && updates.length ? updates : tracks
  matches.sort((a, b) => b.events.at(-1)!.source.seq - a.events.at(-1)!.source.seq)
  const work = matches.slice(0, 5).map(track => visible(track, incomplete))
  const sources = work.flatMap(thread => thread.events.map(event => event.source))
  let text = tr('没找到明确的项目记录。试试用完整名称提问，或切换查找范围。')
  if (matches.length === 1) {
    text = work[0].events.length > 1 ? tr('这是聊天中查到的最近进展。') : tr('只查到这一条相关原话。')
  } else if (matches.length > 1) {
    text = matches.length > work.length ? tr('找到多条线索，先列出最近的 {0} 条。', { 0: work.length })
      : tr('找到了 {0} 条线索，按各自的原话分开列出。', { 0: work.length })
  }
  return { text, search: 'local', points: [], suggestions: [], sources, work }
}
