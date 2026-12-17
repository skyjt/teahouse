import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { MessageView } from '../../../shared/ipc'
import type { useChatStore } from '../stores/chat'
import { chatScrollState, chatVisibleHeight, readingPosition, useChatViewport } from './chat-viewport'
import { tr } from './i18n'
import { cancelWindowResume, scheduleWindowResume } from './window-attention'

const TRIM_THRESHOLD = 400
const TRIM_KEEP = 300

export function useChatScroll(chat: ReturnType<typeof useChatStore>) {
  const scrollArea = ref<HTMLElement | null>(null)
  const msgsContent = ref<HTMLElement | null>(null)
  // 数据缓存照常接收消息和回执。隐藏期间只暂停当前页的展示，切页或定位后不复用旧页。
  const paused = shallowRef<{ id: string; run: number; rows: MessageView[] }>()
  const displayedMessages = computed(() => {
    const page = paused.value
    return page && page.id === chat.activeConvId && page.run === chat.openScrollRun ? page.rows : chat.activeMessages
  })
  function resume(): void {
    paused.value = undefined
  }
  function onVisibilityChange(): void {
    if (document.hidden) {
      cancelWindowResume(resume)
      if (chat.activeConvId && (paused.value?.id !== chat.activeConvId || paused.value.run !== chat.openScrollRun)) {
        // 关窗可能早于最后一次 scroll 事件。记住原来的阅读位置，恢复途中输入栏高度会变化。
        if (scrollArea.value && ready()) state.value = chatScrollState(scrollArea.value)
        paused.value = { id: chat.activeConvId, run: chat.openScrollRun, rows: chat.activeMessages.slice() }
      }
    } else if (paused.value) scheduleWindowResume(resume)
  }
  const state = ref<ReturnType<typeof chatScrollState>>('bottom')
  const visibleTail = shallowRef<{ convId: string; seq: number } | null>(null)
  const loadingEarlier = ref(false)
  const notice = ref('')
  const showLatest = computed(() => chat.viewingHistory || !!chat.scrollTarget?.origin || state.value === 'far' ||
    (state.value !== 'bottom' && (!!chat.activeConv?.unread || !!chat.scrollTarget?.historyId)))
  let applied = -1
  let applying = false
  let action = 0
  let noticeTimer: ReturnType<typeof setTimeout> | undefined

  function feedback(text = ''): void {
    clearTimeout(noticeTimer)
    notice.value = text
    if (text) noticeTimer = setTimeout(() => { notice.value = '' }, 3200)
  }
  function ready(): boolean {
    return chat.openScrollConvId === chat.activeConvId && applied === chat.openScrollRun
  }
  function following(): boolean {
    return ready() && state.value === 'bottom' && !chat.viewingHistory
  }
  // 初次打开、换页或定位时先等 DOM 对齐。滚动过程中只在离开/抵达尾部时更新已读依据。
  function measure(el: HTMLElement): void {
    if (!ready()) return
    state.value = chatScrollState(el)
    const last = following() ? displayedMessages.value.at(-1) : undefined
    if (!last) visibleTail.value = null
    else if (last.convId !== visibleTail.value?.convId || last.seq !== visibleTail.value.seq) {
      visibleTail.value = { convId: last.convId, seq: last.seq }
    }
  }
  useChatViewport(scrollArea, msgsContent, following, measure)

  function remember(id = chat.activeConvId): void {
    const el = scrollArea.value
    if (id && el) chat.rememberConversationScroll(id, el.scrollTop, chatScrollState(el) === 'bottom')
  }
  function move(el: HTMLElement, top: number): void {
    applying = true
    el.scrollTop = top
    measure(el)
    remember()
    window.requestAnimationFrame(() => { applying = false })
  }
  function messageRow(el: HTMLElement, id: string): HTMLElement | null {
    const row = document.getElementById('msg-' + id)
    return row && el.contains(row) ? row : null
  }
  async function applyPosition(): Promise<void> {
    const id = chat.activeConvId
    const run = chat.openScrollRun
    if (!id || chat.openScrollConvId !== id) return
    visibleTail.value = null
    // 先撤掉上一段记录的导航条，再按新窗口的真实可用高度还原偏移。
    if (!chat.scrollTarget?.historyId) state.value = 'bottom'
    feedback()
    await nextTick()
    const el = scrollArea.value
    if (!el || chat.activeConvId !== id || chat.openScrollRun !== run) return
    applied = run
    const target = chat.scrollTarget
    if (target) {
      const row = messageRow(el, target.id)
      if (!row) { measure(el); return }
      const rowTop = el.scrollTop + row.getBoundingClientRect().top - el.getBoundingClientRect().top
      const height = chatVisibleHeight(el)
      const centerOffset = () => Math.max(0, (chatVisibleHeight(el) - row.offsetHeight) / 2)
      move(el, rowTop - (target.offset ?? centerOffset()))
      if (target.offset !== undefined) return
      // 在最新一页内定位时，首次滚动才知道是否需要导航条。等它占位后按实际高度居中。
      await nextTick()
      if (run === applied && ready() && scrollArea.value === el && chatVisibleHeight(el) !== height) {
        move(el, rowTop - centerOffset())
      }
      return
    }
    const saved = chat.scrollPositions[id]
    move(el, chat.openScrollMode === 'restore' && saved && !saved.atBottom ? saved.top : el.scrollHeight)
  }

  watch(() => chat.activeConvId, (_, old) => {
    remember(old)
    action++
    applied = -1
    state.value = 'bottom'
    visibleTail.value = null
    feedback()
  })
  watch(() => chat.openScrollRun, applyPosition)
  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibilityChange)
    onVisibilityChange()
    void applyPosition()
  })
  onBeforeUnmount(() => {
    cancelWindowResume(resume)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    action++
    remember()
    clearTimeout(noticeTimer)
  })

  // 隐藏很久也遵守原来的尾部缓存预算。上翻阅读和搜索定位的窗口不裁剪。
  watch(() => paused.value && chat.activeMessages.length, length => {
    if (length && length > TRIM_THRESHOLD && following() && chat.openScrollMode !== 'target' && chat.activeConvId) {
      chat.trimConversationHead(chat.activeConvId, TRIM_KEEP)
    }
  })

  // 只在最后一行变化时触发。打开另一页、搜索定位和向上翻页都不属于新消息。
  watch([() => displayedMessages.value.at(-1)?.id, paused], async ([id], [previous, page]) => {
    if (!id || id === previous || !ready() || chat.viewingHistory) return
    const el = scrollArea.value
    const run = applied
    if (!el) return
    const resuming = page?.id === chat.activeConvId && page.run === run && !paused.value
    const atBottom = resuming ? following() : chatScrollState(el) === 'bottom'
    if (!atBottom && !chat.activeMessages.at(-1)?.isMine) return
    if (chat.openScrollMode !== 'target' && chat.activeMessages.length > TRIM_THRESHOLD && chat.activeConvId) {
      chat.trimConversationHead(chat.activeConvId, TRIM_KEEP)
    }
    await nextTick()
    if (run === applied && ready() && scrollArea.value === el) move(el, el.scrollHeight)
  })

  // 以旧页合入前可见的首行为锚点，避免把同时到达的新消息高度也加进滚动量。
  watch(() => displayedMessages.value[0]?.id, async () => {
    const el = scrollArea.value, list = msgsContent.value
    if (!loadingEarlier.value || !el || !list || !ready() || following()) return
    const run = applied
    const pos = readingPosition(el, list)
    await nextTick()
    if (!pos || run !== applied || !ready() || !list.contains(pos.row) || scrollArea.value !== el) return
    move(el, el.scrollTop + pos.row.getBoundingClientRect().top - el.getBoundingClientRect().top - pos.offset)
  })
  async function onScroll(): Promise<void> {
    const el = scrollArea.value
    if (!el || !ready()) return
    measure(el)
    remember()
    if (applying || el.scrollTop > 40 || loadingEarlier.value) return
    const run = applied
    loadingEarlier.value = true
    try { await chat.loadEarlier() }
    catch { if (run === applied && ready()) feedback(tr('无法加载更早的消息，请重试。')) }
    finally { loadingEarlier.value = false }
  }

  async function jumpToLatest(): Promise<void> {
    const attempt = ++action
    feedback()
    scrollArea.value?.focus({ preventScroll: true })
    if (!chat.viewingHistory) { chat.showLatest(); return }
    const run = chat.openScrollRun
    await chat.backToLatest()
    if (attempt === action && run === chat.openScrollRun && chat.viewingHistory) {
      feedback(tr('无法加载最新消息，请重试。'))
    }
  }
  async function jumpToQuote(message?: MessageView): Promise<void> {
    const el = scrollArea.value, id = chat.activeConvId
    if (!el || !id || (message && (!message.replyTo || message.convId !== id))) return
    const attempt = ++action
    const run = chat.openScrollRun
    const current = () => action === attempt && chat.activeConvId === id && run === chat.openScrollRun
    feedback()
    const row = message && messageRow(el, message.id)
    if (message && !row) return
    const found = row && message?.replyTo
      ? chat.jumpToMessageById(id, message.replyTo, chat.scrollTarget?.origin ?? {
        id: message.id, seq: message.seq,
        offset: row.getBoundingClientRect().top - el.getBoundingClientRect().top,
        historyId: chat.scrollTarget?.historyId
      }, current)
      : chat.returnFromQuote(current)
    if (!await found.catch(() => false)) {
      if (current()) feedback(message ? tr('原消息不可用') : tr('无法返回原位置，请重试。'))
      return
    }
    if (action === attempt && (document.activeElement === document.body || el.contains(document.activeElement))) {
      el.focus({ preventScroll: true })
    }
  }
  return { scrollArea, msgsContent, displayedMessages, visibleTail, onScroll, showLatest, loadingEarlier, jumpToLatest, jumpToQuote, notice, feedback }
}
