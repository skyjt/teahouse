import { canRetryNwtImage, nwtImageFailureText, nwtMessageKey, type NwtLinkRange, type NwtMessage } from '../../../shared/nwt'
import { closeInTime, textParts } from './message-row'
import { splitNwtEmojiText } from './nwt-emoji'

interface DisplayBubble extends NwtMessage {
  sourceId?: string
  segments?: ReturnType<typeof splitText>
  imageKey?: string
  viewerId?: string
  loadingImage?: boolean
  imageReadId?: string
  imageError?: string
  imagePort?: number
  retryKey?: string
}

/** 只在原生链接边界断开识别，普通文字中拆开的 URL 仍可连起来。 */
function textRuns(text: string, links?: NwtLinkRange[]): string[] {
  if (!links?.length) return [text]
  const chars = Array.from(text)
  const runs = []
  let offset = 0
  for (const [from, to] of links) {
    if (from > offset) runs.push(chars.slice(offset, from).join(''))
    runs.push(chars.slice(from, to).join(''))
    offset = to
  }
  if (offset < chars.length) runs.push(chars.slice(offset).join(''))
  return runs
}

function splitText(text: string, links?: NwtLinkRange[]) {
  return textRuns(text, links).flatMap(run => textParts(run)).flatMap<{ text: string; url?: string; emoji?: boolean }>(
    span => span.url ? [span] : splitNwtEmojiText(span.text)
  )
}

function plainText(m: NwtMessage): boolean {
  return !!m.text && !m.notice && !m.file &&
    (!m.parts?.length || (m.parts.length === 1 && m.parts[0].kind === 'text'))
}

/** 已发出和对端已回执不能互相代替。群里的同名成员也不能合并。 */
export function continuesNwtText(m: NwtMessage, next?: NwtMessage): boolean {
  if (!next || m.state !== next.state || !plainText(m) || !plainText(next)) return false
  const key = nwtMessageKey(m)
  if (!key || key !== nwtMessageKey(next) || !closeInTime(m.at, next.at)) return false
  if (m.state !== 'received') return m.state === 'sent' || m.state === 'acknowledged'
  return (!key.startsWith('group:') || !!m.senderUid) && m.senderUid === next.senderUid &&
    m.sender === next.sender && m.ip === next.ip
}

function splitMessage(m: NwtMessage, group: boolean): DisplayBubble[] {
  if (!m.parts?.length) return m.text && !m.notice ? [{ ...m, segments: splitText(m.text) }] : [m]
  return m.parts.map((part, index) => ({
    ...m, sourceId: m.id, id: m.id + '/' + index,
    text: part.kind === 'text' ? part.text : '',
    segments: part.kind === 'text' ? splitText(part.text, part.linkRanges) : undefined,
    imageKey: part.kind === 'image' && part.state === 'ready' ? part.key : undefined,
    viewerId: part.kind === 'image' ? part.viewerId : undefined,
    imageReadId: part.kind === 'image' && !m.text && m.state === 'received' && !group ? m.id : undefined,
    loadingImage: part.kind === 'image' && part.state === 'loading',
    imageError: part.kind === 'image' && part.state === 'failed' && part.reason ? nwtImageFailureText[part.reason]
      : part.kind === 'unavailable' && part.image ? '无法识别对方发送的图片引用' : undefined,
    retryKey: part.kind === 'image' && canRetryNwtImage(part) ? part.key : undefined,
    imagePort: part.kind === 'image' && part.state === 'failed' && ['connect', 'refused', 'unreachable', 'timeout', 'permission'].includes(part.reason ?? '') ? part.port : undefined,
    notice: (part.kind === 'image' && part.state === 'failed' ? 'native-image-unavailable'
      : part.kind === 'unavailable' ? (part.image ? 'native-image-unavailable' : 'native-media') : undefined) as NwtMessage['notice']
  })).filter(part => part.text || part.imageKey || part.loadingImage || part.imageError || part.notice || part.file)
}

/** 每个会话仅按消息对象复用解析结果。实时回执与图片状态会替换对象，旧页释放后对应结果可回收。 */
export function createNwtBubbles(group: boolean) {
  const cache = new WeakMap<NwtMessage, DisplayBubble[]>()
  return (message: NwtMessage) => {
    const previous = cache.get(message)
    if (previous) return previous
    const bubbles = splitMessage(message, group)
    cache.set(message, bubbles)
    return bubbles
  }
}
