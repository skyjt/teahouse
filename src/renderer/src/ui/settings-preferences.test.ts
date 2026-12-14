import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const settingsPage = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const appearance = readFileSync(new URL('../components/AppearanceSettings.vue', import.meta.url), 'utf8')
const settingsSource = settingsPage + appearance
const iconSource = readFileSync(new URL('../components/PantryIcon.vue', import.meta.url), 'utf8')

describe('设置二选一偏好滑块', () => {
  it('通用保留语言、启动和应用重置，外观单独保存、恢复四项偏好', () => {
    const general = settingsPage.slice(settingsPage.indexOf("section === 'general'"), settingsPage.indexOf('<AppearanceSettings'))
    expect(general).toContain('language-select')
    expect(general).toContain('toggleAutoLaunch')
    expect(general).toContain('resetAppSettings')
    expect(general).not.toContain('theme-segment')
    expect(appearance).toContain("emit('save', DEFAULT_APPEARANCE)")
    expect(settingsPage).toContain('...DEFAULT_APPEARANCE')
    expect(appearance.match(/:virtual-scroll="false"/g)).toHaveLength(2)
    expect(Array.from(appearance.matchAll(/value: '(\w+)', swatch:/g), match => match[1]))
      .toEqual(['blue', 'tea', 'graphite'])
  })

  it('外观示例不查聊天数据，直接使用主窗口的主题和消息间距变量', () => {
    expect(appearance).not.toContain('window.pantry')
    expect(appearance).not.toContain('/stores/')
    expect(appearance.match(/class="preview-bubble/g)).toHaveLength(2)
    for (const token of ['--bubble-mine', '--bubble-peer', '--msg-padding-y', '--msg-gap']) {
      expect(appearance).toContain('var(' + token)
    }
  })

  it('头像、主题与发送键共享同一滑块结构', () => {
    // 三处：头像样式（三段）、主题（两段）、发送键（两段）；
    // 文件柜默认权限的三段滑块已随整组迁到文件柜窗口（决议 #283）
    expect(settingsSource.match(/class="preference-segment/g)).toHaveLength(3)
    expect(settingsSource).not.toContain('NRadioGroup')
    expect(settingsSource).not.toContain('NRadioButton')
    expect(settingsSource).toContain("[data-second='true']::before")
    expect(settingsSource).toContain('transform: translateX(100%)')
  })

  it('主题用本地太阳与月亮图标并保留无障碍名称', () => {
    expect(settingsSource).toContain('name="sun"')
    expect(settingsSource).toContain('name="moon"')
    expect(settingsSource).toContain(":aria-label=\"tr('浅色主题')\"")
    expect(settingsSource).toContain(":aria-label=\"tr('深色主题')\"")
    expect(iconSource).toContain("name === 'sun'")
    expect(iconSource).toContain("name === 'moon'")
  })

  it('减少动态效果时取消滑块位移和按压缩放', () => {
    expect(settingsSource).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.preference-segment\)::before,[\s\S]*?transition: none;/
    )
    expect(settingsSource).not.toMatch(/\.preference-segment\) button:active \{[^}]*transform:\s*scale/)
  })

  it('发送键使用平台化本地键帽图标并保持紧凑', () => {
    expect(settingsSource).toContain("info.value?.platform === 'darwin'")
    expect(settingsSource).toContain("'Command + Enter 发送'")
    expect(settingsSource).toContain("'Control + Enter 发送'")
    expect(settingsSource).toContain('name="key-enter"')
    expect(settingsSource).toContain("'key-command' : 'key-control'")
    expect(settingsSource).toMatch(/\.send-key-segment \{\s*width: 134px;/)
    expect(settingsSource).not.toContain('Ctrl/Cmd+Enter')
    expect(iconSource).toContain("name === 'key-command'")
    expect(iconSource).toContain("name === 'key-control'")
    expect(iconSource).toContain("name === 'key-enter'")
  })

  it('我的文件柜整组已迁出设置页，只留一行指路（决议 #283）', () => {
    expect(settingsSource).not.toContain('listShareGrants')
    expect(settingsSource).not.toContain('setShareRoot')
    expect(settingsSource).not.toContain('setShareMode')
    expect(settingsSource).not.toContain('setShareGrant')
    expect(settingsSource).toContain('管理共享')
    expect(settingsSource).toContain('window.pantry.openCabinet()')
  })

  it('关于页展示项目当前的 GPL v3 许可标识', () => {
    expect(settingsSource).toContain('<dd>GPL-3.0-only</dd>')
    expect(settingsSource).not.toContain('MIT 许可证')
  })
})
