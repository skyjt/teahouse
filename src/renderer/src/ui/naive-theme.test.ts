import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { teahouseDarkThemeOverrides, teahouseLightThemeOverrides } from './naive-theme'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')

const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(start => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

describe('Naive UI 茶话间主题', () => {
  it('保持雾蓝主色、紧凑控件和简洁圆角标尺', () => {
    expect(teahouseLightThemeOverrides.common?.primaryColor).toBe('#416d9f')
    expect(teahouseDarkThemeOverrides.common?.primaryColor).toBe('#86ade0')
    expect(teahouseLightThemeOverrides.common?.borderRadius).toBe('12px')
    expect(teahouseLightThemeOverrides.Button?.borderRadiusMedium).toBe('8px')
    expect(teahouseLightThemeOverrides.Button?.heightMedium).toBe('34px')
    expect(teahouseLightThemeOverrides.Input?.heightMedium).toBe('34px')
  })

  it.each([teahouseLightThemeOverrides, teahouseDarkThemeOverrides])('输入提示文字与底色达到 4.5:1', theme => {
    const foreground = theme.common!.placeholderColor!
    const background = theme.common!.inputColor!
    expect(tokens).toContain(`--text-placeholder: ${foreground}`)
    const [dark, light] = [luminance(foreground), luminance(background)].sort((a, b) => a - b)
    expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  it('主窗口 Provider 不生成会打断高度链的布局节点', () => {
    expect(appSource).toMatch(/<NConfigProvider\s+abstract\b/)
    expect(appSource).toMatch(/\.shell\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/)
  })

  it('设置保存提示按整个窗口水平居中', () => {
    expect(settingsSource).toMatch(/\.toast\s*\{[^}]*left:\s*50%;/)
    expect(settingsSource).not.toMatch(/\.toast\s*\{[^}]*left:\s*calc\(50%/)
  })
})
