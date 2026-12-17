import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { emptyAssistantSettings, type AssistantSettings } from '../../../shared/assistant'

export const useAssistantStore = defineStore('assistant', () => {
  const settings = shallowRef(emptyAssistantSettings())
  const unread = ref<Record<string, number>>({})
  const unreadRevision = ref<Record<string, number>>({})
  let version = 0
  let pending: Promise<void> | undefined

  function apply(next: AssistantSettings): void {
    if (next.revision < settings.value.revision) return
    if (!next.enabled) unread.value = {}
    for (const id of next.excluded) delete unread.value[id]
    settings.value = next
  }

  function init(): Promise<void> {
    if (!pending) {
      const stop = window.pantry.onAssistantSettings(apply)
      const off = window.pantry.onAssistantUnread(({ convId, count }) => {
        if (count === null) {
          delete unread.value[convId]
          delete unreadRevision.value[convId]
        } else {
          unread.value[convId] = count
          unreadRevision.value[convId] = ++version
        }
      })
      pending = window.pantry.getAssistantSettings().then(apply).catch(() => {
        stop()
        off()
        pending = undefined
      })
    }
    return pending
  }

  return { settings, unread, unreadRevision, init, apply }
})
