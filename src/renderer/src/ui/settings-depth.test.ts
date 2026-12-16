import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const frameSource = readFileSync(new URL('../MainWindowFrame.vue', import.meta.url), 'utf8')
const controlsSource = readFileSync(new URL('../components/WindowControls.vue', import.meta.url), 'utf8')

describe('窗口边线与设置窗口视觉层级', () => {
  it('主窗口订阅设置窗状态并用纯色 scrim 阻断交互', () => {
    expect(appSource).toContain('onSettingsWindowState')
    expect(appSource).toContain('v-if="settingsWindowOpen" class="settings-scrim"')

    const scrimRule = appSource.match(/\.settings-scrim \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(scrimRule).toContain('pointer-events: auto')
    expect(scrimRule).toContain('background: rgba(22, 34, 52, 0.24)')
    expect(scrimRule).not.toContain('backdrop-filter')
  })

  it('设置窗保留单层内描边，边线独立于内容布局和鼠标命中区', () => {
    expect(settingsSource).toContain('<WindowControls buttons="close"')
    expect(settingsSource).not.toContain('.settings::after')
    const edge = controlsSource.match(/\.window-edge \{[^}]*\}/)?.[0] ?? ''
    expect(edge).toContain('position: fixed')
    expect(edge).toContain('inset: 0')
    expect(edge).toContain('pointer-events: none')
    expect(edge).toContain('border: 1px solid rgba(45, 63, 88, 0.26)')
    expect(controlsSource).toContain("html[data-theme='dark'] .window-edge { border-color: rgba(255, 255, 255, 0.18)")
  })

  it('Linux 和 Win7 共用单层灰边，主窗最大化隐藏，设置窗保留', () => {
    expect(frameSource).toContain('<WindowControls :info="info" />')
    expect(controlsSource).toContain("solidEdge.value = info.platform === 'linux' || info.windows7")
    expect(controlsSource).toContain("buttons === 'close' || (solidEdge && !maximized)")
    expect(controlsSource).toContain('solid: solidEdge')
    expect(controlsSource).toContain('.window-edge.solid { border-color: #9da4ad; }')
    expect(controlsSource).toContain("html[data-theme='dark'] .window-edge.solid { border-color: #68717d; }")
  })

  it('窗口还原后不再用延迟返回的切换结果覆盖系统事件', () => {
    expect(controlsSource).toContain('onWinMaximizeChanged')
    expect(controlsSource).toContain('maximized.value = next')
    expect(controlsSource).toContain('void window.pantry.toggleMaximizeWindow()')
    expect(controlsSource).not.toMatch(/maximized\.value\s*=\s*await window\.pantry\./)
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

  it('网卡菜单上翻到拖拽带时仍能选择自动，缺失 MAC 时仍可撤销授权', () => {
    const panel = settingsSource.slice(settingsSource.indexOf('class="panel adapter-panel"'), settingsSource.indexOf("tr('手动节点')"))
    expect(panel).toContain(":menu-props=\"{ class: 'adapter-menu'")
    expect(settingsSource).toMatch(/:global\(\.adapter-menu\)\s*\{[^}]*-webkit-app-region:\s*no-drag/)
    expect(panel).toContain('!settings.localMac && !settings.shareMac')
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
