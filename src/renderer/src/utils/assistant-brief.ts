import type { AssistantBriefItem, AssistantBriefKind, AssistantSource, AssistantWorkKind } from '../../../shared/assistant'
import { workLabel } from './assistant-work'
import { tr } from './i18n'
import { briefTime } from './time'

function message(source: AssistantSource, byline: string, kind?: AssistantWorkKind | 'possible') {
  const label = kind === 'possible' ? tr('可能的后续') : kind && workLabel(kind)
  return { source, byline, kind, label, text: source.text + (source.truncated ? '…' : '') }
}

// 展示和复制共用分组、原话和状态。组内保留主进程的顺序。
export function briefGroups(items: AssistantBriefItem[], sourceTitle: (source: AssistantSource) => string) {
  const titles: Record<AssistantBriefKind, string> = {
    reply: tr('等我答复'),
    promise: tr('我已答应'),
    todo: tr('我的待办'),
    waiting: tr('等待反馈'),
    review: tr('需要核对'),
    updated: tr('已有进展')
  }
  return Object.entries(titles).flatMap(([kind, title]) => {
    const entries = items.filter(item => item.kind === kind).map(({ source, latest, possible }) => {
      const messages = [message(source, sourceTitle(source))]
      if (latest) {
        const { sender, ts } = latest.source
        messages.push(message(latest.source, [sender, briefTime(ts)].join(' · '), latest.kind))
      }
      if (possible) messages.push(message(possible, sourceTitle(possible), 'possible'))
      return { source, messages }
    })
    return entries.length ? [{ kind, title, entries }] : []
  })
}
