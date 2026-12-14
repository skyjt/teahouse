import { expect, it } from 'vitest'
import { createSearchHighlight, type SearchField } from './search-highlight'

function marked(text: string, query: string, field: SearchField = 'name'): string[] {
  const parts = createSearchHighlight(query)(text, field)
  expect(parts.map(p => p.text).join('')).toBe(text)
  return parts.filter(p => p.matched).map(p => p.text)
}

it('首字母只标出对应的姓名片段，沿用多音字和全角输入规则', () => {
  expect(marked('林晓雨', 'lxy')).toEqual(['林晓雨'])
  expect(marked('林晓雨', 'Ｘ Y')).toEqual(['晓雨'])
  expect(marked('王小明（测试）', 'wx')).toEqual(['王小'])
  expect(marked('曾乐', 'zy')).toEqual(['曾乐'])
  expect(marked('曾乐', 'cl')).toEqual(['曾乐'])
  expect(marked('Lin Xiao-Yu', 'LXY')).toEqual(['L', 'X', 'Y'])
  expect(marked('林晓雨', 'ly')).toEqual([])
})

it('群名、部门、记录和文件不扩展姓名首字母，地址按字面匹配', () => {
  expect(marked('财务部', 'cwb', 'literal')).toEqual([])
  expect(marked('林晓雨.pdf', 'lxy', 'record')).toEqual([])
  expect(marked('销售群', '销售', 'literal')).toEqual(['销售'])
  expect(marked('财务部 · 192.0.2.5', '2.5', 'literal')).toEqual(['2.5'])
  expect(marked('周一开会', '开会 周一', 'literal')).toEqual([])
})

it('历史和文件支持多词、大小写、重复命中及正则特殊字符，保留输入原文', () => {
  const highlight = createSearchHighlight('pdf 预算 预算表')
  const file = '预算表（预算）.PDF'
  for (let i = 0; i < 2; i++) {
    expect(highlight(file, 'record').filter(p => p.matched).map(p => p.text)).toEqual(['预算表', '预算', 'PDF'])
  }
  const symbols = '.*+?^$()|[]{}\\%_'
  expect(marked('a' + symbols + 'Z', symbols, 'record')).toEqual([symbols])
  expect(marked('<b>文字</b>', '<b>', 'record')).toEqual(['<b>'])
  expect(marked('甲乙', '   ', 'record')).toEqual([])
})

it('不拆开组合字符、变体、肤色和家庭表情，表情前后能独立标记', () => {
  expect(marked('林👨‍👩‍👧‍👦晓雨', 'lxy')).toEqual(['林', '晓雨'])
  expect(marked('❤️👍🏽👩‍💻e\u0301', '❤ 👍 👩 e', 'record')).toEqual([])
  expect(marked('确认👍🏽，收到❤️', '👍🏽 ❤️', 'record')).toEqual(['👍🏽', '❤️'])
  expect(marked('🌱林晓雨🙂', '林晓')).toEqual(['林晓'])
})
