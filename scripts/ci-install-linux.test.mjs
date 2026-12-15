import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('Linux 拆分安装覆盖锁文件中的安装钩子，better-sqlite3 只强制重建一次', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
  const script = readFileSync('scripts/ci-install-linux.sh', 'utf8')
  const hooks = Object.entries(lock.packages)
    .filter(([name, pkg]) => name && pkg.hasInstallScript && (!pkg.os || pkg.os.includes('linux')))
    .map(([name]) => name.replace(/^node_modules\//, ''))
  const replayed = script.match(/^npm rebuild (.+)$/m)[1].split(' ')
  expect([...replayed, 'better-sqlite3'].sort()).toEqual(hooks.sort())
  expect(script).toMatch(/^npm ci .*--ignore-scripts/m)
  const native = readFileSync('scripts/rebuild-linux-native.sh', 'utf8')
  expect(script.match(/^bash scripts\/rebuild-linux-native.sh$/gm)).toHaveLength(1)
  expect(native.match(/^npm_config_build_from_source=true npm run rebuild:electron /gm)).toHaveLength(1)
  expect(native).toMatch(/^node scripts\/check-native-glibc.cjs /m)
})

it('ARM64 共享安装和验证脚本后仍执行应用冒烟与成品基线校验', () => {
  const script = readFileSync('scripts/ci-linux-arm64.sh', 'utf8')
  expect(script).toMatch(/bash scripts\/ci-install-linux\.sh\s+node scripts\/ci-verify\.mjs/)
  expect(script).toContain('PANTRY_SMOKE=1 electron . --no-sandbox')
  expect(script).toContain('better_sqlite3.node" GLIBC_2.17')
  expect(script).toContain('PANTRY_SMOKE=1 xvfb-run -a "$installed/pantry" --no-sandbox')
})

it.skipIf(process.platform !== 'linux')('Linux 原生缓存仅在 Actions 下复用，架构、glibc 或 Electron 不匹配时重建', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'teahouse-native-'))
  try {
    const file = (path) => join(cwd, path)
    const write = (path, data) => writeFileSync(file(path), data, { mode: 0o755 })
    const native = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node'
    for (const dir of ['scripts', 'node_modules/.bin', 'node_modules/better-sqlite3/build/Release']) {
      mkdirSync(file(dir), { recursive: true })
    }
    for (const path of ['scripts/ci-install-linux.sh', 'scripts/check-native-glibc.cjs']) {
      copyFileSync(path, file(path))
    }
    // 只替代耗时的安装、编译及对测试二进制的读取。沿用实际基线检查脚本。
    write('npm', '#!/bin/sh\nexit 0')
    write('readelf', '#!/bin/sh\necho "Machine: $TEST_MACHINE"')
    write('strings', '#!/bin/sh\necho "$TEST_GLIBC"')
    write('node_modules/.bin/electron', '#!/bin/sh\ntest "$ELECTRON_RUN_AS_NODE" = 1 && test -z "$TEST_ABI_ERROR"')
    write('scripts/rebuild-linux-native.sh', `echo rebuilt; echo native > "${native}"`)
    const run = (overrides = {}) => execFileSync('bash', ['scripts/ci-install-linux.sh'], {
      cwd, encoding: 'utf8', stdio: 'pipe',
      env: {
        ...process.env, PATH: `${cwd}:${process.env.PATH}`, GITHUB_ACTIONS: 'true',
        TEST_MACHINE: process.arch === 'arm64' ? 'AArch64' : 'X86-64',
        TEST_GLIBC: process.arch === 'arm64' ? 'GLIBC_2.17' : 'GLIBC_2.28',
        ...overrides
      }
    }).trim()
    expect(run()).toContain('rebuilt')
    expect(readFileSync(file('.cache/linux-native/better_sqlite3.node'), 'utf8').trim()).toBe('native')
    write(native, 'stale')
    expect(run()).toContain('已验证并复用')
    expect(readFileSync(file(native), 'utf8').trim()).toBe('native')
    expect(run({ GITHUB_ACTIONS: 'false' })).toContain('rebuilt')
    expect(run({ TEST_MACHINE: 'wrong' })).toContain('rebuilt')
    expect(run({ TEST_GLIBC: process.arch === 'arm64' ? 'GLIBC_2.18' : 'GLIBC_2.29' })).toContain('rebuilt')
    expect(run({ TEST_ABI_ERROR: '1' })).toContain('rebuilt')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}, 15000)
