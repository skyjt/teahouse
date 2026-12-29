import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const app = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const settingsPage = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const appearance = readFileSync(new URL('../components/AppearanceSettings.vue', import.meta.url), 'utf8')
const assistant = readFileSync(new URL('../components/AssistantSettings.vue', import.meta.url), 'utf8')
const settingsSource = settingsPage + appearance
const iconSource = readFileSync(new URL('../components/PantryIcon.vue', import.meta.url), 'utf8')
const choices = readFileSync(new URL('../styles/choices.css', import.meta.url), 'utf8')
const cabinet = readFileSync(new URL('../components/CabinetPane.vue', import.meta.url), 'utf8')
const table = readFileSync(new URL('../components/ImageBubble.vue', import.meta.url), 'utf8')

describe('设置与视图切换', () => {
  it('停用助手时移除主导航入口和缓存页面，保留设置入口与总开关', () => {
    const rail = app.match(/<button\s[^>]*>\s*<RailNavIcon name="assistant"/)?.[0]
    expect(rail).toContain('v-if="assistant.settings.enabled"')
    expect(app).toContain('<KeepAlive v-if="assistant.settings.enabled">')
    expect(settingsPage).toContain(`<AssistantSettings v-else-if="section === 'assistant'" embedded`)
    const toggle = assistant.match(/<NSwitch\s[^>]*启用个人助手[^>]*>/)?.[0]
    expect(toggle).toContain(':value="settings.enabled"')
    expect(toggle).toContain('@update:value="toggle"')
  })

  it('跟进提醒单独保存，关闭输入框提示时禁用开关并保留原值', () => {
    const toggles = assistant.match(/<NSwitch\s[^>]*>/g) ?? []
    const followUps = toggles.find(toggle => toggle.includes('跟进提醒'))
    expect(followUps).toContain(':value="settings.followUps"')
    expect(followUps).toContain(':disabled="saving || !settings.hints"')
    expect(followUps).toContain(':aria-description="followUpHelp"')
    expect(followUps).toContain('save({ followUps: $event })')
    expect(toggles.find(toggle => toggle.includes('在输入框旁提示'))).toContain('save({ hints: $event })')
  })

  it('通用保留语言、启动和应用重置，外观单独保存、恢复外观偏好', () => {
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

  it('聊天字号滑块在拖动时预览，结束时单独保存，不改变界面缩放', () => {
    const slider = appearance.match(/<input\s[^>]*type="range"[^>]*>/)?.[0]
    expect(slider).toContain('v-model.number="previewSize"')
    expect(slider).toContain(':min="CHAT_FONT_SIZE_MIN"')
    expect(slider).toContain(':max="CHAT_FONT_SIZE_MAX"')
    expect(slider).toContain(`@change="emit('save', { chatFontSize: previewSize })"`)
    expect(slider).not.toContain('@input')
    expect(appearance).toContain(':value="settings.fontScale"')
  })

  it('主题、主题色、头像样式、发送键与文件柜和表格视图都由选中状态直接着色', () => {
    for (const name of ['theme-segment', 'accent-options', 'avatar-mode', 'send-key-segment']) {
      expect(settingsSource).toContain(`class="choice-group ${name}"`)
    }
    expect(cabinet).toContain('class="choice-group seg-view"')
    expect(table).toContain('class="choice-group table-switch"')
    expect(choices).toContain('[aria-checked="true"]')
    expect(choices).toContain('[aria-pressed="true"]')
    expect(choices).toContain('button:focus-visible')
    expect(choices).toContain('forced-colors: active')
    expect(settingsSource).not.toContain('NRadioGroup')
    expect(settingsSource).not.toContain('NRadioButton')
    expect(settingsSource).not.toContain('data-second')
  })

  it('主题用本地太阳与月亮图标并保留无障碍名称', () => {
    expect(settingsSource).toContain('name="sun"')
    expect(settingsSource).toContain('name="moon"')
    expect(settingsSource).toContain(":aria-label=\"tr('浅色主题')\"")
    expect(settingsSource).toContain(":aria-label=\"tr('深色主题')\"")
    expect(iconSource).toContain("name === 'sun'")
    expect(iconSource).toContain("name === 'moon'")
  })

  it('低像素密度下只显示一层选中底色，不叠加底板、阴影或移动滑块', () => {
    const container = choices.match(/\.choice-group\s*\{([^}]*)\}/)?.[1]
    expect(container).toBeTruthy()
    expect(container).not.toMatch(/background|border|padding/)
    expect(choices).not.toMatch(/box-shadow|::before|transform:|animation:/)
    for (const component of [cabinet, table, settingsSource]) {
      expect(component).not.toMatch(/\.(seg-view|table-switch|avatar-mode|theme-segment|send-key-segment)[^{]*\{[^}]*(box-shadow|background:)/)
    }
  })

  it('发送键使用平台化图标，去掉内层键帽', () => {
    expect(settingsSource).not.toContain('class="keycap"')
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
