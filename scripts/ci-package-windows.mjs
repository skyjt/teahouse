import { spawn } from 'node:child_process'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkNativeWinArch } from './check-native-win-arch.cjs'

const arch = process.argv[2]
if (process.argv.length !== 3 || !['x64', 'ia32'].includes(arch)) {
  console.error('Usage: node scripts/ci-package-windows.mjs x64|ia32')
  process.exit(2)
}

const root = fileURLToPath(new URL('../', import.meta.url))
const builder = createRequire(import.meta.url).resolve('electron-builder/cli.js')
const bundle = join(root, 'release', arch === 'x64' ? 'win-unpacked' : 'win-ia32-unpacked')

function run(script, ...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: root, stdio: 'inherit' })
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new Error(`${script} failed (${signal ?? code})`))
    })
  })
}

// The directory build performs afterPack and app signing. Both installers reuse it.
// The Win32 job runs on x64, so only the native target can reuse npm's checked distribution.
const runtime = process.arch === arch ? ['--config.electronDist=node_modules/electron/dist'] : []
await run(builder, '--win', '--dir', `--${arch}`, '--publish', 'never', ...runtime)
checkNativeWinArch(join(bundle, 'resources/app.asar.unpacked/node_modules/better-sqlite3/build/Release/better_sqlite3.node'), arch)

// NSIS may add resources/elevate.exe. Finish copying before it modifies the directory.
const copy = await mkdtemp(join(tmpdir(), 'teahouse-win-'))
try {
  await cp(bundle, copy, { recursive: true })
  const results = await Promise.allSettled([
    run(builder, '--win', `nsis:${arch}`, `portable:${arch}`, '--prepackaged', bundle, '--publish', 'never'),
    run('scripts/test-nwt-desktop-images.mjs', join(copy, 'Teahouse.exe'), join(copy, 'resources', 'nwt'))
  ])
  for (const result of results) {
    if (result.status === 'rejected') {
      console.error(result.reason)
      process.exitCode = 1
    }
  }
} finally {
  await rm(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
}
