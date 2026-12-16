import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_APPEARANCE } from '../../shared/appearance'
import { addSharedScanRanges, importScanRanges, loadAppState, saveAppSettings, saveProfile, saveProfileCaps, updateProfileMac, type ProfilePatch } from './app-state'

const directories: string[] = []

function makeState() {
  const directory = mkdtempSync(join(tmpdir(), 'pantry-profile-'))
  directories.push(directory)
  return loadAppState(directory, '0.0.0-test')
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('本机外观偏好', () => {
  it('聊天字号默认 15，单独保存不改变界面缩放，恢复默认外观时一起重置', () => {
    const state = makeState()
    const reload = () => loadAppState(directories[0], '0.0.0-test').config
    expect(reload().chatFontSize).toBe(15)
    saveAppSettings(state, { fontScale: 125 })
    for (const chatFontSize of [13, 16, 20]) {
      saveAppSettings(state, { chatFontSize })
      expect(reload()).toMatchObject({ chatFontSize, fontScale: 125 })
    }
    saveAppSettings(state, DEFAULT_APPEARANCE)
    expect(reload()).toMatchObject({ chatFontSize: 15, fontScale: 100 })
  })

  it('忽略越界和非整数的字号更新，老配置缺失或字号损坏时仅回退该项', () => {
    const state = makeState()
    const reload = () => loadAppState(directories[0], '0.0.0-test').config
    saveAppSettings(state, { chatFontSize: 18, fontScale: 110 })
    for (const chatFontSize of [12, 21, 15.5, NaN]) {
      saveAppSettings(state, { chatFontSize })
      expect(reload().chatFontSize).toBe(18)
    }
    for (const chatFontSize of [undefined, '18', null, 12, 21, 15.5]) {
      writeFileSync(state.configPath, JSON.stringify({ ...state.config, chatFontSize }))
      expect(reload()).toMatchObject({ chatFontSize: 15, fontScale: 110 })
    }
  })

  it('颜色与间距可独立保存，旧配置及非法值回退，不影响原有夜间模式和字体倍率', () => {
    const state = makeState()
    expect(state.config).toMatchObject({ theme: 'light', fontScale: 100, accentColor: 'blue', messageDensity: 'standard' })
    saveAppSettings(state, { theme: 'dark', fontScale: 125, accentColor: 'tea', messageDensity: 'compact' })
    const reload = () => loadAppState(directories[0], '0.0.0-test').config
    expect(reload()).toMatchObject({ theme: 'dark', fontScale: 125, accentColor: 'tea', messageDensity: 'compact' })
    saveAppSettings(state, { accentColor: 'graphite' })
    expect(reload()).toMatchObject({ accentColor: 'graphite', messageDensity: 'compact' })
    writeFileSync(state.configPath, JSON.stringify({ ...state.config, accentColor: 'unknown', messageDensity: undefined }))
    expect(reload()).toMatchObject({ theme: 'dark', fontScale: 125, accentColor: 'blue', messageDensity: 'standard' })
    writeFileSync(state.configPath, JSON.stringify({ ...state.config, accentColor: undefined }))
    expect(reload()).toMatchObject({ theme: 'dark', fontScale: 125, accentColor: 'blue', messageDensity: 'compact' })
  })
})

describe('网卡选择与本机地址公开', () => {
  const defaults = { preferredAdapter: '', preferredLocalIp: '', shareMac: false }
  const chosen = { preferredAdapter: '以太网 2', preferredLocalIp: '10.1.2.3' }
  const reload = () => loadAppState(directories[0], '0.0.0-test')

  it('默认自动选择且不公开 MAC，名称和地址必须成对持久化，保留暂时不存在的网卡', () => {
    const state = makeState()
    expect(state.config).toMatchObject(defaults)
    saveAppSettings(state, chosen)
    saveAppSettings(state, { preferredAdapter: '以太网 3' })
    saveAppSettings(state, { preferredLocalIp: '10.1.2.4' })
    saveAppSettings(state, { ...chosen, preferredLocalIp: 'invalid' })
    saveAppSettings(state, { ...chosen, preferredAdapter: 'bad\nname' })
    expect(reload().config).toMatchObject({ ...chosen, shareMac: false })
    saveAppSettings(state, defaults)
    expect(reload().config).toMatchObject(defaults)
  })

  it('缺失字段、非法网卡名或地址都回退到自动，不把字符串视为授权', () => {
    const state = makeState()
    for (const patch of [
      { preferredAdapter: undefined, preferredLocalIp: undefined, shareMac: undefined },
      { ...chosen, preferredAdapter: 'a'.repeat(257) },
      { ...chosen, preferredLocalIp: '10.0.0.999', shareMac: 'true' },
      { ...chosen, preferredLocalIp: '', shareMac: 1 }
    ]) {
      writeFileSync(state.configPath, JSON.stringify({ ...state.config, ...patch }))
      expect(reload().config).toMatchObject(defaults)
    }
  })

  it('只在授权后更新运行中资料，变更和撤销都递增版本，地址不落盘', () => {
    const state = makeState()
    const mac = '02:aa:bb:cc:dd:ee'
    expect(updateProfileMac(state, mac)).toBe(false)
    expect(state.profile).not.toHaveProperty('mac')
    saveAppSettings(state, { shareMac: true })
    expect(updateProfileMac(state, '00:00:00:00:00:00')).toBe(false)
    expect(updateProfileMac(state, mac)).toBe(true)
    expect(updateProfileMac(state, mac)).toBe(false)
    expect(state.profile).toMatchObject({ profileRev: 2, mac })
    expect(readFileSync(state.configPath, 'utf8')).not.toContain(mac)
    const reopened = reload()
    expect(reopened.config.shareMac).toBe(true)
    expect(reopened.profile).not.toHaveProperty('mac')
    expect(updateProfileMac(state, '02:aa:bb:cc:dd:ff')).toBe(true)
    saveAppSettings(state, { shareMac: false })
    expect(updateProfileMac(state, mac)).toBe(true)
    expect(state.profile).not.toHaveProperty('mac')
    expect(reload().config).toMatchObject({ profileRev: 4, shareMac: false, setupDone: false })
  })

  it('保存失败时不在内存中授予 MAC 公开权限或切换网卡', () => {
    const state = makeState()
    state.configPath = join(directories[0], 'blocked-network-config')
    mkdirSync(state.configPath)
    expect(() => saveAppSettings(state, { ...chosen, shareMac: true })).toThrow()
    expect(state.config).toMatchObject(defaults)
  })
})

describe('内网通兼容选择持久化', () => {
  it('新配置保持未选择；非法值按未选择迁移，显式 false/true 原样保留', () => {
    const state = makeState()
    expect(state.config.nwtEnabled).toBeUndefined()
    expect(state.config.setupDone).toBe(false)

    const raw = JSON.parse(readFileSync(state.configPath, 'utf8')) as Record<string, unknown>
    raw.setupDone = true
    raw.nwtEnabled = 'yes'
    writeFileSync(state.configPath, JSON.stringify(raw))
    expect(loadAppState(directories[0], '0.0.0-test').config.nwtEnabled).toBeUndefined()

    for (const value of [false, true]) {
      raw.nwtEnabled = value
      writeFileSync(state.configPath, JSON.stringify(raw))
      expect(loadAppState(directories[0], '0.0.0-test').config.nwtEnabled).toBe(value)
    }
  })

  it('普通应用设置补丁不能改写兼容选择', () => {
    const state = makeState()
    state.config.nwtEnabled = false
    saveAppSettings(state, { notifications: false, ...({ nwtEnabled: true } as object) })
    expect(state.config.nwtEnabled).toBe(false)
    expect(JSON.parse(readFileSync(state.configPath, 'utf8')).nwtEnabled).toBe(false)
  })

  it('资料写盘失败时不把内存标记为已完成向导', () => {
    const state = makeState()
    const blocked = join(directories[0], 'blocked-config')
    mkdirSync(blocked)
    state.configPath = blocked
    expect(() => saveProfile(state, { ...state.config, nick: '未落盘' })).toThrow()
    expect(state.config.setupDone).toBe(false)
    expect(state.config.nick).not.toBe('未落盘')
  })
})

describe('批量添加扫描网段', () => {
  it('按当前状态合并，保留预览后同步到的网段和来源，重启后仍存在', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: ['10.1.0.0/24'] })
    addSharedScanRanges(state, [{ cidr: '10.2.0.0/24', addedAt: Date.now() }], { nodeId: 'peer', name: '同事' })
    const source = { ...state.config.scanRangeSources['10.2.0.0/24'] }
    expect(importScanRanges(state, '10.1.0.88/24\n10.3.0.88/24')).toEqual({ ok: true, added: 1 })
    expect(state.config.scanRanges).toEqual(['10.1.0.0/24', '10.2.0.0/24', '10.3.0.0/24'])
    expect(state.config.scanRangeSources['10.2.0.0/24']).toEqual(source)
    expect(state.config.scanRangeSources['10.3.0.0/24'].source).toBe('self')
    expect(loadAppState(directories[0], '0.0.0-test').config.scanRanges).toEqual(state.config.scanRanges)
  })

  it('发现非法输入或总额度已被同期同步占用时整批拒绝，不改变内存或磁盘', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: Array.from({ length: 20 }, (_, i) => `10.${i}.0.0/24`) })
    const before = JSON.stringify(state.config)
    const saved = readFileSync(state.configPath, 'utf8')
    expect(importScanRanges(state, '10.40.0.0/24')).toEqual({ ok: false, reason: 'too-many' })
    expect(importScanRanges(state, '10.40.0.0/24\ninvalid')).toEqual({ ok: false, reason: 'invalid' })
    expect(importScanRanges(state, ['10.40.0.0/24'])).toEqual({ ok: false, reason: 'invalid' })
    expect(JSON.stringify(state.config)).toBe(before)
    expect(readFileSync(state.configPath, 'utf8')).toBe(saved)
  })

  it('重新手动导入会清除移除忽略标记，不改变已有来源', () => {
    const state = makeState()
    saveAppSettings(state, { scanRanges: ['10.1.0.0/24'] })
    saveAppSettings(state, { scanRanges: [] })
    expect(state.config.ignoredScanRanges['10.1.0.0/24']).toBeGreaterThan(0)
    expect(importScanRanges(state, '10.1.0.1/24')).toEqual({ ok: true, added: 1 })
    expect(state.config.ignoredScanRanges['10.1.0.0/24']).toBeUndefined()
  })
})

