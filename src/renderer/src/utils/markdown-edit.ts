import { tr } from './i18n'
import { isTsvTableText, normalizeClipboardText } from './clipboard'

export type MarkupAction = 'heading' | 'bold' | 'list' | 'quote' | 'code' | 'table'

function tableCell(text: string): string {
  return text.replace(/[\\|`*_~\[\]]/g, '\\$&')
}

/** 只在用户选中表格并点击工具时转换，保留空单元格，不使用图片附件的截断文本。 */
function selectedTable(text: string): string | undefined {
  const raw = normalizeClipboardText(text)
  if (!isTsvTableText(raw)) return
  const rows = raw.replace(/\n$/, '').split('\n')
  const cols = rows[0].split('\t').length
  if (rows.some(row => row.split('\t').length !== cols)) return
  const lines = rows.map(row => '| ' + row.split('\t').map(tableCell).join(' | ') + ' |')
  lines.splice(1, 0, '| ' + Array(cols).fill('---').join(' | ') + ' |')
  return lines.join('\n')
}

/** 返回局部替换范围及新选区，编辑器将一次工具操作记为一次原生撤销。 */
export function markdownEdit(value: string, start: number, end: number, action: MarkupAction) {
  const selected = value.slice(start, end)
  let body = selected
  let prefix = ''
  let suffix = ''
  switch (action) {
    case 'bold':
      if (selected && start >= 2 && value.slice(start - 2, start) === '**' && value.slice(end, end + 2) === '**') {
        start -= 2
        end += 2
        break
      }
      if (selected.length > 4 && selected.startsWith('**') && selected.endsWith('**')) {
        body = selected.slice(2, -2)
        break
      }
      prefix = suffix = '**'
      body ||= tr('加粗')
      break
    case 'heading':
      prefix = '## '
      body ||= tr('标题')
      break
    case 'quote':
    case 'list':
      prefix = action === 'quote' ? '> ' : '- '
      body = (selected || (action === 'quote' ? tr('引用文字') : tr('列表项'))).replaceAll('\n', '\n' + prefix)
      break
    case 'code': {
      body ||= tr('代码块')
      // 已包含围栏的示例也能按原文展示。
      const length = (body.match(/`{3,}/g) ?? []).reduce((max, run) => Math.max(max, run.length + 1), 3)
      const fence = '`'.repeat(length)
      prefix = fence + '\n'
      suffix = '\n' + fence
      break
    }
    case 'table': {
      const table = selectedTable(selected)
      if (table) {
        body = table
        if (selected.endsWith('\n')) suffix = '\n'
        break
      }
      body = selected ? tableCell(selected.replaceAll('\n', ' ')) : tr('第一列')
      prefix = '| '
      suffix = ' | ' + tr('第二列') + ' |\n| --- | --- |\n| 1 | 2 |'
      break
    }
  }
  if (action !== 'bold') {
    if (start && value[start - 1] !== '\n') prefix = '\n' + prefix
    if (end < value.length && value[end] !== '\n' && !suffix.endsWith('\n')) suffix += '\n'
  }
  return {
    from: start, to: end, replacement: prefix + body + suffix,
    start: start + prefix.length,
    end: start + prefix.length + body.length
  }
}
