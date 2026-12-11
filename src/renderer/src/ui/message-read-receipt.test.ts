import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const messageSource = readFileSync(new URL('../components/MessageRow.vue', import.meta.url), 'utf8')
const chatPaneSource = readFileSync(new URL('../components/ChatPane.vue', import.meta.url), 'utf8')
const iconSource = readFileSync(new URL('../components/PantryIcon.vue', import.meta.url), 'utf8')
const enSource = readFileSync(new URL('../../../i18n/en.ts', import.meta.url), 'utf8')

function ruleBody(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `缺少样式规则 ${selector}`).not.toBeNull()
  return match?.[1] ?? ''
}

describe('消息已读回执接线（决议 #322）', () => {
  it('已读标记只挂自己发出的消息，并复用纯函数三态', () => {
    expect(messageSource).toContain("import { readReceiptView } from '../utils/read-receipt'")
    expect(messageSource).toContain('if (!msg.isMine || msg.status !== \'sent\') return null')
    expect(messageSource).toContain("if (!['text', 'image', 'file'].includes(msg.kind)) return null")
    expect(messageSource).toContain('if (props.readAudience <= 0) return null')
    expect(messageSource).toContain('readReceiptView(msg.readBy, props.readAudience, props.isGroupConv)')
  })

  it('标记位于气泡之前，部分已读可点开看板，全部已读用圆圈勾', () => {
    const marker = messageSource.indexOf('class="read-state')
    const statusSlot = messageSource.indexOf('class="status"')
    expect(marker).toBeGreaterThan(-1)
    expect(statusSlot).toBeGreaterThan(marker)
    expect(messageSource).toContain("@click.stop=\"emit('read-board', props.msg, $event)\"")
    expect(messageSource).toContain('name="checkCircle"')
    expect(messageSource).toContain('readReceipt.tone === \'all\'')
  })

  it('已读标记接管后不再重复显示「已发送」角标', () => {
    expect(messageSource).toContain('const showCompactReceipt = computed(() => compactReceipt.value && !readReceipt.value)')
    expect(messageSource).toContain('v-if="showCompactReceipt"')
    expect(messageSource).toContain('!compactReceipt && !readReceipt && props.msg.isMine')
  })

  it('分母由 ChatPane 按 rr1 能力位计算并传入', () => {
    expect(chatPaneSource).toContain('CAPS.readReceipt')
    expect(chatPaneSource).toContain('id !== chatStore.selfId && peerAllowsRead(id)')
    expect(chatPaneSource).toContain(':read-audience="readAudience"')
    expect(chatPaneSource).toContain('@read-board="openReadBoard"')
  })

  it('看板复用消息菜单的浮层与关闭口径', () => {
    expect(chatPaneSource).toContain('READ_BOARD_WIDTH,')
    expect(chatPaneSource).toContain('readBoard.value = { ...pos, msg }')
    expect(chatPaneSource).toContain('if (readBoard.value && !readBoardScope.value?.contains(target)) readBoard.value = null')
    expect(chatPaneSource).toContain('else if (readBoard.value) readBoard.value = null')
    const boardRule = ruleBody(chatPaneSource, '.read-board')
    expect(boardRule).toContain('position: fixed')
    expect(boardRule).toContain('box-sizing: border-box')
    expect(boardRule).toContain('background: var(--material-strong)')
    expect(boardRule).toContain('box-shadow: var(--highlight-edge), var(--shadow-float)')
    // 成员行复用 GroupMemberIdentity 的排版与 hover，看板不再自造一行行样式（CSS 预算，决议 #284/#322）
    expect(chatPaneSource).toContain('<GroupMemberIdentity v-for="row in readBoardRows"')
    expect(ruleBody(chatPaneSource, '.read-board-list')).toContain('display: grid')
  })

  it('标记配色只用 token，不写字面色值', () => {
    const base = ruleBody(messageSource, '.read-state')
    expect(base).toContain('color: var(--text-3)')
    expect(base).toContain('border-radius: var(--radius-pill)')
    expect(ruleBody(messageSource, '.read-state.partial')).toContain('color: var(--primary)')
    expect(ruleBody(messageSource, '.read-state.all')).toContain('color: var(--online)')
  })

  it('checkCircle 在兜底图形之前绘制', () => {
    const glyph = iconSource.indexOf("name === 'checkCircle'")
    const fallback = iconSource.indexOf('<g v-else>')
    expect(glyph).toBeGreaterThan(-1)
    expect(fallback).toBeGreaterThan(glyph)
  })

  it('新增中文文案都有英文模板', () => {
    for (const key of ['已读', '全部已读', '{0}人已读', '已读看板', '另有 {0} 人未显示']) {
      expect(enSource, `缺少英文模板 ${key}`).toContain(`'${key}'`)
    }
  })
})
