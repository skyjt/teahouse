import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '../../../i18n'
import { captureShortcutHint } from './shortcut-label'

const active = { captureShortcut: 'CommandOrControl+Shift+F8', shortcutStatus: { capture: true, showHide: true } }

describe('截图按钮的快捷键提示', () => {
  afterEach(() => setLanguage('zh-CN'))

  it('按平台和语言展示真正注册的组合键', async () => {
    expect(captureShortcutHint(active, false)).toBe('截图（Ctrl + Shift + F8）')
    await setLanguage('en')
    expect(captureShortcutHint(active, true)).toBe('Screenshot (⌘ + Shift + F8)')
  })

  it('读取设置前、清空组合键或系统注册失败时仍可通过按钮截图', () => {
    expect(captureShortcutHint(null, false)).toBe('截图')
    expect(captureShortcutHint({ ...active, captureShortcut: '' }, false)).toBe('截图')
    expect(captureShortcutHint({ ...active, shortcutStatus: { capture: false, showHide: true } }, false)).toBe('截图')
  })
})
