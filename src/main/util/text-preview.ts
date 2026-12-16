/** 摘要按 Unicode 码点计数，不截断代理对，也不为整篇长文分配字符数组。 */
export function textPreview(text: string, limit: number): string {
  if (text.length <= limit) return text
  let end = 0
  for (const char of text) {
    if (limit-- === 0) return text.slice(0, end) + '…'
    end += char.length
  }
  return text
}
