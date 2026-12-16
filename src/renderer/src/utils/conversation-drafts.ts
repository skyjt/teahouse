import { markRaw, reactive, shallowReactive, watch, type Ref } from 'vue'
import type { DraftAttachment, usePendingAttachments } from './pending-attachments'

interface DraftText {
  text: string
  mentionIds?: string[]
  replyToId?: string | null
}

interface Editor {
  draft: Ref<string>
  mentionIds?: Ref<string[]>
  replyToId?: Ref<string | null>
  attachments: ReturnType<typeof usePendingAttachments>
}

interface DraftSlot {
  editor?: Editor
  saved?: DraftText & { attachments?: DraftAttachment[] }
  sending: number
}

function writeText(editor: Editor, value?: DraftText): void {
  editor.draft.value = value?.text ?? ''
  if (editor.mentionIds) editor.mentionIds.value = value?.mentionIds ?? []
  if (editor.replyToId) editor.replyToId.value = value?.replyToId ?? null
}

function readText(editor: Editor): DraftText {
  return {
    text: editor.draft.value,
    mentionIds: editor.mentionIds?.value.slice(),
    replyToId: editor.replyToId?.value
  }
}

/** 每个 store 独立持有。在编辑器里直接输入，列表只订阅草稿有无，切走才保存内存快照。 */
export function createConversationDrafts() {
  const ids = reactive(new Set<string>())
  const slots = new Map<string, DraftSlot>()
  // 独立的格式化编辑器不占用输入栏草稿，也不随切换会话清空。
  const formatted = shallowReactive(new Map<string, string>())
  const formattedIds = reactive(new Set<string>())

  function update(key: string, present: boolean): void {
    if (present) ids.add(key)
    else ids.delete(key)
  }

  function releaseEmpty(key: string, slot: DraftSlot): void {
    if (!slot.editor && !slot.saved && !slot.sending) slots.delete(key)
  }

  function save(key: string, slot: DraftSlot, text: DraftText, attachments: DraftAttachment[]): void {
    slot.saved = text.text || text.replyToId || attachments.length ? { ...text, attachments } : undefined
    update(key, !!(text.text.trim() || text.replyToId || attachments.length))
    releaseEmpty(key, slot)
  }

  function bind(key: string, editor: Editor): () => void {
    const slot: DraftSlot = slots.get(key) ?? { sending: 0 }
    slots.set(key, slot)
    slot.editor = editor
    writeText(editor, slot.saved)
    for (const item of slot.saved?.attachments ?? []) editor.attachments.restore(item)
    slot.saved = undefined
    const stop = watch(
      () => !!(editor.draft.value.trim() || editor.replyToId?.value || editor.attachments.items.value.length),
      present => { if (slots.get(key) === slot) update(key, present) },
      { immediate: true, flush: 'sync' }
    )
    return () => {
      stop()
      if (slots.get(key) !== slot || slot.editor !== editor) return
      slot.editor = undefined
      // 缩略图 URL 由编辑器释放，重新打开时使用原 Blob 创建。
      const attachments = editor.attachments.items.value.map(
        ({ file, name, path, size, pending }) => ({ file, name, path, size, pending })
      )
      save(key, slot, readText(editor), attachments)
      const current = attachments.find(item => item.pending)
      if (current?.pending) void current.pending.then(sent => {
        // 重开后由新编辑器接管。只修正仍属于这次切换的快照，不能按文件名删掉后续粘贴。
        if (slots.get(key) !== slot || slot.saved?.attachments !== attachments) return
        current.pending = undefined
        if (sent) save(key, slot, slot.saved, attachments.filter(item => item !== current))
      })
    }
  }

  async function sendText(key: string, original: DraftText, submit: () => Promise<boolean>): Promise<boolean> {
    const slot = slots.get(key)
    if (!slot?.editor) return false
    slot.sending++
    let sent = false
    try {
      sent = await submit()
      return sent
    } finally {
      slot.sending--
      // 发送中可能切走、重开甚至删除后新建同名会话。只归还给原会话这一份草稿。
      if (slots.get(key) === slot) {
        if (!sent) {
          const later = slot.editor ? readText(slot.editor) : slot.saved
          const restored = {
            text: original.text + (later?.text ? '\n' + later.text : ''),
            mentionIds: [...new Set([...(original.mentionIds ?? []), ...(later?.mentionIds ?? [])])],
            replyToId: later?.replyToId ?? original.replyToId
          }
          if (slot.editor) writeText(slot.editor, restored)
          else {
            slot.saved = { ...slot.saved, ...restored }
            ids.add(key)
          }
        }
        releaseEmpty(key, slot)
      }
    }
  }

  function remove(key: string): void {
    slots.delete(key)
    ids.delete(key)
    formatted.delete(key)
    formattedIds.delete(key)
  }

  function setFormatted(key: string, text: string): void {
    // 空白缩进留给下一次输入，但不显示一个无法继续编辑的空草稿。
    if (text.trim()) formattedIds.add(key)
    else formattedIds.delete(key)
    if (!text) formatted.delete(key)
    else formatted.set(key, text)
  }

  return markRaw({
    has: (key: string) => ids.has(key) || formattedIds.has(key),
    getFormatted: (key: string) => formatted.get(key) ?? '',
    setFormatted, bind, sendText, remove
  })
}
