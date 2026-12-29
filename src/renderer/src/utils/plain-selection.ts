/** 单个纯文本气泡保留原文（含不换行空格和末尾换行）。跨气泡则由浏览器处理段落。 */
export function messageSelection(range: Range): string | undefined {
  const node = range.commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  if (element?.closest('[data-copy-message]')) return range.toString()
}

export function copyPlainSelection(event: ClipboardEvent): void {
  if (event.defaultPrevented || !event.clipboardData) return
  // input / textarea 的选区独立于 window.getSelection，不能拿页面旧选区覆盖它。
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return
  const range = selection.getRangeAt(0)
  const source = messageSelection(range)
  if (source === undefined) {
    // 其他气泡中的表情只复制为 Unicode，避免粘贴出透明字或本地 SVG。
    const ancestor = range.commonAncestorContainer
    const element = ancestor instanceof Element ? ancestor : ancestor.parentElement
    if (!element?.closest('.compat-emoji') && !range.cloneContents().querySelector('.compat-emoji')) return
  }
  event.clipboardData.setData('text/plain', source ?? selection.toString())
  event.preventDefault()
}
