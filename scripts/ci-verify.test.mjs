import { describe, expect, it } from 'vitest'
import { dependencyKey } from './ci-cache-key.mjs'
import { verify } from './ci-verify.mjs'

describe('跨版本缓存', () => {
  const pkg = { build: { electronVersion: '22.3.27' }, scripts: { 'rebuild:electron': 'rebuild' } }
  const lock = {
    version: '1.0.0',
    packages: { '': { version: '1.0.0' }, 'node_modules/a': { version: '2.0.0' } }
  }
  const runtime = { platform: 'linux', arch: 'x64', version: 'v18.20.8' }
  const base = dependencyKey(lock, pkg, '', runtime)
  it('仅升级应用版本能复用缓存，原锁文件不变', () => {
    const next = { ...lock, version: '1.1.0-beta.1', packages: { ...lock.packages, '': { version: '1.1.0-beta.1' } } }
    expect(dependencyKey(next, pkg, '', runtime)).toBe(base)
    expect(next.packages[''].version).toBe(next.version)
    expect(lock.version).toBe('1.0.0')
  })
  it('依赖、架构、Electron 或安装环境变化会失效', () => {
    const updated = { ...lock, packages: { ...lock.packages, 'node_modules/a': { version: '2.1.0' } } }
    expect(dependencyKey(updated, pkg, '', runtime)).not.toBe(base)
    expect(dependencyKey(lock, pkg, '', { ...runtime, arch: 'arm64' })).not.toBe(base)
    expect(dependencyKey(lock, { ...pkg, build: { electronVersion: '22.3.28' } }, '', runtime)).not.toBe(base)
    expect(dependencyKey(lock, pkg, 'target=22.3.28', runtime)).not.toBe(base)
  })
})

describe('并行验证', () => {
  it('类型检查和单测可重叠，数据库自测结束后才写构建目录', async () => {
    const seen = []
    let resume
    const types = new Promise(resolve => { resume = resolve })
    const checked = verify(async args => {
      seen.push(args.join(' '))
      if (args[1] === 'typecheck') await types
    })
    expect(seen).toEqual(['run typecheck', 'test -- --pool=vmThreads'])
    resume()
    await checked
    expect(seen).toEqual(['run typecheck', 'test -- --pool=vmThreads', 'run test:db', 'run build'])
  })

  it.each(['typecheck', 'test', 'test:db', 'build'])('%s 失败会阻止打包', async failed => {
    const seen = []
    await expect(verify(async args => {
      const step = args[0] === 'test' ? 'test' : args.at(-1)
      seen.push(step)
      if (step === failed) throw new Error(step)
    })).rejects.toThrow('CI verification failed')
    if (failed === 'test' || failed === 'test:db') expect(seen).not.toContain('build')
  })
})
