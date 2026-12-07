import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { nwtKey, nwtMessageKey, type NwtMessage, type NwtView } from '../../../shared/nwt'

/** Read just the open conversation. Older pages stay anchored while live updates refresh the tail. */
export function useNwtHistory(view: () => NwtView, key: () => string) {
  const rows = shallowRef<NwtMessage[]>([])
  const before = ref<number | null>(null)
  const loading = ref(false)
  let epoch = 0
  let expanded = false
  let loaded = false
  const live = computed(() => view().messages.filter((m) => nwtMessageKey(m) === key()))
  const messages = computed(() => {
    if (!loaded || !view().history || view().historyStorageError) {
      const merged = new Map(rows.value.map((m) => [m.id, m]))
      for (const m of live.value) merged.set(m.id, m)
      return [...merged.values()]
    }
    // Pending transfers in earlier pages can change while the page is open.
    const current = new Map(live.value.map((m) => [m.id, m]))
    return rows.value.map((m) => current.get(m.id) ?? m)
  })
  async function refresh(): Promise<void> {
    const mode = view().mode,
      run = ++epoch
    loading.value = false
    if (!mode || !view().history) return
    const page = await window.pantry.getNwtHistory(mode, key(), null)
    if (run !== epoch || !page) return
    const first = page.messages[0]?.id
    const overlap = expanded && first ? rows.value.findIndex((m) => m.id === first) : -1
    loaded = true
    if (overlap >= 0) rows.value = [...rows.value.slice(0, overlap), ...page.messages]
    else {
      expanded = false
      before.value = page.before
      rows.value = page.messages
    }
  }
  watch(
    [key, () => view().mode],
    () => {
      loaded = false
      expanded = false
      before.value = null
      rows.value = []
    },
    { flush: 'sync' }
  )
  watch(
    [key, () => view().mode, () => view().history?.find((e) => nwtKey(e.contact) === key())?.revision],
    refresh,
    { immediate: true }
  )
  onScopeDispose(() => {
    epoch++
  })
  async function loadOlder(): Promise<boolean> {
    const mode = view().mode,
      cursor = before.value,
      run = epoch
    if (!mode || !cursor || loading.value) return false
    loading.value = true
    try {
      const page = await window.pantry.getNwtHistory(mode, key(), cursor)
      if (run !== epoch || !page) return false
      rows.value = [...page.messages, ...rows.value]
      before.value = page.before
      expanded = true
      return true
    } finally {
      if (run === epoch) loading.value = false
    }
  }
  return { messages, before, loading, loadOlder }
}
