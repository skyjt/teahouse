import { execFile } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { createServer, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import type { NwtEnableIssue, NwtMode } from '../../../shared/nwt'
import { IPMSG_PORT } from './ipmsg'
import { NWT_DISCOVERY_PORT } from './native-discovery'

const NWT_ENET_PORT = 9012
const PROCESS_TIMEOUT_MS = 2500
const MAX_PROCESS_OUTPUT = 4 * 1024 * 1024

const ports = {
  native: [['udp', NWT_DISCOVERY_PORT], ['udp', NWT_ENET_PORT]],
  ipmsg: [['udp', IPMSG_PORT], ['tcp', IPMSG_PORT], ['udp', NWT_DISCOVERY_PORT]]
} as const

type PortKind = 'udp' | 'tcp'
export type PortProbe = (kind: PortKind, port: number) => Promise<'free' | 'busy' | 'unavailable'>
export type ProcessEnumerator = () => Promise<'unavailable' | 'clear' | 'client-running'>

const canonicalNames = new Set(['shiyeline.exe', '内网通.exe', 'neiwangtong.exe', 'shiyeline', '内网通', 'neiwangtong'])
const wineNames = new Set(['wine', 'wine64', 'wine-preloader', 'wine64-preloader'])

function basenameBoth(path: string): string {
  const normalized = path.trim().replaceAll('\\', '/')
  return normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
}

export function isCanonicalClientImage(name: string): boolean {
  return canonicalNames.has(basenameBoth(name))
}

function commandArguments(args: string): string[] {
  const result: string[] = []
  for (const match of args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    result.push(match[1] ?? match[2] ?? match[3] ?? '')
  }
  return result
}

function isWineLoaderToken(token: string): boolean {
  const name = basenameBoth(token)
  return wineNames.has(name) || /^wine(?:64)?(?:-preloader)?\.exe$/.test(name)
}

function firstImageFrom(tokens: string[], start: number): string | null {
  if (start >= tokens.length) return null
  let candidate = tokens[start]
  if (!candidate || candidate.startsWith('-')) return null
  for (let i = start; i < tokens.length; i++) {
    if (/\.exe$/i.test(candidate)) return candidate
    if (/\.exe/i.test(candidate)) return null
    if (i + 1 >= tokens.length || tokens[i + 1].startsWith('-')) return null
    candidate += ' ' + tokens[i + 1]
  }
  return null
}

function firstWineExecutable(args: string): string | null {
  const tokens = commandArguments(args)
  if (!tokens.length) return null
  let start = 0
  for (let i = 0; i < tokens.length; i++) {
    if (isWineLoaderToken(tokens[i])) {
      start = i + 1
      break
    }
    if (tokens[i].startsWith('-') || /\.exe/i.test(tokens[i])) break
  }
  return firstImageFrom(tokens, start)
}

export function wineRunsClient(args: string): boolean {
  const executable = firstWineExecutable(args)
  return !!executable && isCanonicalClientImage(executable)
}

export interface PosixProcessRow { pid: number; comm: string }

export function parsePosixProcessList(output: string): PosixProcessRow[] | null {
  if (!output.trim()) return null
  const rows: PosixProcessRow[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line)
    if (!match) return null
    const pid = Number(match[1])
    if (!Number.isSafeInteger(pid) || pid <= 0) return null
    rows.push({ pid, comm: match[2] })
  }
  return rows
}

export function selectWineClientPids(rows: PosixProcessRow[]): { direct: boolean; winePids: number[] } {
  const winePids: number[] = []
  for (const row of rows) {
    const name = basenameBoth(row.comm)
    if (canonicalNames.has(name)) return { direct: true, winePids: [] }
    if (wineNames.has(name) || /^wine(?:64)?(?:-preloader)?\.exe$/.test(name)) winePids.push(row.pid)
  }
  return { direct: false, winePids }
}

export function parseWindowsTasklist(output: string): string[] | null {
  const names: string[] = []
  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue
    const match = /^"((?:[^"]|"")+)",/.exec(line)
    if (!match) return null
    names.push(match[1].replaceAll('""', '"'))
  }
  return names.length ? names : null
}

function execText(command: string, args: string[]): Promise<string | null> {
  return new Promise(resolve => {
    try {
      execFile(command, args, {
        timeout: PROCESS_TIMEOUT_MS,
        maxBuffer: MAX_PROCESS_OUTPUT,
        windowsHide: true
      }, (error, stdout) => {
        if (error) resolve(null)
        else resolve(stdout)
      })
    } catch { resolve(null) }
  })
}

async function enumerateWindowsClient(): Promise<'unavailable' | 'clear' | 'client-running'> {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const output = await execText(join(root, 'System32', 'tasklist.exe'), ['/FO', 'CSV', '/NH'])
  if (output === null) return 'unavailable'
  const names = parseWindowsTasklist(output)
  if (!names) return 'unavailable'
  return names.some(isCanonicalClientImage) ? 'client-running' : 'clear'
}

function parsePidArguments(output: string): Map<number, string> | null {
  if (!output.trim()) return null
  const result = new Map<number, string>()
  let pid: number | null = null
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s*(.*)$/.exec(line)
    if (match) {
      pid = Number(match[1])
      result.set(pid, match[2] ?? '')
    } else if (pid !== null && line.trim()) {
      result.set(pid, (result.get(pid) ?? '') + ' ' + line.trim())
    }
  }
  return result
}

async function readPosixRows(command: string): Promise<PosixProcessRow[] | null> {
  const output = await execText(command, ['-axww', '-o', 'pid=,comm='])
  return output === null ? null : parsePosixProcessList(output)
}

