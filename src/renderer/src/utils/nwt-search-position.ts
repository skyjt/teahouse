import { searchTerms } from '../../../shared/search-terms'
import { chatVisibleHeight } from './chat-viewport'

type Bubble = { id: string; sourceId?: string; text: string; file?: unknown }

/** 一条原生图文消息会拆成多个气泡，定位到包含关键词的文字段。 */
export function nwtHitBubbleId(bubbles: readonly Bubble[], id: string, query: string): string {
  const terms = searchTerms(query.toLowerCase())
  const parts = bubbles.filter(m => (m.sourceId ?? m.id) === id)
  const hit = parts.find(m => {
    if (m.file) return true
    const text = m.text.toLowerCase()
    return text && (!terms.length || terms.some(t => text.includes(t)))
  })
  return (hit ?? parts[0])?.id ?? ''
}

/** 目标前的图片可能在定位后才撑高。用户已滚动时不再居中。 */
export function centerNwtHit(el: HTMLElement, row: HTMLElement) {
  let scrollTop = el.scrollTop
  const moved = () => el.scrollTop !== scrollTop || !el.contains(row)
  function align() {
    if (moved()) return
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top -
      Math.max(0, (chatVisibleHeight(el) - row.offsetHeight) / 2)
    scrollTop = el.scrollTop
  }
  align()
  return { moved, align }
}