describe('资料版本与持久化', () => {
  it('能力变化持久化递增版本，保留向导状态，重启后继续递增', () => {
    const state = makeState()
    expect(saveProfileCaps(state, ['rv1', 'rvs1'])).toBe(true)
    expect(state.profile.profileRev).toBe(2)
    expect(state.config.setupDone).toBe(false)
    const saved = readFileSync(state.configPath, 'utf8')
    expect(JSON.parse(saved)).toMatchObject({ profileRev: 2, setupDone: false })
    expect(saveProfileCaps(state, ['rv1', 'rvs1'])).toBe(false)
    expect(readFileSync(state.configPath, 'utf8')).toBe(saved)

    saveProfile(state, { ...state.config, company: '新公司' })
    expect(state.profile).toMatchObject({ company: '新公司', profileRev: 3, caps: ['rv1', 'rvs1'] })
    const reloaded = loadAppState(directories[0], '0.0.0-test')
    expect(reloaded.profile.profileRev).toBe(3)
    expect(saveProfileCaps(reloaded, ['rv1'])).toBe(true)
    expect(reloaded.profile.profileRev).toBe(4)
    expect(JSON.parse(readFileSync(reloaded.configPath, 'utf8')).profileRev).toBe(4)
  })

  it.each<Partial<ProfilePatch>>([
    { company: '新公司' }, { dept: '新部门' }, { team: '新团队' },
    { avatar: 3 }, { avatarHash: 'a'.repeat(64) }, { nick: '新昵称' }
  ])('运行中版本领先时，独立修改 %j 仍递增并保存', (patch) => {
    const state = makeState()
    const liveProfile = state.profile
    // 复现旧版能力更新仅推进运行中版本的状态。
    state.profile.profileRev += 2
    const previousRev = state.profile.profileRev

    saveProfile(state, { ...state.config, ...patch })

    expect(state.profile).toBe(liveProfile)
    expect(state.profile).toMatchObject({ ...patch, profileRev: previousRev + 1 })
    expect(JSON.parse(readFileSync(state.configPath, 'utf8')).profileRev).toBe(previousRev + 1)
    expect(loadAppState(directories[0], '0.0.0-test').profile).toMatchObject(state.profile)
  })

  it('只改保存目录或重复保存时保留运行中版本，不回退也不额外递增', () => {
    const state = makeState()
    state.profile.profileRev += 2
    const previousRev = state.profile.profileRev
    saveProfile(state, { ...state.config, fileDir: '/tmp/profile-files' })
    saveProfile(state, { ...state.config })
    expect(state.profile.profileRev).toBe(previousRev)
    expect(state.config.profileRev).toBe(previousRev)
    expect(JSON.parse(readFileSync(state.configPath, 'utf8')).profileRev).toBe(previousRev)
  })
})
