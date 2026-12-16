import { describe, expect, it } from 'vitest'
import { adapterLabelParts, adapterOptions } from './adapter-options'

describe('设置中的网卡列表', () => {
  const networkInterfaces = [
    { name: '办公网', address: '10.1.1.1', mac: '02:00:00:00:00:01' },
    { name: '办公网', address: '10.1.1.2', mac: '02:00:00:00:00:01' },
    { name: '测试网', address: '10.1.1.2', mac: '' }
  ]
  const select = (preferredAdapter: string, preferredLocalIp: string) =>
    adapterOptions({ preferredAdapter, preferredLocalIp, networkInterfaces })

  it('同一网卡多个地址与不同网卡相同地址均能区分，允许切换回自动', () => {
    const { options, selected } = select('办公网', '10.1.1.2')
    expect(new Set(options.map(o => o.value)).size).toBe(4)
    expect(selected).toBe(options[2])
    expect(select('', '').selected).toMatchObject({ preferredAdapter: '', preferredLocalIp: '', disabled: false })
  })

  it('同一网卡换址后显示新地址，离线网卡保留为禁用选项，不误用同 IP 的其他网卡', () => {
    expect(select('测试网', '10.1.1.1').selected.preferredLocalIp).toBe('10.1.1.2')
    const { options, selected } = select('已拔出', '10.1.1.1')
    expect(options).toContain(selected)
    expect(selected).toMatchObject({ preferredAdapter: '已拔出', disabled: true })
    expect(options[0]).toMatchObject({ preferredAdapter: '', disabled: false })
  })

  it('同 IP、同前缀的长名称保留末尾编号和完整提示，选中的仍是指定网卡', () => {
    const name = 'Hyper-V Virtual Ethernet Adapter (办公网) #1'
    const cards = ['1', '2'].map(n => ({ ...networkInterfaces[0], name: name + n }))
    const { selected, options } = adapterOptions({
      preferredAdapter: cards[1].name, preferredLocalIp: cards[1].address, networkInterfaces: cards
    })
    expect(selected).toBe(options[2])
    const parts = options.slice(1).map(option => adapterLabelParts(option.label))
    expect(parts.map(([, tail]) => tail)).toEqual([' #11', ' #12'])
    expect(parts.map(pair => pair.join(''))).toEqual(cards.map(card => card.address + ' · ' + card.name))
  })

  it('自动、短网卡名不拆分，长中文名保留末尾的非 ASCII 字符', () => {
    for (const label of ['自动选择', '10.1.1.1 · 办公网', '不可用 · WLAN']) {
      expect(adapterLabelParts(label)).toEqual([label, ''])
    }
    const label = '10.1.1.2 · 虚拟专用网络🖥测试办公网'
    expect(adapterLabelParts(label)).toEqual(['10.1.1.2 · 虚拟专用网络', '🖥测试办公网'])
  })
})
