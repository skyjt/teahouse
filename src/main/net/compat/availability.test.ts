import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { createServer, type Server } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import {
  inspectNwtAvailability,
  isCanonicalClientImage,
  parsePosixProcessList,
  parseWindowsTasklist,
  probeFixedPort,
  selectWineClientPids,
  wineRunsClient
} from './availability'

const noProcesses = async (): Promise<'clear'> => 'clear'

async function bindUdp(): Promise<UdpSocket> {
  const socket = createSocket('udp4')
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', () => resolve())
  })
  return socket
}

function closeUdp(socket: UdpSocket): Promise<void> {
  return new Promise(resolve => socket.close(() => resolve()))
}

async function listenTcp(address: string): Promise<Server> {
  const server = createServer(socket => socket.destroy())
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, address, () => resolve())
  })
  return server
}

function closeTcp(server: Server): Promise<void> {
  return new Promise(resolve => server.close(() => resolve()))
}

describe('NWT availability process recognition', () => {
  it('recognizes canonical images in Windows CSV and POSIX process output', () => {
    expect(isCanonicalClientImage('ShiYeLine.exe')).toBe(true)
    expect(isCanonicalClientImage('内网通.exe')).toBe(true)
    expect(isCanonicalClientImage('NeiWangTong.exe')).toBe(true)
    expect(isCanonicalClientImage('NeiWangTong')).toBe(true)
    expect(isCanonicalClientImage('shiyeline-updater.exe')).toBe(false)
    expect(isCanonicalClientImage('TeahouseNwtTest')).toBe(false)
    expect(isCanonicalClientImage('endpoint.py')).toBe(false)

    const windows = [
      '"notepad.exe","100","Console","1","10,000 K"',
      '"shiyeline.exe","1234","Console","1","20,000 K"'
    ].join('\r\n')
    expect(parseWindowsTasklist(windows)).toEqual(['notepad.exe', 'shiyeline.exe'])
    expect((parseWindowsTasklist(windows) ?? []).some(isCanonicalClientImage)).toBe(true)
    expect(parseWindowsTasklist('"内网通.exe","1234","Console","1","20,000 K"')).toEqual(['内网通.exe'])
    expect(parseWindowsTasklist('INFO: No tasks are running which match the specified criteria.')).toBeNull()

    const posix = '  12 /opt/nwt/ShiYeLine.exe\n  13 /usr/bin/notepad.exe\n  14 C:\\Program Files\\NeiWangTong.exe\n'
    expect(parsePosixProcessList(posix)).toEqual([
      { pid: 12, comm: '/opt/nwt/ShiYeLine.exe' },
      { pid: 13, comm: '/usr/bin/notepad.exe' },
      { pid: 14, comm: 'C:\\Program Files\\NeiWangTong.exe' }
    ])
    expect(selectWineClientPids(parsePosixProcessList(posix) ?? []).direct).toBe(true)
  })

  it('recognizes only Wine loaders whose executable is the client', () => {
    expect(wineRunsClient('wine64-preloader C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe')).toBe(true)
    expect(wineRunsClient('wine-preloader C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe')).toBe(true)
    expect(wineRunsClient('"/opt/cxoffice/bin/wine" "C:\\Program Files\\内网通.exe"')).toBe(true)
    expect(wineRunsClient('wine notepad.exe C:\\path\\ShiYeLine.exe')).toBe(false)
    expect(wineRunsClient('wine /tmp/ShiYeLine.exe.bak C:\\ShiYeLine.exe')).toBe(false)
    expect(wineRunsClient('wine /bin/sh -c C:\\ShiYeLine.exe')).toBe(false)
    expect(wineRunsClient('wineserver -w')).toBe(false)
    expect(wineRunsClient('C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe')).toBe(true)
    expect(wineRunsClient('"C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe"')).toBe(true)
    expect(wineRunsClient('/opt/home brew/bin/wine C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe')).toBe(true)
    expect(wineRunsClient('"/opt/home brew/bin/wine" "C:\\Program Files (x86)\\Nwt\\内网通.exe" --minimized')).toBe(true)
    expect(wineRunsClient('C:\\Program Files (x86)\\Nwt\\ShiYeLine.exe.bak')).toBe(false)
    expect(wineRunsClient('C:\\Windows\\notepad.exe C:\\Program Files\\ShiYeLine.exe')).toBe(false)
    expect(wineRunsClient('wine C:\\Program Files\\ShiYeLine2.exe')).toBe(false)
    expect(wineRunsClient('/bin/sh -c wine C:\\ShiYeLine.exe')).toBe(false)
  })
})

