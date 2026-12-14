import { personInitialRanges } from '../../../shared/person-search'
import { searchTerms } from '../../../shared/search-terms'

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
type Range = [start: number, end: number]
type Part = { text: string; matched: boolean }
export type SearchField = 'name' | 'literal' | 'record'

function literalPattern(terms: string[]): RegExp {
  const escaped = terms.map(term => term.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'))
  return new RegExp(escaped.join('|'), 'gi')
}

function splitRanges(text: string, ranges: Range[]): Part[] {
  if (!ranges.length) return [{ text, matched: false }]
  const segments = graphemes.segment(text)
  const parts: Part[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    // 不为局部命中拆开组合字符、肤色修饰符或 ZWJ 表情。
    if (segments.containing(start).index !== start || (end < text.length && segments.containing(end).index !== end)) continue
    if (start > cursor) parts.push({ text: text.slice(cursor, start), matched: false })
    const previous = parts.at(-1)
    if (previous?.matched) previous.text += text.slice(start, end)
    else parts.push({ text: text.slice(start, end), matched: true })
    cursor = end
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), matched: false })
  return parts
}

/** 每次输入只构造一次匹配规则，联系人按整句、消息和文件按多个关键词标记。 */
export function createSearchHighlight(raw: string) {
  const query = raw.trim()
  const literal = literalPattern([query])
  const record = literalPattern(searchTerms(query).sort((a, b) => b.length - a.length))
  return (text: string, field: SearchField = 'literal'): Part[] => {
    if (!query || !text) return [{ text, matched: false }]
    const ranges: Range[] = Array.from(text.matchAll(field === 'record' ? record : literal),
      match => [match.index!, match.index! + match[0].length])
    if (!ranges.length && field === 'name') {
      return splitRanges(text, personInitialRanges(text, query))
    }
    return splitRanges(text, ranges)
  }
}
