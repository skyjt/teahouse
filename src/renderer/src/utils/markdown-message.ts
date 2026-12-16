import MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import { h, type VNodeChild } from 'vue'
import { parseChatUrl } from '../../../shared/chat-url'
import { TEXT_TCP_LIMIT } from '../../../shared/protocol'
import { splitEmojiText } from './compat-emoji'
import { textParts } from './message-row'

// 只使用解析器。禁止 HTML，不使用第三方 HTML 输出，也不把 token 的属性透传给 DOM。
const parser = new MarkdownIt({ html: false, linkify: false, typographer: false })
const allowed = new Set([
  'p', 'strong', 'em', 's', 'blockquote', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td'
])

type Node = string | { tag: string; children: Node[]; url?: string; start?: number }

function parse(text: string): Node[] {
  // 超长草稿仍可按原文预览，避免解析器、表格和过量嵌套挤占聊天界面。
  if (text.length > TEXT_TCP_LIMIT) return [text]
  const root: Node[] = []
  const stack = [root]
  let budget = 8192
  function append(tokens: Token[]): void {
    for (const token of tokens) {
      if (--budget < 0 || stack.length > 32) throw new RangeError()
      const children = stack[stack.length - 1]
      if (token.type === 'inline') {
        append(token.children ?? [])
      } else if (token.nesting === -1) {
        stack.pop()
      } else if (token.nesting === 1) {
        const node: Exclude<Node, string> = { tag: token.tag, children: [] }
        if (token.type === 'link_open') {
          const url = token.attrGet('href') ?? ''
          if (/^https?:\/\//i.test(url) && parseChatUrl(url)) node.url = url
          node.tag = 'link'
        } else if (!allowed.has(token.tag)) throw new Error('Unsupported Markdown tag')
        if (token.tag === 'ol' && token.attrGet('start')) node.start = Number(token.attrGet('start'))
        children.push(node)
        stack.push(node.children)
      } else if (token.type === 'image') {
        // 图片只保留替代文字，不请求图片地址，也不自动生成链接。
        children.push({ tag: 'alt', children: [token.content || token.attrGet('src') || ''] })
      } else if (token.type === 'code_inline' || token.type === 'fence' || token.type === 'code_block') {
        children.push({ tag: token.type === 'code_inline' ? 'code' : 'pre', children: [token.content] })
      } else if (token.type === 'hardbreak' || token.type === 'softbreak' || token.type === 'hr') {
        children.push({ tag: token.tag, children: [] })
      } else if (token.content) children.push(token.content)
    }
  }
  try {
    append(parser.parse(text, {}))
    return root.length ? root : [text]
  } catch {
    return [text]
  }
}

export function markdownPlainText(text: string): string {
  function plain(node: Node): string {
    if (typeof node === 'string') return node
    const { tag, children, url } = node
    if (tag === 'br' || tag === 'hr') return '\n'
    if (tag === 'tr') return children.map(plain).join('\t') + '\n'
    const body = children.map(plain).join('')
    if (url && url !== body) return body + ' (' + url + ')'
    if (tag === 'p' || /^h[1-6]$/.test(tag)) return body + '\n'
    return body
  }
  return parse(text).map(plain).join('').replace(/\n+$/, '')
}

export function markdownNodes(text: string, emoji: (symbol: string) => VNodeChild, truncated = false): VNodeChild[] {
  function link(url: string, content: VNodeChild[]): VNodeChild {
    return h('button', {
      class: 'text-link', type: 'button', title: url,
      onClick: (event: MouseEvent) => {
        event.stopPropagation()
        void window.pantry.openUrl(url)
      }
    }, content)
  }
  let remainingEmoji = 512
  const withEmoji = (value: string) => splitEmojiText(value, remainingEmoji).map(part => {
    if (!part.emoji) return part.text
    remainingEmoji--
    return emoji(part.text)
  })
  function render(node: Node, insideLink = false): VNodeChild {
    if (typeof node === 'string') {
      // HTML 按字面显示，其属性里的网址也不转成聊天链接。
      if (insideLink || /<[!a-z/]/i.test(node)) return withEmoji(node)
      return textParts(node).map(part => {
        if (!part.url || (truncated && text.endsWith(part.text))) return withEmoji(part.text)
        return link(part.url, [part.text])
      })
    }
    const { tag, children, url } = node
    if (tag === 'alt') return children.join('')
    if (tag === 'pre') return h('pre', h('code', children.join('')))
    if (tag === 'code') return h('code', children.join(''))
    if (tag === 'br' || tag === 'hr') return h(tag)
    const content = children.map(child => render(child, insideLink || tag === 'link'))
    if (tag === 'link') return url ? link(url, content) : content
    if (tag === 'table') return h('div', { class: 'table-scroll' }, [h('table', content)])
    return h(tag, node.start ? { start: node.start } : null, content)
  }
  const nodes = parse(text)
  // 收起位置可能正好落在代码围栏的首行，不能留下没有正文的空色块。
  const last = nodes.at(-1)
  if (truncated && typeof last === 'object' && last.tag === 'pre' && !last.children.join('').trim()) {
    nodes.pop()
  }
  // 解析超出预算时原样显示，不再逐个创建链接和表情节点。
  if (nodes.length === 1 && typeof nodes[0] === 'string') return [h('p', nodes[0])]
  return nodes.map(node => render(node))
}
