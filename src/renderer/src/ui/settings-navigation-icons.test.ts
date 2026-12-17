import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const iconSource = readFileSync(new URL('../components/SettingsNavIcon.vue', import.meta.url), 'utf8')
const sharedIconSource = readFileSync(new URL('../components/PantryIcon.vue', import.meta.url), 'utf8')

const iconNames = [
  'settings-profile',
  'settings-general',
  'settings-appearance',
  'settings-notify',
  'settings-storage',
  'settings-assistant',
  'settings-network',
  'settings-shortcuts',
  'settings-about'
]

describe('设置分组导航图标', () => {
  it('外观位于通用后，所有设置分组都有固定语义图标', () => {
    for (const name of iconNames) {
      expect(settingsSource).toContain(`icon: '${name}'`)
      expect(iconSource).toContain(`name === '${name}'`)
    }
    expect(Array.from(settingsSource.matchAll(/icon: '(settings-[^']+)'/g), match => match[1])).toEqual(iconNames)
    expect(settingsSource).toContain(
      '<SettingsNavIcon class="nav-icon" :name="item.icon" :size="20" />'
    )
    expect(sharedIconSource).not.toContain("name === 'settings-profile'")
  })

  it('图标与文字同一行，普通图标弱化，当前项跟随选中文字颜色', () => {
    const navButtonRule = settingsSource.match(/\.nav button \{[\s\S]*?\n\}/)?.[0] ?? ''

    expect(navButtonRule).toContain('display: flex')
    expect(navButtonRule).toContain('align-items: center')
    expect(navButtonRule).toContain('gap: 9px')
    expect(navButtonRule).toContain('font-size: var(--font-md)')
    expect(settingsSource).toMatch(/\.nav button:not\(\.on\) \.nav-icon \{[^}]*color: var\(--text-2\)/)
    expect(iconSource).toContain('stroke: currentColor')
    expect(settingsSource).toMatch(/\.nav button\.on \{[^}]*color: var\(--primary-hover\)/)
  })

  it('导航只让当前分组参与 Tab，切换后新页从顶部开始', () => {
    expect(settingsSource).toContain(':tabindex="section === item.id ? 0 : -1"')
    expect(settingsSource).toContain('@keydown="navigateSection"')
    expect(settingsSource).toMatch(/watch\(section,[^}]*body\.value\.scrollTop = 0/)
    expect(settingsSource).toContain('<main ref="body" class="body">')
  })
})
