import { hasMentionAllToken } from './mention-picker'
import { textParts } from './message-row'

export interface DraftRange { start: number; end: number }
export interface AssistantDraft extends DraftRange {
  version: number
  text: string
  mentions: string[]
}

export interface DraftEdit extends DraftRange { text: string }

// 使用和聊天记录相同的链接边界。真实提及可能有空格，也可能与另一个人同名，
// 这里只保护原标签，不根据文字重新认人或改动成员 ID。
function protectedParts(text: string, mentions: string[]): DraftEdit[] {
  const parts: DraftEdit[] = []
  let offset = 0
  for (const part of textParts(text)) {
    if (part.url) parts.push({ start: offset, end: offset + part.text.length, text: part.text })
    offset += part.text.length
  }
  const labels = [...mentions].sort((a, b) => b.length - a.length)
  for (const match of text.matchAll(/[@＠]/g)) {
    const start = match.index!
    const label = labels.find(name => text.startsWith(name, start)) ?? match[0]
    // 手输的名字没有成员 ID。也要检查已知标签之后紧接的字符，防止把 @小王 改成 @小王子。
    const rest = text.slice(start + label.length)
    const tail = rest.match(/^[\p{L}\p{N}\p{M}_]*(?:[.'’·-][\p{L}\p{N}\p{M}_]+)*/u)![0]
    parts.push({ start, end: start + label.length + tail.length, text: label + tail })
  }
  return parts.sort((a, b) => a.start - b.start)
}

/** 选区以两种输入框相同的 UTF-16 偏移表示，不向模型提交选区外的原文。 */
export function rewriteRange(draft: AssistantDraft): DraftEdit | null {
  const { text, start, end } = draft
  if (start < 0 || start > end || end > text.length) return null
  const from = start === end ? 0 : start
  const to = start === end ? text.length : end
  if (start !== end) {
    const segments = new Intl.Segmenter().segment(text)
    for (const edge of [start, end]) {
      if (edge < text.length && segments.containing(edge)?.index !== edge) return null
    }
    if (protectedParts(text, draft.mentions).some(part =>
      (part.start < from && from < part.end) || (part.start < to && to < part.end))) return null
  }
  const raw = text.slice(from, to)
  const trimmed = raw.trim()
  if (!trimmed) return null
  const left = from + raw.indexOf(trimmed)
  return { text: trimmed, start: left, end: left + trimmed.length }
}

export function mergeRewrite(draft: AssistantDraft, range: DraftEdit, value: string): DraftEdit | null {
  const replacement = value.trim().replace(/\r\n?/g, '\n')
  if (!replacement || replacement.split('\n').length !== range.text.split('\n').length) return null
  const text = draft.text.slice(0, range.start) + replacement + draft.text.slice(range.end)
  const before = protectedParts(draft.text, draft.mentions)
  const after = protectedParts(text, draft.mentions)
  if (before.length !== after.length || before.some((part, i) => after[i].text !== part.text) ||
      hasMentionAllToken(text) !== hasMentionAllToken(draft.text)) return null
  const caret = range.start + replacement.length
  return { text, start: caret, end: caret }
}

/** 手删提及后，发送时才会过滤旧成员 ID。候选不能重新激活成员或全员提醒。 */
export function canInsertReply(text: string, mentions: readonly string[]): boolean {
  return !/^[@＠]$/.test(text) && !hasMentionAllToken(text) && !mentions.some(label => text.includes(label))
}

export { offersReply } from '../../../shared/assistant-address'
