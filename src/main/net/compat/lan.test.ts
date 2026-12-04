import { expect, it } from 'vitest'
import { lanSubnets, onLan } from './lan'

it('uses all directed broadcasts, excluding interface addresses, subnet endpoints and unrelated networks', () => {
  const subnets = lanSubnets([
    { address: '172.20.18.33', netmask: '255.255.0.0' },
    { address: '192.168.23.3', netmask: '255.255.255.0' }
  ])
  expect(subnets.map(n => n.broadcast)).toEqual(['172.20.255.255', '192.168.23.255'])
  expect(['172.20.90.3', '192.168.23.92'].every(ip => onLan(ip, subnets))).toBe(true)
  expect(['172.20.0.0', '172.20.255.255', '172.20.18.33', '192.168.24.1'].some(ip => onLan(ip, subnets))).toBe(false)
})

it('handles point-to-point links and host routes without sending invalid broadcasts', () => {
  const subnets = lanSubnets([{ address: '192.0.2.4', netmask: '255.255.255.254' },
    { address: '198.51.100.9', netmask: '255.255.255.255' }, { address: '10.0.0.1', netmask: '0.0.0.0' }])
  expect(subnets.map(n => n.broadcast)).toEqual([undefined, undefined])
  expect(onLan('192.0.2.5', subnets)).toBe(true)
  expect(onLan('198.51.100.9', subnets)).toBe(false)
})
