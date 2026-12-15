import { shallowRef } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { SettingsView } from '../../../shared/ipc'
import { initLanguage, language } from './i18n'

afterEach(() => vi.unstubAllGlobals())

it('设置窗启动期间的新配置优先于较晚返回的初始读取，并继续接收后续修改', async () => {
  let notify!: (settings: SettingsView) => void
  const stop = vi.fn()
  const getSettings = vi.fn().mockResolvedValue({ language: 'zh-CN', theme: 'light' })
  const addEventListener = vi.fn()
  vi.stubGlobal('window', {
    addEventListener,
    pantry: {
      getSettings,
      onSettingsUpdated(listener: typeof notify) { notify = listener; return stop }
    }
  })
  vi.stubGlobal('document', { documentElement: {} })

  const snapshot = shallowRef<SettingsView>()
  const initial = initLanguage(snapshot)
  const latest = { language: 'en', theme: 'dark' } as SettingsView
  notify(latest)
  await initial
  expect(snapshot.value).toBe(latest)
  expect(language.value).toBe('en')
  notify({ ...latest, language: 'zh-CN', nick: '小林' })
  await vi.waitFor(() => expect(language.value).toBe('zh-CN'))
  expect(snapshot.value?.nick).toBe('小林')
  expect(getSettings).toHaveBeenCalledOnce()
  expect(addEventListener).toHaveBeenCalledWith('unload', stop, { once: true })
})
