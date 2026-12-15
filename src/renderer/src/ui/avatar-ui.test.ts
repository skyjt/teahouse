import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const crop = readFileSync(new URL('../components/AvatarCropDialog.vue', import.meta.url), 'utf8')
const avatarMark = readFileSync(new URL('../components/AvatarMark.vue', import.meta.url), 'utf8')
const avatarGlyph = readFileSync(new URL('../components/AvatarGlyph.vue', import.meta.url), 'utf8')
const groupAvatar = readFileSync(new URL('../components/GroupAvatar.vue', import.meta.url), 'utf8')
const settings = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const groupPanel = readFileSync(new URL('../components/GroupPanel.vue', import.meta.url), 'utf8')
const convList = readFileSync(new URL('../components/ConvList.vue', import.meta.url), 'utf8')
const chatPane = readFileSync(new URL('../components/ChatPane.vue', import.meta.url), 'utf8')

describe('自定义头像渲染入口', () => {
  it('裁剪弹窗挂到 body 并具备模态、Esc、拖动、滚轮和忙碌态', () => {
    expect(crop).toContain('<Teleport to="body">')
    expect(crop).toContain('role="dialog"')
    expect(crop).toContain('aria-modal="true"')
    expect(crop).toContain("event.key === 'Escape'")
    expect(crop).toContain('@mousedown="startDrag"')
    expect(crop).toContain("window.addEventListener('mousemove', moveDrag)")
    expect(crop).toContain("window.addEventListener('mouseup', endDrag)")
    expect(crop).toContain("window.addEventListener('blur', endDrag)")
    expect(crop).toContain('imageWidth: props.source.width')
    expect(crop).toContain('imageHeight: props.source.height')
    expect(crop).not.toContain('naturalWidth')
    expect(crop).not.toContain('naturalHeight')
    expect(crop).toContain('renderAvatarWebp(props.source.bytes, props.source.mime')
    expect(crop).not.toContain('setPointerCapture')
    expect(crop).toContain('@wheel.prevent=')
    expect(crop).toContain("busy ? tr('正在保存…') : tr('应用头像')")
    expect(crop).toContain('returnFocus?.focus()')
  })

  it('裁剪缩放上限随源图动态放宽并使用等比步进（决议 #249）', () => {
    expect(crop).toContain('avatarMaxZoom(props.source.width, props.source.height)')
    expect(crop).toContain(':max="Math.round(maxZoom * 100)"')
    expect(crop).toContain('zoom >= maxZoom')
    expect(crop).toContain('ZOOM_STEP')
    expect(crop).not.toContain('max="400"')
    expect(crop).not.toContain('Math.min(4, next)')
  })

  it('用户与群头像共用短主机名加哈希路径的受管地址', () => {
    expect(avatarMark).toContain("import { avatarImageUrl } from '../../../shared/avatar-url'")
    expect(groupAvatar).toContain("import { avatarImageUrl } from '../../../shared/avatar-url'")
    expect(avatarMark).not.toContain('`pantry-avatar://${')
    expect(groupAvatar).not.toContain('`pantry-avatar://${')
  })

  it('主窗口、独立设置窗口和裁剪弹窗共用头像圆角，在线状态点不受裁切', () => {
    const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
    expect(tokens).toMatch(/:root\s*\{[^}]*--avatar-corner:\s*25%/)
    expect(tokens).toContain('--avatar-radius: min(var(--avatar-corner), 9px)')
    for (const component of [avatarMark, groupAvatar]) {
      expect(component).toContain('border-radius: var(--avatar-radius)')
    }
    expect(settings).toMatch(/\.avatar-preview\s*\{[^}]*--avatar-radius: var\(--avatar-corner\)/)
    expect(settings).toMatch(/\.avatar-choice[^{]*\{[^}]*border-radius: var\(--avatar-radius\)/)
    expect(crop).toMatch(/\.crop-frame\s*\{[^}]*border-radius: var\(--avatar-corner\)/)
    expect(crop).not.toContain('圆形区域')
    expect(avatarMark).toMatch(/\.avatar-face\s*\{[^}]*overflow: hidden;[^}]*border-radius: inherit/)
    expect(avatarMark).not.toMatch(/\.avatar-mark\s*\{[^}]*overflow: hidden/)
    for (const file of ['chat-surface', 'message-surface']) {
      const css = readFileSync(new URL(`../styles/${file}.css`, import.meta.url), 'utf8')
      expect(css).not.toMatch(/\.(head|msg)-avatar\s*\{[^}]*border-radius:\s*50%/)
    }
  })

  it('动物图标在预览和列表中完整显示，不继承照片的铺满样式', () => {
    expect(settings).toContain('<AvatarGlyph')
    expect(avatarMark).toContain('<AvatarGlyph')
    // Vue 会把父组件的 scoped 样式也应用到子组件的根 img。
    expect(avatarMark).not.toMatch(/\.avatar-face\s*>?\s*img\s*\{/)
    const glyph = avatarGlyph.match(/\.avatar-glyph\s*\{([^}]*)\}/)?.[1] ?? ''
    const width = Number(glyph.match(/width:\s*([\d.]+)%/)?.[1])
    const height = Number(glyph.match(/height:\s*([\d.]+)%/)?.[1])
    expect(glyph).toContain('object-fit: contain')
    expect(width).toBe(height)
    expect(Math.hypot(width, height)).toBeLessThanOrEqual(100)
  })

  it('非方形联系人照片固定在头像网格内居中铺满', () => {
    expect(avatarMark).toMatch(/<img\s+[^>]*class="avatar-photo"/)
    expect(avatarMark).toMatch(/\.avatar-face\s*\{[^}]*grid-template:\s*100% \/ 100%/)
    expect(avatarMark).toMatch(/\.avatar-photo\s*\{[^}]*object-fit:\s*cover/)
  })

  it('设置页按动物、首字和自定义模式分别展示对应选项', () => {
    expect(settings).toContain('动物表情')
    expect(settings).toContain('昵称首字')
    expect(settings).toContain('自定义头像')
    expect(settings).toContain("v-if=\"avatarMode !== 'custom'\"")
    expect(settings).toContain("v-if=\"avatarMode === 'animal'\"")
    expect(settings).toContain('背景颜色')
    expect(settings).toContain(':aria-pressed="selectedAvatarEmoji === idx"')
    expect(settings).toContain(':aria-pressed="selectedAvatarColor === idx"')
    expect(settings).toContain('上传图片')
    expect(settings).toContain('@click="pickCustomAvatar"')
    expect(settings).toContain("avatarMode.value === 'initial'")
    expect(settings).toContain('initialAvatarValue(index)')
    expect(settings).toContain('keepPendingCustomMode')
    expect(settings).not.toContain('图标头像')
    expect(settings).not.toContain('图片头像')
    expect(settings).not.toContain('选择图片')
    expect(settings).not.toContain('更换图片')
    expect(settings).toContain('pickAvatarSource')
    expect(settings).toContain("setProfileAvatar({ kind: 'custom', bytes })")
    expect(settings).toContain("avatarError.value = tr('保存头像失败，请稍后重试')")
  })

  it('群头像覆盖会话列表、聊天顶部和成员面板并提供管理入口', () => {
    expect(convList).toContain('<GroupAvatar')
    expect(chatPane).toContain('class="group-head-avatar"')
    expect(groupPanel).toContain('class="group-avatar-large"')
    expect(groupPanel).toContain('setGroupAvatar')
    expect(groupPanel).toContain('恢复默认')
  })
})
