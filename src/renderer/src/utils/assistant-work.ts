import type { AssistantWorkKind } from '../../../shared/assistant'
import { tr } from './i18n'

/** 标签只描述这条原话，发言人和时间由来源提供。 */
export function workLabel(kind: AssistantWorkKind): string {
  switch (kind) {
    case 'topic': return tr('相关原话')
    case 'waiting': return tr('等我回复')
    case 'acknowledged': return tr('已回应')
    case 'promised': return tr('已答应')
    case 'scheduled': return tr('已安排')
    case 'rescheduled': return tr('已改期')
    case 'taken': return tr('已接手')
    case 'submitted': return tr('已提交')
    case 'done': return tr('已完成')
    case 'returned': return tr('已退回')
    case 'cancelled': return tr('已取消')
    case 'pending': return tr('尚待确认')
    case 'conflict': return tr('有分歧，需核对')
  }
}
