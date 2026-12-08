/** The Win7 editor represents each emoji as one image and line breaks as <br>. */
export function editorEmoji(node: Node): string {
  return node instanceof HTMLImageElement ? (node.dataset.editorEmoji ?? '') : ''
}

export function editorPlainText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\u00a0/g, ' ')
  const emoji = editorEmoji(node)
  if (emoji) return emoji
  if (node instanceof HTMLBRElement) return '\n'
  return Array.from(node.childNodes, editorPlainText).join('')
}

export function chatTextSurface(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest('.bubble, textarea.input, .win7-chat-editor') : null
}

export function selectedChatText(surface: HTMLElement): string {
  if (surface instanceof HTMLTextAreaElement) {
    return surface.value.slice(surface.selectionStart, surface.selectionEnd)
  }
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed) return ''
  const range = selection.getRangeAt(0)
  const area = surface.isContentEditable ? surface : surface.closest('.msgs')
  if (!area?.contains(range.commonAncestorContainer) || !range.intersectsNode(surface)) return ''
  return surface.isContentEditable ? editorPlainText(range.cloneContents()) : selection.toString()
}
