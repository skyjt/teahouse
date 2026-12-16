import { parseChatUrl } from '../../../shared/chat-url'
import type { GroupMentionLink } from '../../../shared/group-mentions'
import { tr } from './i18n'
import type { MessageView } from '../../../shared/ipc'

export interface TextPart {
  text: string
  url: string
  memberId?: string
}

// 中文句读后常常没有空格，不能把后面的正文拼进点击地址。
const URL_RE = /\bhttps?:\/\/(?:[^\s<>"'，。！？；：、]|'(?=[\p{L}\p{N}]))+/giu
const URL_TRAILING = /[),.!?;:]+$/
const SEPARATOR_GAP_MS = 5 * 60_000
const TEXT_RUN_GAP_MS = 2 * 60_000

export function shouldShowSeparator(ts: number, prevTs: number | null): boolean {
  return prevTs === null || ts < prevTs || ts - prevTs > SEPARATOR_GAP_MS ||
    new Date(ts).getDate() !== new Date(prevTs).getDate()
}

export function closeInTime(ts: number, nextTs: number): boolean {
  return nextTs - ts <= TEXT_RUN_GAP_MS && !shouldShowSeparator(nextTs, ts)
}

/** 只收紧相邻的纯文本。引用、附件和仍需处理的状态各自保留完整行。 */
export function continuesText(msg: MessageView, next?: MessageView): boolean {
  return msg.kind === 'text' && next?.kind === 'text' &&
    msg.status === 'sent' && next.status === 'sent' && !msg.replyTo && !next.replyTo &&
    !!msg.senderId && msg.senderId === next.senderId && msg.isMine === next.isMine &&
    msg.convId === next.convId && closeInTime(msg.ts, next.ts)
}

export function messageStatusHint(
  kind: MessageView['kind'],
  status: MessageView['status'],
  isGroupConv = false
): string {
  if (kind === 'file') return ''
  if (status === 'recalled') return ''
  if (status === 'queued') return tr('对方上线后自动送达')
  if (status === 'unconfirmed' && kind === 'text' && !isGroupConv) return tr('送达未确认，不会自动重发')
  if (status === 'failed') return tr('发送失败，点击重发')
  return ''
}

function trimUrl(raw: string): string {
  const trimmed = raw.replace(URL_TRAILING, '')
  // 路径以英文冒号结束时保留它，域名后的冒号和中文句末标点仍按正文处理。
  if (raw[trimmed.length] === ':' && /^https?:\/\/[^/?#]+\/[^?#]+$/i.test(trimmed)) {
    return trimmed + ':'
  }
  if (raw[trimmed.length] !== ')') return trimmed
  // 保留地址自身成对的括号，外层引文的右括号仍留在正文中。
  let depth = 0
  for (const char of trimmed) {
    if (char === '(') depth++
    else if (char === ')' && depth) depth--
  }
  let end = trimmed.length
  while (depth > 0 && raw[end] === ')') {
    end++
    depth--
  }
  return raw.slice(0, end)
}

export function textParts(text: string, mentions?: readonly GroupMentionLink[]): TextPart[] {
  if (mentions?.length) {
    const parts: TextPart[] = []
    let offset = 0
    for (const { start, end, memberId } of mentions) {
      if (start > offset) parts.push(...textParts(text.slice(offset, start)))
      parts.push({ text: text.slice(start, end), url: '', memberId })
      offset = end
    }
    if (offset < text.length) parts.push(...textParts(text.slice(offset)))
    return parts
  }
  if (!text.includes('://')) return [{ text, url: '' }]
  const parts: TextPart[] = []
  let last = 0
  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0]
    const index = match.index ?? 0
    const trimmed = trimUrl(raw)
    if (!parseChatUrl(trimmed)) continue
    if (index > last) parts.push({ text: text.slice(last, index), url: '' })
    parts.push({ text: trimmed, url: trimmed })
    const tailStart = index + trimmed.length
    if (tailStart < index + raw.length) {
      parts.push({ text: text.slice(tailStart, index + raw.length), url: '' })
    }
    last = index + raw.length
  }
  if (last < text.length) parts.push({ text: text.slice(last), url: '' })
  return parts.length > 0 ? parts : [{ text, url: '' }]
}
