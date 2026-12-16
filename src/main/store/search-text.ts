// v20 的表达式索引和查询共用此定义。调整文件名规则时须追加迁移重建该索引。
// 旧附件有时只把文件名写进正文，新附件也可能只写进 file_ref.name。
export const fileNameSqlV20 = `COALESCE(
  NULLIF(CASE WHEN json_valid(file_ref) THEN
    CASE WHEN json_type(file_ref, '$.name') = 'text' THEN json_extract(file_ref, '$.name') END
  END, ''),
  CASE WHEN substr(content, 1, 4) IN ('[文件]', '[图片]') THEN ltrim(substr(content, 5)) ELSE content END
)`

export function matchTerms(column: string, terms: string[], params: Record<string, string | number>): string {
  return terms.map((term, i) => {
    // SQLite LIKE 只对 ASCII 字母忽略大小写。中文、数字和标点直接按字面查找。
    if (!/[a-zA-Z\0]/.test(term)) {
      params['term' + i] = term
      return `instr(${column}, @term${i}) > 0`
    }
    params['term' + i] = `%${escapeLike(term)}%`
    return `${column} LIKE @term${i} ESCAPE '\\'`
  }).join(' AND ')
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

export function excerpt(text: string, terms: string[]): string {
  // 与 SQLite LIKE 一样只折叠 ASCII 大小写。对整个正文做 Unicode 小写转换会改变 İ 等字符的长度。
  const fold = (value: string) => value.replace(/[A-Z]+/g, letters => letters.toLowerCase())
  const source = terms.some(term => /[a-zA-Z]/.test(term)) ? fold(text) : text
  const positions = terms.map(term => source.indexOf(fold(term))).filter(at => at >= 0)
  const first = positions.length ? Math.min(...positions) : 0
  let start = first <= 20 || text.length <= 36 ? 0 : first - 12
  let end = start + Math.max(96, ...terms.map(term => term.length + 24))
  // 切点落在代理对中间时向外扩一位，保留完整字符。
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text.charAt(start))) start--
  if (/[\uDC00-\uDFFF]/.test(text.charAt(end))) end++
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}
