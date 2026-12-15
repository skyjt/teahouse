import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('../components/ChatPane.vue', import.meta.url), 'utf8')
const compat = readFileSync(new URL('../components/NwtChatPane.vue', import.meta.url), 'utf8')
const menu = readFileSync(new URL('../components/ChatHeaderMenu.vue', import.meta.url), 'utf8')

describe('会话标题栏操作', () => {
  it.each([['普通', source], ['兼容', compat]])('%s会话查找保留独立入口，标题沿用完整目录的同名标注', (_, pane) => {
    const actions = pane.split('<div class="head-actions">')[1]?.split('</header>')[0]
    expect(actions).toMatch(/ref="findButton"[^>]*@click="emit\('find'\)"[\s\S]*<ChatHeaderMenu/)
    expect(pane).toContain('directory.identities.get(')
    expect(pane).toContain('subtitle?.full')
  })

  it('私聊保留资料、屏幕协助、文件柜和地址入口，群聊保留成员管理', () => {
    const normal = source.split('<ChatHeaderMenu')[1].split('</ChatHeaderMenu>')[0]
    for (const action of ['openPeerProfile()', 'requestScreen()', 'toggleCabinet(', 'showMembers = !showMembers']) {
      expect(normal).toContain(action)
    }
    const native = compat.split('<ChatHeaderMenu')[1].split('</ChatHeaderMenu>')[0]
    expect(native).toContain(':ip="direct?.ip"')
    expect(native).toContain('showRoster = true')
    expect(menu).toContain('navigator.clipboard.writeText(props.ip)')
  })

  it('更多操作独立消费 Esc 并把焦点还给触发按钮，避免一并隐藏主窗', () => {
    expect(menu).toMatch(/isPlainEscape\(event\)[\s\S]*?event\.preventDefault\(\)[\s\S]*?event\.stopPropagation\(\)[\s\S]*?close\(\)/)
    expect(menu).toMatch(/function close\(\)[^{]*\{[^}]*trigger\.value\?\.focus/)
  })
})

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  expect(match, `缺少样式规则 ${selector}`).not.toBeNull()
  return match?.[1] ?? ''
}

describe('私聊头部资料入口 hover', () => {
  it('只高亮昵称，不显示宽区域背景或按压缩放', () => {
    expect(source).not.toMatch(/\.title-button:hover\s*\{/)
    expect(source).not.toMatch(/\.title-button:active\s*\{/)
    expect(ruleBody('.title-button')).not.toContain('box-shadow')
    expect(ruleBody('.title-button')).not.toContain('transition:')
    expect(source).toMatch(
      /\.title-button:hover \.title,\s*\.title-button\.active \.title\s*\{\s*color: var\(--primary\);\s*\}/
    )
  })

  it('昵称颜色过渡支持减少动态效果', () => {
    expect(source).toMatch(/\n\.title-button \.title\s*\{\s*transition: color 150ms ease;\s*\}/)
    expect(source).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.title-button \.title,[\s\S]*?transition: none;/
    )
  })

  it('保留键盘焦点轮廓', () => {
    expect(ruleBody('.title-button:focus-visible')).toContain('outline: 1px solid var(--primary)')
  })
})