async function enumeratePosixClient(): Promise<'unavailable' | 'clear' | 'client-running'> {
  let command = '/bin/ps'
  let rows = await readPosixRows(command)
  if (rows === null) {
    command = '/usr/bin/ps'
    rows = await readPosixRows(command)
  }
  if (!rows) return 'unavailable'
  let found = selectWineClientPids(rows)
  if (found.direct) return 'client-running'
  if (!found.winePids.length) return 'clear'

  for (let attempt = 0; attempt < 2; attempt++) {
    const argsOutput = await execText(command, ['-ww', '-p', found.winePids.join(','), '-o', 'pid=,args='])
    const argsRows = argsOutput === null ? null : parsePidArguments(argsOutput)
    const present = argsRows ? found.winePids.filter(pid => argsRows.has(pid)) : []
    if (argsRows && present.length) {
      const missing = found.winePids.filter(pid => !argsRows.has(pid))
      if (missing.length) {
        const refreshedRows = await readPosixRows(command)
        if (!refreshedRows) return 'unavailable'
        if (missing.some(pid => refreshedRows.some(row => row.pid === pid))) return 'unavailable'
      }
      let sawEmpty = false
      for (const pid of present) {
        const args = argsRows.get(pid) ?? ''
        if (!args.trim()) sawEmpty = true
        else if (wineRunsClient(args)) return 'client-running'
      }
      return sawEmpty ? 'unavailable' : 'clear'
    }

    if (attempt === 0) {
      const refreshedRows = await readPosixRows(command)
      if (refreshedRows) {
        const refreshed = selectWineClientPids(refreshedRows)
        if (refreshed.direct) return 'client-running'
        if (!refreshed.winePids.length) return 'clear'
        rows = refreshedRows
        found = refreshed
        continue
      }
    }
    return 'unavailable'
  }
  return 'unavailable'
}

export const defaultProcessEnumerator: ProcessEnumerator = () =>
  process.platform === 'win32' ? enumerateWindowsClient() : enumeratePosixClient()

async function probeAddress(kind: PortKind, port: number, address: string): Promise<'free' | 'busy' | 'unavailable'> {
  try {
    if (kind === 'udp') {
      const socket = createSocket({ type: 'udp4', reuseAddr: false })
      return await new Promise(resolve => {
        let settled = false
        const finish = (result: 'free' | 'busy' | 'unavailable') => {
          if (settled) return
          settled = true
          try { socket.close(() => resolve(result)) } catch { resolve(result) }
        }
        socket.once('error', error => {
          finish((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'busy' : 'unavailable')
        })
        try {
          socket.bind(port, address, () => finish('free'))
        } catch {
          finish('unavailable')
        }
      })
    }
    const server = createServer(socket => socket.destroy())
    return await new Promise(resolve => {
      let settled = false
      const finish = (result: 'free' | 'busy' | 'unavailable') => {
        if (settled) return
        settled = true
        if (!server.listening) { resolve(result); return }
        server.close(() => resolve(result))
      }
      server.once('error', error => {
        finish((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'busy' : 'unavailable')
      })
      try {
        server.listen({ port, host: address, exclusive: true }, () => finish('free'))
      } catch {
        finish('unavailable')
      }
    })
  } catch {
    return 'unavailable'
  }
}

export async function probeFixedPort(kind: PortKind, port: number): Promise<'free' | 'busy' | 'unavailable'> {
  const wildcard = await probeAddress(kind, port, '0.0.0.0')
  if (wildcard !== 'free' || process.platform !== 'win32') return wildcard
  // Winsock can accept a wildcard bind while another socket owns a specific IPv4 address.
  try {
    const addresses = new Set<string>(['127.0.0.1'])
    for (const entries of Object.values(networkInterfaces())) {
      for (const { address } of entries ?? []) {
        if (isIPv4(address)) addresses.add(address)
      }
    }
    for (const address of addresses) {
      const state = await probeAddress(kind, port, address)
      if (state !== 'free') return state
    }
    return 'free'
  } catch {
    return 'unavailable'
  }
}

function issueForPort(mode: NwtMode, kind: PortKind, port: number): NwtEnableIssue {
  if (port === NWT_DISCOVERY_PORT) return 'udp-9011-busy'
  if (port === NWT_ENET_PORT) return 'udp-9012-busy'
  if (mode === 'ipmsg' && port === IPMSG_PORT) return kind === 'udp' ? 'udp-2425-busy' : 'tcp-2425-busy'
  return 'check-unavailable'
}

export async function inspectNwtAvailability(
  mode: NwtMode,
  enumerateProcesses: ProcessEnumerator = defaultProcessEnumerator,
  probePort: PortProbe = probeFixedPort
): Promise<NwtEnableIssue | null> {
  let processState: Awaited<ReturnType<ProcessEnumerator>>
  try {
    processState = await enumerateProcesses()
  } catch {
    return 'check-unavailable'
  }
  if (processState === 'client-running') return 'client-running'
  if (processState === 'unavailable') return 'check-unavailable'
  for (const [kind, port] of ports[mode]) {
    let state: Awaited<ReturnType<PortProbe>>
    try {
      state = await probePort(kind, port)
    } catch {
      return 'check-unavailable'
    }
    if (state === 'busy') return issueForPort(mode, kind, port)
    if (state === 'unavailable') return 'check-unavailable'
  }
  return null
}

export async function checkNwtAvailability(mode: NwtMode): Promise<NwtEnableIssue | null> {
  return inspectNwtAvailability(mode)
}