describe('NWT availability probes', () => {
  it('fails closed when process inspection fails even if every port is free', async () => {
    const failing = async (): Promise<'unavailable'> => 'unavailable'
    await expect(inspectNwtAvailability('native', failing, async () => 'free')).resolves.toBe('check-unavailable')
    await expect(inspectNwtAvailability('ipmsg', failing, async () => 'free')).resolves.toBe('check-unavailable')
    await expect(inspectNwtAvailability('native', async () => { throw new Error('enum failed') }, async () => 'free')).resolves.toBe('check-unavailable')
    await expect(inspectNwtAvailability('native', noProcesses, async () => { throw new Error('probe failed') })).resolves.toBe('check-unavailable')
  })

  it('reports a real UDP collision and permits hot rebind after release', async () => {
    const blocker = await bindUdp()
    const port = blocker.address().port
    const probeActualCollision = async (): Promise<'free' | 'busy' | 'unavailable'> => probeFixedPort('udp', port)
    try {
      await expect(inspectNwtAvailability('native', noProcesses, probeActualCollision)).resolves.toBe('udp-9011-busy')
    } finally {
      await closeUdp(blocker)
    }
    await expect(inspectNwtAvailability('native', noProcesses, probeActualCollision)).resolves.toBeNull()
  })

  it.each(['127.0.0.1', '0.0.0.0'])('reports a real TCP collision only for the IPMSG mode requirement on %s', async host => {
    const blocker = await listenTcp(host)
    const address = blocker.address()
    if (!address || typeof address === 'string') throw new Error('missing test port')
    const probe = vi.fn(async (kind: 'udp' | 'tcp') => kind === 'tcp' ? probeFixedPort('tcp', address.port) : 'free' as const)
    const seen: Array<'udp' | 'tcp'> = []
    const recording = async (kind: 'udp' | 'tcp', _port: number): Promise<'free' | 'busy' | 'unavailable'> => {
      seen.push(kind)
      return probe(kind)
    }
    try {
      await expect(inspectNwtAvailability('native', noProcesses, recording)).resolves.toBeNull()
      expect(seen).not.toContain('tcp')
      seen.length = 0
      await expect(inspectNwtAvailability('ipmsg', noProcesses, recording)).resolves.toBe('tcp-2425-busy')
      expect(seen).toContain('tcp')
    } finally {
      await closeTcp(blocker)
    }
  })

  it('maps process detection before any port probe and probe errors to fail-closed states', async () => {
    const probe = vi.fn(async (): Promise<'free'> => 'free')
    await expect(inspectNwtAvailability('native', async () => 'client-running', probe)).resolves.toBe('client-running')
    expect(probe).not.toHaveBeenCalled()
    await expect(inspectNwtAvailability('native', noProcesses, async () => 'unavailable')).resolves.toBe('check-unavailable')
    await expect(inspectNwtAvailability('native', noProcesses, async () => 'free')).resolves.toBeNull()
  })
})

it('rejects malformed process tables instead of treating them as safe', () => {
  expect(parsePosixProcessList('not a process table')).toBeNull()
  expect(parsePosixProcessList('')).toBeNull()
  expect(parsePosixProcessList('   \n')).toBeNull()
  expect(parseWindowsTasklist('not a csv image table')).toBeNull()
  expect(parseWindowsTasklist('')).toBeNull()
})


it('reports the fixed UDP 9011 wildcard probe as busy for a preexisting owner or a temporary harness holder', async () => {
  const initial = await probeFixedPort('udp', 9011)
  if (initial === 'busy') {
    expect(initial).toBe('busy')
    return
  }
  expect(initial).toBe('free')
  const holder = createSocket('udp4')
  await new Promise<void>((resolve, reject) => {
    holder.once('error', reject)
    holder.bind({ port: 9011, address: '0.0.0.0', exclusive: true }, () => resolve())
  })
  try {
    await expect(probeFixedPort('udp', 9011)).resolves.toBe('busy')
  } finally {
    await closeUdp(holder)
  }
})
