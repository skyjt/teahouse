import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { open, rename, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, join, basename } from 'node:path'

/** 原子写：临时文件 + rename，避免断电/崩溃留下半截 JSON（tech-design §1） */
export function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = join(dirname(filePath), `.${basename(filePath)}.tmp`)
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  renameSync(tmp, filePath)
}

/** 在同一目录内完成写入后再替换用户选择的文件。 */
export async function atomicWriteFile(filePath: string, data: Uint8Array): Promise<void> {
  const tmp = join(dirname(filePath), `.teahouse-${randomUUID()}.tmp`)
  const file = await open(tmp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(data)
    } finally {
      await file.close()
    }
    await rename(tmp, filePath)
  } catch (error) {
    await rm(tmp, { force: true })
    throw error
  }
}
