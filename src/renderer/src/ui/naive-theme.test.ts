import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { themeOverrides } from './naive-theme'

const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')

const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const palettes = readFileSync(new URL('../styles/appearance.css', import.meta.url), 'utf8')
const teahouseLightThemeOverrides = themeOverrides()
const teahouseDarkThemeOverrides = themeOverrides('dark')

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(start => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return r * 0.2126 + g * 0.7152 + b * 0.0722
}

describe('Naive UI 茶话间主题', () => {
  it('默认雾蓝，保持紧凑控件和简洁圆角标尺', () => {
    expect(teahouseLightThemeOverrides.common?.primaryColor).toBe('#416d9f')
    expect(teahouseDarkThemeOverrides.common?.primaryColor).toBe('#86ade0')
    expect(teahouseLightThemeOverrides.common?.borderRadius).toBe('12px')
    expect(teahouseLightThemeOverrides.Button?.borderRadiusMedium).toBe('8px')
    expect(teahouseLightThemeOverrides.Button?.heightMedium).toBe('34px')
    expect(teahouseLightThemeOverrides.Input?.heightMedium).toBe('34px')
  })

  for (const mode of ['light', 'dark'] as const) {
    it.each(['tea', 'blue', 'graphite'] as const)(mode + ' %s 主题同步，主按钮、输入提示、气泡和导航对比度达到 4.5:1', accent => {
      const common = themeOverrides(mode, accent).common!
      const dark = mode === 'dark'
      const base = tokens.split(dark ? "html[data-theme='dark'] {" : ':root {')[1].split('}')[0]
      const selector = `html${dark ? '[data-theme="dark"]' : ':not([data-theme="dark"])'}[data-accent="${accent}"] {`
      const override = accent === 'blue' ? '' : palettes.split(selector)[1].split('}')[0]
      const css = Object.fromEntries(Array.from((base + override).matchAll(/--([\w-]+): ([^;]+);/g), m => [m[1], m[2]]))
      const foreground = css['on-primary'] === '#fff' ? '#ffffff' : css['on-primary']
      expect(css).toMatchObject({
        primary: common.primaryColor, 'primary-hover': common.primaryColorHover,
        'text-1': common.textColor1, 'text-2': common.textColor2, 'text-3': common.textColor3,
        'text-placeholder': common.placeholderColor,
        'control-edge': common.borderColor, line: common.dividerColor,
        'surface-hover': common.hoverColor, 'surface-pressed': common.pressedColor
      })
      const hex = (color: string) => color === '#fff' ? '#ffffff' : color
      expect(common.bodyColor).toBe(hex(css['bg-window']))
      expect(common.inputColor).toBe(hex(css['bg-input']))
      expect(common.cardColor).toBe(hex(css['material-strong']))
      for (const [fg, bg] of [
        [foreground, common.primaryColor!], [common.placeholderColor!, common.inputColor!],
        [hex(css['bubble-mine-text']), css['bubble-mine']], [css['text-1'], css['bubble-peer']],
        [css['rail-text'], css['rail-bg']], [css['rail-active'], css['rail-bg']],
        [css['nwt-text'], css['nwt-bg']], [css['primary-hover'], css['surface-selected']],
        [css['text-3'], css['bg-list']], [css['text-2'], css['surface-selected']]
      ]) {
        const [low, high] = [luminance(fg), luminance(bg)].sort((a, b) => a - b)
        expect((high + 0.05) / (low + 0.05)).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  it('主窗口 Provider 不生成会打断高度链的布局节点', () => {
    expect(appSource).toMatch(/<NConfigProvider\s+abstract\b/)
    expect(appSource).toMatch(/\.shell\s*\{[^}]*height:\s*100%;[^}]*min-height:\s*0;/)
  })

  it('设置保存提示按整个窗口水平居中', () => {
    expect(settingsSource).toMatch(/\.toast\s*\{[^}]*left:\s*50%;/)
    expect(settingsSource).not.toMatch(/\.toast\s*\{[^}]*left:\s*calc\(50%/)
  })
})
