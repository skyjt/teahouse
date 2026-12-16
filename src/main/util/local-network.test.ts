import { networkInterfaces } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { adapterSettings, adapterStatus, listLocalAdapters, selectAdapter, validAdapterSelection } from './local-network'

vi.mock('node:os', async original => ({ ...await original<typeof import('node:os')>(), networkInterfaces: vi.fn() }))

const wifi = { name: 'WLAN', address: '192.168.1.8', netmask: '255.255.255.0', mac: '20:11:22:33:44:55' }
const wired = { name: '有线连接', address: '10.0.3.17', netmask: '255.255.255.0', mac: '20:aa:bb:cc:dd:ee' }
const alias = { ...wired, address: '10.0.3.30' }
const auto = { preferredAdapter: '', preferredLocalIp: '' }
const selected = { preferredAdapter: wired.name, preferredLocalIp: alias.address }

describe('本机网卡', () => {
  it('只展示非回环 IPv4，清理不可用的 MAC，系统查询失败不回退到其他网卡', () => {
    const entry = { ...wifi, family: 'IPv4' as const, cidr: null, internal: false }
    vi.mocked(networkInterfaces).mockReturnValueOnce({
      WLAN: [entry, { ...entry, family: 'IPv6', scopeid: 0, address: '::1' }],
      lo: [{ ...entry, internal: true, address: '127.0.0.1' }],
      pending: [{ ...entry, address: '0.0.0.0' }, { ...entry, netmask: 'unknown' }],
      vpn: [{ ...entry, address: '192.168.8.2', mac: '00:00:00:00:00:00' }]
    })
    expect(listLocalAdapters()).toEqual([wifi, { ...wifi, name: 'vpn', address: '192.168.8.2', mac: '' }])
    vi.mocked(networkInterfaces).mockImplementationOnce(() => { throw new Error('no adapters') })
    expect(selectAdapter(selected).adapter).toBeUndefined()
  })

  it('默认不限制网卡，支持同名多地址；保存后显示和绑定均保持至重启', () => {
    const adapters = [wifi, wired, alias]
    const initial = selectAdapter(auto, adapters)
    expect(initial.adapter).toBeUndefined()
    expect(adapterSettings(initial, selected, adapters)).toMatchObject({
      localIp: wifi.address, localMac: wifi.mac, activeAdapter: wifi.name, adapterRestartRequired: true
    })
    const restarted = selectAdapter(selected, adapters)
    expect(restarted.adapter).toEqual(alias)
    expect(adapterSettings(restarted, selected, adapters)).toMatchObject({
      localIp: alias.address, localMac: alias.mac, activeAdapter: alias.name,
      adapterRestartRequired: false, adapterUnavailable: false
    })
    expect(adapterStatus(initial, [])).toMatchObject({ localIp: '127.0.0.1', adapterUnavailable: false })
    expect(adapterSettings(initial, { preferredAdapter: wifi.name, preferredLocalIp: wifi.address }, adapters))
      .toMatchObject({ adapterRestartRequired: true })
  })

  it('DHCP 换址只在重启时跟随同名网卡，旧 IP 分给其他网卡时禁止跨网回退', () => {
    const newOwner = { ...wifi, address: alias.address }
    expect(selectAdapter(selected, [newOwner, wired]).adapter).toEqual(wired)
    const lost = selectAdapter(selected, [newOwner])
    expect(lost.adapter).toBeUndefined()
    expect(adapterStatus(lost, [newOwner])).toMatchObject({ adapterUnavailable: true, localIp: '', localMac: '' })
    expect(adapterStatus(selectAdapter(selected, [alias]), [newOwner, wired])).toMatchObject({ adapterUnavailable: true })
    expect(validAdapterSelection(wired.name, alias.address, [newOwner, wired])).toBe(false)
    expect(validAdapterSelection(wired.name, wired.address, [newOwner, wired])).toBe(true)
    expect(validAdapterSelection('', '', [])).toBe(true)
  })
})
