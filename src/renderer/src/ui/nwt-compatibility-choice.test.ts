import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { NwtControlState, NwtResult } from '../../../shared/nwt'
import { createNwtSwitchControl, type NwtSwitchApi } from '../utils/nwt-switch-control'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function fakeApi(initial: NwtControlState) {
  let snapshot = { ...initial }
  const listeners = new Set<() => void>()
  const calls = { enable: [] as boolean[], check: 0, get: 0 }
  const api: NwtSwitchApi = {
    getNwtControl: vi.fn(async () => {
      calls.get++
      return { ...snapshot }
    }),
    checkNwtAvailability: vi.fn(async (): Promise<NwtResult> => {
      calls.check++
      return 'ok'
    }),
    setNwtEnabled: vi.fn(async (enabled: boolean): Promise<NwtResult> => {
      calls.enable.push(enabled)
      snapshot = { ...snapshot, running: enabled, issue: null }
      return 'ok'
    }),
    onNwtControlChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  return {
    api,
    calls,
    setSnapshot(next: NwtControlState) { snapshot = { ...next } },
    emit() { for (const listener of [...listeners]) listener() }
  }
}

async function flush(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

describe('内网通兼容开关行为', () => {
  it('事件先于启用回复到达也不会卡死，成功后可以立即关闭', async () => {
    const fake = fakeApi({ running: false, mode: 'native', issue: null })
    const busy: boolean[] = []
    const control = createNwtSwitchControl(fake.api, value => busy.push(value))
    await control.start()
    await flush()
    expect(control.state.value.running).toBe(false)
    expect(control.blocked.value).toBe(false)

    const reply = deferred<NwtResult>()
    vi.mocked(fake.api.setNwtEnabled).mockImplementationOnce(async () => {
      fake.calls.enable.push(true)
      return reply.promise
    })
    const enabling = control.setEnabled(true)
    expect(control.mutating.value).toBe(true)
    expect(busy).toEqual([true])

    fake.setSnapshot({ running: true, mode: 'native', issue: null })
    fake.emit()
    await flush()
    expect(control.state.value.running).toBe(true)
    expect(control.mutating.value).toBe(true)

    reply.resolve('ok')
    await enabling
    await flush()
    expect(control.state.value.running).toBe(true)
    expect(control.mutating.value).toBe(false)
    expect(busy).toEqual([true, false])
    expect(control.switchDisabled.value).toBe(false)

    const disabling = control.setEnabled(false)
    expect(control.mutating.value).toBe(true)
    fake.setSnapshot({ running: false, mode: 'native', issue: null })
    fake.emit()
    await disabling
    await flush()
    expect(control.state.value.running).toBe(false)
    expect(control.mutating.value).toBe(false)
    expect(fake.calls.enable).toEqual([true, false])
    control.stop()
  })

  it('另一窗口重检为空闲后仅解除阻止，不会静默启动', async () => {
    const fake = fakeApi({ running: false, mode: 'native', issue: 'udp-9011-busy' })
    vi.mocked(fake.api.checkNwtAvailability).mockImplementation(async () => 'udp-9011-busy')
    const control = createNwtSwitchControl(fake.api)
    await control.start()
    await flush()
    expect(control.blocked.value).toBe(true)
    expect(control.switchDisabled.value).toBe(true)

    fake.setSnapshot({ running: false, mode: 'native', issue: null })
    fake.emit()
    await flush()
    expect(control.blocked.value).toBe(false)
    expect(control.failure.value).toBeNull()
    expect(control.switchDisabled.value).toBe(false)
    expect(control.state.value.running).toBe(false)
    expect(fake.calls.enable).toEqual([])
    control.stop()
  })

  it('拒绝和等待中停止都不会留下永久忙碌；初始失败可手动重检并清除', async () => {
    const fake = fakeApi({ running: false, mode: 'native', issue: null })
    vi.mocked(fake.api.checkNwtAvailability).mockImplementation(async () => 'check-unavailable')
    const busy: boolean[] = []
    const control = createNwtSwitchControl(fake.api, value => busy.push(value))
    await control.start()
    await flush()
    expect(control.blocked.value).toBe(true)
    expect(control.failure.value).toBe('check-unavailable')

    vi.mocked(fake.api.checkNwtAvailability).mockImplementation(async () => 'ok')
    await control.preflight()
    await flush()
    expect(control.blocked.value).toBe(false)
    expect(control.failure.value).toBeNull()
    expect(control.state.value.running).toBe(false)

    const reply = deferred<NwtResult>()
    vi.mocked(fake.api.setNwtEnabled).mockImplementationOnce(async () => {
      fake.calls.enable.push(true)
      return reply.promise
    })
    const pending = control.setEnabled(true)
    expect(control.mutating.value).toBe(true)
    control.stop()
    expect(control.mutating.value).toBe(false)
    expect(busy.at(-1)).toBe(false)
    reply.resolve('compat-start-failed')
    await pending
    expect(control.mutating.value).toBe(false)
  })

  it('保存失败作为独立原因显示并保持可重试路径', async () => {
    const fake = fakeApi({ running: false, mode: 'native', issue: null })
    vi.mocked(fake.api.setNwtEnabled).mockImplementationOnce(async () => 'compat-save-failed')
    const control = createNwtSwitchControl(fake.api)
    await control.start()
    await flush()
    await control.setEnabled(true)
    await flush()
    expect(control.state.value.running).toBe(false)
    expect(control.failure.value).toBe('compat-save-failed')
    expect(control.blocked.value).toBe(true)
    control.stop()
  })
})

const switchSource = readFileSync(new URL('../components/NwtCompatibilitySwitch.vue', import.meta.url), 'utf8')
const wizardSource = readFileSync(new URL('../components/SetupWizard.vue', import.meta.url), 'utf8')
const settingsSource = readFileSync(new URL('../SettingsApp.vue', import.meta.url), 'utf8')
const panelSource = readFileSync(new URL('../components/NwtCompatPanel.vue', import.meta.url), 'utf8')
const appSource = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')

describe('内网通兼容选择界面集成', () => {
  it('共享受控开关只出现在首次向导和设置网络两个触点，通讯录不再是控制面板', () => {
    expect(switchSource).toContain('createNwtSwitchControl')
    expect(switchSource).not.toContain('v-model=')
    expect(switchSource).toContain('role="status"')
    expect(switchSource).toContain('aria-live="polite"')
    expect(switchSource).toContain('aria-describedby')
    expect(switchSource).toContain('nwt-compat-${props.surface}-description')
    expect(switchSource).toContain('重新检测')
    expect(settingsSource).toContain("section === 'network'")
    expect(settingsSource).toContain('<NwtCompatibilitySwitch surface="settings" />')
    expect(wizardSource).toContain('<NwtCompatibilitySwitch surface="setup" @busy="switchBusy = $event" />')
    expect(panelSource).not.toContain('NwtCompatibilitySwitch')
    expect((settingsSource + wizardSource + panelSource).match(/<NwtCompatibilitySwitch/g)).toHaveLength(2)
  })

  it('协议选项只在设置表面渐进披露，通讯录不再修改模式', () => {
    expect(switchSource).toContain("surface === 'settings' && control.state.value.nativeAvailable")
    expect(switchSource).toContain('<details')
    expect(switchSource).toContain('协议选项')
    expect(switchSource).toContain('setNwtMode')
    expect(switchSource).toContain('更换协议会暂时断开内网通会话。')
    expect(wizardSource).not.toContain('setNwtMode')
    expect(panelSource).not.toContain('setNwtMode')
    expect(panelSource).not.toContain('互通协议')
  })

  it('通讯录保留联系人和动作，使用唯一网络设置深链接', () => {
    expect(panelSource).toContain('内网通联系人')
    expect(panelSource).toContain("openSettings('network')")
    expect(panelSource).toContain('内网通兼容已关闭。可在「设置 → 网络」中开启。')
    expect(panelSource).toContain('refreshNwt')
    expect(panelSource).toContain('setNwtTarget')
    expect(panelSource).not.toContain('setNwtEnabled')
    expect(appSource).toContain("nwt.view.running || nwtSelected || nwt.contacts.length")
    expect(settingsSource).toContain("location.hash === '#/settings/network'")
    expect(settingsSource).toContain('onOpenNetworkSettings')
    expect(settingsSource).toContain("scrollIntoView({ block: 'nearest' })")
    expect(settingsSource).toContain('compatHeading')
  })

  it('向导先保存资料再进入可选问题，完成时只补缺省拒绝且不重复启用', () => {
    expect(wizardSource).toContain('const step = ref(migrationOnly ? 4 : 1)')
    expect(wizardSource).toContain('await window.pantry.saveProfile({')
    expect(wizardSource).toContain('step.value = 4')
    expect(wizardSource).toContain('await window.pantry.completeNwtGuide()')
    expect(wizardSource).not.toContain('setNwtEnabled(true)')
    expect(wizardSource).toContain('有同事还在使用内网通吗？')
    expect(wizardSource).toContain('不需要互通，可以直接进入茶话间。以后可在「设置 → 网络」中开启。')
    expect(wizardSource).toContain('v-for="i in 4"')
  })

  it('完成资料但缺选择的用户只迁移到第四步，主窗口显示可关闭的启动恢复失败提示', () => {
    expect(appSource).toContain('settings.value.nwtChoicePending === true')
    expect(appSource).toContain('nwt.view.startupIssue')
    expect(appSource).toContain('dismissNwtStartupNotice')
    expect(appSource).toContain('aria-live="assertive"')
  })
})
