import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { nwtKey, nwtMessageKey, type NwtHistoryPage, type NwtMessage, type NwtMode, type NwtView } from '../../../shared/nwt'
import { snapshotList } from './nwt-snapshot'

function newSession() {
  return { expanded: false, refreshing: false, pending: false, editRevision: 0 }
}

function readPage(mode: NwtMode, target: string, cursor: number | null) {
  return window.pantry.getNwtHistory(mode, target, cursor).catch(() => undefined)
}

/** 只读取当前会话。翻旧页与刷新尾页可以并行，切换会话或协议才作废两者。 */
export function useNwtHistory(view: () => NwtView, key: () => string, following = () => false) {
  const rows = shallowRef<NwtMessage[]>([])
  const before = ref<number | null>(null)
  const loading = ref(false)
  const unavailable = ref(false)
  // 搜索定位单独持有一段上下文，原窗口照常收信。两段记录不能直接拼接。
  const context = shallowRef<{ id: string; page: NwtHistoryPage }>()
  const locatedId = computed(() => context.value?.id)
  let locationRun = 0
  const history = computed(() => view().history)
  const entry = computed(() => {
    const target = key()
    return history.value?.find(e => nwtKey(e.contact) === target)
  })
  const archived = computed(() => !!view().mode && !!history.value)
  const storageError = computed(() => !!view().historyStorageError)
  // 其他会话收到消息时，保留当前已展开的历史和定位结果，不重复生成整段气泡。
  const live = snapshotList(() => {
    const target = key()
    return view().messages.filter(m => nwtMessageKey(m) === target)
  })
  const current = computed(() => new Map(live.value.map(m => [m.id, m])))
  const messages = computed(() => {
    const updates = current.value
    if (!context.value && (!archived.value || storageError.value || unavailable.value)) {
      const merged = new Map(rows.value.map(m => [m.id, m]))
      for (const [id, m] of updates) merged.set(id, m)
      return [...merged.values()]
    }
    // 首屏以历史页为准，避免先显示实时缓存再换成 60 条，导致底部位置失效。
    const page = context.value?.page.messages ?? rows.value
    return updates.size ? page.map(m => updates.get(m.id) ?? m) : page
  })
  // 摘要先于历史页到达，不能把尚未呈现的消息标为已读。
  const caughtUp = computed(() => !context.value && (!archived.value || storageError.value ||
    entry.value?.last?.id === messages.value.at(-1)?.id))
  const canRetryLatest = computed(() => !context.value && unavailable.value && !caughtUp.value)
  const session = shallowRef(newSession())

  // 翻页可能与本次读取同时结束，每次合并都以此刻的窗口起点为准。
  function mergePage(page: NwtHistoryPage, newer: NwtMessage[][], edited: boolean): boolean {
    const previous = rows.value
    if (!newer.length && (!previous.length || (!context.value && !session.value.expanded && !loading.value && following()))) {
      rows.value = page.messages
      before.value = page.before
      return true
    }
    // 仅追加时读到重叠处即可。最小化期间可能跨过数页，按实际游标补齐中间段。
    const first = page.messages[0]?.id
    const overlap = !edited && first ? previous.findIndex(m => m.id === first) : -1
    if (overlap >= 0) {
      rows.value = previous.slice(0, overlap).concat(page.messages, ...newer.reverse())
      return true
    }
    if (page.before !== null && (before.value === null || page.before > before.value)) return false

    // 旧文件、图片或回执有变动。重读到原窗口的起点，裁掉跨页时额外读出的前缀。
    const ids = new Set(previous.map(m => m.id))
    const start = before.value === null ? 0 : page.messages.findIndex(m => ids.has(m.id))
    rows.value = page.messages.slice(Math.max(0, start)).concat(...newer.reverse())
    if (start <= 0) before.value = page.before
    return true
  }

  async function refresh(): Promise<void> {
    const mode = view().mode, target = key(), active = session.value
    if (!mode || !archived.value) return
    if (active.refreshing) {
      active.pending = true
      return
    }
    active.refreshing = true
    try {
      do {
        active.pending = false
        const edit = entry.value?.editRevision ?? 0
        const newer: NwtMessage[][] = []
        let cursor: number | null = null
        do {
          const page = await readPage(mode, target, cursor)
          if (active !== session.value) return
          if (!page || (!page.messages.length && entry.value?.last)) {
            unavailable.value = true
            break
          }
          if (mergePage(page, newer, edit !== active.editRevision)) {
            active.editRevision = edit
            unavailable.value = false
            break
          }
          newer.push(page.messages)
          cursor = page.before
        } while (cursor !== null)
      } while (active.pending)
    } finally {
      active.refreshing = false
    }
  }

  watch([key, () => view().mode], () => {
    session.value = newSession()
    leaveContext()
    loading.value = false
    unavailable.value = false
    before.value = null
    rows.value = []
  }, { flush: 'sync' })
  // session 是 shallowRef，摘要更新时监听器会强制执行。只有切换会话、版本变化或上次读取失败才读尾页。
  watch([session, archived, entry], ([active, saved, row], [previous, wasSaved, old]) => {
    if (active !== previous || saved !== wasSaved || row?.revision !== old?.revision || unavailable.value) return refresh()
  }, { immediate: true })
  onScopeDispose(() => { session.value = newSession() })

  async function locate(id: string, current: () => boolean): Promise<boolean> {
    const mode = view().mode, target = key(), active = session.value
    if (!mode || !archived.value) return false
    const run = ++locationRun
    const page = await window.pantry.getNwtMessageContext(mode, target, id)
    if (run !== locationRun || active !== session.value || !current() ||
        !page?.messages.some(m => m.id === id && nwtMessageKey(m) === target)) return false
    context.value = { id, page }
    return true
  }

  function leaveContext(): void {
    locationRun++
    context.value = undefined
  }

  // 摘要已经更新但尾页读取失败时，允许主动重试，无需等下一条消息触发刷新。
  function retryLatest(): void {
    if (canRetryLatest.value && !session.value.refreshing) void refresh()
  }

  const visibleBefore = computed(() => context.value ? context.value.page.before : before.value)
  async function loadOlder(): Promise<boolean> {
    const mode = view().mode, cursor = visibleBefore.value, active = session.value, preview = context.value
    if (!mode || !cursor || loading.value) return false
    loading.value = true
    try {
      // 只在已存消息发生修改时重读这页，单纯收新消息不影响上翻。
      let page: NwtHistoryPage | undefined, edit: number | undefined
      do {
        edit = entry.value?.editRevision
        page = await readPage(mode, key(), cursor)
        if (active !== session.value || !page || context.value !== preview || visibleBefore.value !== cursor) return false
      } while (edit !== entry.value?.editRevision)
      if (preview) {
        context.value = { id: preview.id, page: { messages: page.messages.concat(preview.page.messages), before: page.before } }
      } else {
        rows.value = [...page.messages, ...rows.value]
        before.value = page.before
        active.expanded = true
      }
      return true
    } finally {
      if (active === session.value) loading.value = false
    }
  }
  return {
    messages, before: visibleBefore, loading, loadOlder, caughtUp, canRetryLatest, retryLatest, locate, locatedId, leaveContext,
    latest: computed(() => rows.value.at(-1))
  }
}
