import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function npm(args) {
  const label = 'npm ' + args.join(' ')
  console.time(label)
  return new Promise((accept, reject) => {
    const child = spawn('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' })
    child.on('error', reject)
    child.on('close', (code, signal) => {
      console.timeEnd(label)
      if (code === 0) accept()
      else reject(new Error(label + ' failed (' + (signal ?? code) + ')'))
    })
  })
}

// 类型检查只读。数据库自检与打包均写入 out，必须依次执行。
export async function verify(run = npm) {
  const results = await Promise.allSettled([
    run(['run', 'typecheck']),
    (async () => {
      // 每个测试文件仍有独立的 VM 上下文，复用工作线程以减少进程启动开销。
      await run(['test', '--', '--pool=vmThreads'])
      await run(['run', 'test:db'])
      await run(['run', 'build'])
    })()
  ])
  const failures = results.filter(result => result.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(f => f.reason), 'CI verification failed')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verify()
