import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import * as os from 'node:os'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { MSG_TYPES, type Envelope, type ProfilePayload } from '../../shared/protocol'
import { validateProfile } from '../net/codec'
import { Discovery } from '../net/discovery'
import { PeerRegistry } from '../net/peer-registry'
import { UdpChannel } from '../net/udp'
import { loadAppState, saveAppSettings } from '../store/app-state'
import { selectAdapter } from '../util/local-network'
import { checkAdapter, refreshSharedMac } from './adapter-monitor'

vi.mock('node:os', async original => ({ ...await original<typeof import('node:os')>(), networkInterfaces: vi.fn() }))
const nic = {
  address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4' as const,
  mac: '02:11:22:33:44:55', internal: false, cidr: null
}
const other = { ...nic, mac: '02:aa:bb:cc:dd:ee' }
const dirs: string[] = []
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pantry-adapter-'))
  dirs.push(dir)
  const state = loadAppState(dir, '0.0.0-test')
  vi.mocked(networkInterfaces).mockReturnValue({ wired: [nic] })
  return state
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(networkInterfaces).mockReset()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it('手动模式短暂断开可恢复，但旧地址转给他卡、DHCP 换址或子网变化时不切换', () => {
  const state = setup()
  saveAppSettings(state, { preferredAdapter: 'wired', preferredLocalIp: nic.address, shareMac: true })
  const binding = selectAdapter(state.config)
  const udp = new UdpChannel({ port: 0, adapter: binding.adapter })
  refreshSharedMac(state, nic.mac)
  expect(checkAdapter(state, binding, udp)).toBeUndefined()
  vi.mocked(networkInterfaces).mockReturnValue({ wifi: [other] })
  expect(checkAdapter(state, binding, udp)).toMatchObject({ availabilityChanged: true, available: false })
  expect(udp.localAddress).toBe('')
  expect(state.profile.mac).toBeUndefined()
  vi.mocked(networkInterfaces).mockReturnValue({ wired: [{ ...nic, address: '127.0.0.3' }] })
  expect(checkAdapter(state, binding, udp)).toBeUndefined()
  expect(udp.localAddress).toBe('')
  vi.mocked(networkInterfaces).mockReturnValue({ wired: [{ ...nic, netmask: '255.255.255.0' }] })
  expect(checkAdapter(state, binding, udp)).toBeUndefined()
  expect(udp.localAddress).toBe('')
  saveAppSettings(state, { shareMac: false, preferredAdapter: 'wifi', preferredLocalIp: other.address })
  vi.mocked(networkInterfaces).mockReturnValue({ wired: [nic], wifi: [{ ...other, address: '127.0.0.4' }] })
  expect(checkAdapter(state, binding, udp)).toMatchObject({ availabilityChanged: true, available: true })
  expect(udp.localAddress).toBe(nic.address)
  expect(state.profile.mac).toBeUndefined()
})

it.each([
  ['', '', 'Teahouse', '未命名'],
  ['a'.repeat(64), 'b'.repeat(32), 'a'.repeat(64), 'b'.repeat(32)],
  ['a'.repeat(63) + '😀.local', 'b'.repeat(31) + '😀', 'a'.repeat(63), 'b'.repeat(31)]
])('系统主机名或账号异常时仍能生成兼容的发现资料 %s', (host, username, expectedHost, expectedNick) => {
  vi.spyOn(os, 'hostname').mockReturnValue(host)
  const account = os.userInfo()
  vi.spyOn(os, 'userInfo').mockReturnValue({ ...account, username })
  const state = setup()
  expect(state.profile).toMatchObject({ host: expectedHost, nick: expectedNick })
  expect(validateProfile(state.profile)).toBe(true)
})

it.each([false, true])('自动模式默认不轮询系统，公开后接收端可见网卡变化，撤销及重启后不再携带 MAC，超长主机名 %s', async longHost => {
  if (longHost) vi.spyOn(os, 'hostname').mockReturnValue('office-' + 'a'.repeat(58))
  const state = setup()
  const binding = selectAdapter(state.config)
  const sender = new UdpChannel({ port: 0, bindAddress: nic.address, broadcastTargets: [] })
  const receiver = new UdpChannel({ port: 0, bindAddress: nic.address, broadcastTargets: [] })
  const profiles: ProfilePayload['profile'][] = []
  receiver.on('envelope', (env: Envelope<ProfilePayload>) => {
    if (env.type === MSG_TYPES.entry || env.type === MSG_TYPES.profile) profiles.push(env.payload.profile)
  })
  const registry = new PeerRegistry(state.nodeId)
  const discovery = new Discovery({
    udp: sender, registry, profile: state.profile, timings: { sweepInterval: 20 },
    onSweep: () => { if (checkAdapter(state, binding, sender)?.macChanged) discovery.announceProfile() }
  })
  try {
    await Promise.all([sender.start(), receiver.start()])
    registry.touch('peer-2', nic.address, receiver.port, { ...state.profile, nodeId: 'peer-2' })
    vi.mocked(networkInterfaces).mockClear()
    expect(checkAdapter(state, binding, sender)).toBeUndefined()
    expect(networkInterfaces).not.toHaveBeenCalled()
    discovery.start()
    expect(validateProfile(state.profile)).toBe(true)
    discovery.probe(nic.address, receiver.port)
    await expect.poll(() => profiles.at(-1)?.nodeId).toBe(state.nodeId)
    if (longHost) expect(profiles.at(-1)?.host).toBe('office-' + 'a'.repeat(57))
    expect(profiles.at(-1)).not.toHaveProperty('mac')
    saveAppSettings(state, { shareMac: true })
    await expect.poll(() => profiles.at(-1)?.mac).toBe(nic.mac)
    vi.mocked(networkInterfaces).mockReturnValue({ wifi: [other] })
    await expect.poll(() => profiles.at(-1)?.mac).toBe(other.mac)
    const previous = state.profile.profileRev
    saveAppSettings(state, { shareMac: false })
    expect(refreshSharedMac(state, other.mac)).toBe(true)
    discovery.announceProfile()
    await expect.poll(() => profiles.at(-1)?.profileRev).toBe(previous + 1)
    expect(profiles.at(-1)).not.toHaveProperty('mac')
    const reopened = loadAppState(dirs[0], '0.0.0-test')
    expect(refreshSharedMac(reopened, other.mac)).toBe(false)
    expect(reopened.profile).not.toHaveProperty('mac')
  } finally {
    discovery.stop()
    await Promise.all([sender.stop(), receiver.stop()])
  }
})

it('地址变化时即使配置暂不可写也清除旧地址，恢复写入后只更新一次版本', () => {
  const state = setup()
  saveAppSettings(state, { shareMac: true })
  refreshSharedMac(state, nic.mac)
  const { configPath, profile: { profileRev } } = state
  state.configPath = join(dirs[0], 'unwritable')
  mkdirSync(state.configPath)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  expect(refreshSharedMac(state, other.mac)).toBe(true)
  expect(warn).toHaveBeenCalled()
  expect(state.profile.mac).toBeUndefined()
  expect(state.config.profileRev).toBe(profileRev)
  state.configPath = configPath
  expect(refreshSharedMac(state, other.mac)).toBe(true)
  expect(state.profile).toMatchObject({ profileRev: profileRev + 1, mac: other.mac })
})
