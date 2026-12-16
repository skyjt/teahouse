import { ref, shallowRef } from 'vue'
import { IMAGE_FILE_EXTENSIONS } from '../../../shared/media'

const clipboardImageMimes = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/x-ms-bmp'])
export function isAttachmentImage(name: string, type = ''): boolean {
  const lower = name.toLowerCase()
  return clipboardImageMimes.has(type) || IMAGE_FILE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

export interface DraftAttachment {
  name: string
  size: number
  path: string
  file: Blob | null
  /** 只在提交中存在，切换编辑器时随原项移交结果。 */
  pending?: Promise<boolean>
}

export interface PendingAttachment extends DraftAttachment {
  id: number
  image: boolean
  preview: string
}

/** 只保存本地草稿。发送能力由调用方注入，粘贴时不会触发授权或传输。 */
export function usePendingAttachments(urls = URL) {
  const items = shallowRef<PendingAttachment[]>([])
  const busy = ref(false)
  const failed = ref(false)
  const selecting = ref(false)
  let nextId = 0
  let generation = 0
  const token = (): number => generation
  const isCurrent = (value: number): boolean => value === generation
  function add(file: Blob | null, name: string, path = '', size = file?.size ?? 0): void {
    restore({ file, name, path, size })
  }
  function restore(source: DraftAttachment): void {
    const { file, name, path, size, pending } = source
    if (!file && !path) return
    if (path && items.value.some(item => item.path === path)) return
    // 无路径的剪贴板图片可能没有扩展名。仍按扩展名判断有路径的文件，保持原发送方式。
    const image = isAttachmentImage(name, path ? '' : file?.type)
    const item: PendingAttachment = {
      id: ++nextId, name, size, path, file, image, pending,
      preview: image && file ? urls.createObjectURL(file) : ''
    }
    items.value = [...items.value, item]
    if (!pending) return
    // 串行队列只会有一项在途。重新打开只接回结果，不重复申请授权或发送。
    busy.value = true
    const run = generation
    void pending.then(sent => {
      if (!isCurrent(run)) return
      busy.value = false
      item.pending = undefined
      if (sent) discard(new Set([item.id]))
      else failed.value = items.value.includes(item)
    })
  }
  function discard(ids: ReadonlySet<number>): void {
    items.value = items.value.filter(item => {
      if (!ids.has(item.id)) return true
      if (item.preview) urls.revokeObjectURL(item.preview)
      return false
    })
    if (!items.value.length) failed.value = false
  }
  function removeMany(ids: readonly number[]): void {
    if (busy.value) return
    discard(new Set(ids))
    selecting.value = false
  }
  function remove(id: number): void { removeMany([id]) }
  function clear(): void {
    generation++
    for (const item of items.value) if (item.preview) urls.revokeObjectURL(item.preview)
    items.value = []
    selecting.value = false
    busy.value = false
    failed.value = false
  }
  async function send(
    submit: (item: PendingAttachment, valid: () => boolean) => Promise<boolean>,
    before?: () => Promise<boolean>
  ): Promise<void> {
    if (busy.value || selecting.value) return
    busy.value = true
    failed.value = false
    const run = generation
    const batch = [...items.value]
    const valid = (): boolean => run === generation
    try {
      if (before && !(await before())) { if (valid()) failed.value = true; return }
      for (const item of batch) {
        if (!valid()) break
        item.pending = submit(item, valid).catch(() => false)
        const sent = await item.pending
        item.pending = undefined
        if (!sent) { if (valid()) failed.value = true; break }
        if (valid()) discard(new Set([item.id]))
      }
    } catch { if (valid()) failed.value = true }
    finally { if (valid()) busy.value = false }
  }
  return { items, busy, failed, selecting, add, restore, remove, removeMany, clear, send, token, isCurrent }
}
