import type { AssistantProgress } from '../../../shared/assistant'
import { tr } from './i18n'

/** 只呈现本机核实过的状态。姓名只用来显示，不能用来判断谁是本人。 */
export function progressLabel(progress: AssistantProgress, sender: string): string {
  switch (progress) {
    case 'waiting': return tr('{0}等我回复', { 0: sender })
    case 'promised': return tr('我已答应')
    case 'acknowledged': return tr('我已回应')
    case 'taken': return tr('{0}已接手', { 0: sender })
    case 'cancelled': return tr('已取消')
    case 'done': return tr('已完成')
  }
}
