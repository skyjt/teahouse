import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import type { AssistantSource, AssistantSourceRef, AssistantResult } from '../../../shared/assistant'
import { useAssistantStore } from './assistant'
import { useChatStore } from './chat'
import { tr } from '../utils/i18n'

type Request<A extends string> = { action: 'list' } | { action: A; source: AssistantSourceRef }

// 待办与个人记忆共用来源验证、失效事件和迟到响应保护，分别保存与操作。
export function useAssistantReferences<T extends { source: AssistantSource }, A extends string>(
  perform: (op: Request<A>) => Promise<AssistantResult<T[]>>,
  describe: (code: 'temporary' | 'stale' | 'load' | 'save') => string,
  followProgress = false
) {
  const assistant = useAssistantStore()
  const chat = useChatStore()
  const items = shallowRef<T[]>([])
  const busy = ref(false)
  const error = ref('')
  let generation = 0
  let visible = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function setVisible(next: boolean): void {
    visible = next
    if (!visible) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function allowed(id: string): boolean {
    return assistant.settings.enabled && !assistant.settings.excluded.includes(id) && chat.pendingRemoval?.convId !== id
  }

  function find(source: AssistantSourceRef): T | undefined {
    return items.value.find(item => item.source.msgId === source.msgId && item.source.convId === source.convId &&
      item.source.seq === source.seq && item.source.ts === source.ts)
  }

  async function run(request: Request<A>): Promise<boolean> {
    if (!assistant.settings.enabled || busy.value) return false
    const current = ++generation
    busy.value = true
    error.value = ''
    try {
      const reply = await perform(request)
      if (current !== generation) return false
      if (reply.ok) {
        items.value = reply.value.filter(item => allowed(item.source.convId))
        return true
      }
      if (reply.error === 'temporary') {
        items.value = []
        error.value = describe('temporary')
      } else if (reply.error === 'stale' || reply.error === 'excluded') {
        if ('source' in request) items.value = items.value.filter(item => item.source.msgId !== request.source.msgId)
        error.value = describe('stale')
      } else {
        error.value = request.action === 'list' ? describe('load') : describe('save')
      }
    } catch {
      if (current === generation) error.value = request.action === 'list' ? describe('load') : tr('保存失败，请重试。')
    } finally {
      if (current === generation) busy.value = false
    }
    return false
  }

  async function load(): Promise<void> {
    await run({ action: 'list' })
  }

  function act(action: A, source: AssistantSourceRef): Promise<boolean> {
    const { convId, msgId, seq, ts } = source
    if (!allowed(convId)) return Promise.resolve(false)
    return run({ action, source: { convId, msgId, seq, ts } })
  }

  // 排除、撤回及切换身份优先清掉旧内容，即使上次 IPC 还没有返回。
  function reset(): void {
    ++generation
    clearTimeout(timer)
    timer = undefined
    items.value = []
    busy.value = false
    error.value = ''
  }

  function refresh(): void {
    reset()
    if (assistant.settings.enabled) void load()
  }

  function update(convId: string, invalid: boolean): void {
    if (!invalid && !followProgress) return
    if (!assistant.settings.enabled || (!busy.value && !items.value.some(t => t.source.convId === convId))) return
    if (invalid) {
      refresh()
      return
    }
    if (!visible || timer) return
    timer = setTimeout(() => {
      timer = undefined
      if (busy.value) update(convId, false)
      else void load()
    }, 350)
  }

  // 仅主窗口订阅。设置窗口不能读取待办或消息。
  function listen(): () => void {
    const stops = [
      watch([() => assistant.settings.enabled ? assistant.settings.revision : -1, () => chat.selfId,
        () => chat.pendingRemoval?.convId], refresh, { immediate: true, flush: 'sync' }),
      window.pantry.onMsgStatus(ev => {
        if (ev.status === 'sent' || ev.status === 'recalled') update(ev.convId, ev.status === 'recalled')
      }),
      window.pantry.onMsgUpdated(msg => { if (msg.kind === 'text') update(msg.convId, true) }),
      window.pantry.onConvsUpdated(update => {
        if ((busy.value || items.value.length) && ('rows' in update || update.removed.length)) refresh()
      })
    ]
    if (followProgress) stops.push(window.pantry.onMsgNew(msg => {
      if (msg.kind === 'text' && msg.status === 'sent') update(msg.convId, false)
    }))
    return () => {
      for (const stop of stops) stop()
      reset()
    }
  }

  // 仅在相关界面首次使用时加载。
  onScopeDispose(listen())
  return { items, busy, error, find, load, act, setVisible }
}
