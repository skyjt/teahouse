import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const messageSource = readFileSync(new URL('../components/MessageRow.vue', import.meta.url), 'utf8')
const receiptSource = readFileSync(new URL('../components/MessageReceipt.vue', import.meta.url), 'utf8')
const nwtSource = readFileSync(new URL('../components/NwtChatPane.vue', import.meta.url), 'utf8')
const messageSurfaceSource = readFileSync(new URL('../styles/message-surface.css', import.meta.url), 'utf8')
const fileCardSource = readFileSync(new URL('../components/FileCard.vue', import.meta.url), 'utf8')
const fileLayoutStyle = readFileSync(new URL('../styles/file-card.css', import.meta.url), 'utf8')
const fileIconSource = readFileSync(new URL('../components/FileTypeIcon.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')

function ruleBody(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `缺少样式规则 ${selector}`).not.toBeNull()
  return match?.[1] ?? ''
}

function readPngHeader(path: URL): { width: number; height: number; bitDepth: number; colorType: number } {
  const png = readFileSync(path)
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  return {
    width: png.readUInt32BE(16),
    height: png.readUInt32BE(20),
    bitDepth: png[24],
    colorType: png[25]
  }
}

describe('消息与文件视觉统一', () => {
  it('两类会话的连续回执均可聚焦或悬停查看，状态文本保留各协议语义', () => {
    for (const source of [messageSource, nwtSource]) expect(source).toContain('<MessageReceipt')
    expect(receiptSource).toContain('class="text-receipt" tabindex="0" role="img" :aria-label="detail"')
    expect(receiptSource).toContain("acknowledged ? 'check-double' : 'check'")
    expect(messageSource).toContain(':acknowledged="!props.isGroupConv"')
    expect(nwtSource).toContain(`m.state === 'sent' || m.state === 'acknowledged'`)
    expect(nwtSource).toContain('v-else class="text-receipt attention"')
    expect(messageSource).toContain("props.isGroupConv ? tr('已发送') : tr('已送达')")
    expect(nwtSource).toContain("acknowledged: '对端已回执'")
    expect(nwtSource).toContain("sent: '已发出'")
    expect(ruleBody(messageSurfaceSource, '.continues .text-receipt')).toContain('opacity: 0')
    expect(ruleBody(messageSurfaceSource, '.continues:is(:hover, :focus-within) .text-receipt')).toContain('opacity: 1')
    expect(ruleBody(messageSurfaceSource, '.text-receipt:focus-visible .pantry-icon')).toContain('outline:')
    expect(ruleBody(messageSurfaceSource, '.text-receipt.attention')).toContain('flex-basis: 100%')
  })

  it('仅在同一段连续来信中收起重复的头像和姓名，保留悬停和键盘私聊入口', () => {
    expect(ruleBody(messageSurfaceSource, '.peer.continues + .peer .msg-avatar')).toContain('visibility: hidden')
    expect(ruleBody(messageSurfaceSource, '.peer.continues + .peer .sender')).toContain('opacity: 0')
    expect(ruleBody(messageSurfaceSource, '.peer.continues + .peer:is(:hover, :focus-within, .highlight) .sender')).toContain('opacity: 1')
  })

  it('普通和连续消息的行距以及气泡内边距分别响应设置', () => {
    expect(ruleBody(messageSurfaceSource, '.msgs .row')).toContain('var(--msg-gap')
    expect(ruleBody(messageSurfaceSource, '.row.continues + .row')).toContain('var(--msg-joined-gap')
    expect(ruleBody(messageSurfaceSource, '.msgs .bubble')).toContain('var(--msg-padding-y')
  })

  it('文字气泡移除顶部高光', () => {
    expect(ruleBody(messageSurfaceSource, '.row.peer .bubble')).not.toContain('--highlight-edge')
    expect(ruleBody(messageSurfaceSource, '.row.mine .bubble')).not.toContain('--highlight-edge')
    expect(ruleBody(messageSurfaceSource, '.row.mine .bubble')).toContain('box-shadow: none')
  })

  it('文字气泡与文件卡统一使用面板圆角', () => {
    expect(ruleBody(messageSurfaceSource, '.msgs .bubble')).toContain('border-radius: var(--radius-panel)')
    expect(ruleBody(fileLayoutStyle, '.chat-file-card')).toContain('border-radius: var(--radius-panel)')
  })

  it('发送方主动取消使用独立的灰色状态，不落入失败重发入口', () => {
    expect(fileCardSource).toContain("props.msg.status === 'canceled' ? tr('发送取消') : tr('已取消')")
    expect(fileCardSource).toContain("if (props.msg.status === 'canceled') return tr('发送取消')")
    expect(messageSource).toContain("v-else-if=\"props.msg.status === 'canceled'\"")
    expect(messageSource).toContain(":title=\"tr('发送取消')\"")
    expect(ruleBody(messageSource, '.status .canceled')).toContain('color: var(--text-3)')
  })

  it('历史引用按消息 ID 补载，缺失时显示可见提示', () => {
    expect(messageSource).toContain('await chatStore.getConversationMessage(convId, replyTo)')
    expect(messageSource).toContain("!replySource || replySource.status === 'recalled'")
    expect(messageSource).toContain("'原消息不可用'")
  })

  it('普通文件到期按收发方向显示独立提示', () => {
    expect(fileCardSource).toContain("t.direction === 'out' ? tr('发送已到期') : tr('文件已过期')")
    expect(fileCardSource).toContain("if (expired > 0 && !active) return tr('发送已到期')")
    expect(settingsSource).toContain("view.direction === 'out' ? tr('发送已到期') : tr('文件已过期')")
  })

  it('文件类型 atlas 是 512 RGBA PNG', () => {
    expect(
      readPngHeader(new URL('../assets/file-types/file-type-atlas.png', import.meta.url))
    ).toEqual({ width: 512, height: 512, bitDepth: 8, colorType: 6 })
  })

  it('文件类型组件使用 atlas 并覆盖全部类型', () => {
    expect(fileIconSource).toContain("file-type-atlas.png?url")
    expect(fileIconSource).not.toContain('<svg')
    const atlasPositions = fileIconSource.match(/const ATLAS_POS[\s\S]*?\n\}/)?.[0] ?? ''
    for (const type of [
      'word', 'excel', 'ppt', 'pdf', 'archive', 'image', 'audio', 'video',
      'text', 'code', 'app', 'generic', 'folder'
    ]) {
      expect(atlasPositions).toContain(`${type}: [`)
    }
  })
})
