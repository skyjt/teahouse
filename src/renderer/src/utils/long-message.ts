import type { GroupMentionLink } from '../../../shared/group-mentions'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// 收起时只排版开头约十行，不为一屏之外的数万字创建表情和富文本节点。
// 英文按半个汉字估算。按码点遍历，避免把 emoji 代理对切开。
export function messagePreviewEnd(text: string, mentions?: readonly GroupMentionLink[], markdown = false): number {
  if (text.length <= 240 && !text.includes('\n')) return text.length
  let end = 0
  let width = 0
  let lines = 1
  for (const char of text) {
    if (char === '\n' && ++lines > 10) break
    width += char.charCodeAt(0) <= 127 ? 1 : 2
    if (width > 480) break
    end += char.length
  }
  if (end === text.length) return end
  // 仅检查截断处的字素，合并表情、肤色及组合音标不能只显示一半。
  end = graphemes.segment(text.slice(0, end + 2)).containing(end)?.index ?? end
  if (markdown && text[end] !== '\n') {
    const lineEnd = text.lastIndexOf('\n', end)
    if (lineEnd >= end * .6) end = lineEnd
  }
  // 尽量保留完整的群成员和链接，尤其不能把截短的地址当作可点击网址。
  const mention = mentions?.find(item => item.start < end && item.end > end)
  if (mention) return mention.end
  const tail = /https?:\/\/[^\s<>，。！？；：、]*$/i.exec(text.slice(0, end))
  if (tail && tail.index > 0 && !/[\s<>，。！？；：、]/.test(text[end])) return tail.index
  return end
}
