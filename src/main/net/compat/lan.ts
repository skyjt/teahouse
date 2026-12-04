import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'

export interface LanInterface { address: string; netmask: string }
export interface LanSubnet { local: number; mask: number; network: number; last: number; broadcast?: string }

function numeric(ip: string): number {
  return ip.split('.').reduce((value, octet) => (value * 256 + Number(octet)), 0) >>> 0
}

export function activeLanInterfaces(): LanInterface[] {
  return Object.values(networkInterfaces()).flatMap(list => (list ?? []).filter(
    (nic: NetworkInterfaceInfo) => !nic.internal && nic.family === 'IPv4'
  ))
}

export function lanSubnets(interfaces: LanInterface[]): LanSubnet[] {
  return interfaces.map(nic => {
    const local = numeric(nic.address), mask = numeric(nic.netmask)
    const network = (local & mask) >>> 0, last = (network | ~mask) >>> 0
    const broadcast = mask < 0xfffffffe && mask !== 0
      ? [last >>> 24, (last >>> 16) & 255, (last >>> 8) & 255, last & 255].join('.') : undefined
    return { local, mask, network, last, broadcast }
  }).filter(nic => nic.mask !== 0)
}

export function onLan(ip: string, subnets: LanSubnet[]): boolean {
  const address = numeric(ip)
  if (subnets.some(nic => nic.local === address)) return false
  return subnets.some(nic => ((address & nic.mask) >>> 0) === nic.network &&
    (nic.mask >= 0xfffffffe || (address !== nic.network && address !== nic.last)))
}
