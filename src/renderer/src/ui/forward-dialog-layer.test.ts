import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../components/ForwardDialog.vue', import.meta.url), 'utf8')
const modal = readFileSync(new URL('../utils/recipient-dialog.ts', import.meta.url), 'utf8')
const app = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const dialogCss = readFileSync(new URL('../styles/dialog.css', import.meta.url), 'utf8')

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = dialogCss.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `缺少样式规则 ${selector}`).not.toBeNull()
  return match?.[1] ?? ''
}

describe('消息转发弹窗全局层级', () => {
  it('通过 Teleport 脱离聊天区局部层叠上下文', () => {
    expect(source).toContain('<Teleport to="body">')
    expect(app).toContain("import './styles/dialog.css'")
    expect(source).toContain('class="mask dialog-mask recipient-mask"')
    expect(source).toContain('class="dialog dialog-panel recipient-panel"')
    expect(ruleBody('.dialog-mask')).toContain('position: fixed')
    expect(ruleBody('.dialog-mask')).toContain('inset: 0')
    expect(ruleBody('.dialog-mask')).toContain('z-index: 1200')
    expect(ruleBody('.recipient-panel')).toContain('max-height: calc(100vh - 48px)')
  })

  it('具备模态语义、初始焦点和 Esc 退出', () => {
    expect(source).toContain('role="dialog"')
    expect(source).toContain('aria-modal="true"')
    expect(source).toContain('useRecipientDialog(() => pickerRef.value?.focusSearch(), requestClose, sending)')
    expect(modal).toContain('if (!isPlainEscape(event)) return')
    expect(modal).toContain("window.addEventListener('keydown', onWindowKeydown)")
    expect(modal).toContain("window.removeEventListener('keydown', onWindowKeydown)")
  })

  it('转发按消息类型开放群目标，发送中锁定选择，重试只保留未完成目标', () => {
    expect(source).toContain("props.msg.kind === 'text' ? Object.values(groupsStore.byId) : []")
    expect(source).toContain(':max-pick="MAX_FORWARD_TARGETS"')
    expect(source).toContain(':disabled="sending"')
    expect(source).toContain("if (!sending.value) emit('close')")
    expect(source).toContain('remainingRecipients(picked.value, res.messages)')
    expect(source).toMatch(/finally \{\s*sending.value = false/)
  })

  it('进场动画只使用合成属性并支持减少动态效果', () => {
    const reducedMotion = dialogCss.match(
      /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\n\}/
    )?.[0] ?? ''
    expect(ruleBody('.dialog-panel')).toContain('animation: dialog-panel-in')
    expect(dialogCss).toContain('@keyframes dialog-panel-in')
    expect(reducedMotion).toContain('.dialog-mask')
    expect(reducedMotion).toContain('.dialog-panel')
    expect(reducedMotion).toContain('animation: none')
    expect(reducedMotion).not.toContain('transition')
  })
})
