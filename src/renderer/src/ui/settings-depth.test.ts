import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')

describe('设置窗口视觉层级', () => {
  it('主窗口订阅设置窗状态并用纯色 scrim 阻断交互', () => {
    expect(appSource).toContain('onSettingsWindowState')
    expect(appSource).toContain('v-if="settingsWindowOpen" class="settings-scrim"')

    const scrimRule = appSource.match(/\.settings-scrim \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(scrimRule).toContain('pointer-events: auto')
    expect(scrimRule).toContain('background: rgba(22, 34, 52, 0.24)')
    expect(scrimRule).not.toContain('backdrop-filter')
  })

  it('设置窗口用顶层内描边提供平台无关边界', () => {
    expect(settingsSource).toContain('.settings::after')
    expect(settingsSource).toContain('inset 0 0 0 1px rgba(45, 63, 88, 0.26)')
    expect(settingsSource).toContain('inset 0 0 0 1px rgba(255, 255, 255, 0.18)')
    expect(settingsSource).toContain('pointer-events: none')
  })

  it('设置说明按需展示，悬停和键盘聚焦均可访问', () => {
    expect(settingsSource).not.toContain('currentSection.summary')
    for (const id of ['tray-help', 'notification-help', 'file-dir-help', 'cabinet-help', 'send-key-help', 'shortcut-help']) {
      expect(settingsSource).toContain(`aria-describedby="${id}"`)
      expect(settingsSource).toContain(`id="${id}" class="help-pop" role="tooltip"`)
    }
    expect(settingsSource).toMatch(/\.help-pop \{[^}]*visibility: hidden/)
    expect(settingsSource).toMatch(/\.has-help:hover > \.help-pop,\s*\.has-help:focus-within > \.help-pop \{[^}]*visibility: visible/)
  })

  it('开关保留无障碍名称，隐私、文件接收和备份范围始终显示', () => {
    for (const [toggle] of settingsSource.matchAll(/<NSwitch\b[^>]*>/g)) {
      expect(toggle).toContain(':aria-label=')
    }
    expect(settingsSource).toContain('<small id="preview-info">{{ tr(\'关闭后通知只显示会话名称。\') }}</small>')
    expect(settingsSource).toContain('<small id="direct-file-info">{{ tr(\'开启后，私聊文件可免确认接收。')
    expect(settingsSource).toContain('<p>{{ tr(\'备份包含聊天记录和图片。普通文件仅保留传输记录')
  })
})
