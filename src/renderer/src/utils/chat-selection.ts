import { messageSelection } from './plain-selection'

/** The Win7 editor represents each emoji as one image. */
export function editorEmoji(node: Node): string {
  return node instanceof HTMLImageElement ? (node.dataset.editorEmoji ?? '') : ''
}

export function editorPlainText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').replace(/\u00a0/g, ' ')
  const emoji = editorEmoji(node)
  if (emoji) return emoji
  if (node instanceof HTMLBRElement) return node.hasAttribute('data-editor-tail') ? '' : '\n'
  // Chromium 原生多行插入会为每一行生成 div，空行里的唯一 br 只是占位。
  return Array.from(node.childNodes, (child, index) => {
    if (!(child instanceof HTMLDivElement || child instanceof HTMLParagraphElement)) return editorPlainText(child)
    const empty = child.childNodes.length === 1 && child.firstChild instanceof HTMLBRElement
    return (index ? '\n' : '') + (empty ? '' : editorPlainText(child))
  }).join('')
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
  return surface.isContentEditable ? editorPlainText(range.cloneContents()) : messageSelection(range) ?? selection.toString()
}
