import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// 发版只改根包版本号。依赖、Electron ABI 或原生构建配置变化仍生成新键。
export function dependencyKey(lock, pkg, npmrc, runtime = process) {
  const normalized = structuredClone(lock)
  delete normalized.version
  delete normalized.packages[''].version
  return createHash('sha256').update(JSON.stringify([
    runtime.platform, runtime.arch, runtime.version, pkg.build.electronVersion,
    pkg.scripts['rebuild:electron'], npmrc, normalized
  ])).digest('hex')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = path => readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
  console.log(dependencyKey(JSON.parse(read('package-lock.json')), JSON.parse(read('package.json')), read('.npmrc')))
}
